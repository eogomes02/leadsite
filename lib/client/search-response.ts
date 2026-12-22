import { searchProgressSchema, type SearchObserver } from "../providers/osm/search-progress";
import { waitForSearch } from "../providers/osm/search-deadline";
export type SearchPayload = { status: number; body: Record<string, unknown> };
export async function readSearchResponse(response: Response, signal: AbortSignal, progress: SearchObserver): Promise<SearchPayload> {
  if (!response.headers.get("content-type")?.includes("application/x-ndjson")) return { status: response.status, body: await waitForSearch(response.json(), signal) as Record<string, unknown> };
  if (!response.body) throw new Error("A busca terminou sem resposta. Tente novamente.");
  const reader = response.body.getReader(), decoder = new TextDecoder(); let buffer = "";
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  const consume = (line: string): SearchPayload | undefined => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as { type?: string; progress?: unknown; status?: number; body?: Record<string, unknown> };
    if (event.type === "progress") progress(searchProgressSchema.parse(event.progress));
    else if (event.type === "result" && typeof event.status === "number" && event.body && typeof event.body === "object") return { status: event.status, body: event.body };
    else throw new Error("A busca retornou uma resposta inválida. Tente novamente.");
  };
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await waitForSearch(reader.read(), signal);
      buffer += decoder.decode(value, { stream: !done });
      if (buffer.length > 2_500_000) throw new Error("A resposta da busca excedeu o limite permitido.");
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) { const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1); const result = consume(line); if (result) return result; }
      if (done) { const result = consume(buffer); if (result) return result; break; }
    }
    throw new Error("A conexão com a busca foi interrompida. Tente novamente.");
  } finally { signal.removeEventListener("abort", cancel); void reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

