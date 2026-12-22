import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../../lib/db";
import { OsmProvider } from "../../lib/providers/osm/provider";
import { createSearchHandler } from "../../lib/providers/osm/search-handler";
import { sourceDescription } from "../../lib/providers/osm/search-provenance";
import { writeSearchLog, type SearchAudit } from "../../lib/providers/osm/search-log";
import { readOverpassSnapshot } from "../../lib/providers/osm/cache";
const dirs: string[] = [];
afterEach(async () => { vi.unstubAllEnvs(); for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
const parameters = { lat: -22.97, lon: -43.18, radiusM: 1000, categories: ["restaurante"], limit: 1 };
const request = (extra = {}) => new Request("http://127.0.0.1:3210/api/search", { method: "POST", body: JSON.stringify({ ...parameters, ...extra }) });
it("identifies network, fresh cache and explicitly recovered expired cache through the actual provider", async () => {
  vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "source.test");
  const db = await openDatabase(":memory:"), events: SearchAudit[] = [];
  const fetchImpl = vi.fn(async () => Response.json({ elements: [{ type: "node", id: 1, lat: -22.97, lon: -43.18, tags: { name: "Restaurante FICTÍCIO", amenity: "restaurant" } }] }));
  const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), createProvider: (onProgress, onSource) => new OsmProvider({ database: db, contactEmail: "test@example.test", endpoints: ["https://source.test/api"], fetchImpl, onProgress, onSource }), readCache: (q) => readOverpassSnapshot(q, db), readPresence: async () => ({}), consumeLimit: () => ({ allowed: true, retryAfterMs: 0 }), logSearch: (event) => { events.push(event); } });
  try {
    const online = await (await handler(request())).json(); expect(online.provenance).toEqual({ kind: "overpass-online", endpoint: "https://source.test/api" });
    const cached = await (await handler(request())).json(); expect(cached.provenance).toMatchObject({ kind: "overpass-cache", savedAt: expect.any(Number) });
    db.native.prepare("UPDATE overpass_cache SET expires_at=?").run(Date.now() - 1);
    const recovered = await (await handler(request({ cacheOnly: true }))).json(); expect(recovered.provenance.kind).toBe("overpass-cache");
    expect(fetchImpl).toHaveBeenCalledTimes(1); expect(events.map((e) => e.source?.kind)).toEqual(["overpass-online", "overpass-cache", "overpass-cache"]);
    for (const event of events) { expect(event.resultCount).toBe(1); expect(event.durationMs).toBeGreaterThanOrEqual(0); expect(event.errorCode).toBeNull(); expect(event.requestId).toMatch(/^[a-f0-9-]{36}$/); }
    expect(sourceDescription(cached.provenance)).toContain("não o catálogo OSM local");
  } finally { db.native.close(); }
});
it("records local absence and never silently falls back to the online provider", async () => {
  const online = vi.fn(), events: SearchAudit[] = [];
  const { ApiError } = await import("../../lib/security/api");
  const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), createProvider: () => ({ id: "osm", geocode: vi.fn(), searchBusinesses: online }), queryLocal: async () => { throw new ApiError(409, "catalog_missing", "Instale o catálogo."); }, consumeLimit: () => ({ allowed: true, retryAfterMs: 0 }), logSearch: (e) => { events.push(e); } });
  expect((await handler(request({ provider: "osm-local" }))).status).toBe(409);
  expect(online).not.toHaveBeenCalled(); expect(events[0]).toMatchObject({ source: { kind: "osm-local" }, resultCount: 0, errorCode: "catalog_missing", errorMessage: "Instale o catálogo.", status: 409 });
});
it("writes a bounded local JSON journal with source, counts and errors, without lead content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "search-audit-")); dirs.push(dir);
  const event: SearchAudit = { event: "search_completed", entryPoint: "api/search", requestId: "test", checkedAt: new Date().toISOString(), stage: "businesses", source: { kind: "osm-local", region: "sudeste" }, resultCount: 27, totalMatches: 27, durationMs: 30, status: 200, errorCode: null };
  await writeSearchLog(event, dir); const file = join(dir, "logs/search.ndjson"); expect(JSON.parse(await readFile(file, "utf8"))).toEqual(event);
  await writeFile(file, " ".repeat(2 * 1024 ** 2)); await writeSearchLog({ ...event, status: 409, errorCode: "catalog_missing", resultCount: 0 }, dir);
  expect(JSON.parse(await readFile(file, "utf8")).errorCode).toBe("catalog_missing"); expect((await readFile(join(dir, "logs/search.previous.ndjson"))).length).toBe(2 * 1024 ** 2);
});

