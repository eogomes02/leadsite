import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import type { BusinessProvider } from "../contracts";
import { safeFetch, type SafeFetchImplementation } from "@/lib/security/safe-fetch";
import { ApiError } from "@/lib/security/api";
import { readGoogleKey } from "./settings";
import { reserveGoogleRequest } from "./budget";
import { parseGooglePlaces, type GooglePlaceSummary } from "./parser";

export const GOOGLE_FIELD_MASK = "places.id,places.displayName,places.googleMapsUri,places.attributions";
export const GOOGLE_ENDPOINT = "https://places.googleapis.com/v1/places:searchText";
export const googleQuerySchema = z.string().trim().min(2).max(160).refine((value) => !/[\u0000-\u001f\u007f]/.test(value));
export const googleSearchSchema = z.object({ query: googleQuerySchema, confirmationToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
type Parameters = z.infer<typeof googleSearchSchema> & { sessionId: string };
type Options = { database?: AppDatabase; now?: () => number; secret?: Uint8Array; fetchImpl?: SafeFetchImplementation };

export class GooglePlacesProvider implements BusinessProvider<Parameters, GooglePlaceSummary> {
  readonly id = "google" as const;
  constructor(private readonly options: Options = {}) {}
  async searchBusinesses(parameters: Parameters, signal?: AbortSignal): Promise<GooglePlaceSummary[]> {
    const input = googleSearchSchema.parse({ query: parameters.query, confirmationToken: parameters.confirmationToken });
    const db = this.options.database ?? await getDatabase();
    const key = await readGoogleKey(db, this.options.secret);
    signal?.throwIfAborted();
    reserveGoogleRequest(db, input.query, parameters.sessionId, input.confirmationToken, (this.options.now ?? Date.now)());
    let response;
    try {
      response = await safeFetch(GOOGLE_ENDPOINT, {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": GOOGLE_FIELD_MASK, "User-Agent": "LeadSite/0.1.0" },
        body: JSON.stringify({ textQuery: input.query, languageCode: "pt-BR", pageSize: 20 }),
      }, { maxRedirects: 0, ...(signal ? { signal } : {}), ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}) });
    } catch {
      if (signal?.aborted) throw new ApiError(499,"google_search_cancelled","Consulta cancelada. Tentativas iniciadas continuam contabilizadas.");
      throw new ApiError(502, "google_network_error", "O Google não respondeu à tentativa. Ela continua contabilizada por segurança. Uma nova busca exige nova confirmação.");
    }
    let payload: unknown;
    try { payload = JSON.parse(Buffer.from(response.body).toString("utf8")) as unknown; } catch { payload = null; }
    const error = z.object({ error: z.object({ status: z.string() }) }).safeParse(payload);
    if (response.status === 429 || (error.success && error.data.error.status === "RESOURCE_EXHAUSTED")) throw new ApiError(429, "google_quota_exceeded", "A cota do Google foi excedida. Confira a cota e o faturamento no Google Cloud antes de confirmar outra busca.");
    if (response.status === 401 || response.status === 403) throw new ApiError(502, "google_access_denied", `O Google recusou o acesso (HTTP ${response.status}). ${response.status === 401 ? "Confira a autenticação e a chave configurada." : "Confira as permissões e restrições da chave, a API Places (New) e o faturamento no Google Cloud."} A tentativa foi contabilizada; não há retentativa automática.`);
    if (response.status < 200 || response.status >= 300) throw new ApiError(502, "google_request_failed", `O Google respondeu HTTP ${response.status}. A tentativa foi contabilizada; não há retentativa automática.`);
    try { return parseGooglePlaces(payload); }
    catch { throw new ApiError(502, "google_invalid_response", "O Google retornou um formato inesperado. A tentativa foi contabilizada."); }
  }
}

