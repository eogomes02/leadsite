import { afterEach, expect, it } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { seedDemo } from "../../lib/db/demo";
import { studioAction } from "../../lib/site-engineer/studio-actions";
let db: AppDatabase | undefined;
afterEach(() => { db?.native.close(); db = undefined; });
it("seeds clearly fictional non-contactable leads idempotently and refuses an existing workspace", async () => {
  db = await openDatabase(":memory:"); const result = await seedDemo(db, 1_770_000_000_000); expect(result.count).toBe(6); expect((await seedDemo(db)).created).toBe(false);
  const rows = db.native.prepare("SELECT name, phone_e164, email, website_raw FROM leads").all() as Record<string, string | null>[];
  expect(rows).toHaveLength(6); expect(rows.every((row) => row.name?.startsWith("DEMONSTRAÇÃO") && !row.phone_e164 && !row.email && !row.website_raw)).toBe(true);
  const project = studioAction(db, { action: "create", input: { name: "DEMONSTRAÇÃO — site", city: "Cidade fictícia", niche: "professional", email: "demo@example.test" }, leadId: "demo-business-1" }, "local-test-session"); expect(project.project?.leadId).toBe("demo-business-1");
  db.native.close(); db = await openDatabase(":memory:"); db.native.prepare("INSERT INTO settings VALUES ('agencyName', '\"Real\"', 0)").run();
  await expect(seedDemo(db)).rejects.toThrow(/Nenhum dado/); expect((db.native.prepare("SELECT COUNT(*) AS n FROM leads").get() as { n: number }).n).toBe(0);
});

