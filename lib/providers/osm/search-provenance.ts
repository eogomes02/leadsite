import { z } from "zod";
import { regionSchema } from "@/lib/osm-local/model";
export const searchSourceSchema = z.object({
  kind: z.enum(["osm-local", "overpass-online", "overpass-cache"]),
  region: regionSchema.optional(), catalogBuildId: z.uuid().optional(), catalogTimestamp: z.number().optional(),
  endpoint: z.url().optional(), savedAt: z.number().optional(),
});
export type SearchSource = z.infer<typeof searchSourceSchema>;
export type SourceObserver = (source: SearchSource) => void;
export type SearchSummary = { returned: number; totalMatches: number | null; limit: number; limited: boolean };
export function sourceDescription(source: SearchSource): string {
  if (source.kind === "osm-local") return `OSM local · catálogo ${source.region ?? ""}${source.catalogTimestamp ? ` · dados até ${new Date(source.catalogTimestamp * 1000).toLocaleString("pt-BR")}` : ""}. Negócios consultados no SQLite deste computador, sem Overpass.`;
  if (source.kind === "overpass-cache") return `OpenStreetMap online · resultado salvo do Overpass${source.savedAt ? ` em ${new Date(source.savedAt).toLocaleString("pt-BR")}` : ""}. Esta busca usou cache, não o catálogo OSM local.`;
  return `OpenStreetMap online · Overpass${source.endpoint ? ` · ${new URL(source.endpoint).hostname}` : ""}. Esta busca consultou o servidor online.`;
}

