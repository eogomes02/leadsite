import { describe, expect, it } from "vitest";
import { pinSessionCookie, pinSessionUnlocked, createPreviewCapability, previewCapabilityAuthorized } from "../../lib/security/pin-session";
describe("server-side PIN sessions", () => {
  const secret = new Uint8Array(32).fill(2), now = 1_770_000_100_000, session = "session-that-is-not-a-real-secret";
  const auth = pinSessionCookie(session, "hash-v1", secret, now).split(";")[0];
  it("binds the unlock cookie to session, PIN hash and expiry", () => {
    const cookie = `leadsite-session=${session}; ${auth}`;
    expect(pinSessionUnlocked(cookie, "hash-v1", secret, now + 1)).toBe(true);
    expect(pinSessionUnlocked(cookie, "hash-v2", secret, now + 1)).toBe(false);
    expect(pinSessionUnlocked(cookie.replace(session, "another-session"), "hash-v1", secret, now + 1)).toBe(false);
    expect(pinSessionUnlocked(cookie, "hash-v1", secret, now + 12 * 3_600_000)).toBe(false);
    expect(pinSessionUnlocked(cookie + "x", "hash-v1", secret, now + 1)).toBe(false);
    expect(pinSessionUnlocked("leadsite-unlocked=true", "hash-v1", secret, now)).toBe(false);
  });
  it("only grants short-lived read access to one generated version, never APIs", () => {
    const id = "11111111-1111-4111-8111-111111111111", token = createPreviewCapability(id, "hash-v1", secret, now);
    const url = `http://127.0.0.1:3210/preview/${id}/${token}/assets/site.css`;
    expect(previewCapabilityAuthorized(new Request(url), "hash-v1", secret, now + 1)).toBe(true);
    for (const bad of [url.replace(id, "22222222-2222-4222-8222-222222222222"), url.replace("/preview/", "/api/")]) expect(previewCapabilityAuthorized(new Request(bad), "hash-v1", secret, now + 1)).toBe(false);
    expect(previewCapabilityAuthorized(new Request(url), "hash-v2", secret, now + 1)).toBe(false);
    expect(previewCapabilityAuthorized(new Request(url, { method: "POST" }), "hash-v1", secret, now + 1)).toBe(false);
    expect(previewCapabilityAuthorized(new Request(url), "hash-v1", secret, now + 3_600_001)).toBe(false);
  });
});

