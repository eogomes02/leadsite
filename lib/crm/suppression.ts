import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";

export type SuppressionType = "telefone" | "nome" | "osm_ref";
const idSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const addSchema = z.union([
  z.object({ leadId: idSchema, reason: z.string().trim().max(500).default("") }).strict(),
  z.object({ type: z.enum(["telefone", "nome", "osm_ref"]), value: z.string().trim().min(1).max(500), reason: z.string().trim().max(500).default("") }).strict(),
]);
type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string };
type RouteContext = { params: Promise<{ id: string }> };

export function normalizeSuppressionValue(type: SuppressionType, value: string): string {
  if (type === "telefone") return value.replace(/\D/g, "");
  if (type === "osm_ref") return value.trim().toLowerCase();
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase().replace(/\s+/g, " ");
}

export function isLeadSuppressed(database: AppDatabase, lead: {
  osm_ref?: string | null; name?: string | null; phone_e164?: string | null; whatsapp_e164?: string | null;
}) {
  const entries = database.native.prepare("SELECT type, value_normalized, reason FROM suppression").all() as {
    type: SuppressionType; value_normalized: string; reason: string;
  }[];
  const values: Partial<Record<SuppressionType, Set<string>>> = {
    osm_ref: new Set(lead.osm_ref ? [normalizeSuppressionValue("osm_ref", lead.osm_ref)] : []),
    nome: new Set(lead.name ? [normalizeSuppressionValue("nome", lead.name)] : []),
    telefone: new Set([lead.phone_e164, lead.whatsapp_e164].filter((value): value is string => Boolean(value)).map((value) => normalizeSuppressionValue("telefone", value))),
  };
  const found = entries.find((entry) => values[entry.type]?.has(entry.value_normalized));
  return { blocked: Boolean(found), reason: found?.reason || (found ? "Solicitação de não contato" : null), matchType: found?.type ?? null };
}

export function insertSuppression(database: AppDatabase, type: SuppressionType, value: string, reason: string, timestamp: number, createId: () => string) {
  const normalized = normalizeSuppressionValue(type, value);
  if (type === "telefone" && !/^\d{8,15}$/.test(normalized)) throw new ApiError(400, "invalid_suppression_value", "Informe um telefone válido com 8 a 15 dígitos.");
  if (type === "nome" && normalized.length < 2) throw new ApiError(400, "invalid_suppression_value", "Informe um nome com pelo menos 2 caracteres.");
  if (type === "osm_ref" && !/^(?:node|way|relation)\/\d{1,20}$/.test(normalized)) throw new ApiError(400, "invalid_suppression_value", "A referência OSM é inválida.");
  database.native.prepare("INSERT OR IGNORE INTO suppression (id, type, value_normalized, reason, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(createId(), type, normalized, reason, timestamp);
  return database.native.prepare("SELECT id, type, value_normalized, reason, created_at FROM suppression WHERE type = ? AND value_normalized = ?")
    .get(type, normalized) as SuppressionRow;
}

export function createSuppressionHandlers(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  return {
    GET: async (): Promise<Response> => {
      try {
        const database = await getDatabase();
        const rows = database.native.prepare("SELECT id, type, value_normalized, reason, created_at FROM suppression ORDER BY created_at DESC, id ASC")
          .all() as SuppressionRow[];
        return Response.json({ items: rows.map(toItem) }, { headers: noStore() });
      } catch { return errorResponse(500, "internal_error", "Não foi possível carregar a lista Não contatar."); }
    },
    POST: async (request: Request): Promise<Response> => {
      try {
        const input = await parseJsonBody(request, addSchema);
        const database = await getDatabase();
        const timestamp = now();
        const entries = database.native.transaction(() => {
          if ("leadId" in input) {
            const lead = database.native.prepare("SELECT id, osm_ref, name, phone_e164, whatsapp_e164 FROM leads WHERE id = ?")
              .get(input.leadId) as { id: string; osm_ref: string | null; name: string; phone_e164: string | null; whatsapp_e164: string | null } | undefined;
            if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
            const candidates: [SuppressionType, string | null][] = [
              ["osm_ref", lead.osm_ref], ["telefone", lead.phone_e164], ["telefone", lead.whatsapp_e164], ["nome", lead.name],
            ];
            const records = candidates.filter((candidate): candidate is [SuppressionType, string] => Boolean(candidate[1]))
              .map(([type, value]) => insertSuppression(database, type, value, input.reason, timestamp, createId));
            database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, 'contato_bloqueado', ?, ?)")
              .run(createId(), input.leadId, JSON.stringify({ reason: input.reason, entries: records.length }), timestamp);
            return records;
          }
          return [insertSuppression(database, input.type, input.value, input.reason, timestamp, createId)];
        })();
        return Response.json({ items: entries.map(toItem), count: entries.length }, { status: 201, headers: noStore() });
      } catch (error) {
        return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
          : errorResponse(500, "internal_error", "Não foi possível registrar o bloqueio de contato.");
      }
    },
    DELETE: async (_request: Request, context: RouteContext): Promise<Response> => {
      try {
        const id = idSchema.safeParse((await context.params).id);
        if (!id.success) throw new ApiError(400, "invalid_suppression_id", "O identificador da supressão é inválido.");
        const database = await getDatabase();
        const result = database.native.prepare("DELETE FROM suppression WHERE id = ?").run(id.data);
        if (!result.changes) throw new ApiError(404, "suppression_not_found", "Registro Não contatar não encontrado.");
        return Response.json({ deleted: true }, { headers: noStore() });
      } catch (error) {
        return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
          : errorResponse(500, "internal_error", "Não foi possível remover o bloqueio de contato.");
      }
    },
  };
}

type SuppressionRow = { id: string; type: SuppressionType; value_normalized: string; reason: string; created_at: number };
function toItem(row: SuppressionRow) { return { id: row.id, type: row.type, value: row.value_normalized, reason: row.reason, createdAt: row.created_at }; }
function noStore() { return { "Cache-Control": "no-store" }; }

