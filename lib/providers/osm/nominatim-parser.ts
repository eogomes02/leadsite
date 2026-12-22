import { z } from "zod";
import type { GeoResult } from "../contracts";

const resultSchema = z.object({
  place_id: z.union([z.number().int(), z.string().max(100)]).optional(),
  osm_type: z.enum(["node", "way", "relation"]).optional(),
  osm_id: z.number().int().nonnegative().optional(),
  lat: z.string().max(40),
  lon: z.string().max(40),
  display_name: z.string().trim().min(1).max(1000),
  address: z.record(z.string(), z.string().max(200)).optional(),
}).passthrough();
const resultsSchema = z.array(resultSchema).max(5);

export function parseNominatimResponse(value: unknown): GeoResult[] {
  const results = resultsSchema.parse(value);
  const seen = new Set<string>();
  const parsed: GeoResult[] = [];
  for (const [index, result] of results.entries()) {
    const latitude = Number(result.lat);
    const longitude = Number(result.lon);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) continue;
    const id = result.osm_type && result.osm_id !== undefined
      ? `${result.osm_type}/${result.osm_id}`
      : String(result.place_id ?? `result-${index}`);
    if (seen.has(id)) continue;
    seen.add(id);
    const address = result.address ?? {};
    parsed.push({
      id,
      label: result.display_name,
      latitude,
      longitude,
      city: address.city ?? address.town ?? address.municipality ?? address.village ?? null,
      state: address.state ?? null,
    });
  }
  return parsed;
}

