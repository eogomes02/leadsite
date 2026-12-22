import { randomUUID } from "node:crypto";
import type { SearchTrace, SearchAudit } from "./search-log";
import { createSearchDeadline, SearchTimeoutError, waitForSearch } from "./search-deadline";
import { finishSearchProgress, type SearchObserver, type SearchProgress } from "./search-progress";

export function searchOperation(execute: (request: Request, signal: AbortSignal, progress: SearchObserver, trace: SearchTrace) => Promise<Response>, log?: (event: SearchAudit) => Promise<void> | void) {
  return async (request: Request): Promise<Response> => {
    const budget = createSearchDeadline(request.signal), started = Date.now(), requestId = randomUUID();
    const trace: SearchTrace = { stage: "validation" };
    const complete = (status: number, body: Record<string, unknown>) => {
      const summary = body.summary as { totalMatches?: number | null } | undefined;
      const error = body.error as { code?: string; message?: string } | undefined;
      const event: SearchAudit = { event: "search_completed", entryPoint: "api/search", requestId, checkedAt: new Date().toISOString(), ...trace, status, durationMs: Date.now() - started, resultCount: Array.isArray(body.items) ? body.items.length : 0, totalMatches: summary?.totalMatches ?? null, errorCode: error?.code ?? null, errorMessage: error?.message?.slice(0, 500) ?? null, endpoints: snapshot.endpoints.map(({ endpoint, state, detail, elapsedMs }) => ({ endpoint, state, detail: detail.slice(0, 500), elapsedMs })) };
      try { void Promise.resolve(log?.(event)).catch(() => undefined); } catch { /* A journal failure cannot hold or discard search results. */ }
      return { status, body: { ...body, requestId } };
    };
    let snapshot: SearchProgress = { phase: "preparing", current: 0, total: 0, elapsedMs: 0, endpoints: [] }, ended = false;
    let send: ((event: unknown) => void) | undefined;
    const report: SearchObserver = (update) => {
      if (ended || budget.signal.aborted) return;
      snapshot = { ...update, cache: update.cache === undefined ? snapshot.cache : update.cache, elapsedMs: Date.now() - started };
      send?.({ type: "progress", progress: snapshot });
    };
    const run = async () => {
      try {
        const result = await waitForSearch((async () => { const response = await execute(request, budget.signal, report, trace); return { status: response.status, body: await response.json() as Record<string, unknown> }; })(), budget.signal);
        return complete(result.status, { ...result.body, endpoints: snapshot.endpoints, elapsedMs: Date.now() - started });
      } catch {
        const timeout = budget.signal.reason instanceof SearchTimeoutError;
        const message = timeout ? budget.signal.reason.message : budget.signal.aborted ? "Busca cancelada." : "Não foi possível concluir a busca. Tente novamente.";
        snapshot = finishSearchProgress(snapshot, message);
        return complete(timeout ? 504 : budget.signal.aborted ? 499 : 500, { error: { code: timeout ? "search_timeout" : budget.signal.aborted ? "search_cancelled" : "search_failed", message }, cache: snapshot.cache ?? null, endpoints: snapshot.endpoints, elapsedMs: Date.now() - started });
      } finally { ended = true; budget.dispose(); }
    };
    if (!request.headers.get("accept")?.includes("application/x-ndjson")) {
      const result = await run(); return Response.json(result.body, { status: result.status, headers: { "Cache-Control": "no-store", "X-Request-ID": requestId } });
    }
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        send = (event) => { if (!closed) controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + "\n")); };
        send({ type: "progress", progress: snapshot });
        void run().then((result) => { send?.({ type: "result", ...result }); }).finally(() => { if (!closed) { closed = true; controller.close(); } });
      },
      cancel() { closed = true; budget.cancel(); budget.dispose(); },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no", "X-Request-ID": requestId } });
  };
}

