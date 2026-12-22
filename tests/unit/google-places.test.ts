import { afterEach, describe, expect, it, vi } from "vitest";
import { openDatabase, type AppDatabase } from "../../lib/db";
import { defaultGoogleSettings, googleKeyConfigured, readGoogleKey, readGoogleSettings, saveGoogleSettings } from "../../lib/providers/google/settings";
import { googlePeriod, googleUsage, issueGoogleConfirmation, mergeGoogleUsageFromBackup } from "../../lib/providers/google/budget";
import { GOOGLE_ENDPOINT, GOOGLE_FIELD_MASK, GooglePlacesProvider } from "../../lib/providers/google/provider";
import { createGoogleHandlers } from "../../lib/providers/google/handlers";
import { parseGooglePlaces } from "../../lib/providers/google/parser";
import { SafeFetchError, type SafeFetchImplementation } from "../../lib/security/safe-fetch";

let database: AppDatabase | undefined;
afterEach(() => { database?.native.close(); database = undefined; vi.unstubAllEnvs(); });
const key = "AIza_FICTITIOUS_KEY_FOR_UNIT_TESTS_ONLY";
const secret = new Uint8Array(32).fill(9);
const query = "restaurantes em Copacabana";
const session = "a-test-session-that-is-not-real";
const now = new Date("2026-10-31T12:00:00-03:00").getTime();
const result = { places: [{ id: "test-place-id", displayName: { text: "Negócio simulado Google" }, googleMapsUri: "https://maps.google.com/?cid=123", attributions: [{ provider: "Provedor simulado", providerUri: "https://example.com/credits" }] }], nextPageToken: "never-follow-this" };
async function setup(limits: { monthlyLimit?: number; dailyLimit?: number } = {}) {
  vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "places.googleapis.com");
  database = await openDatabase(":memory:", process.cwd());
  const settings = { ...defaultGoogleSettings, ...limits, enabled: true, termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" };
  await saveGoogleSettings(settings, key, false, database, secret);
  return { db: database, settings };
}
function provider(db: AppDatabase, fetchImpl: SafeFetchImplementation, clock = () => now) {
  return new GooglePlacesProvider({ database: db, secret, fetchImpl, now: clock });
}
function confirmed(db: AppDatabase, at = now) { return { query, sessionId: session, confirmationToken: issueGoogleConfirmation(db, query, session, at).token }; }

describe("Google Places settings and cost guard", () => {
  it("starts disabled with 900 monthly and 30 daily and exposes no key", async () => {
    database = await openDatabase(":memory:");
    expect(readGoogleSettings(database).settings).toEqual(defaultGoogleSettings);
    expect(googleUsage(database, now)).toMatchObject({ monthUsed: 0, dayUsed: 0, monthlyLimit: 900, dailyLimit: 30 });
    expect(() => issueGoogleConfirmation(database!, query, session, now)).toThrow(/Ative/);
    const { db } = await (async () => { database!.native.close(); return setup(); })();
    const row = db.native.prepare("SELECT ciphertext FROM secrets WHERE key = 'google_places_api_key'").get() as { ciphertext: string };
    expect(row.ciphertext).not.toContain(key);
    expect(await readGoogleKey(db, secret)).toBe(key);
    const response = await createGoogleHandlers({ getDatabase: async () => db, now: () => now }).settings();
    expect(JSON.stringify(await response.json())).not.toContain(key);
  });

  it("requires public policy URLs and a key to enable, and zero limits block without a request", async () => {
    const { db, settings } = await setup();
    await expect(saveGoogleSettings({ ...settings, termsUrl: "http://localhost/terms" }, undefined, false, db, secret)).rejects.toThrow();
    await saveGoogleSettings({ ...settings, monthlyLimit: 0 }, undefined, false, db, secret);
    expect(() => issueGoogleConfirmation(db, query, session, now)).toThrow(/Teto mensal/);
    await saveGoogleSettings({ ...settings, dailyLimit: 0 }, undefined, false, db, secret);
    expect(() => issueGoogleConfirmation(db, query, session, now)).toThrow(/Teto diário/);
    await saveGoogleSettings({ ...settings, enabled: false }, undefined, true, db, secret);
    expect(googleKeyConfigured(db)).toBe(false);
    await expect(saveGoogleSettings(settings, undefined, false, db, secret)).rejects.toThrow(/chave/);
  });

  it("makes exactly one identified minimal request, ignores pagination and persists no Google results", async () => {
    const { db } = await setup();
    const fetchImpl = vi.fn(async (url: URL, init: Parameters<SafeFetchImplementation>[1]) => {
      expect(url.href).toBe(GOOGLE_ENDPOINT);
      expect(url.search).toBe("");
      const headers = new Headers(init.headers as HeadersInit);
      expect(headers.get("x-goog-api-key")).toBe(key);
      expect(headers.get("x-goog-fieldmask")).toBe(GOOGLE_FIELD_MASK);
      expect(GOOGLE_FIELD_MASK).toBe("places.id,places.displayName,places.googleMapsUri,places.attributions");
      expect(JSON.parse(String(init.body))).toEqual({ textQuery: query, languageCode: "pt-BR", pageSize: 20 });
      return new Response(JSON.stringify(result));
    });
    const quote = issueGoogleConfirmation(db, query, session, now);
    expect(quote.message).toContain("Esta busca gasta 1 requisição, restam 900 neste mês (899 após esta busca)");
    expect(fetchImpl).not.toHaveBeenCalled();
    const places = await provider(db, fetchImpl).searchBusinesses({ query, sessionId: session, confirmationToken: quote.token });
    expect(places).toHaveLength(1); expect(places[0]).toMatchObject({ source: "google", name: "Negócio simulado Google" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(googleUsage(db, now)).toMatchObject({ monthUsed: 1, dayUsed: 1, monthRemaining: 899, dayRemaining: 29 });
    for (const table of ["leads", "geocode_cache", "overpass_cache"]) expect(db.native.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()).toEqual({ total: 0 });
    expect(JSON.stringify(db.native.prepare("SELECT * FROM google_confirmations").all())).not.toContain(query);
    expect(JSON.stringify(db.native.prepare("SELECT * FROM settings").all())).not.toContain(result.places[0]!.displayName.text);
  });

  it("blocks daily and monthly caps across searches, day rollover and key changes", async () => {
    const { db, settings } = await setup({ monthlyLimit: 3, dailyLimit: 2 });
    let time = now - 86400000;
    const fetchImpl = vi.fn(async () => new Response('{"places":[]}'));
    const source = provider(db, fetchImpl, () => time);
    await source.searchBusinesses(confirmed(db, time)); await source.searchBusinesses(confirmed(db, time));
    expect(() => confirmed(db, time)).toThrow(/Teto diário/);
    await saveGoogleSettings(settings, `${key}ROTATED`, false, db, secret);
    expect(() => confirmed(db, time)).toThrow(/Teto diário/);
    await saveGoogleSettings({ ...settings, enabled: false }, undefined, true, db, secret);
    expect(googleUsage(db, time).monthUsed).toBe(2);
    await saveGoogleSettings(settings, key, false, db, secret);
    expect(() => confirmed(db, time)).toThrow(/Teto diário/);
    time += 86400000;
    await source.searchBusinesses(confirmed(db, time));
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(() => confirmed(db, time)).toThrow(/Teto mensal/);
    await expect(source.searchBusinesses({ query, sessionId: session, confirmationToken: "a".repeat(43) })).rejects.toMatchObject({ code: "google_monthly_limit" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("rejects unconfirmed, replayed, expired, altered and cross-session confirmations", async () => {
    const { db } = await setup();
    const fetchImpl = vi.fn(async () => new Response('{"places":[]}'));
    const source = provider(db, fetchImpl);
    await expect(source.searchBusinesses({ query, sessionId: session, confirmationToken: "a".repeat(43) })).rejects.toMatchObject({ code: "google_confirmation_required" });
    const input = confirmed(db);
    await expect(source.searchBusinesses({ ...input, query: "another query" })).rejects.toMatchObject({ code: "google_confirmation_required" });
    await expect(source.searchBusinesses({ ...input, sessionId: "another-session" })).rejects.toMatchObject({ code: "google_confirmation_required" });
    await expect(provider(db, fetchImpl, () => now + 120_001).searchBusinesses(input)).rejects.toMatchObject({ code: "google_confirmation_required" });
    await source.searchBusinesses(input);
    await expect(source.searchBusinesses(input)).rejects.toMatchObject({ code: "google_confirmation_required" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("serializes competing confirmations and requires fresh consent when another tab spends", async () => {
    const { db } = await setup({ monthlyLimit: 2 });
    const fetchImpl = vi.fn(async () => new Response('{"places":[]}'));
    const source = provider(db, fetchImpl);
    const first = confirmed(db); const second = confirmed(db);
    const results = await Promise.allSettled([source.searchBusinesses(first), source.searchBusinesses(second)]);
    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(results.find((item) => item.status === "rejected")).toMatchObject({ reason: { code: "google_balance_changed" } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(googleUsage(db, now).monthUsed).toBe(1);
  });

  it("blocks concurrent attempts exactly at the final request", async () => {
    const { db } = await setup({ monthlyLimit: 1 });
    const fetchImpl = vi.fn(async () => new Response('{"places":[]}'));
    const source = provider(db, fetchImpl);
    const a = confirmed(db); const b = confirmed(db);
    const results = await Promise.allSettled([source.searchBusinesses(a), source.searchBusinesses(b)]);
    expect(results.filter((item) => item.status === "fulfilled")).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(googleUsage(db, now).monthUsed).toBe(1);
  });

  it("uses São Paulo day/month boundaries and rejects confirmations crossing midnight", async () => {
    const { db } = await setup();
    const before = new Date("2026-10-31T23:59:59-03:00").getTime();
    expect(googlePeriod(before)).toEqual({ day: "2026-10-31", month: "2026-10" });
    const input = confirmed(db, before);
    const fetchImpl = vi.fn(async () => new Response('{"places":[]}'));
    await expect(provider(db, fetchImpl, () => before + 2000).searchBusinesses(input)).rejects.toMatchObject({ code: "google_balance_changed" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(googlePeriod(before + 2000)).toEqual({ day: "2026-11-01", month: "2026-11" });
  });

  it("does not recover spent quota by restoring an older backup and merges higher backed-up counts", async () => {
    const { db } = await setup();
    await provider(db, async () => new Response('{"places":[]}')).searchBusinesses(confirmed(db));
    const pending = confirmed(db);
    db.native.exec("ATTACH DATABASE ':memory:' AS restore_source; CREATE TABLE restore_source.google_usage (period_type TEXT, period_key TEXT, requests INTEGER);");
    db.native.prepare("INSERT INTO restore_source.google_usage VALUES ('month', ?, 0), ('day', ?, 4)").run(googlePeriod(now).month, googlePeriod(now).day);
    mergeGoogleUsageFromBackup(db);
    expect(googleUsage(db, now)).toMatchObject({ monthUsed: 1, dayUsed: 4 });
    expect(db.native.prepare("SELECT COUNT(*) AS total FROM google_confirmations").get()).toEqual({ total: 0 });
    await expect(provider(db, async () => new Response()).searchBusinesses(pending)).rejects.toMatchObject({ code: "google_confirmation_required" });
    db.native.exec("DETACH DATABASE restore_source");
  });

  it.each([
    [429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}', "google_quota_exceeded"],
    [403, '{"error":{"status":"RESOURCE_EXHAUSTED"}}', "google_quota_exceeded"],
    [403, `{"error":{"message":"${key}"}}`, "google_access_denied"],
    [500, "busy", "google_request_failed"], [200, "invalid JSON", "google_invalid_response"],
  ])("counts HTTP %i failures once and returns only safe messages", async (status, body, code) => {
    const { db } = await setup();
    const fetchImpl = vi.fn(async () => new Response(body, { status }));
    const error = await provider(db, fetchImpl).searchBusinesses(confirmed(db)).catch((error: unknown) => error);
    expect(error).toMatchObject({ code }); expect(String(error)).not.toContain(key);
    expect(fetchImpl).toHaveBeenCalledTimes(1); expect(googleUsage(db, now).monthUsed).toBe(1);
  });

  it("does not retry redirects or transport failures and conservatively retains attempted usage", async () => {
    const { db } = await setup();
    const redirect = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://attacker.example/steal" } }));
    await expect(provider(db, redirect).searchBusinesses(confirmed(db))).rejects.toMatchObject({ code: "google_network_error" });
    expect(redirect).toHaveBeenCalledTimes(1);
    const timeout = vi.fn(async () => { throw new SafeFetchError("timeout", key); });
    await expect(provider(db, timeout).searchBusinesses(confirmed(db))).rejects.toMatchObject({ code: "google_network_error" });
    expect(timeout).toHaveBeenCalledTimes(1); expect(googleUsage(db, now).monthUsed).toBe(2);
  });

  it("rejects caller-controlled field masks and pagination before spending", async () => {
    const { db } = await setup();
    const handlers = createGoogleHandlers({ getDatabase: async () => db });
    const response = await handlers.search(new Request("http://127.0.0.1/api/google/search", { method: "POST", body: JSON.stringify({ query, confirmationToken: "a".repeat(43), pageToken: "next", fieldMask: "*" }) }));
    expect(response.status).toBe(400); expect(googleUsage(db, now).monthUsed).toBe(0);
  });

  it("parses only minimal fields and rejects unsafe links without rendering external HTML", () => {
    const places = parseGooglePlaces({ places: [{ ...result.places[0], googleMapsUri: "javascript:alert(1)", websiteUri: "https://not-requested.example", attributions: [{ provider: "<script>not executable</script>", providerUri: "https://127.0.0.1/" }] }] });
    expect(places[0]?.mapsUrl).toBeNull(); expect(places[0]?.attributions[0]?.uri).toBeNull();
    expect(places[0]).not.toHaveProperty("websiteUri");
    expect(places[0]?.attributions[0]?.name).toBe("<script>not executable</script>");
    expect(parseGooglePlaces({ places: [{ ...result.places[0], attributions: [{ provider: "Crédito", providerUri: "http://example.com/credits" }] }] })[0]?.attributions[0]?.uri).toBe("http://example.com/credits");
  });
});

