import { randomUUID } from "node:crypto";
import { z } from "zod";
import QRCode from "qrcode";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { getAppSettings } from "@/lib/db/settings-store";
import { isLeadSuppressed } from "@/lib/crm/suppression";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { getSalesConfig, readPixKey } from "./config";
import { calculateTotals, proposalItemSchema, proposalValidity } from "./pricing";
import { createPixPayload } from "./pix";

const copy = z.string().trim().min(1).max(10_000);
export const proposalInputSchema = z.object({ leadId: z.string().min(1).max(100), items: z.array(proposalItemSchema).min(1).max(50), solution: copy, deliverables: copy, deadline: copy, conditions: copy, acceptance: copy, validDays: z.number().int().min(1).max(90).default(7) }).strict();
export type ProposalInput = z.infer<typeof proposalInputSchema>;
export type ProposalContent = {
  agency: { name: string; email: string; whatsapp: string; city: string };
  business: { name: string; city: string | null; address: string; email: string | null };
  diagnosis: string[]; solution: string; deliverables: string; deadline: string; conditions: string; acceptance: string;
  items: ReturnType<typeof calculateTotals>["items"]; pixPayload: string | null;
};
export type ProposalRecord = { id: string; lead_id: string; items_json: string; total_setup_cents: number; monthly_cents: number; valid_until: string; status: string; version: number; created_at: number };
type Context = { params: Promise<{ id: string }> };
type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number };
const noStore = { "Cache-Control": "no-store" };
function failure(error: unknown) {
  return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : errorResponse(400, "invalid_proposal", error instanceof z.ZodError ? "Confira os itens e campos da proposta." : "Não foi possível processar a proposta. Confira Ajustes e os dados informados.");
}

export function createProposalsHandler(dependencies: Dependencies = {}) {
  const getDb = dependencies.getDatabase ?? getDatabase;
  const now = dependencies.now ?? Date.now;
  return {
    GET: async () => {
      const db = await getDb();
      const items = db.native.prepare("SELECT proposals.id, lead_id, leads.name, total_setup_cents, monthly_cents, valid_until, proposals.status, version, proposals.created_at FROM proposals JOIN leads ON leads.id = proposals.lead_id ORDER BY proposals.created_at DESC, version DESC").all();
      return Response.json({ items }, { headers: noStore });
    },
    POST: async (request: Request) => {
      try {
        const input = await parseJsonBody(request, proposalInputSchema);
        const db = await getDb();
        const lead = db.native.prepare("SELECT id, name, city, street, house_number, suburb, email, reasons_json FROM leads WHERE id = ?").get(input.leadId) as { id: string; name: string; city: string | null; street: string | null; house_number: string | null; suburb: string | null; email: string | null; reasons_json: string } | undefined;
        if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
        const { settings } = await getAppSettings(db);
        if (!settings.agencyName) throw new ApiError(409, "agency_required", "Preencha o nome da agência em Ajustes.");
        const totals = calculateTotals(input.items);
        const { config } = await getSalesConfig(db);
        const key = await readPixKey(db);
        const content: ProposalContent = {
          agency: { name: settings.agencyName, email: settings.agencyEmail, whatsapp: settings.agencyWhatsapp, city: settings.agencyCity },
          business: { name: lead.name, city: lead.city, address: [lead.street, lead.house_number, lead.suburb, lead.city].filter(Boolean).join(", "), email: lead.email },
          diagnosis: z.array(z.string()).parse(JSON.parse(lead.reasons_json)), solution: input.solution, deliverables: input.deliverables, deadline: input.deadline, conditions: input.conditions, acceptance: input.acceptance,
          items: totals.items, pixPayload: key ? createPixPayload({ ...config.pix, key, amountCents: totals.totalSetupCents }) : null,
        };
        const id = randomUUID();
        const timestamp = now();
        let version = 1;
        db.native.transaction(() => {
          version = (db.native.prepare("SELECT COALESCE(MAX(version), 0) AS maximum FROM proposals WHERE lead_id = ?").get(lead.id) as { maximum: number }).maximum + 1;
          db.native.prepare("INSERT INTO proposals (id, lead_id, items_json, total_setup_cents, monthly_cents, valid_until, status, version, created_at) VALUES (?, ?, ?, ?, ?, ?, 'rascunho', ?, ?)").run(id, lead.id, JSON.stringify(content), totals.totalSetupCents, totals.monthlyCents, proposalValidity(timestamp, input.validDays), version, timestamp);
          db.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'proposta_criada', ?, ?)").run(randomUUID(), lead.id, JSON.stringify({ proposalId: id, version }), timestamp);
        })();
        return Response.json({ id, version }, { status: 201, headers: noStore });
      } catch (error) { return failure(error); }
    },
  };
}

export function createProposalDetailHandler(dependencies: Dependencies = {}) {
  const getDb = dependencies.getDatabase ?? getDatabase;
  const now = dependencies.now ?? Date.now;
  return {
    GET: async (_request: Request, context: Context) => {
      try {
        const db = await getDb();
        const proposal = findProposal(db, (await context.params).id);
        const content = JSON.parse(proposal.items_json) as ProposalContent;
        const contract = db.native.prepare("SELECT id, rendered_text FROM contracts WHERE proposal_id = ? ORDER BY created_at DESC LIMIT 1").get(proposal.id) ?? null;
        const qr = content.pixPayload ? await QRCode.toDataURL(content.pixPayload, { errorCorrectionLevel: "M", margin: 4, width: 240 }) : null;
        return Response.json({ proposal: { ...proposal, items_json: undefined, content }, qr, contract }, { headers: noStore });
      } catch (error) { return failure(error); }
    },
    PATCH: async (request: Request, context: Context) => {
      try {
        const update = await parseJsonBody(request, z.object({ status: z.enum(["enviada", "aceita", "recusada"]) }).strict());
        const db = await getDb();
        const id = (await context.params).id;
        const timestamp = now();
        db.native.transaction(() => {
          const proposal = findProposal(db, id);
          if (proposal.status === update.status) return;
          if (["aceita", "recusada"].includes(proposal.status)) throw new ApiError(409, "proposal_final", "Esta versão já foi finalizada. Crie uma nova versão para alterar a proposta.");
          if (update.status === "aceita" && new Date(`${proposal.valid_until}T23:59:59`).getTime() < timestamp) throw new ApiError(409, "proposal_expired", "A validade terminou. Gere uma nova versão antes de registrar o aceite.");
          const lead = db.native.prepare("SELECT id, name, osm_ref, phone_e164, whatsapp_e164, status, renewal_date FROM leads WHERE id = ?").get(proposal.lead_id) as { id: string; name: string; osm_ref: string | null; phone_e164: string | null; whatsapp_e164: string | null; status: string; renewal_date: string | null };
          if (update.status === "enviada" && isLeadSuppressed(db, lead).blocked) throw new ApiError(409, "contact_suppressed", "Este lead está na lista Não contatar.");
          db.native.prepare("UPDATE proposals SET status = ? WHERE id = ?").run(update.status, id);
          if (update.status === "enviada" || update.status === "aceita") {
            const status = update.status === "aceita" ? "fechado" : "proposta";
            db.native.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE id = ?").run(status, timestamp, lead.id);
            if (status !== lead.status) db.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'status_alterado', ?, ?)").run(randomUUID(), lead.id, JSON.stringify({ from: lead.status, to: status }), timestamp);
            if (update.status === "aceita") {
              const date = new Date(timestamp); date.setFullYear(date.getFullYear() + 1);
              const renewal = lead.renewal_date ?? date.toISOString().slice(0, 10);
              db.native.prepare("UPDATE leads SET deal_value_cents = ?, mrr_cents = ?, closed_at = ?, renewal_date = ?, payment_status = 'em_dia' WHERE id = ?").run(proposal.total_setup_cents, proposal.monthly_cents, timestamp, renewal, lead.id);
              db.native.prepare("UPDATE tasks SET status = 'cancelada' WHERE lead_id = ? AND status = 'aberta' AND kind LIKE 'followup_%'").run(lead.id);
              db.native.prepare("UPDATE tasks SET status = 'cancelada' WHERE lead_id = ? AND status = 'aberta' AND kind = 'renewal'").run(lead.id);
              const due = new Date(`${renewal}T12:00:00`); due.setDate(due.getDate() - 7);
              db.native.prepare("INSERT INTO tasks (id, lead_id, kind, title, due_at, status, dedupe_key, created_at) VALUES (?, ?, 'renewal', 'Preparar renovação', ?, 'aberta', ?, ?)").run(randomUUID(), lead.id, due.getTime(), `proposal-renewal:${id}`, timestamp);
            }
          }
          db.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'proposta_status_alterado', ?, ?)").run(randomUUID(), proposal.lead_id, JSON.stringify({ proposalId: id, status: update.status }), timestamp);
        })();
        return Response.json({ updated: true }, { headers: noStore });
      } catch (error) { return failure(error); }
    },
  };
}

export function findProposal(db: AppDatabase, id: string): ProposalRecord {
  if (!z.uuid().safeParse(id).success) throw new ApiError(400, "invalid_proposal_id", "Identificador da proposta inválido.");
  const proposal = db.native.prepare("SELECT * FROM proposals WHERE id = ?").get(id) as ProposalRecord | undefined;
  if (!proposal) throw new ApiError(404, "proposal_not_found", "Proposta não encontrada.");
  return proposal;
}

