import { createHash } from "node:crypto";
import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";
import { categoryIds, type CategoryId, type GeoResult, type RawBusiness } from "../contracts";

type CacheSearchParameters = { lat: number; lon: number; radiusM: number; categories: readonly CategoryId[] };

const GEOCODE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OVERPASS_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const geoResultsSchema = z.array(z.object({
  id: z.string().max(200),
  label: z.string().max(1000),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  city: z.string().max(200).nullable(),
  state: z.string().max(200).nullable(),
}).strict()).max(100);
const rawBusinessSchema = z.object({
  source: z.literal("osm"),
  osmRef: z.string().max(100),
  name: z.string().max(500),
  category: z.enum(categoryIds),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  distanceM: z.number().finite().nonnegative(),
  street: z.string().max(500).nullable(),
  houseNumber: z.string().max(500).nullable(),
  suburb: z.string().max(500).nullable(),
  city: z.string().max(500).nullable(),
  postcode: z.string().max(500).nullable(),
  phone: z.string().max(500).nullable(),
  whatsapp: z.string().max(500).nullable(),
  email: z.string().max(500).nullable(),
  website: z.string().max(500).nullable(),
  facebook: z.string().max(500).nullable(),
  instagram: z.string().max(500).nullable(),
  openingHours: z.string().max(500).nullable(),
  probablePublicBody: z.boolean().optional(),
}).strict();
const businessesSchema = z.array(rawBusinessSchema).max(500);

type CacheRow = { result_json: string; expires_at: number };

export function normalizeGeocodeQuery(query: string): string {
  return query.normalize("NFC").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
}

export function geocodeCacheKey(query: string): string {
  return createHash("sha256").update(normalizeGeocodeQuery(query), "utf8").digest("hex");
}

export function overpassCacheKey(parameters: CacheSearchParameters): string {
  const canonical = JSON.stringify({
    lat: roundToThree(parameters.lat),
    lon: roundToThree(parameters.lon),
    radiusM: parameters.radiusM,
    categories: [...new Set(parameters.categories)].sort(),
  });
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export async function readGeocodeCache(query: string, database?: AppDatabase, now = Date.now()): Promise<GeoResult[] | null> {
  const db = database ?? await getDatabase();
  const key = geocodeCacheKey(query);
  const row = db.native.prepare("SELECT result_json, expires_at FROM geocode_cache WHERE query_hash = ?").get(key) as CacheRow | undefined;
  if (!row) return null;
  if (row.expires_at <= now) { db.native.prepare("DELETE FROM geocode_cache WHERE query_hash = ?").run(key); return null; }
  try { return geoResultsSchema.parse(JSON.parse(row.result_json)); } catch {
    db.native.prepare("DELETE FROM geocode_cache WHERE query_hash = ?").run(key);
    return null;
  }
}

export async function writeGeocodeCache(query: string, results: GeoResult[], database?: AppDatabase, now = Date.now()): Promise<void> {
  const validated = geoResultsSchema.parse(results);
  const db = database ?? await getDatabase();
  db.native.prepare(`INSERT INTO geocode_cache (query_hash, normalized_query, result_json, expires_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(query_hash) DO UPDATE SET normalized_query = excluded.normalized_query,
    result_json = excluded.result_json, expires_at = excluded.expires_at`).run(
    geocodeCacheKey(query), normalizeGeocodeQuery(query), JSON.stringify(validated), now + GEOCODE_TTL_MS,
  );
}

export async function readOverpassCache(parameters: CacheSearchParameters, database?: AppDatabase, now = Date.now()): Promise<RawBusiness[] | null> {
  const db = database ?? await getDatabase();
  const key = overpassCacheKey(parameters);
  const row = db.native.prepare("SELECT result_json, expires_at FROM overpass_cache WHERE query_hash = ?").get(key) as CacheRow | undefined;
  if (!row) return null;
  if (row.expires_at <= now) return null;
  try { return businessesSchema.parse(JSON.parse(row.result_json)); } catch {
    db.native.prepare("DELETE FROM overpass_cache WHERE query_hash = ?").run(key);
    return null;
  }
}

export async function writeOverpassCache(parameters: CacheSearchParameters, businesses: RawBusiness[], database?: AppDatabase, now = Date.now()): Promise<void> {
  const validated = businessesSchema.parse(businesses);
  const db = database ?? await getDatabase();
  db.native.prepare(`INSERT INTO overpass_cache (query_hash, result_json, expires_at)
    VALUES (?, ?, ?) ON CONFLICT(query_hash) DO UPDATE SET result_json = excluded.result_json,
    expires_at = excluded.expires_at`).run(overpassCacheKey(parameters), JSON.stringify(validated), now + OVERPASS_TTL_MS);
}

export async function readOverpassSnapshot(parameters: CacheSearchParameters, database?: AppDatabase): Promise<{ businesses: RawBusiness[]; savedAt: number } | null> {
  const db = database ?? await getDatabase();
  const row = db.native.prepare("SELECT result_json, expires_at FROM overpass_cache WHERE query_hash = ?").get(overpassCacheKey(parameters)) as CacheRow | undefined;
  if (!row) return null;
  try { return { businesses: businessesSchema.parse(JSON.parse(row.result_json)), savedAt: row.expires_at - OVERPASS_TTL_MS }; }
  catch { return null; }
}

function roundToThree(value: number): number {
  return Math.round(value * 1000) / 1000;
}

