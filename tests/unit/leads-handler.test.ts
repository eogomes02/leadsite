import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createLeadDetailGetHandler } from "../../lib/crm/lead-detail-handler";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { createLeadUpdateHandler } from "../../lib/crm/lead-update-handler";
import type { RawBusiness } from "../../lib/providers/contracts";

let database: AppDatabase | undefined;

afterEach(() => {
  database?.native.close();
  database = undefined;
});

const business: RawBusiness = {
  source: "osm",
  osmRef: "node/1001",
  name: "Padaria Central",
  category: "alimentos",
  latitude: -22.97,
  longitude: -43.18,
  distanceM: 84,
  street: "Rua Barata Ribeiro",
  houseNumber: "100",
  suburb: "Copacabana",
  city: "Rio de Janeiro",
  postcode: "22040-002",
  phone: "+55 21 91234-5678",
  whatsapp: null,
  email: "contato@padaria.example",
  website: null,
  facebook: null,
  instagram: null,
  openingHours: "Mo-Sa 08:00-18:00",
};

async function setup() {
  database = await openDatabase(":memory:", process.cwd());
  let sequence = 0;
  return createLeadCollectionHandlers({
    getDatabase: async () => database!,
    now: () => 1_800_000_000_000,
    createId: () => `lead-${++sequence}`,
  });
}

describe("lead collection handlers", () => {
  it("saves an OSM result with normalized contacts and recomputed score", async () => {
    const handlers = await setup();
    const response = await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: [business] }),
    }));
    const result = await response.json() as { items: { id: string; osmRef: string; created: boolean }[] };
    const stored = database!.native.prepare("SELECT phone_e164, need, reach, opportunity, tier, source FROM leads WHERE id = ?").get("lead-1") as {
      phone_e164: string; need: number; reach: number; opportunity: number; tier: string; source: string;
    };

    expect(response.status).toBe(201);
    expect(result.items).toEqual([{ id: "lead-1", osmRef: "node/1001", created: true, status: "novo" }]);
    expect(stored).toMatchObject({ phone_e164: "+5521912345678", need: 5, reach: 100, opportunity: 5, tier: "Não analisado", source: "osm" });
  });

  it("does not overwrite CRM fields when the same OSM lead is saved again", async () => {
    const handlers = await setup();
    const payload = JSON.stringify({ items: [business] });
    await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", { method: "POST", body: payload }));
    database!.native.prepare("UPDATE leads SET status = ?, notes = ? WHERE id = ?").run("contatado", "Retornar na terça", "lead-1");

    const response = await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", { method: "POST", body: payload }));
    const result = await response.json() as { items: { id: string; created: boolean }[] };
    const saved = database!.native.prepare("SELECT status, notes FROM leads WHERE id = ?").get("lead-1");

    expect(result.items).toEqual([{ id: "lead-1", osmRef: "node/1001", created: false, status: "contatado" }]);
    expect(saved).toEqual({ status: "contatado", notes: "Retornar na terça" });
  });

  it("lists saved leads and looks up CRM statuses by OSM reference", async () => {
    const handlers = await setup();
    await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", { method: "POST", body: JSON.stringify({ items: [business] }) }));

    const list = await handlers.GET(new Request("http://127.0.0.1:3210/api/leads?q=Padaria"));
    expect(await list.json()).toMatchObject({ total: 1, items: [{ id: "lead-1", name: "Padaria Central", status: "novo" }] });

    const lookup = await handlers.GET(new Request("http://127.0.0.1:3210/api/leads?osmRefs=node%2F1001,way%2F2"));
    expect(await lookup.json()).toEqual({ items: [{ id: "lead-1", osmRef: "node/1001", status: "novo" }] });
  });

  it("returns stored lead details and reports missing or malformed IDs", async () => {
    const handlers = await setup();
    await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", { method: "POST", body: JSON.stringify({ items: [business] }) }));
    const getLead = createLeadDetailGetHandler({ getDatabase: async () => database! });
    const found = await getLead(new Request("http://127.0.0.1:3210/api/leads/lead-1"), { params: Promise.resolve({ id: "lead-1" }) });
    expect(found.status).toBe(200);
    expect(await found.json()).toMatchObject({
      lead: { id: "lead-1", name: "Padaria Central", phone: "+5521912345678", city: "Rio de Janeiro", need: 5 },
      events: [],
      tasks: [],
    });

    const missing = await getLead(new Request("http://127.0.0.1:3210/api/leads/missing"), { params: Promise.resolve({ id: "missing" }) });
    const malformed = await getLead(new Request("http://127.0.0.1:3210/api/leads/bad"), { params: Promise.resolve({ id: "../bad" }) });
    expect(missing.status).toBe(404);
    expect(malformed.status).toBe(400);
  });

  it("updates notes and monetary values in cents and records a lead event", async () => {
    const handlers = await setup();
    await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", { method: "POST", body: JSON.stringify({ items: [business] }) }));
    const update = createLeadUpdateHandler({ getDatabase: async () => database!, now: () => 1_800_000_000_100 });
    const response = await update(new Request("http://127.0.0.1:3210/api/leads/lead-1", {
      method: "PATCH",
      body: JSON.stringify({ notes: "Visitar na quinta", dealValueCents: 125_050 }),
    }), { params: Promise.resolve({ id: "lead-1" }) });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ lead: { notes: "Visitar na quinta", dealValueCents: 125_050 } });
    expect(database!.native.prepare("SELECT kind FROM lead_events WHERE lead_id = ? ORDER BY kind").all("lead-1")).toEqual([
      { kind: "nota_atualizada" }, { kind: "valor_estimado_atualizado" },
    ]);
  });

  it("rejects malformed business input without writing rows", async () => {
    const handlers = await setup();
    const response = await handlers.POST(new Request("http://127.0.0.1:3210/api/leads", {
      method: "POST",
      body: JSON.stringify({ items: [{ ...business, latitude: 120, osmRef: "node/../1" }] }),
    }));

    expect(response.status).toBe(400);
    expect(database!.native.prepare("SELECT COUNT(*) AS total FROM leads").get()).toEqual({ total: 0 });
  });
});

