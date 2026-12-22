import { createAnalyzeLeadHandler } from "../../lib/analysis/analyze-lead-handler";
import type { WebsiteAnalysis } from "../../lib/analysis/types";
import { afterEach, expect, it, vi } from "vitest";
import Database from "better-sqlite3";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../lib/db";
import { createPresenceHandler } from "../../lib/crm/presence-handler";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { createLeadDetailGetHandler } from "../../lib/crm/lead-detail-handler";
import type { RawBusiness } from "../../lib/providers/contracts";
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
const business: RawBusiness = { source: "osm", osmRef: "node/123", name: "Restaurante FICTÍCIO L3", category: "restaurante", latitude: -22.97, longitude: -43.18, distanceM: 0, street: null, houseNumber: null, suburb: null, city: null, postcode: null, phone: null, whatsapp: null, email: null, website: null, facebook: null, instagram: null, openingHours: null };
const request = (body: unknown) => new Request("http://127.0.0.1/api/osm-local/presence", { method: "POST", body: JSON.stringify(body) });
it("records all four states with server dates, preserves URLs/analysis in audit and rejects unsafe URLs", async () => {
  const db = await openDatabase(":memory:"), handler = createPresenceHandler(async () => db), leads = createLeadCollectionHandlers({ getDatabase: async () => db });
  try {
    const save = await leads.POST(new Request("http://127.0.0.1/api/leads", { method: "POST", body: JSON.stringify({ items: [business] }) })); const id = (await save.json()).items[0].id as string;
    for (const [state, need, tier] of [["not_identified", 90, "Quente"], ["social_only", 78, "Quente"], ["own_site", 10, "Não analisado"], ["unverified", 10, "Não analisado"]]) {
      const response = await handler(request({ leadId: id, state })); expect(response.status).toBe(200);
      const body = await response.json(); expect(body.score).toMatchObject({ need, tier }); expect(body.presenceReview).toMatchObject({ state, reviewedAt: expect.any(Number), origin: "manual" });
    }
    expect((await handler(request({ business, state: "own_site", url: "http://127.0.0.1/secret" }))).status).toBe(400);
    expect((await handler(request({ business, state: "own_site", url: "javascript:alert(1)" }))).status).toBe(400);
    expect((await handler(request({ business, state: "own_site", url: "https://instagram.com/fixture" }))).status).toBe(400);
    expect((await handler(request({ business, state: "own_site", reviewedAt: 123 }))).status).toBe(400);
    db.native.prepare("UPDATE leads SET website_raw=?,analysis_json=?,notes=?,deal_value_cents=? WHERE id=?").run("https://old.example.test", '{"old":"analysis"}', "KEEP NOTES", 12345, id);
    expect((await handler(request({ leadId: id, state: "own_site", url: "https://new.example.test" }))).status).toBe(200);
    expect(db.native.prepare("SELECT website_raw,analysis_json,notes,deal_value_cents FROM leads WHERE id=?").get(id)).toEqual({ website_raw: "https://new.example.test/", analysis_json: null, notes: "KEEP NOTES", deal_value_cents: 12345 });
    const events = db.native.prepare("SELECT payload_json FROM lead_events WHERE lead_id=?").all(id) as { payload_json: string }[];
    expect(events.map((e) => JSON.parse(e.payload_json))).toContainEqual(expect.objectContaining({ previousWebsite: "https://old.example.test", previousAnalysisJson: '{"old":"analysis"}' }));
    const detail = await createLeadDetailGetHandler({ getDatabase: async () => db })(new Request("http://127.0.0.1"), { params: Promise.resolve({ id }) });
    expect(detail.status).toBe(200); expect((await detail.json()).lead.evidence.confirmed.join()).toContain("Observação manual");
    const healthy = { analyzedAt: Date.now(), websiteType: "site", status: "reachable", message: "Fixture de site saudável", signals: { https: true, viewport: true, slow: false, outdated: false, weakMeta: false, noContactCta: false } };
    db.native.prepare("UPDATE leads SET analysis_json=? WHERE id=?").run(JSON.stringify(healthy), id);
    const sameUrl = await handler(request({ leadId: id, state: "own_site", url: "https://new.example.test" }));
    expect((await sameUrl.json()).score.tier).toBe("Frio");
    expect(db.native.prepare("SELECT analysis_json FROM leads WHERE id=?").get(id)).toEqual({ analysis_json: JSON.stringify(healthy) });
  } finally { db.native.close(); }
});
it("upgrades v1 scores once, preserving raw CRM data, legacy confirmations, snapshots and a pre-migration backup", async () => {
  const dir = await mkdtemp(join(tmpdir(), "l3-upgrade-")); dirs.push(dir); const file = join(dir, "leadsite.db"), raw = new Database(file);
  raw.exec("CREATE TABLE _schema_migrations(name TEXT PRIMARY KEY,applied_at INTEGER)");
  for (const name of (await readdir("lib/db/migrations")).filter((n) => n.endsWith(".sql") && n < "0005").sort()) { raw.exec(await readFile(join("lib/db/migrations", name), "utf8")); raw.prepare("INSERT INTO _schema_migrations VALUES(?,?)").run(name, 1); }
  raw.prepare("INSERT INTO leads(id,osm_ref,name,category,need,reach,opportunity,tier,reasons_json,notes,deal_value_cents,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run("old", "node/9", "FICTÍCIO preserved", "restaurante", 90, 0, 45, "Quente", '["Sem site"]', "KEEP", 98765, "respondido", 1, 1);
  raw.prepare("INSERT INTO osm_presence VALUES(?,?)").run("node/9", 123); raw.close();
  let db = await openDatabase(file, dir);
  try {
    expect(db.native.prepare("SELECT notes,deal_value_cents,status,need,tier,updated_at,score_policy_version FROM leads WHERE id='old'").get()).toEqual({ notes: "KEEP", deal_value_cents: 98765, status: "respondido", need: 10, tier: "Não analisado", updated_at: 1, score_policy_version: 2 });
    expect(db.native.prepare("SELECT state,reviewed_at,origin FROM presence_reviews").get()).toEqual({ state: "own_site", reviewed_at: 123, origin: "legacy" });
    const snapshot = db.native.prepare("SELECT snapshot_json FROM lead_score_history").get() as { snapshot_json: string }; expect(JSON.parse(snapshot.snapshot_json)).toMatchObject({ need: 90, tier: "Quente", reasonsJson: '["Sem site"]' });
    expect((await readdir(dir)).some((n) => n.startsWith("leadsite-before-0005"))).toBe(true);
    db.native.close(); db = await openDatabase(file, dir); expect(db.native.prepare("SELECT count(*) n FROM lead_score_history").get()).toEqual({ n: 1 });
    expect(db.native.prepare("SELECT count(*) n FROM lead_events WHERE kind='score_policy_updated'").get()).toEqual({ n: 1 });
  } finally { db.native.close(); }
});

it("does not overwrite a new manual URL with an analysis that started on an older URL", async () => {
  const db = await openDatabase(":memory:"), leads = createLeadCollectionHandlers({ getDatabase: async () => db });
  try {
    const response = await leads.POST(new Request("http://127.0.0.1/api/leads", { method: "POST", body: JSON.stringify({ items: [{ ...business, website: "https://old.example.test" }] }) })); const id = (await response.json()).items[0].id as string;
    let finish!: (value: WebsiteAnalysis) => void, started = false;
    const gate = new Promise<WebsiteAnalysis>((resolve) => { finish = resolve; });
    const analyze = createAnalyzeLeadHandler({ getDatabase: async () => db, analyze: async () => { started = true; return gate; } });
    const pending = analyze(new Request("http://127.0.0.1/api/analyze"), { params: Promise.resolve({ id }) });
    await vi.waitFor(() => expect(started).toBe(true));
    expect((await createPresenceHandler(async () => db)(request({ leadId: id, state: "own_site", url: "https://new.example.test" }))).status).toBe(200);
    finish({ analyzedAt: Date.now(), websiteType: "site", status: "reachable", message: "Resposta controlada FICTÍCIA", signals: { https: true, viewport: true, slow: false, outdated: false, weakMeta: false, noContactCta: false } });
    const result = await pending; expect(result.status).toBe(409); expect(await result.json()).toMatchObject({ error: { code: "analysis_stale" } });
    expect(db.native.prepare("SELECT website_raw,analysis_json,tier FROM leads WHERE id=?").get(id)).toEqual({ website_raw: "https://new.example.test/", analysis_json: null, tier: "Não analisado" });
  } finally { db.native.close(); }
});

