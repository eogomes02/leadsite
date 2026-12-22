import { mkdtemp, mkdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "../../lib/security/crypto";
import { createCsrfToken, evaluateRequestSecurity, sessionFromCookie } from "../../lib/security/guards";
import { clearRateLimitsForTests, consumeRateLimit } from "../../lib/security/rate-limit";
import { hashPin, verifyPin } from "../../lib/security/pin";
import { resolveWithin } from "../../lib/security/path-guard";

const secret = Buffer.alloc(32, 17);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function safeSettingsRequest(overrides: Partial<Parameters<typeof evaluateRequestSecurity>[0]> = {}) {
  const sessionId = "valid-session-identifier-123456";
  return {
    url: "http://127.0.0.1:3210/api/settings",
    method: "PUT",
    host: "127.0.0.1:3210",
    origin: "http://127.0.0.1:3210",
    fetchSite: "same-origin",
    sessionId,
    csrfToken: createCsrfToken(sessionId, secret),
    ...overrides,
  };
}

describe("request guards", () => {
  it("accepts same-origin mutations with the session-bound HMAC token", () => {
    expect(evaluateRequestSecurity(safeSettingsRequest(), secret).ok).toBe(true);
  });

  it.each([
    ["a forged Host", { host: "127.0.0.1.evil.test:3210" }],
    ["a missing Origin", { origin: null }],
    ["a foreign Origin", { origin: "https://attacker.example" }],
    ["a cross-site fetch", { fetchSite: "cross-site" }],
    ["a missing token", { csrfToken: null }],
    ["a wrong token", { csrfToken: "wrong-token-value" }],
  ])("rejects %s", (_label, overrides) => {
    expect(evaluateRequestSecurity(safeSettingsRequest(overrides), secret).ok).toBe(false);
  });

  it("allows safe reads without a CSRF token while still validating Host", () => {
    const read = safeSettingsRequest({ method: "GET", origin: null, fetchSite: null, sessionId: null, csrfToken: null });
    expect(evaluateRequestSecurity(read, secret).ok).toBe(true);
    expect(evaluateRequestSecurity({ ...read, method: "HEAD" }, secret).ok).toBe(true);
    expect(evaluateRequestSecurity({ ...read, host: "evil.example" }, secret).ok).toBe(false);
  });

  it.each([
    ["a non-loopback URL", { url: "http://192.168.1.20:3210/api/settings" }],
    ["a missing Host", { host: null }],
    ["an invalid port", { host: "127.0.0.1:70000" }],
    ["a mismatched port", { host: "127.0.0.1:3211" }],
    ["an invalid origin", { origin: "not a URL" }],
    ["an origin with credentials", { origin: "http://user:pass@127.0.0.1:3210" }],
    ["a same-site but cross-origin fetch", { fetchSite: "same-site" }],
    ["an invalid session", { sessionId: "short" }],
  ])("rejects %s", (_label, overrides) => {
    expect(evaluateRequestSecurity(safeSettingsRequest(overrides), secret).ok).toBe(false);
  });

  it("reads only the LeadSite session cookie", () => {
    expect(sessionFromCookie(null)).toBeNull();
    expect(sessionFromCookie("other=1; leadsite-session=abc_123; theme=dark")).toBe("abc_123");
    expect(sessionFromCookie("leadsite-session=; other=1")).toBeNull();
    expect(sessionFromCookie("not-leadsite-session=bad")).toBeNull();
  });
});

describe("file path guard", () => {
  it("permits a path inside its root and rejects traversal, absolute escape and null bytes", async () => {
    const root = await mkdtemp(join(tmpdir(), "leadsite-path-"));
    temporaryDirectories.push(root);
    expect(await resolveWithin(root, "uploads/logo.webp")).toBe(join(root, "uploads", "logo.webp"));
    expect(await resolveWithin(root, ".")).toBe(root);
    await expect(resolveWithin(root, "../outside.txt")).rejects.toThrow();
    await expect(resolveWithin(root, join(tmpdir(), "outside.txt"))).rejects.toThrow();
    await expect(resolveWithin(root, "bad\0name.txt")).rejects.toThrow();
  });

  it("rejects a symlink that points outside the allowed directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "leadsite-path-root-"));
    const outside = await mkdtemp(join(tmpdir(), "leadsite-path-outside-"));
    temporaryDirectories.push(root, outside);
    await mkdir(join(outside, "files"));
    await symlink(outside, join(root, "escape"), "junction");
    await expect(resolveWithin(root, "escape/files/secret.txt")).rejects.toThrow();
  });
});

describe("secret encryption, PINs and rate limits", () => {
  it("encrypts secrets with authenticated AES-256-GCM and detects tampering", () => {
    const encrypted = encryptSecret("api-secret-value", secret);
    expect(decryptSecret(encrypted, secret)).toBe("api-secret-value");
    const [version, iv, tagText, ciphertext] = encrypted.split(".");
    const tag = Buffer.from(tagText ?? "", "base64url");
    tag[0] = (tag[0] ?? 0) ^ 1;
    const altered = `${version}.${iv}.${tag.toString("base64url")}.${ciphertext}`;
    expect(() => decryptSecret(altered, secret)).toThrow();
    expect(() => encryptSecret("value", Buffer.alloc(16))).toThrow();
    expect(() => decryptSecret("v2.a.b.c", secret)).toThrow();
    expect(() => decryptSecret("v1.a.b.c", secret)).toThrow();
  });

  it("stores only a salted scrypt hash for the optional PIN", async () => {
    const hash = await hashPin("4826");
    expect(hash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
    expect(hash).not.toBe("4826");
    expect(await verifyPin("4826", hash)).toBe(true);
    expect(await verifyPin("0000", hash)).toBe(false);
    expect(await verifyPin("4826", "bad-format")).toBe(false);
    expect(await verifyPin("abc", hash)).toBe(false);
    await expect(hashPin("123")).rejects.toThrow();
  });

  it("limits requests inside the window and reopens after expiry", () => {
    clearRateLimitsForTests();
    const options = { limit: 2, windowMs: 1000 };
    expect(consumeRateLimit("search", options, 100).allowed).toBe(true);
    expect(consumeRateLimit("search", options, 200).allowed).toBe(true);
    expect(consumeRateLimit("search", options, 300).allowed).toBe(false);
    expect(consumeRateLimit("search", options, 1200).allowed).toBe(true);
    expect(consumeRateLimit("search", options, 1200).remaining).toBe(0);
  });

  it("prunes expired entries once the in-memory map reaches 500 keys", () => {
    clearRateLimitsForTests();
    for (let index = 0; index < 500; index += 1) consumeRateLimit("expired-" + index, { limit: 1, windowMs: 1 }, 0);
    expect(consumeRateLimit("fresh", { limit: 1, windowMs: 1000 }, 2).allowed).toBe(true);
    expect(consumeRateLimit("fresh", { limit: 1, windowMs: 1000 }, 3).remaining).toBe(0);
  });

  it("increases the PIN lockout after each failed attempt and clears it on success", async () => {
    const { getPinLock, recordPinAttempt } = await import("../../lib/security/pin");
    recordPinAttempt("browser", false, 100);
    expect(getPinLock("browser", 200).retryAfterMs).toBe(400);
    recordPinAttempt("browser", false, 600);
    expect(getPinLock("browser", 700).retryAfterMs).toBe(900);
    recordPinAttempt("browser", true, 800);
    expect(getPinLock("browser", 801).locked).toBe(false);
  });
});

