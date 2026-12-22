import { z } from "zod";
export const regions = ["sudeste", "nordeste", "sul", "centro-oeste", "norte"] as const;
export const regionSchema = z.enum(regions);
export type Region = z.infer<typeof regionSchema>;
export function sourceUrl(input: string) {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.hostname !== "download.geofabrik.de" || url.port || url.username || url.password || url.search || url.hash || !/^\/south-america\/brazil\/(sudeste|nordeste|sul|centro-oeste|norte)-(latest|\d{6})\.osm\.pbf(?:\.md5)?$/.test(url.pathname)) throw new Error("Fonte OSM regional não permitida.");
  return url;
}
export const sourceSchema = z.object({ url: z.string().transform((v) => sourceUrl(v).href), md5: z.string().regex(/^[a-f0-9]{32}$/), bytes: z.number().int().positive().max(2_000_000_000) }).strict();
export const planSchema = sourceSchema.extend({ region: regionSchema, etag: z.string().max(256).nullable() });
export const manifestSchema = z.object({
  version: z.literal(1), buildId: z.uuid(), region: regionSchema, createdAt: z.string().datetime(), source: sourceSchema.extend({ sha256: z.string().regex(/^[a-f0-9]{64}$/), timestamp: z.number().int().positive() }),
  database: z.object({ file: z.literal("catalog.sqlite"), sha256: z.string().regex(/^[a-f0-9]{64}$/), bytes: z.number().int().positive() }),
  counts: z.object({ candidates: z.number().int().nonnegative(), resolved: z.number().int().nonnegative(), rejected: z.number().int().nonnegative(), byType: z.record(z.string(), z.number().int().nonnegative()), rejectedByReason: z.record(z.string(), z.number().int().nonnegative()) }),
  attribution: z.literal("© OpenStreetMap contributors"), license: z.literal("https://opendatacommons.org/licenses/odbl/1-0/"), geometryVersion: z.literal(1),
});
export type CatalogManifest = z.infer<typeof manifestSchema>;
export type ImportPhase = "checksum" | "scan" | "references" | "ways" | "nodes" | "geometry" | "publish" | "complete";
export type ImportProgress = { buildId: string; region: Region; phase: ImportPhase; current: number; total: number; freeBytes: number; elapsedMs: number };

