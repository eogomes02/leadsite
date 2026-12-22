let queue: Promise<void> = Promise.resolve();
let nextRequestAt = 0;

export function enqueueNominatim<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const result = queue.then(async () => {
    signal?.throwIfAborted();
    const delay = Math.max(0, nextRequestAt - Date.now());
    if (delay > 0) await wait(delay, signal);
    signal?.throwIfAborted();
    nextRequestAt = Date.now() + 1000;
    return operation();
  });
  queue = result.then(() => undefined, () => undefined);
  return result;
}

function wait(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = () => { signal?.removeEventListener("abort", abort); resolve(); };
    const timer = setTimeout(finish, milliseconds);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(signal?.reason instanceof Error ? signal.reason : new Error("A consulta foi cancelada."));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  });
}

