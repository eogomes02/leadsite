import { expect, it } from "vitest";
import { openDatabase } from "../../lib/db";
import { createPresenceHandler } from "../../lib/crm/presence-handler";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { scoreLead } from "../../lib/scoring/score-lead";
import type { RawBusiness } from "../../lib/providers/contracts";
import { createMessageHandler } from "../../lib/proposals/message-handler";
import { createLeadDeleteHandler } from "../../lib/crm/lead-delete-handler";
const business: RawBusiness = { source: "osm", osmRef: "node/9007199254740993", name: "Negócio FICTÍCIO", category: "restaurante", latitude: -22.97, longitude: -43.18, distanceM: 0, street: null, houseNumber: null, suburb: null, city: null, postcode: null, phone: null, whatsapp: null, email: null, website: null, facebook: null, instagram: null, openingHours: null };
it("changes observed presence without inventing a URL or changing score weights", () => {
  expect(scoreLead({ category: "restaurante" }).need).toBe(10);
  const score = scoreLead({ category: "restaurante", websiteConfirmed: true });
  expect(score).toMatchObject({ need: 10, reach: 0, opportunity: 5, tier: "Não analisado", estimated: true });
  expect(score.reasons).toContain("Site confirmado manualmente"); expect(score.reasons).not.toContain("Sem site");
});
it("persists confirmation before saving, deduplicates OSM sources and updates CRM score/audit on undo", async () => {
  const db = await openDatabase(":memory:"), handler = createPresenceHandler(async () => db), leads = createLeadCollectionHandlers({ getDatabase: async () => db });
  const confirm = (value: boolean) => handler(new Request("http://127.0.0.1/api/osm-local/presence", { method: "POST", body: JSON.stringify({ business, confirmed: value }) }));
  try {
    expect((await confirm(true)).status).toBe(200);
    const save = () => leads.POST(new Request("http://127.0.0.1/api/leads", { method: "POST", body: JSON.stringify({ items: [business] }) }));
    expect((await save()).status).toBe(201); await save();
    expect(db.native.prepare("SELECT count(*) AS n FROM leads").get()).toEqual({ n: 1 });
    expect(db.native.prepare("SELECT website_raw,need,tier FROM leads").get()).toEqual({ website_raw: null, need: 10, tier: "Não analisado" });
    const lead = db.native.prepare("SELECT id FROM leads").get() as { id: string };
    const message = await createMessageHandler(false, async () => db)(new Request("http://127.0.0.1/api/message?channel=email&template=abordagem"), { params: Promise.resolve(lead) });
    expect(await message.json()).toMatchObject({ kind: "site_issues" });
    expect((await confirm(false)).status).toBe(200);
    expect(db.native.prepare("SELECT need FROM leads").get()).toEqual({ need: 10 });
    expect(db.native.prepare("SELECT count(*) AS n FROM lead_events WHERE kind='website_confirmation'").get()).toEqual({ n: 2 });
    await confirm(true);
    const deleted = await createLeadDeleteHandler({ getDatabase: async () => db })(new Request("http://127.0.0.1/api/lead", { method: "DELETE", body: "{}" }), { params: Promise.resolve(lead) });
    expect(deleted.status).toBe(200); expect(db.native.prepare("SELECT count(*) AS n FROM osm_presence").get()).toEqual({ n: 0 });
  } finally { db.native.close(); }
});

