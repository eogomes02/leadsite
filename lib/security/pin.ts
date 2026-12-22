import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const attempts = new Map<string, { failures: number; lockedUntil: number }>();

export async function hashPin(pin: string, salt = randomBytes(16).toString("hex")): Promise<string> {
  if (!/^\d{4,8}$/.test(pin)) throw new Error("O PIN deve ter de 4 a 8 números.");
  const derived = await scrypt(pin, salt, 64) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPin(pin: string, storedHash: string): Promise<boolean> {
  const [salt, expectedHex, extra] = storedHash.split(":");
  if (!salt || !expectedHex || extra !== undefined || !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(expectedHex)) return false;
  if (!/^\d{4,8}$/.test(pin)) return false;
  const actual = await scrypt(pin, salt, 64) as Buffer;
  const expected = Buffer.from(expectedHex, "hex");
  return timingSafeEqual(actual, expected);
}

export function getPinLock(key: string, now = Date.now()) {
  const current = attempts.get(key);
  if (!current || current.lockedUntil <= now) return { locked: false, retryAfterMs: 0 };
  return { locked: true, retryAfterMs: current.lockedUntil - now };
}

export function recordPinAttempt(key: string, succeeded: boolean, now = Date.now()) {
  if (succeeded) {
    attempts.delete(key);
    return;
  }
  const failures = (attempts.get(key)?.failures ?? 0) + 1;
  const delay = Math.min(30_000, 500 * 2 ** Math.min(failures - 1, 6));
  attempts.set(key, { failures, lockedUntil: now + delay });
}

