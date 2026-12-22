import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { leads } from "../../lib/db/schema";
import { createAnalyzeLeadHandler } from "../../lib/analysis/analyze-lead-handler";
import type { WebsiteAnalysis } from "../../lib/analysis/types";

let database: AppDatabase | undefined;

afterEach(() => {
  database?.native.close();
  database = undefined;
});

async function createDatabase() {
  database = await openDatabase(":memory:", process.cwd());
  return database;
}

async function insertLead(db: AppDatabase, values: Partial<typeof leads.$inferInsert> = {}) {
  await db.orm.insert(leads).values({
    id: "lead-1",
    name: "Padaria Central",
    category: "alimentos",
    createdAt: 1,
    updatedAt: 1,
    websiteRaw: "https://padaria.example",
    phoneE164: "+551133331212",
    openingHours: "Mo-Sa 08:00-18:00",
    ...values,
  });
}

function request() {
  return new Request("http://127.0.0.1:3210/api/leads/lead-1/analyze", { method: "POST" });
}

const brokenAnalysis: WebsiteAnalysis = {
  analyzedAt: 1_800_000_000_000,
  websiteType: "site",
  status: "broken",
  signals: null,
  message: "O site não pôde ser alcançado.",
};

describe("analyze lead API handler", () => {
  it("persists numeric scores but requires human verification before calling an automatic diagnosis hot", async () => {
    const db = await createDatabase();
    await insertLead(db, { socialJson: JSON.stringify({ instagram: "https://instagram.com/padaria" }) });
    const analyze = vi.fn(async () => brokenAnalysis);
    const handler = createAnalyzeLeadHandler({
      getDatabase: async () => db,
      analyze,
      rateLimit: () => ({ allowed: true, retryAfterMs: 0 }),
    });

    const response = await handler(request(), { params: Promise.resolve({ id: "lead-1" }) });
    const result = await response.json() as { analysis: WebsiteAnalysis; score: { need: number; reach: number; opportunity: number; tier: string } };
    const stored = db.native.prepare("SELECT analysis_json, need, reach, opportunity, tier, reasons_json FROM leads WHERE id = ?").get("lead-1") as {
      analysis_json: string; need: number; reach: number; opportunity: number; tier: string; reasons_json: string;
    };

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(analyze).toHaveBeenCalledWith(expect.objectContaining({ website: "https://padaria.example", socials: { instagram: "https://instagram.com/padaria" } }), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(result.score).toMatchObject({ need: 77, reach: 50, opportunity: 57, tier: "Verificar" });
    expect(JSON.parse(stored.analysis_json)).toEqual(brokenAnalysis);
    expect(stored).toMatchObject({ need: 77, reach: 50, opportunity: 57, tier: "Verificar" });
    expect(JSON.parse(stored.reasons_json)).toContain("Site fora do ar");
  });

  it("returns a not-found response without calling the analyzer", async () => {
    const db = await createDatabase();
    const analyze = vi.fn(async () => brokenAnalysis);
    const handler = createAnalyzeLeadHandler({ getDatabase: async () => db, analyze });
    const response = await handler(request(), { params: Promise.resolve({ id: "missing" }) });
    expect(response.status).toBe(404);
    expect(analyze).not.toHaveBeenCalled();
  });

  it("validates ids and rate limits requests before database work", async () => {
    const databaseProvider = vi.fn(async () => { throw new Error("database must not be opened"); });
    const invalid = createAnalyzeLeadHandler({ getDatabase: databaseProvider });
    const invalidResponse = await invalid(request(), { params: Promise.resolve({ id: "../private" }) });
    expect(invalidResponse.status).toBe(400);
    expect(databaseProvider).not.toHaveBeenCalled();

    const limited = createAnalyzeLeadHandler({
      getDatabase: databaseProvider,
      rateLimit: () => ({ allowed: false, retryAfterMs: 1_500 }),
    });
    const limitedResponse = await limited(request(), { params: Promise.resolve({ id: "lead-1" }) });
    expect(limitedResponse.status).toBe(429);
    expect(await limitedResponse.json()).toMatchObject({ error: { code: "rate_limited" } });
    expect(databaseProvider).not.toHaveBeenCalled();
  });
});

