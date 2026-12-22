import { createHmac, timingSafeEqual } from "node:crypto";

export type SecurityInput = {
  method: string;
  url: string;
  host: string | null;
  origin: string | null;
  fetchSite: string | null;
  sessionId: string | null;
  csrfToken: string | null;
};

export type GuardFailureCode = "invalid_host" | "invalid_origin" | "invalid_fetch_site" | "csrf_required";
export type GuardResult = { ok: true } | { ok: false; code: GuardFailureCode };

export function createCsrfToken(sessionId: string, secret: Uint8Array): string {
  return createHmac("sha256", secret).update(sessionId, "utf8").digest("base64url");
}

export function evaluateRequestSecurity(input: SecurityInput, secret: Uint8Array): GuardResult {
  const target = parseLocalUrl(input.url);
  const requestHost = parseAllowedHost(input.host);
  if (!target || !requestHost || (target.port && Number(target.port) !== requestHost.port)) {
    return { ok: false, code: "invalid_host" };
  }

  if (input.method === "GET" || input.method === "HEAD") return { ok: true };
  if (!input.origin) return { ok: false, code: "invalid_origin" };
  try {
    const origin = new URL(input.origin);
    if (origin.protocol !== target.protocol || origin.host.toLowerCase() !== input.host?.toLowerCase() || origin.username || origin.password) {
      return { ok: false, code: "invalid_origin" };
    }
  } catch {
    return { ok: false, code: "invalid_origin" };
  }
  if (input.fetchSite !== "same-origin" && input.fetchSite !== "none") {
    return { ok: false, code: "invalid_fetch_site" };
  }
  if (!input.sessionId || !/^[A-Za-z0-9_-]{20,128}$/.test(input.sessionId) || !input.csrfToken) {
    return { ok: false, code: "csrf_required" };
  }
  const expected = Buffer.from(createCsrfToken(input.sessionId, secret));
  const received = Buffer.from(input.csrfToken);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return { ok: false, code: "csrf_required" };
  }
  return { ok: true };
}

export function sessionFromCookie(cookieHeader: string | null): string | null {
  const cookie = cookieHeader?.split(";").map((part) => part.trim()).find((part) => part.startsWith("leadsite-session="));
  return cookie ? cookie.slice("leadsite-session=".length) || null : null;
}

function parseLocalUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" || (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")) return null;
    return url;
  } catch {
    return null;
  }
}

function parseAllowedHost(host: string | null): { name: "localhost" | "127.0.0.1"; port: number } | null {
  if (!host) return null;
  const match = /^(localhost|127\.0\.0\.1):([0-9]{1,5})$/i.exec(host);
  if (!match?.[1] || !match[2]) return null;
  const port = Number(match[2]);
  if (port <= 0 || port > 65535) return null;
  return { name: match[1].toLowerCase() as "localhost" | "127.0.0.1", port };
}

