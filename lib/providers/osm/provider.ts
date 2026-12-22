import { z } from "zod";
import { resilientOverpass } from "./resilient-overpass";
import type { AppDatabase } from "@/lib/db";
import type { GeoResult, LeadProvider, RawBusiness, SearchParameters } from "../contracts";
import { readGeocodeCache, readOverpassSnapshot, writeGeocodeCache, writeOverpassCache } from "./cache";
import { buildOverpassQuery } from "./categories";
import { enqueueNominatim } from "./nominatim-queue";
import { parseNominatimResponse } from "./nominatim-parser";
import { haversineDistance, parseOverpassResponse } from "./overpass-parser";
import { markSourceFailure, markSourceSuccess } from "./source-status";
import { SafeFetchError, normalizeSafeUrl, safeFetch, type SafeFetchImplementation, type SafeFetchResolver } from "@/lib/security/safe-fetch";
import { createSearchDeadline, waitForSearch } from "./search-deadline";
import type { SearchObserver } from "./search-progress";
import type { SourceObserver } from "./search-provenance";

const DEFAULT_NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const DEFAULT_OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const nominatimResponseSchema = z.array(z.unknown()).max(5);

export class OsmProviderError extends Error {
  constructor(readonly code: "contact_required" | "source_unavailable" | "invalid_source_response", message: string) {
    super(message);
    this.name = "OsmProviderError";
  }
}

export type OsmProviderOptions = {
  database?: AppDatabase;
  contactEmail?: string;
  endpoints?: string[];
  fetchImpl?: SafeFetchImplementation;
  resolveImpl?: SafeFetchResolver;
  now?: () => number;
  onProgress?: SearchObserver;
  onSource?: SourceObserver;
};

const unavailableMessage = "As fontes públicas do OpenStreetMap não responderam. Tente novamente mais tarde.";
const userAgentVersion = "0.1.0";

export class OsmProvider implements LeadProvider {
  readonly id = "osm" as const;
  private readonly now: () => number;

  constructor(private readonly options: OsmProviderOptions = {}) {
    this.now = options.now ?? Date.now;
  }

  async geocode(query: string, contactEmail: string, signal?: AbortSignal): Promise<GeoResult[]> {
    const normalizedQuery = query.trim();
    if (normalizedQuery.length < 2 || normalizedQuery.length > 160) throw new OsmProviderError("invalid_source_response", "Informe uma localização entre 2 e 160 caracteres.");
    if (!z.email().safeParse(contactEmail.trim()).success) {
      throw new OsmProviderError("contact_required", "Preencha um e-mail de contato em Ajustes antes de buscar por texto.");
    }

    const cached = await readGeocodeCache(normalizedQuery, this.options.database);
    if (cached) return cached;
    return enqueueNominatim(async () => {
      const queuedCache = await readGeocodeCache(normalizedQuery, this.options.database);
      if (queuedCache) return queuedCache;
      const endpoint = nominatimEndpoint();
      const url = new URL(endpoint);
      url.searchParams.set("format", "jsonv2");
      url.searchParams.set("addressdetails", "1");
      url.searchParams.set("limit", "5");
      url.searchParams.set("accept-language", "pt-BR");
      url.searchParams.set("q", normalizedQuery);
      const started = this.now();
      try {
        const response = await safeFetch(url, {
          headers: { Accept: "application/json", "User-Agent": this.userAgent(contactEmail.trim()) },
          ...(signal ? { signal } : {}),
        }, this.fetchOptions());
        const latency = this.now() - started;
        if (response.status < 200 || response.status >= 300) {
          const slow = response.status === 429 || response.status === 406 || response.status === 503 || response.status === 504;
          markSourceFailure("nominatim", `HTTP ${response.status}`, endpoint, latency, slow, this.now());
          throw new OsmProviderError("source_unavailable", unavailableMessage);
        }
        const results = parseNominatimResponse(parseJson(response.body, nominatimResponseSchema));
        await writeGeocodeCache(normalizedQuery, results, this.options.database);
        markSourceSuccess("nominatim", latency, endpoint, false, this.now());
        return results;
      } catch (error) {
        if (error instanceof OsmProviderError) {
          if (error.code === "invalid_source_response") {
            markSourceFailure("nominatim", error.message, endpoint, this.now() - started, false, this.now());
            throw new OsmProviderError("source_unavailable", unavailableMessage);
          }
          throw error;
        }
        if (signal?.aborted) throw signal.reason;
        const slow = error instanceof SafeFetchError && error.code === "timeout";
        markSourceFailure("nominatim", safeErrorDetail(error), endpoint, this.now() - started, slow, this.now());
        throw new OsmProviderError("source_unavailable", unavailableMessage);
      }
    }, signal);
  }

  async searchBusinesses(parameters: SearchParameters, signal?: AbortSignal): Promise<RawBusiness[]> {
    const budget = createSearchDeadline(signal);
    try { return await waitForSearch(this.searchWithinDeadline(parameters, budget.signal, budget.deadlineAt), budget.signal); }
    finally { budget.dispose(); }
  }

  private async searchWithinDeadline(parameters: SearchParameters, signal: AbortSignal, deadlineAt: number): Promise<RawBusiness[]> {
    signal.throwIfAborted();
    validateSearchParameters(parameters);
    if (!parameters.refresh) {
      const cached = await readOverpassSnapshot(parameters, this.options.database);
      signal.throwIfAborted();
      if (cached && cached.savedAt + 7 * 24 * 60 * 60 * 1000 > this.now()) {
        this.options.onSource?.({ kind: "overpass-cache", savedAt: cached.savedAt });
        return rankAndLimit(cached.businesses, parameters);
      }
    }

    const query = buildOverpassQuery(parameters);
    const endpoints = this.options.endpoints ?? configuredOverpassEndpoints();
    const contactEmail = await this.getContactEmail();
    const result = await resilientOverpass(endpoints, query, contactEmail, {
      ...this.fetchOptions(),
      ...(this.options.database ? { database: this.options.database } : {}),
      ...(signal ? { signal } : {}),
      now: this.now,
      deadlineAt,
      ...(this.options.onProgress ? { onProgress: this.options.onProgress } : {}),
    });
    if (result.payload) {
      this.options.onSource?.({ kind: "overpass-online", endpoint: result.endpoint });
      const businesses = parseOverpassResponse(result.payload, parameters, parameters.categories);
      signal.throwIfAborted();
      await writeOverpassCache(parameters, businesses, this.options.database);
      markSourceSuccess("overpass", result.latencyMs, result.endpoint, result.endpoint !== endpoints[0], this.now());
      return rankAndLimit(businesses, parameters);
    }
    markSourceFailure("overpass", result.detail ?? unavailableMessage, result.endpoint, result.latencyMs, /aguarde|identificação|tempo/.test(result.detail ?? ""), this.now());
    throw new OsmProviderError("source_unavailable", result.detail ?? unavailableMessage);
  }

  private async getContactEmail(): Promise<string> {
    let configured = this.options.contactEmail;
    if (configured === undefined) {
      const { getAppSettings } = await import("@/lib/db/settings-store");
      configured = (await getAppSettings(this.options.database)).settings.nominatimContact;
    }
    const contactEmail = configured.trim();
    if (!z.email().safeParse(contactEmail).success) {
      throw new OsmProviderError("contact_required", "Preencha um e-mail de contato em Ajustes antes de buscar negócios.");
    }
    return contactEmail;
  }

  private userAgent(contactEmail: string): string {
    return `LeadSite/${userAgentVersion} (${contactEmail})`;
  }

  private fetchOptions() {
    return {
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
      ...(this.options.resolveImpl ? { resolveImpl: this.options.resolveImpl } : {}),
    };
  }
}

export function nominatimEndpoint(): string {
  const configured = process.env.LEADSITE_NOMINATIM_URL?.trim() || DEFAULT_NOMINATIM_URL;
  const url = normalizeSafeUrl(configured);
  if (url.protocol !== "https:" || (url.port !== "" && url.port !== "443") || url.search || url.hash) throw new OsmProviderError("invalid_source_response", "A URL do Nominatim em .env precisa usar HTTPS e não pode conter parâmetros.");
  return url.href;
}

export function configuredOverpassEndpoints(): string[] {
  const configured = process.env.LEADSITE_OVERPASS_ENDPOINTS?.split(",").map((endpoint) => endpoint.trim()).filter(Boolean);
  const endpoints = configured?.length ? configured : DEFAULT_OVERPASS_ENDPOINTS;
  const valid = endpoints.slice(0, 6).map((endpoint) => {
    const url = normalizeSafeUrl(endpoint);
    if (url.protocol !== "https:" || (url.port !== "" && url.port !== "443") || url.search || url.hash) throw new OsmProviderError("invalid_source_response", "Os endpoints Overpass em .env precisam usar HTTPS sem parâmetros.");
    return url.href;
  });
  return [...new Set(valid)];
}

function parseJson<T>(body: Uint8Array, schema: z.ZodType<T>): T {
  let value: unknown;
  try { value = JSON.parse(Buffer.from(body).toString("utf8")) as unknown; } catch {
    throw new OsmProviderError("invalid_source_response", "A fonte retornou uma resposta inválida.");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new OsmProviderError("invalid_source_response", "A fonte retornou dados em formato inesperado.");
  return parsed.data;
}

function rankAndLimit(businesses: RawBusiness[], parameters: SearchParameters): RawBusiness[] {
  return businesses
    .map((business) => ({ ...business, distanceM: haversineDistance(parameters.lat, parameters.lon, business.latitude, business.longitude) }))
    .filter((business) => business.distanceM <= parameters.radiusM)
    .sort((left, right) => left.distanceM - right.distanceM || left.osmRef.localeCompare(right.osmRef))
    .slice(0, parameters.limit);
}

function validateSearchParameters(parameters: SearchParameters): void {
  if (!Number.isFinite(parameters.lat) || parameters.lat < -90 || parameters.lat > 90
    || !Number.isFinite(parameters.lon) || parameters.lon < -180 || parameters.lon > 180
    || !Number.isInteger(parameters.radiusM) || parameters.radiusM < 100 || parameters.radiusM > 10_000
    || !Number.isInteger(parameters.limit) || parameters.limit < 1 || parameters.limit > 300
    || parameters.categories.length < 1 || parameters.categories.length > 11) {
    throw new OsmProviderError("invalid_source_response", "Parâmetros de busca inválidos.");
  }
}

function safeErrorDetail(error: unknown): string {
  if (error instanceof SafeFetchError) {
    if (error.code === "timeout") return "A consulta excedeu o tempo limite.";
    if (error.code === "unsafe_url" || error.code === "unsafe_address") return "O endpoint configurado foi bloqueado pela proteção de rede.";
    return "Não foi possível conectar ao endpoint.";
  }
  return error instanceof OsmProviderError ? error.message : "A fonte não respondeu com dados válidos.";
}

