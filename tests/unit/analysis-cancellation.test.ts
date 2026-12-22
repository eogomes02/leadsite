import { expect, it } from "vitest";
import { openDatabase } from "../../lib/db";
import { createAnalyzeLeadHandler } from "../../lib/analysis/analyze-lead-handler";
import { createLeadCollectionHandlers } from "../../lib/crm/leads-handler";
import { fixtureBusiness } from "../helpers/triage-business";

it.each(["before", "during_http", "database"])("preserves diagnosis, score and date after cancellation: %s", async stage => {
  const db = await openDatabase(":memory:");
  try {
    const leads = createLeadCollectionHandlers({ getDatabase: async () => db });
    const response = await leads.POST(new Request("http://127.0.0.1/api/leads", {
      method: "POST", body: JSON.stringify({ items: [{ ...fixtureBusiness, website: "https://example.test" }] }),
    }));
    const id = (await response.json()).items[0].id;
    const previous = JSON.stringify({ analyzedAt: 123, websiteType: "site", status: "reachable", message: "Diagnóstico anterior FICTÍCIO", signals: { https: true, viewport: true, slow: false, outdated: false, weakMeta: false, noContactCta: false } });
    db.native.prepare("UPDATE leads SET analysis_json=?,need=10,reach=0,opportunity=5,tier='Frio',updated_at=123 WHERE id=?").run(previous, id);
    const controller = new AbortController();
    if (stage === "before") controller.abort();
    let calls = 0;
    const result = await createAnalyzeLeadHandler({
      getDatabase: async () => { if (++calls === 2 && stage === "database") controller.abort(); return db; },
      ...(stage !== "before" ? { analyze: async () => { if (stage === "during_http") controller.abort(); return JSON.parse(previous); } } : {}),
    })(
      new Request("http://127.0.0.1/api/analyze", { signal: controller.signal }), { params: Promise.resolve({ id }) },
    );
    expect(result.status).toBe(499);
    expect(db.native.prepare("SELECT analysis_json,need,reach,opportunity,tier,updated_at FROM leads WHERE id=?").get(id)).toEqual({ analysis_json: previous, need: 10, reach: 0, opportunity: 5, tier: "Frio", updated_at: 123 });
  } finally { db.native.close(); }
});

