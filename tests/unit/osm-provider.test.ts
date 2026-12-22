import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase } from "../../lib/db";
import { defaultSettings, saveAppSettings } from "../../lib/db/settings-store";
import type { SearchParameters } from "../../lib/providers/contracts";
import { getSourcesStatus } from "../../lib/providers/osm/source-status";
import { OsmProvider, OsmProviderError } from "../../lib/providers/osm/provider";
import type { SafeFetchImplementation } from "../../lib/security/safe-fetch";

const fixturePath = join(process.cwd(), "tests", "fixtures", "overpass", "small-response.json");
const contact = "contato@agencia.example";
const parameters: SearchParameters = { lat: -23.55, lon: -46.633, radiusM: 3000, categories: ["restaurante", "saude", "pet"], limit: 2 };

afterEach(() => vi.unstubAllEnvs());

describe("OSM provider", () => {
  it("requires a Nominatim contact before text geocoding", async () => {
    const database = await openDatabase(":memory:");
    const fetchImpl = vi.fn(async () => new Response("[]"));
    try {
      const provider = new OsmProvider({ database, fetchImpl });
      await expect(provider.geocode("São Paulo", "")).rejects.toMatchObject({ code: "contact_required" });
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { database.native.close(); }
  });

  it("geocodes only after a user request, identifies itself and reuses the 30-day cache", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "nominatim.test");
    vi.stubEnv("LEADSITE_NOMINATIM_URL", "https://nominatim.test/search");
    const database = await openDatabase(":memory:");
    const payload = [{ place_id: 12, osm_type: "relation", osm_id: 123, lat: "-23.55", lon: "-46.63", display_name: "São Paulo, Brasil", address: { city: "São Paulo", state: "SP" } }];
    const fetchImpl: SafeFetchImplementation = async (url, init) => {
      expect(url.searchParams.get("q")).toBe("São Paulo");
      expect(url.searchParams.get("format")).toBe("jsonv2");
      expect(url.searchParams.get("limit")).toBe("5");
      const requestHeaders = init.headers as { get?: (name: string) => string | null } | undefined;
      expect(requestHeaders?.get?.("user-agent")).toBe(`LeadSite/0.1.0 (${contact})`);
      return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
      const provider = new OsmProvider({ database, fetchImpl });
      const results = await provider.geocode("São Paulo", contact);
      expect(results).toEqual([{ id: "relation/123", label: "São Paulo, Brasil", latitude: -23.55, longitude: -46.63, city: "São Paulo", state: "SP" }]);
      expect(await provider.geocode("  sao paulo  ", contact)).toEqual(results);
      expect(getSourcesStatus().nominatim.state).toBe("ok");
    } finally { database.native.close(); }
  });

  it("fails over from an overloaded endpoint and caches sorted results", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass-one.test,overpass-two.test");
    const database = await openDatabase(":memory:");
    const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as unknown;
    const calls: string[] = [];
    const headersSent: { userAgent: string | null; accept: string | null }[] = [];
    const fetchImpl: SafeFetchImplementation = async (url, init) => {
      calls.push(url.hostname);
      const requestHeaders = init.headers as { get?: (name: string) => string | null } | undefined;
      headersSent.push({ userAgent: requestHeaders?.get?.("user-agent") ?? null, accept: requestHeaders?.get?.("accept") ?? null });
      if (url.hostname === "overpass-one.test") return new Response("busy", { status: 504 });
      return new Response(JSON.stringify(fixture), { status: 200, headers: { "content-type": "application/json" } });
    };
    try {
      await saveAppSettings({ ...defaultSettings, nominatimContact: contact, onboardingComplete: true }, database);
      const provider = new OsmProvider({ database, endpoints: ["https://overpass-one.test/api/interpreter", "https://overpass-two.test/api/interpreter"], fetchImpl });
      const results = await provider.searchBusinesses(parameters);
      expect(calls).toEqual(["overpass-one.test", "overpass-two.test"]);
      expect(headersSent).toEqual([
        { userAgent: `LeadSite/0.1.0 (${contact})`, accept: "*/*" },
        { userAgent: `LeadSite/0.1.0 (${contact})`, accept: "*/*" },
      ]);
      expect(results).toHaveLength(2);
      expect(results.map(({ osmRef }) => osmRef)).toEqual(["node/1001", "way/2002"]);
      expect(getSourcesStatus().overpass).toMatchObject({ state: "slow", endpoint: "https://overpass-two.test" });
      expect(await provider.searchBusinesses(parameters)).toEqual(results);
      expect(calls).toHaveLength(2);
    } finally { database.native.close(); }
  });

  it("requires the saved settings contact before sending an Overpass request", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass-no-contact.test");
    const database = await openDatabase(":memory:");
    const fetchImpl = vi.fn(async () => new Response("unexpected"));
    try {
      const provider = new OsmProvider({ database, endpoints: ["https://overpass-no-contact.test/api/interpreter"], fetchImpl });
      await expect(provider.searchBusinesses(parameters)).rejects.toMatchObject({ code: "contact_required" });
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally { database.native.close(); }
  });

  it("pauses an endpoint returning 429 for at least 30 seconds", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass-one.test,overpass-two.test");
    const database = await openDatabase(":memory:");
    const fixture = JSON.parse(await readFile(fixturePath, "utf8")) as unknown;
    let now = 1_000;
    const calls: string[] = [];
    const fetchImpl: SafeFetchImplementation = async (url) => {
      calls.push(url.hostname);
      if (calls.length === 1) return new Response("rate limited", { status: 429 });
      return new Response(JSON.stringify(fixture), { status: 200 });
    };
    try {
      const provider = new OsmProvider({ database, contactEmail: contact, endpoints: ["https://overpass-one.test/api/interpreter", "https://overpass-two.test/api/interpreter"], fetchImpl, now: () => now });
      await provider.searchBusinesses(parameters);
      now += 29_999;
      await provider.searchBusinesses({ ...parameters, refresh: true });
      expect(calls).toEqual(["overpass-one.test", "overpass-two.test", "overpass-two.test"]);
      now += 1;
      await provider.searchBusinesses({ ...parameters, refresh: true });
      expect(calls).toEqual(["overpass-one.test", "overpass-two.test", "overpass-two.test", "overpass-two.test"]);
    } finally { database.native.close(); }
  });

  it("reports unavailability after all configured Overpass endpoints fail", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "overpass.test");
    const database = await openDatabase(":memory:");
    const fetchImpl: SafeFetchImplementation = async () => new Response("unavailable", { status: 503 });
    try {
      const provider = new OsmProvider({ database, contactEmail: contact, endpoints: ["https://overpass.test/api/interpreter"], fetchImpl });
      await expect(provider.searchBusinesses(parameters)).rejects.toBeInstanceOf(OsmProviderError);
      expect(getSourcesStatus().overpass.state).toBe("offline");
    } finally { database.native.close(); }
  });

  it.each([
    [406, "pedido recusado: verifique a identificação"],
    [429, "limite de uso: aguarde"],
  ] as const)("explains Overpass HTTP %i as %s", async (status, message) => {
    const hostnames = [`overpass-${status}-reject.test`, `overpass-${status}-fallback.test`];
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", hostnames.join(","));
    const database = await openDatabase(":memory:");
    const headersSent: { userAgent: string | null; accept: string | null }[] = [];
    const provider = new OsmProvider({
      database,
      contactEmail: contact,
      endpoints: hostnames.map((hostname) => `https://${hostname}/api/interpreter`),
      fetchImpl: async (url, init) => {
        const requestHeaders = init.headers as { get?: (name: string) => string | null } | undefined;
        headersSent.push({ userAgent: requestHeaders?.get?.("user-agent") ?? null, accept: requestHeaders?.get?.("accept") ?? null });
        return new Response("rejected", { status: url.hostname === hostnames[0] ? status : 503 });
      },
    });
    try {
      await expect(provider.searchBusinesses(parameters)).rejects.toMatchObject({ message });
      expect(getSourcesStatus().overpass).toMatchObject({ detail: message });
      expect(headersSent.length).toBeGreaterThanOrEqual(hostnames.length);
      expect(headersSent.every((headers) => headers.userAgent === `LeadSite/0.1.0 (${contact})` && headers.accept === "*/*")).toBe(true);
    } finally { database.native.close(); }
  });
});

