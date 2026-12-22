import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { categoryIds, classifyOsmCategory, buildOverpassQuery } from "../../lib/providers/osm/categories";
import { parseNominatimResponse } from "../../lib/providers/osm/nominatim-parser";
import { parseOverpassResponse } from "../../lib/providers/osm/overpass-parser";

const fixturePath = join(process.cwd(), "tests", "fixtures", "overpass", "small-response.json");

describe("Overpass parser", () => {
  it("extracts nodes and way/relation centers, tags, first multi-values and names safely", async () => {
    const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as unknown;
    const businesses = parseOverpassResponse(fixture, { lat: -23.55, lon: -46.633 }, categoryIds);

    expect(businesses).toHaveLength(3);
    expect(businesses[0]).toMatchObject({
      osmRef: "node/1001",
      name: "Café São José",
      category: "restaurante",
      latitude: -23.55052,
      longitude: -46.63331,
      street: "Rua d'Água & Flores",
      phone: "+55 11 3333-1212",
      website: "https://cafesaojose.example",
      instagram: "https://instagram.com/cafesaojose",
    });
    expect(businesses[1]).toMatchObject({
      osmRef: "way/2002",
      category: "saude",
      latitude: -23.551,
      longitude: -46.634,
      city: "São Paulo",
      postcode: "01310-000",
    });
    expect(businesses[2]).toMatchObject({ osmRef: "relation/4004", category: "pet" });
  });

  it("drops unnamed and invalid elements, deduplicates OSM references, and respects the requested categories", () => {
    const response = {
      elements: [
        { type: "node", id: 7, lat: -23.55, lon: -46.63, tags: { shop: "pet", name: "Pet Feliz" } },
        { type: "node", id: 7, lat: -23.55, lon: -46.63, tags: { shop: "pet", name: "Pet duplicado" } },
        { type: "node", id: 8, lat: -23.55, lon: -46.63, tags: { shop: "pet" } },
        { type: "node", id: 9, lat: 100, lon: -46.63, tags: { shop: "pet", name: "Coordenada inválida" } },
      ],
    };
    expect(parseOverpassResponse(response, { lat: -23.55, lon: -46.63 }, ["pet"])).toMatchObject([
      { osmRef: "node/7", name: "Pet Feliz", category: "pet" },
    ]);
  });

  it("classifies overlapping tags using the SPEC's closed category order", () => {
    expect(classifyOsmCategory({ amenity: "restaurant", shop: "beauty" })).toBe("restaurante");
    expect(classifyOsmCategory({ shop: "unknown_shop" })).toBe("outros");
    expect(classifyOsmCategory({ office: "lawyer" })).toBe("juridico");
  });
});

describe("Overpass query builder", () => {
  it("groups requested filters, requires names, and always caps the server output at 500", () => {
    const query = buildOverpassQuery({ lat: -23.55, lon: -46.633, radiusM: 3000, categories: ["restaurante", "saude", "outros"] });
    expect(query).toContain('[out:json][timeout:25]');
    expect(query).toContain('["name"](around:3000,-23.55,-46.633)');
    expect(query).toContain('["amenity"~"^(bar|cafe|clinic|dentist|doctors|fast_food|restaurant)$"]');
    expect(query).toContain('out center tags 500;');
    expect(query).toContain('"shop"!~');
  });
});

describe("Nominatim parser", () => {
  it("drops invalid coordinates, deduplicates results, and falls back to place IDs", () => {
    const parsed = parseNominatimResponse([
      { place_id: 12, lat: "-23.55", lon: "-46.63", display_name: "São Paulo", address: { town: "São Paulo" } },
      { place_id: 12, lat: "-23.55", lon: "-46.63", display_name: "Duplicado" },
      { place_id: 13, lat: "NaN", lon: "0", display_name: "Latitude inválida" },
      { place_id: 14, lat: "91", lon: "0", display_name: "Latitude fora do limite" },
      { place_id: 15, lat: "0", lon: "-181", display_name: "Longitude fora do limite" },
    ]);

    expect(parsed).toEqual([{
      id: "12",
      label: "São Paulo",
      latitude: -23.55,
      longitude: -46.63,
      city: "São Paulo",
      state: null,
    }]);
  });
});

