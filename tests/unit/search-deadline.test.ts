import { afterEach, expect, it, vi } from "vitest";
import { openDatabase } from "../../lib/db";
import { OsmProvider } from "../../lib/providers/osm/provider";
import type { SafeFetchImplementation } from "../../lib/security/safe-fetch";
import { createSearchHandler } from "../../lib/providers/osm/search-handler";
import type { LeadProvider } from "../../lib/providers/contracts";
import type { SearchProgress } from "../../lib/providers/osm/search-progress";
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
it("aborts three slow Overpass servers within the single 60-second search budget", async () => {
  vi.useFakeTimers(); vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "one.test,two.test,three.test");
  const db = await openDatabase(":memory:"), controller = new AbortController();
  let active = 0, aborted = 0, outcome: string | undefined;
  const fetchImpl = vi.fn<SafeFetchImplementation>(async (_url, init) => new Promise<Response>((resolve, reject) => {
    active++;
    const timer = setTimeout(() => { active--; resolve(Response.json({ elements: [] })); }, 120_000);
    init.signal!.addEventListener("abort", () => { clearTimeout(timer); active--; aborted++; reject(init.signal!.reason); }, { once: true });
  }));
  const progress: SearchProgress[] = [];
  const provider = new OsmProvider({ database: db, contactEmail: "test@example.test", endpoints: ["https://one.test/api", "https://two.test/api", "https://three.test/api"], fetchImpl, onProgress: (update) => progress.push(update) });
  const pending = provider.searchBusinesses({ lat: -22.97, lon: -43.18, radiusM: 500, categories: ["restaurante"], limit: 5, refresh: true }, controller.signal).then(() => { outcome = "ok"; }, (error: { code?: string }) => { outcome = error.code; });
  try {
    await vi.advanceTimersByTimeAsync(59_999); expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1); expect(outcome).toBe("search_timeout");
    expect(fetchImpl).toHaveBeenCalledTimes(3); expect(active).toBe(0); expect(aborted).toBe(3);
    expect([...new Set(progress.map((update) => update.current))]).toEqual([0, 1, 2, 3]);
  } finally { controller.abort(); await pending; db.native.close(); }
});
it("limits geocoding too, even when an injected provider never settles", async () => {
  vi.useFakeTimers(); let signal: AbortSignal | undefined;
  const provider: LeadProvider = { id: "osm", geocode: async (_query, _contact, input) => { signal = input; return new Promise(() => undefined); }, searchBusinesses: async () => [] };
  const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), createProvider: () => provider, getNominatimContact: async () => "test@example.test", consumeLimit: () => ({ allowed: true, retryAfterMs: 0 }) });
  let response: Response | undefined;
  const pending = handler(new Request("http://127.0.0.1:3210/api/search", { method: "POST", body: JSON.stringify({ locationText: "Copacabana" }) })).then((result) => { response = result; });
  await vi.advanceTimersByTimeAsync(59_999); expect(response).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1); await pending;
  expect(response!.status).toBe(504); expect(signal?.aborted).toBe(true);
  expect(await response!.json()).toMatchObject({ error: { code: "search_timeout" }, elapsedMs: 60_000 });
});
it("cancels server work when the streaming response is closed and preserves cached metadata at timeout", async () => {
  vi.useFakeTimers(); const signals: AbortSignal[] = [];
  const provider: LeadProvider = { id: "osm", geocode: async () => [], searchBusinesses: async (_parameters, signal) => { signals.push(signal!); return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(signal!.reason), { once: true })); } };
  const handler = createSearchHandler({ readAnalyses: async()=>({}), readSavedScores: async()=>({}), createProvider: (progress) => ({ ...provider, searchBusinesses: async (parameters, signal) => {
    progress({ phase: "overpass", current: 1, total: 3, elapsedMs: 0, endpoints: [1, 2, 3].map((index) => ({ endpoint: `https://server${index}.test/api`, index, state: index === 1 ? "running" : "waiting", detail: "Aguardando", elapsedMs: 0 })) });
    return provider.searchBusinesses(parameters, signal);
  } }), readCache: async () => ({ savedAt: 1000, businesses: [] }), consumeLimit: () => ({ allowed: true, retryAfterMs: 0 }) });
  const request = () => new Request("http://127.0.0.1:3210/api/search", { method: "POST", headers: { Accept: "application/x-ndjson" }, body: JSON.stringify({ lat: -22.97, lon: -43.18 }) });
  const response = await handler(request()), reader = response.body!.getReader();
  await vi.advanceTimersByTimeAsync(0); expect(signals).toHaveLength(1);
  await reader.cancel(); await vi.advanceTimersByTimeAsync(0); expect(signals[0]?.aborted).toBe(true);
  const second = await handler(request()); const text = second.text(); await vi.advanceTimersByTimeAsync(60_000);
  const final = JSON.parse((await text).trim().split("\n").at(-1)!);
  expect(final).toMatchObject({ type: "result", status: 504, body: { cache: { savedAt: 1000 }, error: { code: "search_timeout" } } });
  expect(final.body.endpoints).toHaveLength(3);
  expect(final.body.endpoints.map((endpoint: { state: string }) => endpoint.state)).toEqual(["failed", "skipped", "skipped"]);
  expect(final.body.endpoints.every((endpoint: { detail: string }) => endpoint.detail.includes("60 segundos"))).toBe(true);
  expect(signals[1]?.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
});

