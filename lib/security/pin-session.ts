import { createHmac, timingSafeEqual } from "node:crypto";
import { sessionFromCookie } from "./guards";
const lifetime = 12 * 60 * 60;
function signature(session: string, hash: string, expiry: number, secret: Uint8Array) { return createHmac("sha256", secret).update(`pin-unlock:v1:${session}:${hash}:${expiry}`).digest("base64url"); }
export function pinSessionUnlocked(cookie: string | null, hash: string, secret: Uint8Array, now = Date.now()) {
  const session = sessionFromCookie(cookie);
  const token = cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith("leadsite-unlock="))?.slice("leadsite-unlock=".length);
  if (!session || !token) return false;
  const [expires, mac, extra] = token.split("."), expiry = Number(expires);
  if (extra || !mac || !Number.isInteger(expiry) || expiry <= now || expiry > now + lifetime * 1000) return false;
  const expected = Buffer.from(signature(session, hash, expiry, secret)), actual = Buffer.from(mac);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
export function pinSessionCookie(session: string, hash: string, secret: Uint8Array, now = Date.now()) { const expiry = now + lifetime * 1000; return `leadsite-unlock=${expiry}.${signature(session, hash, expiry, secret)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${lifetime}`; }
export const clearPinSessionCookie = "leadsite-unlock=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0";
function previewMac(version: string, hash: string, expiry: number, secret: Uint8Array) { return createHmac("sha256", secret).update(`preview-read:v1:${version}:${hash}:${expiry}`).digest("base64url"); }
export function createPreviewCapability(version: string, hash: string, secret: Uint8Array, now = Date.now()) { const expiry = now + 3_600_000; return `access-${expiry}.${previewMac(version, hash, expiry, secret)}`; }
export function previewCapabilityAuthorized(request: Request, hash: string, secret: Uint8Array, now = Date.now()) {
  if (!["GET", "HEAD"].includes(request.method)) return false;
  const match = /^\/preview\/([a-f0-9-]{36})\/access-(\d{10,16})\.([A-Za-z0-9_-]{43})\/.+$/.exec(new URL(request.url).pathname);
  if (!match) return false;
  const expiry = Number(match[2]); if (expiry <= now || expiry > now + 3_600_000) return false;
  const expected = Buffer.from(previewMac(match[1]!, hash, expiry, secret)), actual = Buffer.from(match[3]!);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

