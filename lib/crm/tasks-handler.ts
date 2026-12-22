import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { isLeadSuppressed } from "./suppression";

const idSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const querySchema = z.object({
  range: z.enum(["today", "upcoming", "all"]).default("today"),
  status: z.enum(["aberta", "concluida", "cancelada", "todas"]).default("aberta"),
  limit: z.coerce.number().int().min(1).max(500).default(200),
}).strict();
const createSchema = z.object({
  leadId: idSchema,
  title: z.string().trim().min(1).max(200),
  dueAt: z.number().int().min(0).max(4_102_444_800_000),
}).strict();
const updateSchema = z.object({ status: z.enum(["aberta", "concluida", "cancelada"]) }).strict();

type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string };
type TaskContext = { params: Promise<{ id: string }> };

export function createTaskHandlers(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;

  return {
    GET: async (request: Request): Promise<Response> => {
      try {
        const url = new URL(request.url);
        const parsed = querySchema.safeParse(Object.fromEntries(url.searchParams.entries()));
        if (!parsed.success) throw new ApiError(400, "invalid_task_query", "Confira o período e o estado das tarefas.");
        const database = await getDatabase();
        const conditions: string[] = [];
        const values: (string | number)[] = [];
        if (parsed.data.status !== "todas") { conditions.push("t.status = ?"); values.push(parsed.data.status); }
        if (parsed.data.range === "today") {
          const endOfToday = new Date(now());
          endOfToday.setHours(23, 59, 59, 999);
          conditions.push("(t.due_at <= ? OR (t.kind = 'renewal' AND t.due_at <= ?))");
          values.push(endOfToday.getTime(), now() + 30 * 86_400_000);
        } else if (parsed.data.range === "upcoming") {
          conditions.push("t.due_at <= ?"); values.push(now() + 30 * 86_400_000);
        }
        const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
        const rows = database.native.prepare(
          `SELECT t.id, t.lead_id, t.kind, t.title, t.due_at, t.status, t.created_at, l.name, l.osm_ref, l.phone_e164, l.whatsapp_e164, l.email, l.notes, l.city, l.suburb FROM tasks t JOIN leads l ON l.id = t.lead_id ${where} ORDER BY t.due_at ASC, t.id ASC LIMIT ?`,
        ).all(...values, parsed.data.limit) as TaskRow[];
        return Response.json({ items: rows.map((row) => toTask(row, isLeadSuppressed(database, row))) }, { headers: noStore() });
      } catch (error) {
        return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
          : errorResponse(500, "internal_error", "Não foi possível carregar as tarefas.");
      }
    },

    POST: async (request: Request): Promise<Response> => {
      try {
        const input = await parseJsonBody(request, createSchema);
        const database = await getDatabase();
        const lead = database.native.prepare("SELECT id FROM leads WHERE id = ?").get(input.leadId);
        if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
        const id = createId();
        const timestamp = now();
        database.native.transaction(() => {
          database.native.prepare("INSERT INTO tasks (id, lead_id, kind, title, due_at, status, dedupe_key, created_at) VALUES (?, ?, 'manual', ?, ?, 'aberta', ?, ?)")
            .run(id, input.leadId, input.title, input.dueAt, `manual:${id}`, timestamp);
          database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'tarefa_criada', ?, ?)")
            .run(createId(), input.leadId, JSON.stringify({ taskId: id, kind: "manual", title: input.title, dueAt: input.dueAt }), timestamp);
        })();
        return Response.json({ task: { id, leadId: input.leadId, kind: "manual", title: input.title, dueAt: input.dueAt, status: "aberta" } }, { status: 201, headers: noStore() });
      } catch (error) {
        return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
          : errorResponse(500, "internal_error", "Não foi possível criar a tarefa.");
      }
    },

    PATCH: async (request: Request, context: TaskContext): Promise<Response> => {
      try {
        const id = idSchema.safeParse((await context.params).id);
        if (!id.success) throw new ApiError(400, "invalid_task_id", "O identificador da tarefa é inválido.");
        const input = await parseJsonBody(request, updateSchema);
        const database = await getDatabase();
        const current = database.native.prepare("SELECT id, lead_id, status FROM tasks WHERE id = ?").get(id.data) as { id: string; lead_id: string; status: string } | undefined;
        if (!current) throw new ApiError(404, "task_not_found", "Tarefa não encontrada.");
        if (current.status !== input.status) {
          const timestamp = now();
          const event = input.status === "concluida" ? "tarefa_concluida" : input.status === "cancelada" ? "tarefa_cancelada" : "tarefa_reaberta";
          database.native.transaction(() => {
            database.native.prepare("UPDATE tasks SET status = ? WHERE id = ?").run(input.status, id.data);
            database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)")
              .run(createId(), current.lead_id, event, JSON.stringify({ taskId: id.data }), timestamp);
          })();
        }
        return Response.json({ task: { id: id.data, status: input.status } }, { headers: noStore() });
      } catch (error) {
        return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
          : errorResponse(500, "internal_error", "Não foi possível atualizar a tarefa.");
      }
    },
  };
}

type TaskRow = {
  id: string; lead_id: string; kind: string; title: string; due_at: number; status: string; created_at: number;
  name: string; osm_ref: string | null; phone_e164: string | null; whatsapp_e164: string | null; email: string | null;
  notes: string; city: string | null; suburb: string | null;
};

function toTask(row: TaskRow, suppressed: { blocked: boolean; reason: string | null }) {
  return {
    id: row.id, leadId: row.lead_id, kind: row.kind, title: row.title, dueAt: row.due_at,
    status: row.status, createdAt: row.created_at, lead: {
      id: row.lead_id, name: row.name, osmRef: row.osm_ref, phone: row.phone_e164, whatsapp: row.whatsapp_e164,
      email: row.email, notes: row.notes, city: row.city, suburb: row.suburb,
    }, contactAllowed: !suppressed.blocked, suppressionReason: suppressed.reason,
  };
}

function noStore() { return { "Cache-Control": "no-store" }; }

