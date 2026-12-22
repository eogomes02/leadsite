import { lookup } from "node:dns/promises";
import { Agent, fetch } from "undici";
import { createPinnedLookup, isPublicAddress } from "../security/safe-fetch";
import { sourceUrl } from "./model";
export type Remote = { status: number; url: string; headers: Pick<Headers, "get">; body: AsyncIterable<Uint8Array>; close(): Promise<void> };
export type OpenRemote = (url: string, method: "HEAD" | "GET", headers: Record<string, string>, signal: AbortSignal) => Promise<Remote>;
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener("abort", abort); reject(signal.reason); };
    promise.then((v) => { signal.removeEventListener("abort", abort); if (signal.aborted) reject(signal.reason); else resolve(v); }, (e) => { signal.removeEventListener("abort", abort); reject(e); });
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  });
}
export const openRemote: OpenRemote = async (input, method, headers, signal) => {
  let url = sourceUrl(input);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const addresses = await abortable(lookup(url.hostname, { all: true, order: "ipv4first" }), signal);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) throw new Error("DNS da fonte OSM resolveu para IP não público.");
    signal.throwIfAborted(); const dispatcher = new Agent({ connect: { lookup: createPinnedLookup(addresses[0]!), timeout: 10000 }, headersTimeout: 30000, bodyTimeout: 30000 });
    try {
      const response = await fetch(url, { method, headers: { Accept: "*/*", "Accept-Encoding": "identity", "User-Agent": "LeadSite/0.1.0 (local OSM catalog)", ...headers }, dispatcher, redirect: "manual", signal });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location"); await response.body?.cancel(); await dispatcher.destroy();
        if (!location || redirects === 3) throw new Error("Redirecionamento da fonte excede o limite.");
        url = sourceUrl(new URL(location, url).href); continue;
      }
      let reader = response.body?.getReader();
      return { status: response.status, url: url.href, headers: response.headers,
        body: { async *[Symbol.asyncIterator]() { if (!reader) return; while (true) { signal.throwIfAborted(); const part = await abortable(reader.read(), signal); if (part.done) break; yield part.value; } } },
        async close() { if (reader) { await reader.cancel().catch(() => undefined); reader.releaseLock(); reader = undefined; } await dispatcher.destroy(); },
      };
    } catch (error) { await dispatcher.destroy(); throw error; }
  }
  throw new Error("Fonte OSM não respondeu.");
};

