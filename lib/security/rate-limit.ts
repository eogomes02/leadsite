type RateLimitEntry = { count: number; resetAt: number };
type RateLimitOptions = { limit: number; windowMs: number };
type RateLimitResult = { allowed: boolean; remaining: number; retryAfterMs: number };

const entries = new Map<string, RateLimitEntry>();

export function consumeRateLimit(key: string, options: RateLimitOptions, now = Date.now()): RateLimitResult {
  const existing = entries.get(key);
  const current = !existing || existing.resetAt <= now ? { count: 0, resetAt: now + options.windowMs } : existing;
  if (current.count >= options.limit) return { allowed: false, remaining: 0, retryAfterMs: current.resetAt - now };
  current.count += 1;
  entries.set(key, current);
  pruneExpired(now);
  return { allowed: true, remaining: options.limit - current.count, retryAfterMs: 0 };
}

export function clearRateLimitsForTests() {
  entries.clear();
}

function pruneExpired(now: number) {
  if (entries.size < 500) return;
  for (const [key, value] of entries) if (value.resetAt <= now) entries.delete(key);
}

