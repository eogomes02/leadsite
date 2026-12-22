import { SEARCH_TIMEOUT_MS } from "./search-progress";
export class SearchTimeoutError extends Error {
  readonly code = "search_timeout";
  constructor() { super("A busca atingiu o prazo total de 60 segundos. As consultas pendentes foram interrompidas."); }
}
export function createSearchDeadline(parent?: AbortSignal, requestedDeadline = Date.now() + SEARCH_TIMEOUT_MS) {
  const controller = new AbortController(), deadlineAt = Math.min(requestedDeadline, Date.now() + SEARCH_TIMEOUT_MS);
  const timer = setTimeout(() => controller.abort(new SearchTimeoutError()), Math.max(0, deadlineAt - Date.now()));
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  return { signal, deadlineAt, cancel: () => controller.abort(new Error("Busca cancelada.")), dispose: () => clearTimeout(timer) };
}
// The deadline also settles callers if an injected provider ignores its signal.
// Real transports receive the same signal and stop their sockets/body readers.
export function waitForSearch<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => signal.removeEventListener("abort", abort);
    const abort = () => { cleanup(); reject(signal.reason); };
    promise.then((value) => { cleanup(); if (signal.aborted) reject(signal.reason); else resolve(value); }, (error) => { cleanup(); reject(error); });
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  });
}

