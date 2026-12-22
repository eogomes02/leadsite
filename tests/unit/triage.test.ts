import { afterEach, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { createPresenceHandler, createPresenceHistoryHandler } from "../../lib/crm/presence-handler";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { createLeadUpdateHandler } from "../../lib/crm/lead-update-handler";
import { createLeadDeleteHandler } from "../../lib/crm/lead-delete-handler";
import { readSavedLeadScores } from "../../lib/crm/osm-presence";
import { fixtureBusiness } from "../helpers/triage-business";
let db: AppDatabase;
afterEach(() => db?.native.close());
const post = (body: unknown) => new Request("http://127.0.0.1/api/osm-local/presence", { method: "POST", body: JSON.stringify(body) });
it("preserves dated history before CRM saving, across re-query and after filters; never creates leads implicitly", async () => {
  db = await openDatabase(":memory:");
  const handler = createPresenceHandler(async () => db);
  for (const state of ["not_identified", "own_site", "unverified"]) expect((await handler(post({ business: fixtureBusiness, state }))).status).toBe(200);
  expect(db.native.prepare("SELECT count(*) n FROM leads").get()).toEqual({ n: 0 });
  const get = createPresenceHistoryHandler(async () => db);
  const response = await get(new Request("http://127.0.0.1/api/osm-local/presence?osmRef=node%2F123"));
  expect(response.status).toBe(200);
  const body = await response.json(); expect(body.total).toBe(3);
  expect(body.items.map((v: { review: { state: string } }) => v.review.state)).toEqual(["unverified", "own_site", "not_identified"]);
  expect(body.items[0].previous.state).toBe("own_site"); expect(body.items[0].review.reviewedAt).toBeGreaterThan(0);
  expect((await get(new Request("http://127.0.0.1/api/osm-local/presence?osmRef=../../secret"))).status).toBe(400);
});
it("saves by osmRef once, appends commercial notes without replacing existing notes and removes review history on deletion", async () => {
  db = await openDatabase(":memory:"); const leads = createLeadCollectionHandlers({ getDatabase: async () => db });
  const saved = await (await leads.POST(post({ items: [fixtureBusiness] }))).json(); const id = saved.items[0].id;
  expect((await (await leads.POST(post({ items: [fixtureBusiness] }))).json()).items[0]).toMatchObject({ id, created: false });
  const update = createLeadUpdateHandler({ getDatabase: async () => db }); const context = { params: Promise.resolve({ id }) };
  await update(post({ notes: "Existing notes" }), context);
  const response = await update(post({ appendNote: "Conferir pessoalmente — observação FICTÍCIA" }), context); expect(response.status).toBe(200);
  expect((await response.json()).lead.notes).toContain("Existing notes");
  expect(db.native.prepare("SELECT notes FROM leads WHERE id=?").get(id)).toEqual({ notes: "Existing notes\n\nConferir pessoalmente — observação FICTÍCIA" });
  expect((await update(post({ appendNote: "New", notes: "Conflicting replacement" }), context)).status).toBe(400);
  await createPresenceHandler(async () => db)(post({ business: fixtureBusiness, state: "not_identified" }));
  expect((await createLeadDeleteHandler({ getDatabase: async () => db })(post({}), context)).status).toBe(200);
  expect(db.native.prepare("SELECT count(*) n FROM presence_review_events").get()).toEqual({ n: 0 });
});

it("retains the CRM website and technical score when the catalog lacks a URL", async () => {
 db = await openDatabase(":memory:"); const leads = createLeadCollectionHandlers({ getDatabase: async () => db });
 const saved = await (await leads.POST(post({ items: [fixtureBusiness] }))).json(); const id = saved.items[0].id;
 const handler = createPresenceHandler(async()=>db);
 await handler(post({ leadId: id, state: "own_site", url: "https://example.test" }));
 await handler(post({ leadId: id, state: "not_identified" }));
 const qualified = await readSavedLeadScores([fixtureBusiness.osmRef], db);
 expect(qualified[fixtureBusiness.osmRef]).toMatchObject({ website: "https://example.test/", score: { tier: "Verificar", need: 10 } });
});

