import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { isLeadSuppressed } from "./suppression";

const idSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const eventSchema = z.object({ kind: z.literal("mensagem_preparada"), channel: z.enum(["whatsapp", "email"]), template: z.enum(["abordagem", "followup_d2", "followup_d5"]) }).strict();
type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string };

export function createLeadEventHandler(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  return async (request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> => {
    try {
      const id = idSchema.safeParse((await context.params).id);
      if (!id.success) throw new ApiError(400, "invalid_lead_id", "O identificador do lead é inválido.");
      const input = await parseJsonBody(request, eventSchema);
      const database = await getDatabase();
      const lead = database.native.prepare("SELECT id, name, osm_ref, phone_e164, whatsapp_e164 FROM leads WHERE id = ?").get(id.data) as {
        id: string; name: string; osm_ref: string | null; phone_e164: string | null; whatsapp_e164: string | null;
      } | undefined;
      if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
      if (isLeadSuppressed(database, lead).blocked) throw new ApiError(409, "contact_suppressed", "Este lead está na lista Não contatar.");
      database.native.prepare("INSERT INTO lead_events (id, lead_id, kind, payload_json, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(createId(), id.data, input.kind, JSON.stringify({ channel: input.channel, template: input.template }), now());
      return Response.json({ recorded: true }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
        : errorResponse(500, "internal_error", "Não foi possível registrar a atividade.");
    }
  };
}

