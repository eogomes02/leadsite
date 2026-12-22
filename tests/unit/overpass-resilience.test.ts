import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../lib/db";
import { attemptOverpass, requestOverpass } from "../../lib/providers/osm/overpass-request";
import { resilientOverpass } from "../../lib/providers/osm/resilient-overpass";
import { endpointHistory } from "../../lib/providers/osm/endpoint-health";
import { readOverpassCache, readOverpassSnapshot, writeOverpassCache } from "../../lib/providers/osm/cache";
import { safeFetch } from "../../lib/security/safe-fetch";

afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });
const endpoint = "https://overpass.test/api/interpreter";
const contact = "contato@example.test";
const query = '[out:json][timeout:25];nwr["name"](around:500,-22.9711,-43.1822);out center tags 5;';

describe("Overpass resilience", () => {
  it("sends the same identified form POST through the app transport", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass.test");
    const response = await requestOverpass(endpoint, query, contact, { fetchImpl: async (_url, init) => {
      const headers = new Headers(init.headers as HeadersInit);
      expect(headers.get("user-agent")).toBe(`LeadSite/0.1.0 (${contact})`);
      expect(headers.get("accept")).toBe("*/*");
      expect(headers.get("content-type")).toContain("application/x-www-form-urlencoded");
      expect(new URLSearchParams(String(init.body)).get("data")).toBe(query);
      expect(init.method).toBe("POST");
      return new Response('{"elements":[]}');
    } });
    expect(response.status).toBe(200);
  });

  it("allows a 9-second Overpass response while lead-site requests retain their 8-second deadline", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass.test");
    vi.useFakeTimers();
    const fetchImpl = async () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response('{"elements":[]}')), 9_000));
    const overpass = expect(requestOverpass(endpoint, query, contact, { fetchImpl })).resolves.toMatchObject({ status: 200 });
    const site = expect(safeFetch(endpoint, {}, { fetchImpl, timeoutMs: 30_000 })).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(9_001);
    await Promise.all([overpass, site]);
  });

  it("allows responses above 2 MB only under the Overpass profile and preserves raw transport causes", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass.test");
    const fetchImpl = async () => new Response(" ".repeat(3 * 1024 * 1024));
    expect((await requestOverpass(endpoint, query, contact, { fetchImpl })).body.byteLength).toBe(3 * 1024 * 1024);
    await expect(safeFetch(endpoint, {}, { fetchImpl })).rejects.toMatchObject({ code: "body_too_large" });
    const raw = Object.assign(new Error("DNS lookup failed"), { cause: { code: "ENOTFOUND" } });
    const result = await attemptOverpass(endpoint, query, contact, { fetchImpl: async () => { throw raw; } });
    expect(result.diagnostic).toMatchObject({ errorType: "dns_error", status: null });
    expect(result.error).toMatchObject({ cause: raw });
  });

  it("persists success history, prefers a healthy mirror and skips recent failures", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass.test,good.test");
    const database = await openDatabase(":memory:");
    const calls: string[] = [];
    const options = { database, now: () => 50_000, fetchImpl: async (url: URL) => {
      calls.push(url.hostname);
      return new Response(url.hostname === "good.test" ? '{"elements":[]}' : "overloaded", { status: url.hostname === "good.test" ? 200 : 502 });
    } };
    try {
      await resilientOverpass([endpoint, "https://good.test/api/interpreter"], query, contact, options);
      await resilientOverpass([endpoint, "https://good.test/api/interpreter"], query, contact, options);
      expect(calls).toEqual(["overpass.test", "good.test", "good.test"]);
      expect((await endpointHistory(database, 50_000)).map((item) => item.status)).toEqual([502, 200, 200]);
    } finally { database.native.close(); }
  });

  it("retries 502 at most twice with increasing waits and respects Retry-After on 429", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass.test");
    const database = await openDatabase(":memory:");
    let now = 50_000;
    const waits: number[] = [];
    const fetchImpl = vi.fn(async () => new Response("busy", { status: 502 }));
    try {
      const options = { database, now: () => now, wait: async (ms: number) => { waits.push(ms); now += ms; }, fetchImpl };
      await resilientOverpass([endpoint], query, contact, options);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      expect(waits).toEqual([2_000]);
      expect((await endpointHistory(database, now)).at(-1)?.retryAt).toBe(now + 4_000);
      now += 4_000;
      const limited = vi.fn(async () => new Response("limited", { status: 429, headers: { "retry-after": "90" } }));
      await resilientOverpass([endpoint], query, contact, { ...options, fetchImpl: limited });
      now += 30_000;
      await resilientOverpass([endpoint], query, contact, { ...options, fetchImpl: limited });
      expect(limited).toHaveBeenCalledTimes(1);
    } finally { database.native.close(); }
  });

  it("retains expired cache for explicit recovery, matching area, radius and categories", async () => {
    const database = await openDatabase(":memory:");
    const parameters = { lat: -22.9711, lon: -43.1822, radiusM: 500, categories: ["restaurante" as const] };
    try {
      await writeOverpassCache(parameters, [], database, 1000);
      expect(await readOverpassCache(parameters, database, 8 * 24 * 60 * 60 * 1000)).toBeNull();
      expect(await readOverpassSnapshot(parameters, database)).toEqual({ businesses: [], savedAt: 1000 });
      expect(await readOverpassSnapshot({ ...parameters, radiusM: 1000 }, database)).toBeNull();
    } finally { database.native.close(); }
  });
});

