import { spawn, type ChildProcess } from "node:child_process";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import Database from "better-sqlite3";
import { getDataDirectory } from "../security/secret-file";
import { resolveWithin } from "../security/path-guard";
import { ApiError } from "../security/api";
import { atomicJson, directory, freeBytes, localRoot, readActive, readJson } from "./files";
import { jobSchema, workerEventSchema, type CatalogJob } from "./job-model";
import { regionSchema, type Region } from "./model";
type Running = { child: ChildProcess; job: CatalogJob; queue: Promise<void>; lock: Database.Database; storageFailed?: boolean; timer?: ReturnType<typeof setTimeout> };
declare global { var leadsiteCatalogWorkers: Map<string, Running> | undefined; }
const running = globalThis.leadsiteCatalogWorkers ??= new Map<string, Running>();
const key = (root: string, region: Region) => root + ":" + region;
async function savedJob(root: string, region: Region) { try { return jobSchema.parse(await readJson(root, `ui-${region}.json`)); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; } }
async function jobLockHeld(root: string, region: Region) {
  const path = await resolveWithin(root, `locks/ui-${region}.sqlite`);
  try { await stat(path); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; }
  const probe = new Database(path, { fileMustExist: true, timeout: 0 });
  try { probe.exec("BEGIN EXCLUSIVE"); probe.exec("ROLLBACK"); return false; }
  catch (e) { if (["SQLITE_BUSY", "SQLITE_LOCKED"].includes((e as { code: string }).code)) return true; throw e; }
  finally { if (probe.inTransaction) probe.exec("ROLLBACK"); probe.close(); }
}
export async function catalogStatus(region: Region, dataDirectory = getDataDirectory()) {
  regionSchema.parse(region); const root = await localRoot(dataDirectory), owned = running.get(key(root, region)), job = owned?.job ?? await savedJob(root, region);
  let catalog = null, catalogError: string | null = null;
  try { catalog = (await readActive(root, region))?.manifest ?? null; } catch { catalogError = "O catálogo não passou na conferência local. Reinstale a região; os arquivos anteriores continuam preservados."; }
  // OS locks survive neither crashes nor PID reuse; a PID alone cannot prove ownership.
  const interrupted = job && ["running", "cancelling"].includes(job.state) && !owned && !await jobLockHeld(root, region);
  const current = interrupted ? { ...job, state: "paused" as const, error: "O aplicativo foi encerrado durante o trabalho. Retome para continuar do progresso salvo." } : owned?.job ?? job;
  return { region, catalog, catalogError, freeBytes: await freeBytes(root), job: current, canCancel: Boolean(owned && ["running", "cancelling"].includes(owned.job.state)), active: Boolean(owned) || Boolean(current && ["running", "cancelling"].includes(current.state)) };
}
export async function startCatalogJob(region: Region, action: "install" | "resume" | "restart", dataDirectory = getDataDirectory()) {
  regionSchema.parse(region); const root = await localRoot(dataDirectory), id = key(root, region);
  if (running.has(id)) throw new ApiError(409, "catalog_busy", "Já existe um trabalho desta região. Aguarde ou cancele.");
  const locks = await directory(root, "locks"), lock = new Database(await resolveWithin(locks, `ui-${region}.sqlite`), { timeout: 0 });
  try { lock.exec("CREATE TABLE IF NOT EXISTS lock(id INTEGER PRIMARY KEY)"); lock.exec("BEGIN EXCLUSIVE"); } catch { lock.close(); throw new ApiError(409, "catalog_busy", "Esta região está sendo instalada por outra instância do aplicativo."); }
  try {
    const previous = action === "resume" ? await savedJob(root, region) : null;
    if (action === "resume" && (!previous || !["paused", "failed", "running", "cancelling"].includes(previous.state))) throw new ApiError(409, "no_checkpoint", "Não há um trabalho interrompido para retomar.");
    const job: CatalogJob = { id: randomUUID(), region, state: "running", stage: "planning", current: 0, total: 0, freeBytes: await freeBytes(root), createdAt: Date.now(), updatedAt: Date.now(), ownerPid: process.pid, ...(action === "resume" && previous?.plan ? { plan: previous.plan } : {}), ...(action === "resume" && previous?.buildId ? { buildId: previous.buildId } : {}) };
    await atomicJson(root, `ui-${region}.json`, job);
    const worker = await resolveWithin(process.cwd(), "scripts/osm-local-worker.ts"), loader = await resolveWithin(process.cwd(), "node_modules/tsx/dist/loader.mjs");
    const child = spawn(process.execPath, ["--import", pathToFileURL(loader).href, worker], { env: { ...process.env, LEADSITE_DATA_DIR: dataDirectory }, windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"] });
    const task: Running = { child, job, lock, queue: Promise.resolve() }; running.set(id, task);
    const persist = () => { if (task.storageFailed) return; const snapshot = { ...task.job }; task.queue = task.queue.then(() => atomicJson(root, `ui-${region}.json`, snapshot)).catch(() => { if (task.storageFailed) return; task.storageFailed = true; task.job = { ...task.job, state: "failed", error: "Não foi possível gravar o progresso local. O trabalho foi interrompido." }; if (child.connected) child.send({ type: "cancel" }); task.timer ??= setTimeout(() => child.kill("SIGKILL"), 15000); }); };
    child.on("message", (raw: unknown) => {
      if (task.storageFailed) return;
      const parsed = workerEventSchema.safeParse(raw); if (!parsed.success) { child.kill(); task.job.state = "failed"; task.job.error = "O processo retornou progresso inválido."; persist(); return; }
      const event = parsed.data; task.job.updatedAt = Date.now();
      if (event.type === "plan") task.job.plan = event.plan;
      else if (event.type === "progress") { const { type: _type, ...progress } = event; void _type; Object.assign(task.job, progress); }
      else if (event.type === "complete") { task.job.state = "completed"; task.job.stage = "complete"; delete task.job.error; }
      else { task.job.state = event.type === "paused" ? "paused" : "failed"; task.job.error = event.error; }
      persist();
    });
    child.on("error", () => { task.job.state = "failed"; task.job.error = "Não foi possível iniciar o importador. Confira a instalação completa com npm ci."; persist(); });
    child.once("close", () => {
      if (task.timer) clearTimeout(task.timer);
      if (["running", "cancelling"].includes(task.job.state)) { task.job.state = "paused"; task.job.error = "Processo interrompido. Retome para continuar do progresso salvo."; }
      task.job.updatedAt = Date.now(); persist();
      void task.queue.finally(() => { running.delete(id); if (lock.inTransaction) lock.exec("ROLLBACK"); lock.close(); });
    });
    child.send({ region, ...(job.plan ? { plan: job.plan } : {}), ...(job.buildId ? { buildId: job.buildId } : {}), restart: action === "restart" });
    return job;
  } catch (e) { if (lock.open) { if (lock.inTransaction) lock.exec("ROLLBACK"); lock.close(); } throw e; }
}
export async function cancelCatalogJob(region: Region, dataDirectory = getDataDirectory()) {
  const root = await localRoot(dataDirectory), task = running.get(key(root, region));
  if (!task) throw new ApiError(409, "worker_not_owned", "O trabalho não está ativo nesta instância. Recarregue o status ou controle-o pela janela que o iniciou.");
  task.job.state = "cancelling"; task.job.updatedAt = Date.now(); if (task.child.connected) task.child.send({ type: "cancel" });
  task.timer ??= setTimeout(() => task.child.kill("SIGKILL"), 15000);
  return task.job;
}

