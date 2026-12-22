"use client";
import { useEffect, useRef, useState } from "react";
import { requestMutation } from "@/lib/client/api";
import { readSearchResponse } from "@/lib/client/search-response";
import { SearchTimeoutError, waitForSearch } from "@/lib/providers/osm/search-deadline";
import { finishSearchProgress, SEARCH_TIMEOUT_MS, searchProgressSchema, type SearchProgress } from "@/lib/providers/osm/search-progress";
const empty: SearchProgress = { phase: "preparing", current: 0, total: 0, elapsedMs: 0, endpoints: [] };
export function useOsmSearch() {
  const active = useRef<AbortController | null>(null), started = useRef(0), latest = useRef<SearchProgress>(empty);
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [cacheDate, setCacheDate] = useState<number | null>(null), [progress, setProgress] = useState(empty), [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const leave = () => active.current?.abort(new Error("Busca cancelada ao sair da tela."));
    window.addEventListener("pagehide", leave);
    return () => { leave(); active.current = null; window.removeEventListener("pagehide", leave); };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const tick = () => { const elapsed = Date.now() - started.current; setSeconds(Math.min(60, Math.floor(elapsed / 1000))); if (elapsed >= SEARCH_TIMEOUT_MS) active.current?.abort(new SearchTimeoutError()); };
    const timer = window.setInterval(tick, 1000); window.addEventListener("focus", tick); document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(timer); window.removeEventListener("focus", tick); document.removeEventListener("visibilitychange", tick); };
  }, [busy]);
  async function run(payload: unknown) {
    active.current?.abort(new Error("Busca substituída por outra."));
    const controller = new AbortController(); active.current = controller; started.current = Date.now(); latest.current = empty;
    setBusy(true); setError(null); setCacheDate(null); setProgress(empty); setSeconds(0);
    const timer = setTimeout(() => controller.abort(new SearchTimeoutError()), SEARCH_TIMEOUT_MS);
    const update = (next: SearchProgress) => { if (active.current !== controller || controller.signal.aborted) return; latest.current = next; setProgress(next); if (next.cache !== undefined) setCacheDate(next.cache?.savedAt ?? null); };
    try {
      const response = await waitForSearch(requestMutation("/api/search", "POST", payload, { signal: controller.signal, accept: "application/x-ndjson" }), controller.signal);
      const { body, status } = await readSearchResponse(response, controller.signal, update);
      controller.signal.throwIfAborted(); if (active.current !== controller) return;
      const endpoints = searchProgressSchema.shape.endpoints.safeParse(body.endpoints);
      const cache = body.cache as { savedAt: number } | null | undefined;
      if (cache !== undefined) setCacheDate(cache?.savedAt ?? null);
      if (endpoints.success) update({ ...latest.current, endpoints: endpoints.data, ...(cache !== undefined ? { cache } : {}) });
      if (status >= 400) throw new Error((body.error as { message?: string } | undefined)?.message ?? "A busca não pôde ser concluída.");
      return body;
    } catch (error) {
      if (active.current !== controller) return;
      const reason: unknown = controller.signal.aborted ? controller.signal.reason : error;
      const detail = reason instanceof Error ? reason.message : "A busca não pôde ser concluída.";
      setError(detail); const final = finishSearchProgress(latest.current, detail); latest.current = final; setProgress(final);
    } finally { clearTimeout(timer); if (active.current === controller) { setSeconds(Math.min(60, Math.floor((Date.now() - started.current) / 1000))); setBusy(false); } }
  }
  return { run, busy, error, setError, cacheDate, progress, seconds, signal: () => active.current?.signal, cancel: () => active.current?.abort(new Error("Busca cancelada.")) };
}

