import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { createSuppressionHandlers, isLeadSuppressed, normalizeSuppressionValue } from "../../lib/crm/suppression";

let database: AppDatabase | undefined;
afterEach(() => { database?.native.close(); database = undefined; });

async function setup() {
  database = await openDatabase(":memory:", process.cwd());
  const collection = createLeadCollectionHandlers({ getDatabase: async () => database!, createId: () => "lead-1" });
  await collection.POST(new Request("http://127.0.0.1:3210/api/leads", {
    method: "POST", body: JSON.stringify({ items: [{
      source: "osm", osmRef: "way/42", name: "Café Central", category: "restaurante",
      latitude: -22, longitude: -43, distanceM: 50, street: null, houseNumber: null,
      suburb: "Centro", city: "Rio", postcode: null, phone: "+55 21 91234-5678", whatsapp: null,
      email: null, website: null, facebook: null, instagram: null, openingHours: null,
    }] }),
  }));
  return createSuppressionHandlers({ getDatabase: async () => database!, now: () => 100, createId: (() => { let n = 0; return () => `suppression-${++n}`; })() });
}

describe("contact suppression", () => {
  it("normalizes names, phone numbers, and OSM references", () => {
    expect(normalizeSuppressionValue("nome", "  Café   Central ")).toBe("cafe central");
    expect(normalizeSuppressionValue("telefone", "+55 (21) 91234-5678")).toBe("5521912345678");
    expect(normalizeSuppressionValue("osm_ref", "WAY/42")).toBe("way/42");
  });

  it("adds all known identifiers for a lead and blocks matching duplicates", async () => {
    const handlers = await setup();
    const response = await handlers.POST(new Request("http://127.0.0.1:3210/api/suppression", {
      method: "POST", body: JSON.stringify({ leadId: "lead-1", reason: "Solicitou remoção" }),
    }));
    const result = await response.json() as { count: number; items: { type: string; value: string }[] };
    const blocked = isLeadSuppressed(database!, { osm_ref: "way/42", name: "Cafe Central", phone_e164: "+5521912345678" });

    expect(response.status).toBe(201);
    expect(result.count).toBe(3);
    expect(result.items.map((item) => item.type).sort()).toEqual(["nome", "osm_ref", "telefone"]);
    expect(blocked).toMatchObject({ blocked: true, reason: "Solicitou remoção" });
  });

  it("validates suppression identifiers without writing invalid values", async () => {
    const handlers = await setup();
    const response = await handlers.POST(new Request("http://127.0.0.1:3210/api/suppression", {
      method: "POST", body: JSON.stringify({ type: "telefone", value: "12", reason: "teste" }),
    }));

    expect(response.status).toBe(400);
    expect(database!.native.prepare("SELECT COUNT(*) AS total FROM suppression").get()).toEqual({ total: 0 });
  });
});

