import { describe, expect, it, vi } from "vitest";
import type { GeoResult, LeadProvider, RawBusiness } from "../../lib/providers/contracts";
import { createSearchHandler } from "../../lib/providers/osm/search-handler";
import { OsmProviderError } from "../../lib/providers/osm/provider";

const location: GeoResult = { id: "relation/123", label: "Copacabana, Rio de Janeiro", latitude: -22.97, longitude: -43.18, city: "Rio de Janeiro", state: "RJ" };
const business: RawBusiness = { source: "osm", osmRef: "node/1", name: "Restaurante local", category: "restaurante", latitude: -22.97, longitude: -43.18, distanceM: 0, street: null, houseNumber: null, suburb: null, city: null, postcode: null, phone: null, whatsapp: null, email: null, website: null, facebook: null, instagram: null, openingHours: null };

function jsonRequest(body: unknown) {
  return new Request("http://127.0.0.1:3210/api/search", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

function makeProvider(): LeadProvider {
  return {
    id: "osm",
    geocode: vi.fn(async () => [location]),
    searchBusinesses: vi.fn(async () => [business]),
  };
}

describe("POST /api/search handler", () => {
  it("uses Nominatim for local text, then the regional catalog and manual presence without Overpass", async () => {
    const provider = makeProvider();
    const queryLocal = vi.fn(async () => ({ items: [business], totalMatches: 1, catalog: { region: "norte", buildId: "00000000-0000-4000-8000-000000000001", source: { timestamp: 1793481786 } } })) as unknown as typeof import("../../lib/osm-local/query").queryCatalog;
    const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), createProvider: () => provider, queryLocal, readCache: async () => { throw new Error("No Overpass cache for local queries"); }, readPresence: async () => ({ "node/1": { state: "own_site", reviewedAt: 123, url: null, origin: "legacy" } }), getNominatimContact: async () => "contact@example.test", consumeLimit: () => ({ allowed: true, retryAfterMs: 0 }) });
    expect((await handler(jsonRequest({ provider: "osm-local", region: "norte", locationText: "Belém" }))).status).toBe(200);
    expect(provider.geocode).toHaveBeenCalledTimes(1); expect(queryLocal).not.toHaveBeenCalled();
    const response = await handler(jsonRequest({ provider: "osm-local", region: "norte", lat: -22.97, lon: -43.18 }));
    expect(await response.json()).toMatchObject({ items: [{ website: null, websiteConfirmedAt: 123, need: 10 }], summary: { totalMatches: 1 }, catalog: { region: "norte", buildId: "00000000-0000-4000-8000-000000000001", source: { timestamp: 1793481786 } } });
    expect(queryLocal).toHaveBeenCalledWith("norte", expect.objectContaining({ lat: -22.97 }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(provider.searchBusinesses).not.toHaveBeenCalled();
  });
  it("offers a dated cache after source failure and uses it only on explicit request without HTTP calls", async () => {
    const provider = makeProvider();
    vi.mocked(provider.searchBusinesses).mockRejectedValue(new OsmProviderError("source_unavailable", "HTTP 502"));
    const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({}), createProvider: () => provider, readCache: async () => ({ businesses: [business], savedAt: 1000 }), consumeLimit: () => ({ allowed: true, retryAfterMs: 0 }) });
    const failed = await handler(jsonRequest({ lat: -22.97, lon: -43.18 }));
    expect(failed.status).toBe(503);
    expect(await failed.json()).toMatchObject({ cache: { savedAt: 1000 }, error: { message: "HTTP 502" } });
    const cached = await handler(jsonRequest({ lat: -22.97, lon: -43.18, cacheOnly: true }));
    expect(cached.status).toBe(200);
    expect(await cached.json()).toMatchObject({ savedAt: 1000, items: [business] });
    expect(provider.searchBusinesses).toHaveBeenCalledTimes(1);
    expect(provider.geocode).not.toHaveBeenCalled();
  });
  it("returns geocoding choices for text without searching until the user chooses a location", async () => {
    const provider = makeProvider();
    const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({}), readCache: async () => null, createProvider: () => provider, getNominatimContact: async () => "contato@agencia.example" });
    const response = await handler(jsonRequest({ locationText: "Copacabana, Rio de Janeiro" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ step: "select_location", locations: [location], endpoints: [], elapsedMs: expect.any(Number) });
    expect(provider.geocode).toHaveBeenCalledWith("Copacabana, Rio de Janeiro", "contato@agencia.example", expect.any(AbortSignal));
    expect(provider.searchBusinesses).not.toHaveBeenCalled();
  });

  it("blocks text search without a configured Nominatim contact", async () => {
    const provider = makeProvider();
    const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({}), readCache: async () => null, createProvider: () => provider, getNominatimContact: async () => "" });
    const response = await handler(jsonRequest({ locationText: "Copacabana, Rio de Janeiro" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: "nominatim_contact_required" } });
    expect(provider.geocode).not.toHaveBeenCalled();
  });

  it("searches coordinates directly and respects bounded category, radius and result limits", async () => {
    const provider = makeProvider();
    const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({}), readCache: async () => null, createProvider: () => provider, getNominatimContact: async () => "" });
    const response = await handler(jsonRequest({ locationText: "-22.97,-43.18", categories: ["restaurante"], radiusM: 1200, limit: 40 }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ step: "results", center: { lat: -22.97, lon: -43.18 }, items: [business] });
    expect(provider.searchBusinesses).toHaveBeenCalledWith(expect.objectContaining({ lat: -22.97, lon: -43.18, radiusM: 1200, categories: ["restaurante"], limit: 40 }), expect.any(AbortSignal));
  });

  it("returns lead scores and orders results by opportunity", async () => {
    const provider = makeProvider();
    const socialBusiness: RawBusiness = {
      ...business,
      osmRef: "node/2",
      name: "Academia Central",
      category: "fitness",
      distanceM: 100,
      phone: "+55 11 3333-1212",
      website: "https://instagram.com/academia",
    };
    vi.mocked(provider.searchBusinesses).mockResolvedValue([business, socialBusiness]);
    const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({ "node/1": { state: "not_identified", reviewedAt: 123, url: null, origin: "manual" }, "node/2": { state: "social_only", reviewedAt: 123, url: null, origin: "manual" } }), readCache: async () => null, createProvider: () => provider, getNominatimContact: async () => "" });
    const response = await handler(jsonRequest({ locationText: "-22.97,-43.18" }));
    const result = await response.json() as { items: (RawBusiness & { need: number; reach: number; opportunity: number; tier: string; estimated: boolean })[] };

    expect(result.items.map((item) => item.osmRef)).toEqual(["node/2", "node/1"]);
    expect(result.items[0]).toMatchObject({ need: 76, reach: 40, opportunity: 53, tier: "Quente", estimated: true });
    expect(result.items[1]).toMatchObject({ need: 90, reach: 0, opportunity: 45, tier: "Quente", estimated: true });
  });

  it("rejects invalid coordinates and rate-limits searches with standard errors", async () => {
    const invalidHandler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({}), readCache: async () => null, createProvider: makeProvider, getNominatimContact: async () => "" });
    const invalid = await invalidHandler(jsonRequest({ locationText: "-91, 181" }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: "invalid_coordinates" } });

    const limitedHandler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), readPresence: async () => ({}), readCache: async () => null,
      createProvider: makeProvider,
      getNominatimContact: async () => "",
      consumeLimit: () => ({ allowed: false, retryAfterMs: 1500 }),
    });
    const limited = await limitedHandler(jsonRequest({ locationText: "-22.97,-43.18" }));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: { code: "rate_limited" } });
  });
});

