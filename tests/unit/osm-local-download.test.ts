import { afterEach, expect, it, vi } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { downloadRegion, planDownload, type DownloadPlan } from "../../lib/osm-local/download";
import { localRoot } from "../../lib/osm-local/files";
import type { Remote, OpenRemote } from "../../lib/osm-local/remote";
import { sourceUrl } from "../../lib/osm-local/model";
const dirs: string[] = [], bytes = Buffer.from("extrato de prova completo"), url = "https://download.geofabrik.de/south-america/brazil/sudeste-261031.osm.pbf";
const plan: DownloadPlan = { region: "sudeste", url, bytes: bytes.length, md5: createHash("md5").update(bytes).digest("hex"), etag: '"source-v1"' };
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
async function root() { const dir = await mkdtemp(join(tmpdir(), "osm-download-")); dirs.push(dir); return localRoot(dir); }
function response(data: Uint8Array[], status = 200, headers: Record<string, string> = {}): Remote { return { status, url, headers: new Headers({ "content-length": String(data.reduce((n, b) => n + b.length, 0)), ...headers }), body: { async *[Symbol.asyncIterator]() { yield* data; } }, close: vi.fn(async () => undefined) }; }
it("preserves a cancelled partial, uses Range/If-Range and verifies the final checksum", async () => {
  const dir = await root(), controller = new AbortController(); let actualSignal: AbortSignal | undefined;
  await expect(downloadRegion(dir, plan, { signal: controller.signal, remote: async (_u, _m, _h, signal) => { actualSignal = signal; return response([bytes.subarray(0, 7), bytes.subarray(7)]); }, onProgress: () => controller.abort(new Error("cancelado")) })).rejects.toThrow("cancelado");
  expect(actualSignal!.aborted).toBe(true);
  const remote: OpenRemote = vi.fn(async (_u, _m, headers) => { expect(headers).toEqual({ Range: "bytes=7-", "If-Range": '"source-v1"' }); return response([bytes.subarray(7)], 206, { "content-range": `bytes 7-${bytes.length - 1}/${bytes.length}`, etag: plan.etag! }); });
  const result = await downloadRegion(dir, plan, { signal: new AbortController().signal, remote });
  expect(await readFile(result.file)).toEqual(bytes);
});
it("restarts safely if the server ignores Range, rejects wrong ranges and isolates corrupt files", async () => {
  const dir = await root(), controller = new AbortController();
  await expect(downloadRegion(dir, plan, { signal: controller.signal, remote: async () => response([bytes.subarray(0, 7), bytes.subarray(7)]), onProgress: () => controller.abort() })).rejects.toThrow();
  await expect(downloadRegion(dir, plan, { signal: new AbortController().signal, remote: async () => response([bytes.subarray(7)], 206, { "content-range": "bytes 0-1/2", etag: plan.etag! }) })).rejects.toThrow(/retomada/);
  const result = await downloadRegion(dir, plan, { signal: new AbortController().signal, remote: async () => response([bytes]) }); expect(await readFile(result.file)).toEqual(bytes);
  const other = await root(), bad = Buffer.alloc(bytes.length, 65);
  await expect(downloadRegion(other, plan, { signal: new AbortController().signal, remote: async () => response([bad]) })).rejects.toThrow(/Checksum/);
  const retry = await downloadRegion(other, plan, { signal: new AbortController().signal, remote: async (_u, _m, headers) => { expect(headers).toEqual({}); return response([bytes]); } }); expect(await readFile(retry.file)).toEqual(bytes);
});
it("checks space before transferring and rejects private hosts, paths and mismatched checksum names", async () => {
  const remote = vi.fn<OpenRemote>(async () => response([bytes]));
  await expect(downloadRegion(await root(), plan, { signal: new AbortController().signal, getFreeBytes: async () => 1, remote })).rejects.toThrow(/Espaço/); expect(remote).not.toHaveBeenCalled();
  expect(() => sourceUrl("https://127.0.0.1/sudeste.osm.pbf")).toThrow(); expect(() => sourceUrl(url + "?next=http://localhost")).toThrow();
  let calls = 0;
  await expect(planDownload("sudeste", new AbortController().signal, async () => ++calls === 1 ? response([], 200, { "content-length": String(bytes.length), etag: plan.etag! }) : response([Buffer.from(`${plan.md5}  norte-261031.osm.pbf`)]))).rejects.toThrow(/corresponde/);
});
it("serializes transfers by region so two processes cannot append to the same partial file", async () => {
  const dir = await root(); let release!: () => void, started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; }), ready = new Promise<void>((resolve) => { started = resolve; });
  const first = downloadRegion(dir, plan, { signal: new AbortController().signal, remote: async () => { started(); await gate; return response([bytes]); } });
  await ready;
  try { await expect(downloadRegion(dir, plan, { signal: new AbortController().signal })).rejects.toThrow(/Já existe um download/); }
  finally { release(); }
  expect(await readFile((await first).file)).toEqual(bytes);
});

