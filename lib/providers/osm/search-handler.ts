import { probablePublicBody } from "@/lib/scoring/public-body";
import { z } from "zod";
import { ApiError, errorResponse, parseJsonBody } from "@/lib/security/api";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import { categoryIds, type LeadProvider, type SearchParameters } from "../contracts";
import { readPresenceReviews, scoreBusiness, readSavedLeadScores, readOsmAnalyses, analysisMatches } from "@/lib/crm/osm-presence";
import { queryCatalog } from "@/lib/osm-local/query";
import { possibleDuplicates } from "@/lib/scoring/duplicates";
import { orderProbablesFirst } from "@/lib/scoring/probable";
import { regionSchema } from "@/lib/osm-local/model";
import { OsmProvider, OsmProviderError } from "./provider";
import { readOverpassSnapshot } from "./cache";
import { haversineDistance } from "./overpass-parser";
import { searchOperation } from "./search-operation";
import type { SearchObserver } from "./search-progress";
import type { SourceObserver, SearchSummary } from "./search-provenance";
import type { SearchAudit } from "./search-log";

const searchRequestSchema = z.object({
  provider: z.enum(["overpass", "osm-local"]).default("overpass"),
  region: regionSchema.default("sudeste"),
  locationText: z.string().trim().min(2).max(160).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lon: z.number().finite().min(-180).max(180).optional(),
  radiusM: z.number().int().min(100).max(10_000).default(3000),
  categories: z.array(z.enum(categoryIds)).min(1).max(categoryIds.length).default([...categoryIds]).transform((values) => [...new Set(values)]),
  limit: z.number().int().min(1).max(300).default(150),
  refresh: z.boolean().default(false),
  cacheOnly: z.boolean().default(false),
}).strict().refine((input) => (input.lat === undefined) === (input.lon === undefined), "Informe latitude e longitude juntas.")
  .refine((input) => input.locationText !== undefined || input.lat !== undefined, "Informe um local ou coordenadas.");

type SearchRequest = z.infer<typeof searchRequestSchema>;
type SearchHandlerDependencies = {
  createProvider?: (onProgress: SearchObserver, onSource: SourceObserver) => LeadProvider;
  logSearch?: (event: SearchAudit) => Promise<void> | void;
  getNominatimContact?: () => Promise<string>;
  consumeLimit?: () => { allowed: boolean; retryAfterMs: number };
  readCache?: typeof readOverpassSnapshot;
  readPresence?: typeof readPresenceReviews;
  readAnalyses?: typeof readOsmAnalyses;
  readSavedScores?: typeof readSavedLeadScores;
  queryLocal?: typeof queryCatalog;
  observeProbables?: (items: import("../contracts").RawBusiness[], signal: AbortSignal) => Promise<void>;
};

export function createSearchHandler(dependencies: SearchHandlerDependencies = {}) {
  const createProvider = dependencies.createProvider ?? ((onProgress, onSource) => new OsmProvider({ onProgress, onSource }));
  const getNominatimContact = dependencies.getNominatimContact ?? defaultContact;
  const consumeLimit = dependencies.consumeLimit ?? (() => consumeRateLimit("osm-search", { limit: 10, windowMs: 60_000 }));
  const readCache = dependencies.readCache ?? readOverpassSnapshot;

  return searchOperation(async (request, signal, progress, trace) => {
    let fallbackParameters: SearchParameters | undefined;
    let snapshot: Awaited<ReturnType<typeof readCache>> = null;
    try {
      const input = await parseJsonBody(request, searchRequestSchema);
      signal.throwIfAborted();
      trace.requestedProvider = input.provider; trace.region = input.region;
      const limit = consumeLimit();
      if (!limit.allowed) return errorResponse(429, "rate_limited", `Aguarde ${Math.max(1, Math.ceil(limit.retryAfterMs / 1000))} segundos antes de buscar novamente.`);
      const provider = createProvider(progress, (source) => { trace.source = source; });
      const coordinates = getCoordinates(input);
      if (!coordinates) {
        trace.stage = "geocoding";
        const contact = await getNominatimContact();
        signal.throwIfAborted();
        if (!z.email().safeParse(contact.trim()).success) {
          return errorResponse(409, "nominatim_contact_required", "Preencha um e-mail de contato em Ajustes antes de buscar por texto.");
        }
        progress({ phase: "geocoding", current: 0, total: 0, elapsedMs: 0, endpoints: [] });
        const locations = await provider.geocode(input.locationText!, contact, signal);
        return Response.json({ step: "select_location", locations }, { headers: { "Cache-Control": "no-store" } });
      }

      const parameters: SearchParameters = {
        ...coordinates,
        radiusM: input.radiusM,
        categories: input.categories,
        limit: input.limit,
        refresh: input.refresh,
      };
      fallbackParameters = parameters;
      trace.stage = "businesses"; trace.area = { lat: parameters.lat, lon: parameters.lon, radiusM: parameters.radiusM, categories: parameters.categories, limit: parameters.limit };
      trace.source = input.provider === "osm-local" ? { kind: "osm-local", region: input.region } : { kind: "overpass-online" };
      snapshot = input.provider === "osm-local" ? null : await readCache(parameters);
      signal.throwIfAborted();
      progress({ phase: "preparing", current: 0, total: 0, elapsedMs: 0, endpoints: [], cache: snapshot ? { savedAt: snapshot.savedAt } : null });
      const cached = input.cacheOnly ? snapshot : null;
      if (input.cacheOnly && !cached) throw new ApiError(404, "cache_not_found", "Não há resultado salvo para esta área e estes filtros.");
      const local = input.provider === "osm-local" ? await (dependencies.queryLocal ?? queryCatalog)(input.region, parameters, { signal }) : null;
      if (local) trace.source = { kind: "osm-local", region: local.catalog.region, catalogBuildId: local.catalog.buildId, catalogTimestamp: local.catalog.source.timestamp };
      else if (cached) trace.source = { kind: "overpass-cache", savedAt: cached.savedAt };
      const businesses = local ? local.items : cached ? cached.businesses.map((item) => ({ ...item, distanceM: haversineDistance(parameters.lat, parameters.lon, item.latitude, item.longitude) })).filter((item) => item.distanceM <= parameters.radiusM).sort((a, b) => a.distanceM - b.distanceM).slice(0, parameters.limit) : await provider.searchBusinesses(parameters, signal);
      signal.throwIfAborted();
      const presence = await (dependencies.readPresence ?? readPresenceReviews)(businesses.map((b) => b.osmRef));
      const analyses = await (dependencies.readAnalyses ?? readOsmAnalyses)(businesses.map(b=>b.osmRef));
      const savedScores = await (dependencies.readSavedScores ?? readSavedLeadScores)(businesses.map(b => b.osmRef));
      const items = businesses.map((business) => ({
        ...business,
        ...(probablePublicBody(business.name,{}) ? {probablePublicBody:true}:{}),
        websiteConfirmedAt: presence[business.osmRef]?.state === "own_site" ? presence[business.osmRef]!.reviewedAt : null,
        presenceReview: presence[business.osmRef] ?? null,
        ...scoreBusiness({...business,website:business.website ?? savedScores[business.osmRef]?.knownWebsite ?? null}, presence[business.osmRef], analysisMatches(presence[business.osmRef]?.state === "own_site" ? presence[business.osmRef]?.url ?? business.website : business.website,analyses[business.osmRef])),
        ...savedScores[business.osmRef]?.score,
        crmWebsite: savedScores[business.osmRef]?.website ?? null,
        crmHasSocials: savedScores[business.osmRef]?.hasSocials ?? false,
        knownWebsite: savedScores[business.osmRef]?.knownWebsite ?? null,
      })).sort((left, right) => right.opportunity - left.opportunity
        || left.distanceM - right.distanceM
        || left.osmRef.localeCompare(right.osmRef));
      const duplicates = possibleDuplicates(items);
      for (const item of items) Object.assign(item, { possibleDuplicates: duplicates[item.osmRef] ?? [] });
      signal.throwIfAborted();
      if (dependencies.observeProbables) await dependencies.observeProbables(items,signal);
      items.splice(0,items.length,...orderProbablesFirst(items));
      const summary: SearchSummary = { returned: items.length, totalMatches: local?.totalMatches ?? null, limit: parameters.limit, limited: local ? local.totalMatches > items.length : items.length >= parameters.limit };
      return Response.json({ provenance: trace.source, summary, step: "results", center: coordinates, locationText: input.locationText ?? null, items, savedAt: cached?.savedAt ?? trace.source.savedAt ?? null, ...(local ? { catalog: local.catalog } : {}) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
      if (error instanceof OsmProviderError) {
        if (error.code === "contact_required") return errorResponse(409, "nominatim_contact_required", error.message);
        if (error.code === "invalid_source_response") return errorResponse(502, "invalid_source_response", "A fonte ou configuração retornou um formato inválido.");
        const cached = fallbackParameters ? snapshot : null;
        return Response.json({ error: { code: "sources_unavailable", message: error.message }, cache: cached ? { savedAt: cached.savedAt } : null }, { status: 503, headers: { "Cache-Control": "no-store" } });
      }
      throw error;
    }
  }, dependencies.logSearch);
}

async function defaultContact(): Promise<string> {
  const { getAppSettings } = await import("@/lib/db/settings-store");
  return (await getAppSettings()).settings.nominatimContact;
}

function getCoordinates(input: SearchRequest): { lat: number; lon: number } | null {
  if (input.lat !== undefined && input.lon !== undefined) return { lat: input.lat, lon: input.lon };
  const match = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(input.locationText ?? "");
  if (!match?.[1] || !match[2]) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) throw new ApiError(400, "invalid_coordinates", "Latitude ou longitude fora do intervalo permitido.");
  return { lat, lon };
}

