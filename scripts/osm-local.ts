import { relative } from "node:path";
import Database from "better-sqlite3";
import { z } from "zod";
import { getDataDirectory } from "../lib/security/secret-file";
import { resolveWithin } from "../lib/security/path-guard";
import { downloadRegion, planDownload, planSchema } from "../lib/osm-local/download";
import { hashFile, localRoot, readActive, readJson } from "../lib/osm-local/files";
import { importCatalog } from "../lib/osm-local/importer";
import { regionSchema, sourceSchema } from "../lib/osm-local/model";
const controller = new AbortController();
const cancel = () => controller.abort(new Error("Importação cancelada; use resume com o buildId para continuar."));
process.once("SIGINT", cancel); process.once("SIGTERM", cancel);
process.on("message", (message) => { if (z.object({ type: z.literal("cancel") }).strict().safeParse(message).success) cancel(); });
let buildId: string | undefined, lastLog = 0;
const out = (value: unknown) => process.stdout.write(JSON.stringify(value) + "\n");
async function main() {
  const [command = "status", regionArg = "sudeste", ...args] = process.argv.slice(2), region = regionSchema.parse(regionArg), dataDirectory = getDataDirectory(), root = await localRoot(dataDirectory);
  if (command === "status" || command === "verify") {
    const active = await readActive(root, region);
    if (active && command === "verify") {
      if ((await hashFile(active.path, controller.signal)).sha256 !== active.manifest.database.sha256) throw new Error("Checksum do catálogo diverge.");
      const db = new Database(active.path, { readonly: true }); try { if (db.pragma("integrity_check", { simple: true }) !== "ok") throw new Error("Integridade SQLite falhou."); } finally { db.close(); }
    }
    out({ type: "status", region, catalog: active?.manifest ?? null }); return;
  }
  let input: string, source: z.input<typeof sourceSchema>;
  if (command === "resume") {
    buildId = z.uuid().parse(args[0]);
    const path = await resolveWithin(root, `jobs/${buildId}/work.sqlite`), db = new Database(path, { readonly: true });
    try {
      const get = (key: string) => (db.prepare("SELECT value FROM state WHERE key=?").get(key) as { value: string } | undefined)?.value;
      const identity = z.object({ region: regionSchema, source: sourceSchema, sha256: z.string(), readerVersion: z.literal(1) }).parse(JSON.parse(get("identity") ?? "null"));
      if (identity.region !== region) throw new Error("O job pertence a outra região.");
      source = identity.source; input = z.string().min(1).parse(get("input"));
    } finally { db.close(); }
  } else if (command === "import") {
    input = z.string().min(1).parse(args[0]); source = sourceSchema.parse({ url: args[3], md5: args[1], bytes: Number(args[2]) });
  } else if (["run", "download", "plan", "resume-download", "restart-download"].includes(command)) {
    const plan = command === "resume-download" ? planSchema.parse(await readJson(root, `downloads/${region}/${region}-${z.string().regex(/^[a-f0-9]{32}$/).parse(args[0])}.pbf.json`)) : await planDownload(region, controller.signal); out({ type: "plan", plan });
    if (plan.region !== region) throw new Error("O download parcial pertence a outra região.");
    if (command === "plan") return;
    const result = await downloadRegion(root, plan, { signal: controller.signal, restart: command === "restart-download", onProgress: (progress) => { if (Date.now() - lastLog > 1000) { lastLog = Date.now(); out({ type: "download", region, ...progress }); } } });
    input = relative(dataDirectory, result.file); source = { url: plan.url, md5: plan.md5, bytes: plan.bytes };
    if (command !== "run") { out({ type: "downloaded", input, source }); return; }
  } else throw new Error("Use status, verify, plan, download, run, import ou resume. Consulte OSM_LOCAL.md.");
  const manifest = await importCatalog({ dataDirectory, input, source, region, ...(buildId ? { buildId } : {}), signal: controller.signal, onProgress: (progress) => {
    const fresh = buildId !== progress.buildId; buildId = progress.buildId;
    if (fresh || Date.now() - lastLog >= 1000 || progress.phase === "complete") { lastLog = Date.now(); out({ type: "progress", ...progress }); }
    if (process.send) process.send({ type: "progress", ...progress });
  } });
  out({ type: "complete", manifest, peakRssBytes: process.resourceUsage().maxRSS * 1024 });
}
main().catch((error: unknown) => { out({ type: controller.signal.aborted ? "paused" : "error", buildId, message: error instanceof Error ? error.message : "Falha na importação." }); process.exitCode = controller.signal.aborted ? 130 : 1; }).finally(() => { process.removeListener("SIGINT", cancel); process.removeListener("SIGTERM", cancel); if (process.connected) process.disconnect(); });

