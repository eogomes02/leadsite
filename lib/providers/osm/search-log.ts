import { appendFile, mkdir, rename, stat } from "node:fs/promises";
import { getDataDirectory } from "@/lib/security/secret-file";
import { resolveWithin } from "@/lib/security/path-guard";
import type { SearchSource } from "./search-provenance";
export type SearchAudit = {
  event: "search_completed"; requestId: string; checkedAt: string; entryPoint: "api/search";
  requestedProvider?: "overpass" | "osm-local"; region?: string; stage: "validation" | "geocoding" | "businesses";
  area?: { lat: number; lon: number; radiusM: number; categories: string[]; limit: number };
  source?: SearchSource; durationMs: number; resultCount: number; totalMatches: number | null; status: number; errorCode: string | null;
  errorMessage?: string | null;
  endpoints?: { endpoint: string; state: string; detail: string; elapsedMs: number }[];
};
export type SearchTrace = Pick<SearchAudit, "requestedProvider" | "region" | "stage" | "area" | "source">;
let queue = Promise.resolve(), pending = 0;
// Local, bounded journal. No lead fields, raw queries, credentials or response bodies.
export function writeSearchLog(event: SearchAudit, dataDirectory = getDataDirectory()): Promise<void> {
  if (pending >= 100) return Promise.resolve();
  pending++;
  queue = queue.then(async () => {
    await mkdir(dataDirectory, { recursive: true });
    const root = await resolveWithin(dataDirectory, "logs"); await mkdir(root, { recursive: true });
    const file = await resolveWithin(root, "search.ndjson"), previous = await resolveWithin(root, "search.previous.ndjson");
    const size = await stat(file).then((s) => s.size, (e: NodeJS.ErrnoException) => { if (e.code !== "ENOENT") throw e; return 0; });
    if (size >= 2 * 1024 ** 2) await rename(file, previous);
    await appendFile(file, JSON.stringify(event) + "\n", { mode: 0o600 });
  }).catch(() => { process.stderr.write('{"event":"search_log_write_failed"}\n'); }).finally(() => { pending--; });
  return queue;
}

