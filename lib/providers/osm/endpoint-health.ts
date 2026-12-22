import { z } from "zod";
import { getDatabase, type AppDatabase } from "@/lib/db";

const resultSchema = z.object({
  endpoint: z.url(), checkedAt: z.number(), status: z.number().nullable(), errorType: z.string().nullable(),
  detail: z.string(), latencyMs: z.number(), responseBytes: z.number().nullable(), retryAt: z.number(), success: z.boolean(),
});
export type EndpointResult = z.infer<typeof resultSchema>;
const historySchema = z.array(resultSchema).max(240);
const key = "overpass_endpoint_health";
const recentMs = 24 * 60 * 60 * 1000;

export async function endpointHistory(database?: AppDatabase, now = Date.now()): Promise<EndpointResult[]> {
  const db = database ?? await getDatabase();
  const row = db.native.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  try { return historySchema.parse(JSON.parse(row?.value ?? "[]")).filter((item) => now - item.checkedAt < recentMs); }
  catch { return []; }
}

export async function recordEndpointResult(result: EndpointResult, database?: AppDatabase): Promise<void> {
  const db = database ?? await getDatabase();
  db.native.transaction(() => {
    const row = db.native.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    let history: EndpointResult[] = [];
    try { history = historySchema.parse(JSON.parse(row?.value ?? "[]")); } catch { /* Ignore corrupt diagnostic history. */ }
    const same = history.filter((item) => item.endpoint === result.endpoint).slice(-19);
    const other = history.filter((item) => item.endpoint !== result.endpoint && result.checkedAt - item.checkedAt < recentMs);
    const next = [...other, ...same, resultSchema.parse(result)].slice(-240);
    db.native.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(key, JSON.stringify(next), result.checkedAt);
  })();
}

export function orderedEndpoints(endpoints: string[], history: EndpointResult[], now: number): string[] {
  const samples = (endpoint: string) => history.filter((item) => item.endpoint === endpoint && now - item.checkedAt < recentMs).slice(-20);
  const score = (endpoint: string) => {
    const recent = samples(endpoint);
    return (recent.filter((item) => item.success).length + 1) / (recent.length + 2);
  };
  return endpoints.filter((endpoint) => (samples(endpoint).at(-1)?.retryAt ?? 0) <= now)
    .sort((a, b) => score(b) - score(a) || endpoints.indexOf(a) - endpoints.indexOf(b));
}

export function retryDelay(history: EndpointResult[], endpoint: string, status: number | null): number {
  let failures = 0;
  for (const item of history.filter((item) => item.endpoint === endpoint).reverse()) {
    if (item.success) break;
    failures += 1;
  }
  return Math.max(status === 406 || status === 429 ? 30_000 : 2_000, Math.min(120_000, 2_000 * 2 ** Math.min(failures, 6)));
}

