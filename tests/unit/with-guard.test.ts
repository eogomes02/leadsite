import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

let temporaryDirectory: string | undefined;

afterEach(async () => {
  await (await import("../../lib/db")).closeDatabase();
  vi.unstubAllEnvs();
  vi.resetModules();
  if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true });
  temporaryDirectory = undefined;
});

async function createGuardedHandler(throwOnCall = false) {
  temporaryDirectory = await mkdtemp(join(tmpdir(), "leadsite-guard-"));
  vi.stubEnv("LEADSITE_DATA_DIR", temporaryDirectory);
  vi.resetModules();
  const [{ withGuard }, { readAppSecret }, { createCsrfToken }] = await Promise.all([
    import("../../lib/security/with-guard"),
    import("../../lib/security/secret-file"),
    import("../../lib/security/guards"),
  ]);
  const secret = await readAppSecret();
  const session = "valid-session-identifier-123456";
  const token = createCsrfToken(session, secret);
  const handler = withGuard(async () => {
    if (throwOnCall) throw new Error("internal details");
    return Response.json({ ok: true });
  });
  const validHeaders = {
    Host: "127.0.0.1:3210",
    Origin: "http://127.0.0.1:3210",
    "Sec-Fetch-Site": "same-origin",
    Cookie: "leadsite-session=" + session,
    "X-LeadSite-CSRF": token,
  };
  return { handler, validHeaders };
}

describe("withGuard route wrapper", () => {
  it("accepts guarded reads and valid same-origin mutations", async () => {
    const { handler, validHeaders } = await createGuardedHandler();
    const read = await handler(new Request("http://127.0.0.1:3210/api/test", { headers: { Host: validHeaders.Host } }));
    const mutation = await handler(new Request("http://127.0.0.1:3210/api/test", { method: "POST", headers: validHeaders }));
    expect(read.status).toBe(200);
    expect(mutation.status).toBe(200);
    expect(await mutation.json()).toEqual({ ok: true });
  });

  it("rejects invalid security headers and oversized mutation bodies before calling the handler", async () => {
    const { handler, validHeaders } = await createGuardedHandler();
    const forbidden = await handler(new Request("http://127.0.0.1:3210/api/test", {
      method: "POST", headers: { ...validHeaders, Origin: "https://attacker.example" },
    }));
    const oversized = await handler(new Request("http://127.0.0.1:3210/api/test", {
      method: "POST", headers: { ...validHeaders, "Content-Length": "1000001" },
    }));
    expect(forbidden.status).toBe(403);
    expect(oversized.status).toBe(413);
  });

  it("returns a standard error when a guarded handler throws", async () => {
    const { handler, validHeaders } = await createGuardedHandler(true);
    const response = await handler(new Request("http://127.0.0.1:3210/api/test", { headers: { Host: validHeaders.Host } }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ error: { code: "internal_error" } });
  });
});

