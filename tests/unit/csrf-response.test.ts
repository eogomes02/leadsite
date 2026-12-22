import { describe, expect, it } from "vitest";
import { createCsrfResponse } from "../../lib/security/csrf-response";
import { createCsrfToken } from "../../lib/security/guards";

const secret = Buffer.alloc(32, 9);

describe("CSRF bootstrap response", () => {
  it("reuses a valid session and marks the cookie HttpOnly, SameSite, and non-cacheable", async () => {
    const session = "valid-session-identifier-123456";
    const response = createCsrfResponse(new Request("http://127.0.0.1:3210/api/csrf"), session, secret);
    const body = await response.json() as { token: string };
    expect(body.token).toBe(createCsrfToken(session, secret));
    expect(response.headers.get("cache-control")).toBe("no-store, max-age=0");
    expect(response.headers.get("set-cookie")).toContain("leadsite-session=" + session);
    expect(response.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Strict");
    expect(response.headers.get("set-cookie")).not.toContain("Secure");
  });

  it.each([null, "short", "invalid/session/value"])("replaces an invalid session value: %s", async (session) => {
    const response = createCsrfResponse(new Request("https://127.0.0.1:3210/api/csrf"), session, secret);
    const body = await response.json() as { token: string };
    const cookie = response.headers.get("set-cookie") ?? "";
    const generated = /leadsite-session=([A-Za-z0-9_-]{40,})/.exec(cookie)?.[1];
    expect(generated).toBeTruthy();
    expect(body.token).toBe(createCsrfToken(generated!, secret));
    expect(cookie).toContain("Secure");
  });
});

