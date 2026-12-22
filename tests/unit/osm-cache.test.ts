import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../lib/db";
import { geocodeCacheKey, normalizeGeocodeQuery, overpassCacheKey, readGeocodeCache, readOverpassCache, writeGeocodeCache, writeOverpassCache } from "../../lib/providers/osm/cache";
import type { GeoResult, RawBusiness } from "../../lib/providers/contracts";

describe("OSM cache keys and persistence", () => {
  let database: Awaited<ReturnType<typeof openDatabase>> | undefined;
  afterEach(() => { database?.native.close(); database = undefined; });

  it("normalizes geocode queries independent of accent, case and spacing", () => {
    expect(normalizeGeocodeQuery("  SÃO   PAULO ")).toBe("sao paulo");
    expect(geocodeCacheKey(" São Paulo ")).toBe(geocodeCacheKey("sao paulo"));
  });

  it("persists geocode results for 30 days and expires them at the boundary", async () => {
    database = await openDatabase(":memory:");
    const now = 10_000;
    const result: GeoResult = { id: "relation/123", label: "São Paulo, Brasil", latitude: -23.55, longitude: -46.63, city: "São Paulo", state: "SP" };
    await writeGeocodeCache("São Paulo", [result], database, now);
    expect(await readGeocodeCache("sao paulo", database, now + 30 * 24 * 60 * 60 * 1000 - 1)).toEqual([result]);
    expect(await readGeocodeCache("sao paulo", database, now + 30 * 24 * 60 * 60 * 1000)).toBeNull();
  });

  it("hashes overpass queries with coordinates rounded to three decimals and includes filters", () => {
    const base = { lat: -23.55041, lon: -46.63331, radiusM: 3000, categories: ["pet", "saude"] as const };
    expect(overpassCacheKey(base)).toBe(overpassCacheKey({ ...base, lat: -23.55044, lon: -46.63329, categories: ["saude", "pet"] }));
    expect(overpassCacheKey(base)).not.toBe(overpassCacheKey({ ...base, radiusM: 2000 }));
    expect(overpassCacheKey(base)).not.toBe(overpassCacheKey({ ...base, categories: ["pet"] }));
  });

  it("persists overpass results for seven days, then expires the entry", async () => {
    database = await openDatabase(":memory:");
    const parameters = { lat: -23.55, lon: -46.63, radiusM: 3000, categories: ["pet"] as const };
    const business = { source: "osm", osmRef: "node/1", name: "Pet local", category: "pet", latitude: -23.55, longitude: -46.63, distanceM: 0, street: null, houseNumber: null, suburb: null, city: null, postcode: null, phone: null, whatsapp: null, email: null, website: null, facebook: null, instagram: null, openingHours: null } as RawBusiness;
    const now = 10_000;
    await writeOverpassCache(parameters, [business], database, now);
    expect(await readOverpassCache(parameters, database, now + 7 * 24 * 60 * 60 * 1000 - 1)).toEqual([business]);
    expect(await readOverpassCache(parameters, database, now + 7 * 24 * 60 * 60 * 1000)).toBeNull();
  });
});

