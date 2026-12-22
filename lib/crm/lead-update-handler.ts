import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { getAppSettings } from "@/lib/db/settings-store";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";

const paramsSchema = z.object({ id: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/) }).strict();
const updateSchema = z.object({
  notes: z.string().trim().max(5_000).optional(),
  appendNote: z.string().trim().min(1).max(2_000).optional(),
  dealValueCents: z.number().int().min(0).max(100_000_000).optional(),
  status: z.enum(["novo", "contatado", "respondeu", "proposta", "fechado", "perdido"]).optional(),
  mrrCents: z.number().int().min(0).max(100_000_000).optional(),
  renewalDate: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidDate), z.null()]).optional(),
  paymentStatus: z.enum(["em_dia", "atrasado", "cancelado"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, "Informe ao menos um campo para atualizar.");

type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string };
type RouteContext = { params: Promise<{ id: string }> };

export function createLeadUpdateHandler(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;

  return async (request: Request, context: RouteContext): Promise<Response> => {
    try {
      const params = paramsSchema.safeParse(await context.params);
      if (!params.success) throw new ApiError(400, "invalid_lead_id", "O identificador do lead é inválido.");
      const update = await parseJsonBody(request, updateSchema);
      const database = await getDatabase();
      const select = database.native.prepare("SELECT id, notes, status, deal_value_cents, closed_at, mrr_cents, renewal_date, payment_status FROM leads WHERE id = ?");
      const current = select.get(params.data.id) as {
        id: string; notes: string; status: string; deal_value_cents: number; closed_at: number | null;
        mrr_cents: number; renewal_date: string | null; payment_status: string;
      } | undefined;
      if (!current) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
      if (update.dealValueCents !== undefined && update.dealValueCents !== current.deal_value_cents && database.native.prepare("SELECT id FROM proposals WHERE lead_id = ? AND status = 'aceita' LIMIT 1").get(current.id)) {
        throw new ApiError(409, "accepted_proposal_value", "O valor confirmado vem da proposta aceita. Crie uma nova versão da proposta para alterar o investimento.");
      }

      if (update.appendNote !== undefined) {
        if (update.notes !== undefined) throw new ApiError(400, "conflicting_notes", "Escolha adicionar ou substituir observações.");
        update.notes = [current.notes, update.appendNote].filter(Boolean).join("\n\n");
        if (update.notes.length > 5000) throw new ApiError(400, "notes_limit", "As observações atingiram 5.000 caracteres. Revise-as no detalhe do CRM.");
      }
      const timestamp = now();
      const events: { id: string; kind: string; payload: Record<string, unknown> }[] = [];
      if (update.notes !== undefined && update.notes !== current.notes) {
        events.push({ id: createId(), kind: "nota_atualizada", payload: { updated: true } });
      }
      if (update.dealValueCents !== undefined && update.dealValueCents !== current.deal_value_cents) {
        events.push({ id: createId(), kind: "valor_estimado_atualizado", payload: { dealValueCents: update.dealValueCents } });
      }
      const statusChanged = update.status !== undefined && update.status !== current.status;
      if (statusChanged) events.push({ id: createId(), kind: "status_alterado", payload: { from: current.status, to: update.status } });
      if (update.mrrCents !== undefined && update.mrrCents !== current.mrr_cents) {
        events.push({ id: createId(), kind: "mrr_atualizado", payload: { mrrCents: update.mrrCents } });
      }
      if (update.renewalDate !== undefined && update.renewalDate !== current.renewal_date) {
        events.push({ id: createId(), kind: "renovacao_atualizada", payload: { renewalDate: update.renewalDate } });
      }
      if (update.paymentStatus !== undefined && update.paymentStatus !== current.payment_status) {
        events.push({ id: createId(), kind: "pagamento_atualizado", payload: { paymentStatus: update.paymentStatus } });
      }
      const followupSettings = statusChanged && update.status === "contatado"
        ? (await getAppSettings(database)).settings
        : null;
      const assignments: string[] = ["updated_at = ?"];
      const parameters: (string | number | null)[] = [timestamp];
      if (update.notes !== undefined) { assignments.push("notes = ?"); parameters.push(update.notes); }
      if (update.dealValueCents !== undefined) { assignments.push("deal_value_cents = ?"); parameters.push(update.dealValueCents); }
      if (update.status !== undefined) {
        assignments.push("status = ?"); parameters.push(update.status);
        assignments.push("closed_at = ?"); parameters.push(update.status === "fechado" ? current.closed_at ?? timestamp : null);
      }
      if (update.mrrCents !== undefined) { assignments.push("mrr_cents = ?"); parameters.push(update.mrrCents); }
      const closingNow = statusChanged && update.status === "fechado";
      const renewalDate = update.renewalDate === undefined ? current.renewal_date : update.renewalDate;
      const defaultRenewal = new Date(timestamp);
      defaultRenewal.setFullYear(defaultRenewal.getFullYear() + 1);
      const resolvedRenewalDate = closingNow && !renewalDate ? defaultRenewal.toISOString().slice(0, 10) : renewalDate;
      if (update.renewalDate !== undefined || closingNow) { assignments.push("renewal_date = ?"); parameters.push(resolvedRenewalDate ?? null); }
      if (update.paymentStatus !== undefined) { assignments.push("payment_status = ?"); parameters.push(update.paymentStatus); }
      parameters.push(params.data.id);

      const updateLead = database.native.prepare(`UPDATE leads SET ${assignments.join(", ")} WHERE id = ?`);
      const insertEvent = database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)");
      const persist = database.native.transaction(() => {
        updateLead.run(...parameters);
        for (const event of events) insertEvent.run(event.id, params.data.id, event.kind, JSON.stringify(event.payload), timestamp);
        if (statusChanged && update.status === "contatado") {
          if (followupSettings?.followupsEnabled) {
            createFollowupTask(database, params.data.id, "followup_d2", followupSettings.followupD2Days, timestamp, createId);
            createFollowupTask(database, params.data.id, "followup_d5", followupSettings.followupD5Days, timestamp, createId);
          }
        }
        if (statusChanged && ["respondeu", "fechado", "perdido"].includes(update.status ?? "")) {
          database.native.prepare("UPDATE tasks SET status = 'cancelada' WHERE lead_id = ? AND kind IN ('followup_d2', 'followup_d5') AND status = 'aberta'")
            .run(params.data.id);
        }
        const isClosed = (update.status ?? current.status) === "fechado";
        if (isClosed && resolvedRenewalDate) createRenewalTask(database, params.data.id, resolvedRenewalDate, timestamp, createId);
        if (update.renewalDate !== undefined && !resolvedRenewalDate) {
          database.native.prepare("UPDATE tasks SET status = 'cancelada' WHERE lead_id = ? AND kind = 'renewal' AND status = 'aberta'")
            .run(params.data.id);
        }
      });
      persist();

      const saved = select.get(params.data.id) as NonNullable<typeof current>;
      return Response.json({ lead: {
        id: saved.id, notes: saved.notes, status: saved.status, dealValueCents: saved.deal_value_cents,
        mrrCents: saved.mrr_cents, renewalDate: saved.renewal_date || null, paymentStatus: saved.payment_status, updatedAt: timestamp,
      } }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
      return errorResponse(500, "internal_error", "Não foi possível atualizar o lead.");
    }
  };
}

function createFollowupTask(database: AppDatabase, leadId: string, kind: "followup_d2" | "followup_d5", days: number, timestamp: number, createId: () => string) {
  const taskId = createId();
  const dueAt = timestamp + days * 86_400_000;
  const title = kind === "followup_d2" ? `Retomar contato em ${days} dias` : `Último lembrete em ${days} dias`;
  const result = database.native.prepare("INSERT OR IGNORE INTO tasks (id, lead_id, kind, title, due_at, status, dedupe_key, created_at) VALUES (?, ?, ?, ?, ?, 'aberta', ?, ?)")
    .run(taskId, leadId, kind, title, dueAt, `${leadId}:${kind}:${timestamp}`, timestamp);
  if (result.changes) recordTaskEvent(database, leadId, taskId, kind, dueAt, timestamp, createId);
}

function createRenewalTask(database: AppDatabase, leadId: string, renewalDate: string, timestamp: number, createId: () => string) {
  const dueAt = Date.parse(`${renewalDate}T12:00:00`) - 7 * 86_400_000;
  const dedupeKey = `${leadId}:renewal:${renewalDate}`;
  database.native.prepare("UPDATE tasks SET status = 'cancelada' WHERE lead_id = ? AND kind = 'renewal' AND status = 'aberta' AND dedupe_key <> ?")
    .run(leadId, dedupeKey);
  const prior = database.native.prepare("SELECT id, status FROM tasks WHERE dedupe_key = ?").get(dedupeKey) as { id: string; status: string } | undefined;
  if (!prior) {
    const taskId = createId();
    database.native.prepare("INSERT INTO tasks (id, lead_id, kind, title, due_at, status, dedupe_key, created_at) VALUES (?, ?, 'renewal', 'Preparar renovação', ?, 'aberta', ?, ?)")
      .run(taskId, leadId, dueAt, dedupeKey, timestamp);
    recordTaskEvent(database, leadId, taskId, "renewal", dueAt, timestamp, createId);
  } else if (prior.status === "cancelada") {
    database.native.prepare("UPDATE tasks SET status = 'aberta', due_at = ?, title = 'Preparar renovação' WHERE id = ?").run(dueAt, prior.id);
  } else if (prior.status === "aberta") {
    database.native.prepare("UPDATE tasks SET due_at = ? WHERE id = ?").run(dueAt, prior.id);
  }
}

function recordTaskEvent(database: AppDatabase, leadId: string, taskId: string, kind: string, dueAt: number, timestamp: number, createId: () => string) {
  database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'tarefa_criada', ?, ?)")
    .run(createId(), leadId, JSON.stringify({ taskId, kind, dueAt }), timestamp);
}

function isValidDate(value: string) {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

