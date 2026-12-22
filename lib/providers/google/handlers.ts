import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { sessionFromCookie } from "@/lib/security/guards";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { googleKeyConfigured, googleSettingsSchema, readGoogleSettings, saveGoogleSettings } from "./settings";
import { googleUsage, issueGoogleConfirmation } from "./budget";
import { GooglePlacesProvider, googleQuerySchema, googleSearchSchema } from "./provider";

const headers = { "Cache-Control": "no-store" };
function failure(error: unknown) {
  return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : error instanceof z.ZodError ? errorResponse(400, "invalid_google_input", "Confira os campos e os links públicos dos termos e da política de privacidade.") : errorResponse(500, "google_internal_error", "Não foi possível concluir a solicitação do Google Places.");
}
type Dependencies = { getDatabase?: () => Promise<AppDatabase>; now?: () => number; secret?: Uint8Array; provider?: (db: AppDatabase) => GooglePlacesProvider };
export function createGoogleHandlers(dependencies: Dependencies = {}) {
  const getDb = dependencies.getDatabase ?? getDatabase;
  const now = dependencies.now ?? Date.now;
  return {
    settings: async () => {
      const db = await getDb(); return Response.json({ settings: readGoogleSettings(db).settings, keyConfigured: googleKeyConfigured(db), usage: googleUsage(db, now()) }, { headers });
    },
    updateSettings: async (request: Request) => {
      try {
        const input = await parseJsonBody(request, z.object({ settings: googleSettingsSchema, apiKey: z.string().max(200).optional(), clearKey: z.boolean().default(false) }).strict());
        const db = await getDb();
        const result = await saveGoogleSettings(input.settings, input.apiKey, input.clearKey, db, dependencies.secret);
        return Response.json({ ...result, usage: googleUsage(db, now()) }, { headers });
      } catch (error) { return failure(error); }
    },
    confirm: async (request: Request) => {
      try {
        const input = await parseJsonBody(request, z.object({ query: googleQuerySchema }).strict());
        const limit = consumeRateLimit("google-confirm", { limit: 30, windowMs: 60_000 });
        if (!limit.allowed) throw new ApiError(429, "google_confirmation_rate_limited", "Aguarde um minuto antes de preparar novas confirmações.");
        const db = await getDb();
        const result = issueGoogleConfirmation(db, input.query, sessionFromCookie(request.headers.get("cookie")) ?? "", now());
        return Response.json(result, { headers });
      } catch (error) { return failure(error); }
    },
    search: async (request: Request) => {
      try {
        const input = await parseJsonBody(request, googleSearchSchema);
        const db = await getDb();
        const provider = dependencies.provider?.(db) ?? new GooglePlacesProvider({ database: db, now });
        const items = await provider.searchBusinesses({ ...input, sessionId: sessionFromCookie(request.headers.get("cookie")) ?? "" }, request.signal);
        return Response.json({ source: "google", items, usage: googleUsage(db, now()) }, { headers });
      } catch (error) { return failure(error); }
    },
  };
}

