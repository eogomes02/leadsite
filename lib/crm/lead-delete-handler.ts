import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase as getDefaultDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { insertSuppression } from "./suppression";

const idSchema = z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/);
const inputSchema = z.object({ retainSuppression: z.boolean().default(false) }).strict();
type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; createId?: () => string };

export function createLeadDeleteHandler(dependencies: Dependencies = {}) {
  const getDatabase = dependencies.getDatabase ?? getDefaultDatabase;
  const now = dependencies.now ?? Date.now;
  const createId = dependencies.createId ?? randomUUID;
  return async (request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> => {
    try {
      const id = idSchema.safeParse((await context.params).id);
      if (!id.success) throw new ApiError(400, "invalid_lead_id", "O identificador do lead é inválido.");
      const input = await parseJsonBody(request, inputSchema);
      const database = await getDatabase();
      const lead = database.native.prepare("SELECT id, osm_ref, name, phone_e164, whatsapp_e164 FROM leads WHERE id = ?")
        .get(id.data) as { id: string; osm_ref: string | null; name: string; phone_e164: string | null; whatsapp_e164: string | null } | undefined;
      if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
      database.native.transaction(() => {
        if (input.retainSuppression) {
          const timestamp = now();
          const values: ["osm_ref" | "nome" | "telefone", string | null][] = [
            ["osm_ref", lead.osm_ref], ["nome", lead.name], ["telefone", lead.phone_e164], ["telefone", lead.whatsapp_e164],
          ];
          for (const [type, value] of values) if (value) insertSuppression(database, type, value, "Lead excluído definitivamente", timestamp, createId);
        }
        database.native.prepare("DELETE FROM presence_review_events WHERE subject_ref=?").run(lead.osm_ref ?? `lead:${id.data}`);
        database.native.prepare("DELETE FROM presence_reviews WHERE subject_ref=?").run(lead.osm_ref ?? `lead:${id.data}`);
        database.native.prepare("DELETE FROM osm_site_analyses WHERE osm_ref=?").run(lead.osm_ref);
        database.native.prepare("DELETE FROM probable_verifications WHERE osm_ref=?").run(lead.osm_ref);
        database.native.prepare("DELETE FROM osm_presence WHERE osm_ref = ?").run(lead.osm_ref);
        database.native.prepare("DELETE FROM leads WHERE id = ?").run(id.data);
      })();
      return Response.json({ deleted: true, suppressionRetained: input.retainSuppression }, { headers: noStore() });
    } catch (error) {
      return error instanceof ApiError ? errorResponse(error.status, error.code, error.message)
        : error instanceof z.ZodError ? errorResponse(400, "invalid_delete_request", "Confira a opção de retenção da supressão.")
        : errorResponse(500, "internal_error", "Não foi possível excluir o lead.");
    }
  };
}

function noStore() { return { "Cache-Control": "no-store" }; }

