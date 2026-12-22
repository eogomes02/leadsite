import { afterEach, expect, it } from "vitest";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { fork } from "node:child_process";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import Database from "better-sqlite3";
import { fixturePbf } from "../helpers/osm-pbf";
import { importCatalog } from "../../lib/osm-local/importer";
import { localRoot, readActive } from "../../lib/osm-local/files";
const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });
async function input() {
  const dataDirectory = await mkdtemp(join(tmpdir(), "osm-import-")); dirs.push(dataDirectory); const bytes = fixturePbf(); await writeFile(join(dataDirectory, "source.pbf"), bytes);
  return { dataDirectory, input: "source.pbf", region: "sudeste" as const, source: { url: "https://download.geofabrik.de/south-america/brazil/sudeste-261031.osm.pbf", md5: createHash("md5").update(bytes).digest("hex"), bytes: bytes.length } };
}
it("imports node/way/relation geometry with exact IDs and publishes a validated new immutable snapshot", async () => {
  const options = await input(), result = await importCatalog(options), active = await readActive(await localRoot(options.dataDirectory), "sudeste");
  expect(result.counts).toMatchObject({ candidates: 3, resolved: 3, rejected: 0 }); expect(active!.manifest.buildId).toBe(result.buildId);
  const db = new Database(active!.path, { readonly: true });
  try { expect(db.pragma("integrity_check", { simple: true })).toBe("ok"); expect(db.prepare("SELECT osm_id FROM businesses WHERE osm_type='way'").get()).toEqual({ osm_id: "9223372036854775807" }); expect(db.prepare("SELECT count(*) AS n FROM spatial").get()).toEqual({ n: 3 }); } finally { db.close(); }
});
it("resumes a cancelled checkpoint and never deletes an existing catalog, including open Windows readers", async () => {
  const options = await input(), first = await importCatalog(options), root = await localRoot(options.dataDirectory), old = (await readActive(root, "sudeste"))!, reader = new Database(old.path, { readonly: true }), controller = new AbortController(); let buildId = "";
  try {
    await expect(importCatalog({ ...options, signal: controller.signal, onProgress: (p) => { buildId = p.buildId; if (p.phase === "scan" && p.current > 0) controller.abort(new Error("cancelado")); } })).rejects.toThrow("cancelado");
    expect((await readActive(root, "sudeste"))!.manifest.buildId).toBe(first.buildId);
    const resumed = await importCatalog({ ...options, buildId }); expect(resumed.counts).toEqual(first.counts);
    expect(reader.prepare("SELECT count(*) AS n FROM businesses").get()).toEqual({ n: 3 });
    expect((await readActive(root, "sudeste"))!.manifest.buildId).toBe(buildId);
  } finally { reader.close(); }
});
it("refuses insufficient disk or corrupt source while retaining the active pointer", async () => {
  const options = await input(), first = await importCatalog(options), root = await localRoot(options.dataDirectory);
  await expect(importCatalog({ ...options, getFreeBytes: async () => 1 })).rejects.toThrow(/Espaço insuficiente/);
  await writeFile(join(options.dataDirectory, "source.pbf"), Buffer.from("corrompido"));
  await expect(importCatalog(options)).rejects.toThrow(); expect((await readActive(root, "sudeste"))!.manifest.buildId).toBe(first.buildId);
});
it("recovers from real process termination at a persisted checkpoint and releases the region lock", async () => {
  const options = await input(), first = await importCatalog(options), root = await localRoot(options.dataDirectory);
  const args = ["import", options.region, options.input, options.source.md5, String(options.source.bytes), options.source.url];
  const child = fork(resolve("scripts/osm-local.ts"), args, { execArgv: ["--import", "tsx"], env: { ...process.env, LEADSITE_DATA_DIR: options.dataDirectory }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let crashedId = "";
  const stopped = new Promise<void>((done, reject) => {
    const timeout = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Processo não produziu checkpoint.")); }, 15000);
    child.on("message", (m: unknown) => { const p = m as { type?: string; phase?: string; current?: number; buildId?: string }; if (p.type === "progress" && p.phase === "scan" && p.current! > 0 && !crashedId) { crashedId = p.buildId!; child.kill("SIGKILL"); } });
    child.once("error", reject); child.once("exit", () => { clearTimeout(timeout); done(); });
  });
  await stopped; expect(crashedId).not.toBe("");
  expect((await readActive(root, "sudeste"))!.manifest.buildId).toBe(first.buildId);
  const resumed = await importCatalog({ ...options, buildId: crashedId }); expect(resumed.counts).toEqual(first.counts);
}, 20000);
it("resuming a job after activation does not rewrite its active immutable database", async () => {
  const options = await input(), result = await importCatalog(options), root = await localRoot(options.dataDirectory), before = (await readActive(root, "sudeste"))!;
  const work = new Database(join(root, "jobs", result.buildId, "work.sqlite")); work.prepare("UPDATE state SET value='publish' WHERE key='phase'").run(); work.close();
  const resumed = await importCatalog({ ...options, buildId: result.buildId });
  expect(resumed.database).toEqual(result.database); expect((await readActive(root, "sudeste"))!.path).toBe(before.path);
});
it("records missing area references as rejected instead of inventing a point", async () => {
  const options = await input(), bytes = fixturePbf(9007199254740993n, true); await writeFile(join(options.dataDirectory, options.input), bytes);
  const result = await importCatalog({ ...options, source: { ...options.source, bytes: bytes.length, md5: createHash("md5").update(bytes).digest("hex") } });
  expect(result.counts).toMatchObject({ candidates: 3, resolved: 1, rejected: 2, rejectedByReason: { missing_node: 2 } });
});
it("honors cancellation immediately before publication and resumes the unpublished build", async () => {
  const options = await input(), first = await importCatalog(options), root = await localRoot(options.dataDirectory), controller = new AbortController(); let buildId = "";
  await expect(importCatalog({ ...options, signal: controller.signal, onProgress: (p) => { buildId = p.buildId; if (p.phase === "publish") controller.abort(new Error("cancelado antes da troca")); } })).rejects.toThrow("cancelado antes da troca");
  expect((await readActive(root, "sudeste"))!.manifest.buildId).toBe(first.buildId);
  expect((await importCatalog({ ...options, buildId })).buildId).toBe(buildId);
  await expect(importCatalog({ ...options, buildId: first.buildId })).rejects.toThrow(/não reative/);
});
it("detects source changes between passes before publishing and keeps the previous catalog", async () => {
  const options = await input(), old = await importCatalog(options), root = await localRoot(options.dataDirectory);
  await expect(importCatalog({ ...options, onProgress: (p) => { if (p.phase === "publish") { const changed = fixturePbf(); changed[changed.length - 1] = changed[changed.length - 1]! ^ 255; writeFileSync(join(options.dataDirectory, options.input), changed); } } })).rejects.toThrow(/mudou durante/);
  expect((await readActive(root, "sudeste"))!.manifest.buildId).toBe(old.buildId);
});

