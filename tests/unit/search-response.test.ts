import { expect, it } from "vitest";
import { readSearchResponse } from "../../lib/client/search-response";
it("decodes fragmented UTF-8 progress and the final result without losing endpoint reasons", async () => {
  const progress = { phase: "overpass", current: 1, total: 1, elapsedMs: 0, endpoints: [{ endpoint: "https://overpass.test/api", index: 1, state: "failed", detail: "Não respondeu: timeout", elapsedMs: 20000 }] };
  const bytes = new TextEncoder().encode(JSON.stringify({ type: "progress", progress }) + "\n" + JSON.stringify({ type: "result", status: 504, body: { error: { code: "search_timeout" } } }) + "\n");
  const updates: unknown[] = [];
  const response = new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3)); controller.close(); } }), { headers: { "Content-Type": "application/x-ndjson" } });
  expect(await readSearchResponse(response, new AbortController().signal, (update) => updates.push(update))).toMatchObject({ status: 504 });
  expect(updates).toEqual([progress]);
});
it("rejects truncated streams and actually cancels the reader on abort", async () => {
  const controller = new AbortController(); let cancelled = false;
  const response = new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "Content-Type": "application/x-ndjson" } });
  const pending = readSearchResponse(response, controller.signal, () => undefined); controller.abort(new Error("cancelado"));
  await expect(pending).rejects.toThrow("cancelado"); expect(cancelled).toBe(true);
  await expect(readSearchResponse(new Response("", { headers: { "Content-Type": "application/x-ndjson" } }), new AbortController().signal, () => undefined)).rejects.toThrow(/interrompida/);
});

