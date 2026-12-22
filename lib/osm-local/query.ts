import { probablePublicBody } from "../scoring/public-body";
import Database from "better-sqlite3";
import { stat } from "node:fs/promises";
import { setImmediate as yieldNow } from "node:timers/promises";
import { z } from "zod";
import { getDataDirectory } from "../security/secret-file";
import { ApiError } from "../security/api";
import { localRoot, readActive, hashFile } from "./files";
import { regionSchema, type Region } from "./model";
import { categoryIds, type RawBusiness } from "../providers/contracts";
import { firstValue, haversineDistance } from "../providers/osm/overpass-parser";
export const localQuerySchema = z.object({ lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180), radiusM: z.number().int().min(500).max(10000), categories: z.array(z.enum(categoryIds)).min(1).max(categoryIds.length), limit: z.number().int().min(1).max(300), refresh: z.boolean().optional() });
const rowSchema = z.object({ osm_type: z.enum(["node", "way", "relation"]), osm_id: z.string().regex(/^[1-9]\d{0,18}$/).refine((s) => BigInt(s) <= 9223372036854775807n), name: z.string().min(1), category: z.enum(categoryIds), lat: z.number().finite().min(-90).max(90), lon: z.number().finite().min(-180).max(180), tags_json: z.string().max(32 * 1024 ** 2) });
const verified = new Map<string, string>();
export async function queryCatalog(region: Region, raw: unknown, options: { dataDirectory?: string; signal?: AbortSignal } = {}) {
  regionSchema.parse(region); const query = localQuerySchema.parse(raw), signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(8000)]);
  const active = await readActive(await localRoot(options.dataDirectory ?? getDataDirectory()), region);
  signal.throwIfAborted();
  if (!active) throw new ApiError(409, "catalog_missing", "Instale o catálogo desta região ou escolha Overpass como fonte secundária.");
  const file = await stat(active.path), fingerprint = `${file.size}:${file.mtimeMs}:${active.manifest.database.sha256}`;
  if (verified.get(active.path) !== fingerprint) {
    if ((await hashFile(active.path, signal)).sha256 !== active.manifest.database.sha256) throw new ApiError(409, "catalog_corrupt", "O catálogo local não passou na conferência de integridade. Reinstale a região.");
    if (verified.size >= 10) verified.delete(verified.keys().next().value!); verified.set(active.path, fingerprint);
  }
  const db = new Database(active.path, { readonly: true, fileMustExist: true, timeout: 1000 });
  const items: RawBusiness[] = [];
  try {
    const deltaLat = query.radiusM / 6371000 * 180 / Math.PI + 0.00001;
    const south = Math.max(-90, query.lat - deltaLat), north = Math.min(90, query.lat + deltaLat);
    const deltaLon = Math.abs(query.lat) + deltaLat >= 90 ? 180 : Math.asin(Math.min(1, Math.sin(query.radiusM / 6371000) / Math.cos(query.lat * Math.PI / 180))) * 180 / Math.PI + 0.00001;
    const west = query.lon - deltaLon, east = query.lon + deltaLon;
    const longitude = deltaLon >= 180 ? "1=1" : west < -180 ? "(s.min_lon<=? OR s.max_lon>=?)" : east > 180 ? "(s.max_lon>=? OR s.min_lon<=?)" : "s.min_lon<=? AND s.max_lon>=?";
    const lonArgs = deltaLon >= 180 ? [] : west < -180 ? [east, west + 360] : east > 180 ? [west, east - 360] : [east, west];
    const statement = db.prepare(`SELECT c.osm_type,c.osm_id,c.name,c.category,c.lat,c.lon,c.tags_json FROM spatial s CROSS JOIN businesses c ON c.rowid=s.id WHERE s.min_lat<=? AND s.max_lat>=? AND ${longitude} AND c.category IN (${query.categories.map(() => "?").join(",")})`);
    let examined = 0, totalMatches = 0;
    for (const value of statement.iterate(north, south, ...lonArgs, ...query.categories)) {
      signal.throwIfAborted(); const row = rowSchema.parse(value);
      const distanceM = haversineDistance(query.lat, query.lon, row.lat, row.lon);
      if (distanceM <= query.radiusM) {
        totalMatches++;
        const tags = z.record(z.string(), z.string()).parse(JSON.parse(row.tags_json)), get = (key: string, max = 500) => firstValue(tags[key], max);
        const business: RawBusiness = { source: "osm", osmRef: `${row.osm_type}/${row.osm_id}`, name: row.name.slice(0, 500), category: row.category, latitude: row.lat, longitude: row.lon, distanceM,
          street: get("addr:street"), houseNumber: get("addr:housenumber", 100), suburb: get("addr:suburb", 200), city: get("addr:city", 200), postcode: get("addr:postcode", 40),
          phone: get("phone", 100) ?? get("contact:phone", 100), whatsapp: get("contact:whatsapp", 100) ?? get("whatsapp", 100), email: get("email") ?? get("contact:email"), website: get("website", 2048) ?? get("contact:website", 2048) ?? get("url", 2048), facebook: get("contact:facebook", 1000) ?? get("facebook", 1000), instagram: get("contact:instagram", 1000) ?? get("instagram", 1000), ...(probablePublicBody(row.name,tags)?{probablePublicBody:true}:{}), openingHours: get("opening_hours") };
        items.push(business); items.sort((a, b) => a.distanceM - b.distanceM || a.osmRef.localeCompare(b.osmRef)); if (items.length > query.limit) items.pop();
      }
      if (++examined % 500 === 0) await yieldNow();
    }
    signal.throwIfAborted();
    return { items, totalMatches, catalog: active.manifest };
  } finally { db.close(); }
}

