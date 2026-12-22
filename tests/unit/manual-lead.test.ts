import { afterEach, describe, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createManualLeadHandler } from "../../lib/crm/manual-lead-handler";

let database: AppDatabase | undefined;
afterEach(() => { database?.native.close(); database = undefined; });

async function setup() {
  database = await openDatabase(":memory:", process.cwd());
  let sequence = 0;
  return createManualLeadHandler({ getDatabase: async () => database!, now: () => 1_800_000_000_000, createId: () => `manual-${++sequence}` });
}

const lead = { name: "Café da Praça", category: "restaurante", street: "Rua A", houseNumber: "12", suburb: "Centro", city: "Rio", postcode: "20000-000", phone: "21 91234-5678", whatsapp: "", email: "contato@example.com", website: "cafedapraca.example", facebook: "", instagram: "", openingHours: "", notes: "Visitar na terça", dealValueCents: 250_000 };

describe("manual lead registration", () => {
  it("normalizes phone, calculates score, saves notes and records the creation event", async () => {
    const handler = await setup();
    const response = await handler(new Request("http://127.0.0.1:3210/api/leads/manual", { method: "POST", body: JSON.stringify(lead) }));
    const result = await response.json() as { lead: { id: string; need: number; source: string } };
    const row = database!.native.prepare("SELECT phone_e164, website_raw, deal_value_cents, source, notes FROM leads WHERE id = ?").get("manual-1");

    expect(response.status).toBe(201);
    expect(result.lead).toMatchObject({ id: "manual-1", need: 10, source: "manual" });
    expect(row).toEqual({ phone_e164: "+5521912345678", website_raw: "https://cafedapraca.example/", deal_value_cents: 250_000, source: "manual", notes: "Visitar na terça" });
    expect(database!.native.prepare("SELECT kind FROM lead_events WHERE lead_id = ?").get("manual-1")).toEqual({ kind: "lead_criado" });
  });

  it("rejects invalid phones, URLs, and duplicates without creating rows", async () => {
    const handler = await setup();
    const first = await handler(new Request("http://127.0.0.1:3210/api/leads/manual", { method: "POST", body: JSON.stringify(lead) }));
    const duplicate = await handler(new Request("http://127.0.0.1:3210/api/leads/manual", { method: "POST", body: JSON.stringify(lead) }));
    const invalid = await handler(new Request("http://127.0.0.1:3210/api/leads/manual", { method: "POST", body: JSON.stringify({ ...lead, name: "Outro", phone: "123" }) }));
    const unsafe = await handler(new Request("http://127.0.0.1:3210/api/leads/manual", { method: "POST", body: JSON.stringify({ ...lead, name: "Outro", phone: "", website: "javascript:alert(1)" }) }));

    expect(first.status).toBe(201);
    expect(duplicate.status).toBe(409);
    expect(invalid.status).toBe(400);
    expect(unsafe.status).toBe(400);
    expect(database!.native.prepare("SELECT COUNT(*) AS total FROM leads").get()).toEqual({ total: 1 });
  });
});

