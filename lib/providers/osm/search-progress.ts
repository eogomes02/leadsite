import { z } from "zod";
export const SEARCH_TIMEOUT_MS = 60_000;
export const searchProgressSchema = z.object({
  phase: z.enum(["preparing", "geocoding", "overpass", "backoff"]), current: z.number().int().min(0).max(6), total: z.number().int().min(0).max(6), elapsedMs: z.number().nonnegative(),
  endpoints: z.array(z.object({ endpoint: z.url().max(2000), index: z.number().int().min(1).max(6), state: z.enum(["waiting", "running", "failed", "ok", "skipped", "cancelled"]), detail: z.string().max(500), elapsedMs: z.number().nonnegative() })).max(6),
  cache: z.object({ savedAt: z.number() }).nullable().optional(),
});
export type SearchProgress = z.infer<typeof searchProgressSchema>;
export type SearchObserver = (progress: SearchProgress) => void;
export function finishSearchProgress(progress: SearchProgress, detail: string): SearchProgress {
  return { ...progress, endpoints: progress.endpoints.map((row) => row.state === "running" ? { ...row, state: "failed", detail } : row.state === "waiting" ? { ...row, state: "skipped", detail: `Não tentado: ${detail}` } : row) };
}

