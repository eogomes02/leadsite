import type { CategoryId, SearchParameters } from "../contracts";
import { categoryIds } from "../contracts";

type TagFilter = { key: string; values?: readonly string[]; anyValue?: boolean; otherShop?: boolean };
type CategoryRule = { id: CategoryId; filters: readonly TagFilter[]; matches: (tags: Record<string, string>) => boolean };

const rules: readonly CategoryRule[] = [
  { id: "restaurante", filters: [{ key: "amenity", values: ["restaurant", "fast_food", "cafe", "bar"] }], matches: (tags) => hasValue(tags.amenity, "restaurant", "fast_food", "cafe", "bar") },
  { id: "saude", filters: [{ key: "amenity", values: ["clinic", "dentist", "doctors"] }, { key: "healthcare", anyValue: true }], matches: (tags) => hasValue(tags.amenity, "clinic", "dentist", "doctors") || Boolean(tags.healthcare) },
  { id: "juridico", filters: [{ key: "office", values: ["lawyer", "accountant"] }], matches: (tags) => hasValue(tags.office, "lawyer", "accountant") },
  { id: "beleza", filters: [{ key: "shop", values: ["hairdresser", "beauty"] }, { key: "amenity", values: ["beauty"] }], matches: (tags) => hasValue(tags.shop, "hairdresser", "beauty") || tags.amenity === "beauty" },
  { id: "fitness", filters: [{ key: "leisure", values: ["fitness_centre", "sports_centre"] }], matches: (tags) => hasValue(tags.leisure, "fitness_centre", "sports_centre") },
  { id: "automotivo", filters: [{ key: "shop", values: ["car_repair", "car", "car_parts"] }, { key: "craft", values: ["mechanic"] }], matches: (tags) => hasValue(tags.shop, "car_repair", "car", "car_parts") || tags.craft === "mechanic" },
  { id: "pet", filters: [{ key: "shop", values: ["pet"] }, { key: "amenity", values: ["veterinary"] }], matches: (tags) => tags.shop === "pet" || tags.amenity === "veterinary" },
  { id: "varejo", filters: [{ key: "shop", values: ["clothes", "shoes", "gift", "jewelry", "florist"] }], matches: (tags) => hasValue(tags.shop, "clothes", "shoes", "gift", "jewelry", "florist") },
  { id: "alimentos", filters: [{ key: "shop", values: ["bakery", "supermarket", "butcher", "convenience"] }], matches: (tags) => hasValue(tags.shop, "bakery", "supermarket", "butcher", "convenience") },
  { id: "servicos", filters: [{ key: "craft", values: ["electrician", "plumber", "carpenter"] }, { key: "office", anyValue: true }], matches: (tags) => hasValue(tags.craft, "electrician", "plumber", "carpenter") || Boolean(tags.office) },
  { id: "outros", filters: [{ key: "shop", otherShop: true }], matches: (tags) => Boolean(tags.shop) },
];

const excludedOtherShops = rules.flatMap((rule) => rule.filters.filter((filter) => filter.key === "shop" && filter.values).flatMap((filter) => filter.values ?? []));

export { categoryIds };
export type { CategoryId };

export function classifyOsmCategory(tags: Record<string, string>): CategoryId | null {
  return rules.find((rule) => rule.id !== "outros" && rule.matches(tags))?.id
    ?? (tags.shop ? "outros" : null);
}

export function buildOverpassQuery(parameters: Pick<SearchParameters, "lat" | "lon" | "radiusM" | "categories">): string {
  const { lat, lon, radiusM, categories } = parameters;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new Error("Coordenadas inválidas para a busca.");
  }
  if (!Number.isInteger(radiusM) || radiusM < 100 || radiusM > 10_000) throw new Error("Raio inválido para a busca.");
  const selectedRules = rules.filter((rule) => categories.includes(rule.id));
  const grouped = new Map<string, Set<string>>();
  const wildcardKeys = new Set<string>();
  let includeOtherShop = false;
  for (const rule of selectedRules) {
    for (const filter of rule.filters) {
      if (filter.otherShop) { includeOtherShop = true; continue; }
      if (filter.anyValue) { wildcardKeys.add(filter.key); continue; }
      const current = grouped.get(filter.key) ?? new Set<string>();
      for (const value of filter.values ?? []) current.add(value);
      grouped.set(filter.key, current);
    }
  }
  for (const key of wildcardKeys) grouped.delete(key);

  const coordinates = `${formatCoordinate(lat)},${formatCoordinate(lon)}`;
  const selectors = [...grouped.entries()].map(([key, values]) =>
    `  nwr["${key}"~"^(${[...values].sort().join("|")})$"]["name"](around:${radiusM},${coordinates});`,
  );
  for (const key of wildcardKeys) selectors.push(`  nwr["${key}"]["name"](around:${radiusM},${coordinates});`);
  if (includeOtherShop) {
    selectors.push(`  nwr["shop"]["shop"!~"^(${excludedOtherShops.slice().sort().join("|")})$"]["name"](around:${radiusM},${coordinates});`);
  }
  if (selectors.length === 0) throw new Error("Selecione ao menos uma categoria.");
  return `[out:json][timeout:25];\n(\n${selectors.join("\n")}\n);\nout center tags 500;`;
}

function hasValue(value: string | undefined, ...values: string[]): boolean {
  return value !== undefined && values.includes(value);
}

function formatCoordinate(value: number): string {
  return Number(value.toFixed(6)).toString();
}

