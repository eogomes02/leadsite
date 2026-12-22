import { afterEach, describe, expect, it, vi } from "vitest";
import { createPinnedLookup, isPublicAddress, SafeFetchError, safeFetch } from "../../lib/security/safe-fetch";

afterEach(() => vi.unstubAllEnvs());

describe("safe third-party fetch", () => {
  it.each([
    "http://127.0.0.1/",
    "http://localhost/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.1.2.3/",
    "http://100.64.0.1/",
    "http://192.0.0.1/",
    "http://198.18.0.1/",
    "http://224.0.0.1/",
    "http://240.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://127.1/",
  ])("blocks private or non-public destination %s", async (url) => {
    await expect(safeFetch(url)).rejects.toBeInstanceOf(SafeFetchError);
  });

  it.each(["file:///C:/Windows/win.ini", "gopher://127.0.0.1/", "http://user:pass@example.com/", "http://example.com:8080/"])(
    "blocks unsafe URL form %s",
    async (url) => { await expect(safeFetch(url)).rejects.toBeInstanceOf(SafeFetchError); },
  );

  it.each([
    "0.1.2.3", "10.0.0.1", "172.16.0.1", "192.0.0.2", "192.168.1.1", "198.19.0.1",
    "100.64.0.1", "169.254.169.254", "224.0.0.1", "240.0.0.1", "255.255.255.255",
    "::", "::1", "fc00::1", "fe80::1", "ff02::1", "ff00::1", "64:ff9b::1", "64:ff9b::808:808",
    "::ffff:127.0.0.1", "::ffff:8.8.8.8",
  ])(
    "classifies %s as non-public",
    (address) => expect(isPublicAddress(address)).toBe(false),
  );

  it("rejects a public-looking hostname when DNS resolves it to a private address", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const fetchImpl = vi.fn(async () => new Response("unexpected"));
    await expect(safeFetch("https://fixture.test/", {}, {
      fetchImpl,
      resolveImpl: async () => [{ address: "10.1.2.3", family: 4 }],
    })).rejects.toMatchObject({ code: "unsafe_address" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("revalidates redirects before connecting to their destination", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { location: "http://127.0.0.1/admin" } }));
    await expect(safeFetch("https://fixture.test/", {}, { fetchImpl })).rejects.toMatchObject({ code: "unsafe_address" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("stops after three redirects", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const fetchImpl = vi.fn(async (url: URL) => new Response(null, { status: 302, headers: { location: "/next?from=" + url.pathname } }));
    await expect(safeFetch("https://fixture.test/", {}, { fetchImpl })).rejects.toMatchObject({ code: "redirect_limit" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("changes POST to GET on 302 and drops the original body", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    let requests = 0;
    const fetchImpl = vi.fn(async (_url, init) => {
      requests += 1;
      return requests === 1
        ? new Response(null, { status: 302, headers: { location: "/next" } })
        : new Response(String(init.method) + ":" + String(init.body ?? "empty"));
    });
    const response = await safeFetch("https://fixture.test/start", { method: "POST", body: "payload" }, { fetchImpl });
    expect(Buffer.from(response.body).toString("utf8")).toBe("GET:empty");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects a redirect without a Location header", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    await expect(safeFetch("https://fixture.test/", {}, {
      fetchImpl: async () => new Response(null, { status: 302 }),
    })).rejects.toMatchObject({ code: "network_error" });
  });

  it("accepts only public resolver results before using a test fixture fetcher", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const fetchImpl = vi.fn(async () => new Response("fixture"));
    const resolveImpl = vi.fn(async () => [{ address: "93.184.216.34", family: 4 as const }]);
    const response = await safeFetch("https://fixture.test/", {}, { fetchImpl, resolveImpl });
    expect(response.status).toBe(200);
    expect(resolveImpl).toHaveBeenCalledWith("fixture.test");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("allows an explicitly allowlisted local fixture only in the test runtime", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "127.0.0.1");
    const fetchImpl = vi.fn(async () => new Response("fixture"));
    const response = await safeFetch("http://127.0.0.1:3210/fixture", {}, { fetchImpl });
    expect(Buffer.from(response.body).toString("utf8")).toBe("fixture");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("limits the response body while streaming", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const fetchImpl = async () => new Response(new Uint8Array(4));
    await expect(safeFetch("https://fixture.test/", {}, { fetchImpl, maxBytes: 3 })).rejects.toMatchObject({ code: "body_too_large" });
  });

  it("rejects a declared oversized body and handles empty bodies", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    await expect(safeFetch("https://fixture.test/", {}, {
      fetchImpl: async () => new Response("large", { headers: { "content-length": "10" } }),
      maxBytes: 5,
    })).rejects.toMatchObject({ code: "body_too_large" });
    const empty = await safeFetch("https://fixture.test/", {}, { fetchImpl: async () => new Response(null, { status: 204 }) });
    expect(empty.body).toHaveLength(0);
  });

  it("reports cancellation when a caller aborts without a typed timeout reason", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const controller = new AbortController();
    controller.abort(new Error("caller cancelled"));
    await expect(safeFetch("https://fixture.test/", {}, {
      fetchImpl: async () => new Response("unexpected"),
      signal: controller.signal,
    })).rejects.toMatchObject({ code: "aborted" });
  });

  it("pins both scalar and array DNS callbacks to the validated address", async () => {
    const lookup = createPinnedLookup({ address: "93.184.216.34", family: 4 });
    const scalar = await new Promise<{ error: NodeJS.ErrnoException | null; address: string; family: number }>((resolve) => {
      lookup("fixture.test", {}, (error, address, family) => resolve({ error, address: String(address), family: family ?? 0 }));
    });
    const all = await new Promise<{ error: NodeJS.ErrnoException | null; addresses: string | { address: string; family: number }[] }>((resolve) => {
      lookup("fixture.test", { all: true, verbatim: true }, (error, addresses) => resolve({ error, addresses }));
    });
    expect(scalar).toEqual({ error: null, address: "93.184.216.34", family: 4 });
    expect(all).toEqual({ error: null, addresses: [{ address: "93.184.216.34", family: 4 }] });
  });

  it("does not read error bodies when the caller only needs the status", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    const response = await safeFetch("https://fixture.test/", {}, {
      fetchImpl: async () => new Response(new Uint8Array(4), { status: 503 }),
      maxBytes: 2,
      skipErrorBodies: true,
    });
    expect(response.status).toBe(503);
    expect(response.body).toHaveLength(0);
  });

  it("enforces a total timeout even when a test fetcher ignores its signal", async () => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    await expect(safeFetch("https://fixture.test/", {}, {
      fetchImpl: () => new Promise<Response>(() => undefined),
      timeoutMs: 5,
    })).rejects.toMatchObject({ code: "timeout" });
  });

  it.each([
    ["ENOTFOUND", "dns_error"],
    ["ECONNREFUSED", "connection_refused"],
    ["CERT_HAS_EXPIRED", "tls_error"],
    ["ERR_SSL_CERTIFICATE_VERIFY_FAILED", "tls_error"],
    ["ERR_SSL_WRONG_VERSION_NUMBER", "network_error"],
    ["ECONNRESET", "network_error"],
  ] as const)("classifies network error %s for analyzer policy", async (causeCode, expectedCode) => {
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "fixture.test");
    await expect(safeFetch("https://fixture.test/", {}, {
      fetchImpl: async () => { throw Object.assign(new Error("network error"), { cause: { code: causeCode } }); },
    })).rejects.toMatchObject({ code: expectedCode });
  });

  it("ignores the fixture allowlist and injected fetch in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("LEADSITE_TEST_FETCH_ALLOWLIST", "127.0.0.1");
    const fetchImpl = vi.fn(async () => new Response("unexpected"));
    await expect(safeFetch("http://127.0.0.1/", {}, { fetchImpl })).rejects.toMatchObject({ code: "unsafe_address" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

