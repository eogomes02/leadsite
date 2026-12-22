import { relative } from "node:path";
import { z } from "zod";
import { workerInputSchema, type WorkerEvent } from "../lib/osm-local/job-model";
import { getDataDirectory } from "../lib/security/secret-file";
import { downloadRegion, planDownload } from "../lib/osm-local/download";
import { freeBytes, hashFile, localRoot, readActive } from "../lib/osm-local/files";
import { importCatalog } from "../lib/osm-local/importer";
const controller = new AbortController(), signal = AbortSignal.any([controller.signal, AbortSignal.timeout(2 * 60 * 60_000)]);
const cancel = () => controller.abort(new Error("Trabalho cancelado. O catálogo anterior foi preservado e o progresso pode ser retomado."));
process.once("SIGINT", cancel); process.once("SIGTERM", cancel); process.once("disconnect", cancel);
let begun = false, last = 0;
function send(event: WorkerEvent, force = false) { if (!process.connected) return; if (!force && event.type === "progress" && Date.now() - last < 300) return; last = Date.now(); process.send?.(event); }
process.on("message", (message: unknown) => {
  if (z.object({ type: z.literal("cancel") }).strict().safeParse(message).success) { cancel(); return; }
  if (begun) return; begun = true;
  void run(message).catch((e: unknown) => send({ type: signal.aborted ? "paused" : "failed", error: (e instanceof Error ? e.message : "Não foi possível instalar a região.").slice(0, 500) }, true)).finally(() => { if (process.connected) process.disconnect(); });
});
async function run(message: unknown) {
  const input = workerInputSchema.parse(message), dataDirectory = getDataDirectory(), root = await localRoot(dataDirectory);
  const plan = input.plan ?? await planDownload(input.region, signal); send({ type: "plan", plan }, true);
  if (plan.region !== input.region) throw new Error("Plano de outra região.");
  const installed = await readActive(root, input.region);
  if (!input.buildId && !input.restart && installed?.manifest.source.md5 === plan.md5 && (await hashFile(installed.path, signal)).sha256 === installed.manifest.database.sha256) { send({ type: "complete" }, true); return; }
  const downloaded = await downloadRegion(root, plan, { signal, restart: input.restart, onProgress: (p) => send({ type: "progress", stage: "download", current: p.received, total: p.total, freeBytes: p.freeBytes }) });
  signal.throwIfAborted(); let lastBuild = "";
  await importCatalog({ dataDirectory, input: relative(dataDirectory, downloaded.file), region: input.region, source: { url: plan.url, md5: plan.md5, bytes: plan.bytes }, ...(input.buildId ? { buildId: input.buildId } : {}), signal, onProgress: (p) => {
    const fresh = lastBuild !== p.buildId; lastBuild = p.buildId;
    send({ type: "progress", stage: p.phase, current: p.current, total: p.total, freeBytes: p.freeBytes, buildId: p.buildId }, fresh || p.phase === "complete");
  } });
  send({ type: "progress", stage: "complete", current: 1, total: 1, freeBytes: await freeBytes(root) }, true); send({ type: "complete" }, true);
}

