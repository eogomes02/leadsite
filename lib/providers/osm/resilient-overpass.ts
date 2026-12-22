import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { AppDatabase } from "@/lib/db";
import type { SafeFetchOptions } from "@/lib/security/safe-fetch";
import { attemptOverpass } from "./overpass-request";
import { endpointHistory, orderedEndpoints, recordEndpointResult, retryDelay } from "./endpoint-health";
import { createSearchDeadline, SearchTimeoutError, waitForSearch } from "./search-deadline";
import { finishSearchProgress, type SearchObserver, type SearchProgress } from "./search-progress";

const responseSchema = z.object({ elements: z.array(z.unknown()).max(5_000), remark: z.string().optional() }).passthrough();
type Options = SafeFetchOptions & { database?: AppDatabase; now?: () => number; wait?: (ms: number, signal?: AbortSignal) => Promise<void>; deadlineAt?: number; onProgress?: SearchObserver };

export async function resilientOverpass(endpoints: string[], query: string, contact: string, options: Options = {}) {
  const budget = createSearchDeadline(options.signal, options.deadlineAt);
  try { return await waitForSearch(runOverpass(endpoints, query, contact, { ...options, signal: budget.signal, deadlineAt: budget.deadlineAt }), budget.signal); }
  finally { budget.dispose(); }
}
async function runOverpass(endpoints: string[], query: string, contact: string, options: Options) {
  const now = options.now ?? Date.now;
  const wait = options.wait ?? ((ms: number, signal?: AbortSignal) => delay(ms, undefined, signal ? { signal } : {}));
  const history = await endpointHistory(options.database, now());
  const eligible = orderedEndpoints(endpoints, history, now());
  const ordered = [...eligible, ...endpoints.filter((endpoint) => !eligible.includes(endpoint))];
  const rows: SearchProgress["endpoints"] = ordered.map((endpoint, index) => ({ endpoint, index: index + 1, state: eligible.includes(endpoint) ? "waiting" : "skipped", detail: eligible.includes(endpoint) ? "Aguardando tentativa." : `Em pausa após falha recente: ${history.filter((item) => item.endpoint === endpoint).at(-1)?.detail ?? "aguarde"}`, elapsedMs: 0 }));
  const begun = Date.now();
  const emit = (phase: SearchProgress["phase"], current = 0) => options.onProgress?.({ phase, current, total: rows.length, elapsedMs: Date.now() - begun, endpoints: rows.map((row) => ({ ...row })) });
  emit("overpass");
  const retries: { endpoint: string; retryAt: number }[] = [];
  const started = now();
  let lastDetail = "As fontes estão em pausa após falhas recentes. Aguarde e tente novamente.";
  let rejection: string | undefined;
  for (let round = 0; round < 2; round += 1) {
    const candidates = round === 0 ? eligible.map((endpoint) => ({ endpoint, retryAt: 0 })) : retries;
    for (const [candidateIndex, candidate] of candidates.entries()) {
      options.signal?.throwIfAborted();
      const row = rows.find((item) => item.endpoint === candidate.endpoint)!;
      const remainingWait = Math.max(0, candidate.retryAt - now());
      if (Date.now() + remainingWait >= options.deadlineAt!) continue;
      if (remainingWait) { emit("backoff", row.index); await wait(remainingWait, options.signal); }
      row.state = "running"; row.detail = "Consulta em andamento."; emit("overpass", row.index);
      const remaining = options.deadlineAt! - Date.now();
      if (remaining <= 0) throw new SearchTimeoutError();
      // Give each remaining endpoint a turn instead of spending the whole budget on the first two.
      const timeoutMs = Math.max(1, Math.min(30_000, options.timeoutMs ?? 30_000, Math.floor(remaining / (candidates.length - candidateIndex))));
      const attempt = await attemptOverpass(candidate.endpoint, query, contact, { ...options, timeoutMs });
      if (options.signal?.aborted) {
        const progress = finishSearchProgress({ phase: "overpass", current: row.index, total: rows.length, elapsedMs: Date.now() - begun, endpoints: rows }, options.signal.reason instanceof SearchTimeoutError ? "Prazo total de 60 s atingido." : "Busca cancelada pelo usuário.");
        options.onProgress?.(progress); throw options.signal.reason;
      }
      const result = attempt.diagnostic;
      result.checkedAt = now();
      let payload: z.infer<typeof responseSchema> | undefined;
      if (result.success && attempt.response) {
        try {
          payload = responseSchema.parse(JSON.parse(Buffer.from(attempt.response.body).toString("utf8")));
          if (payload.remark) throw new Error(payload.remark);
        } catch {
          result.success = false;
          result.errorType = "invalid_source_response";
          result.detail = "A fonte retornou JSON inválido, incompleto ou com erro de execução.";
        }
      }
      let backoff = result.success ? 0 : retryDelay(history, candidate.endpoint, result.status);
      const retryAfter = attempt.response?.headers.get("retry-after");
      if (!result.success && retryAfter) {
        const seconds = Number(retryAfter);
        const until = Number.isFinite(seconds) ? now() + seconds * 1000 : Date.parse(retryAfter);
        if (Number.isFinite(until)) backoff = Math.max(backoff, until - now());
      }
      result.retryAt = result.success ? 0 : now() + backoff;
      await recordEndpointResult(result, options.database);
      history.push(result);
      row.state = result.success ? "ok" : "failed"; row.elapsedMs = result.latencyMs;
      row.detail = result.errorType === "timeout" ? `timeout: ${result.detail}` : result.detail;
      emit("overpass", row.index);
      if (result.success && payload) return { payload, endpoint: candidate.endpoint, latencyMs: now() - started };
      lastDetail = result.detail;
      if (result.status === 406 || result.status === 429) rejection = result.detail;
      if (round === 0 && (result.status === null || result.status >= 500)) retries.push({ endpoint: candidate.endpoint, retryAt: result.retryAt });
    }
  }
  return { payload: null, endpoint: endpoints.at(-1) ?? "", latencyMs: now() - started, detail: rejection ?? lastDetail };
}

