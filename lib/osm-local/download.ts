import { open, stat, rename } from "node:fs/promises";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { resolveWithin } from "../security/path-guard";
import { atomicJson, directory, freeBytes, hashFile, readJson, requireSpace } from "./files";
import { sourceUrl, regionSchema, planSchema, type Region } from "./model";
import { openRemote, type OpenRemote } from "./remote";
export { planSchema } from "./model";
export type DownloadPlan = z.infer<typeof planSchema>;
export async function planDownload(region: Region, signal: AbortSignal, remote: OpenRemote = openRemote): Promise<DownloadPlan> {
  regionSchema.parse(region); signal.throwIfAborted();
  const head = await remote(`https://download.geofabrik.de/south-america/brazil/${region}-latest.osm.pbf`, "HEAD", {}, AbortSignal.any([signal, AbortSignal.timeout(30000)]));
  let bytes: number, url: string, etag: string | null;
  try {
    url = sourceUrl(head.url).href;
    if (head.status !== 200 || !new RegExp(`/${region}-\\d{6}\\.osm\\.pbf$`).test(url)) throw new Error(`Fonte recusou metadados do extrato (HTTP ${head.status}).`);
    bytes = Number(head.headers.get("content-length")); etag = head.headers.get("etag"); if (!etag || !/^"[^"\r\n]{1,250}"$/.test(etag)) etag = null;
  } finally { await head.close(); }
  const checksum = await remote(`${url}.md5`, "GET", {}, AbortSignal.any([signal, AbortSignal.timeout(30000)]));
  try {
    if (checksum.status !== 200) throw new Error(`Não foi possível obter checksum (HTTP ${checksum.status}).`);
    let text = "";
    for await (const part of checksum.body) { text += new TextDecoder().decode(part); if (text.length > 2048) throw new Error("Checksum da fonte excede o limite."); }
    const match = /^([a-f0-9]{32})\s+([^\s]+)\s*$/i.exec(text);
    if (!match || match[2] !== new URL(url).pathname.split("/").at(-1)) throw new Error("Checksum publicado não corresponde ao extrato.");
    return planSchema.parse({ region, url, bytes, etag, md5: match[1]!.toLowerCase() });
  } finally { await checksum.close(); }
}
type DownloadOptions = { signal: AbortSignal; restart?: boolean; remote?: OpenRemote; onProgress?: (value: { received: number; total: number; freeBytes: number; resumed: boolean }) => void; getFreeBytes?: () => Promise<number> };
export async function downloadRegion(root: string, input: DownloadPlan, options: DownloadOptions) {
  const plan = planSchema.parse(input), locks = await directory(root, "locks"), lock = new Database(await resolveWithin(locks, `download-${plan.region}.sqlite`), { timeout: 0 });
  try { lock.exec("CREATE TABLE IF NOT EXISTS lock(id INTEGER PRIMARY KEY)"); lock.exec("BEGIN EXCLUSIVE"); } catch { lock.close(); throw new Error("Já existe um download desta região em outro processo."); }
  try { return await downloadLocked(root, plan, options); } finally { if (lock.inTransaction) lock.exec("ROLLBACK"); lock.close(); }
}
async function downloadLocked(root: string, input: DownloadPlan, options: DownloadOptions) {
  const plan = planSchema.parse(input), folder = await directory(root, `downloads/${plan.region}`), basename = `${plan.region}-${plan.md5}.pbf`;
  const target = await resolveWithin(folder, basename), part = await resolveWithin(folder, `${basename}.part`), metaName = `${basename}.json`;
  if (!new RegExp(`/${plan.region}-\\d{6}\\.osm\\.pbf$`).test(plan.url)) throw new Error("Plano não corresponde à região.");
  const free = options.getFreeBytes ?? (() => freeBytes(root));
  try { if ((await stat(target)).size === plan.bytes && (await hashFile(target, options.signal)).md5 === plan.md5) return { file: target, plan }; } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  let offset = 0;
  try { if (!options.restart) {
    const old = planSchema.parse(await readJson(folder, metaName));
    if (old.url === plan.url && old.md5 === plan.md5 && old.bytes === plan.bytes && old.etag === plan.etag && plan.etag) offset = (await stat(part)).size;
  } } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
  if (offset > plan.bytes) throw new Error("Download parcial excede o tamanho publicado; reinicie com um novo plano.");
  let available = await requireSpace(root, plan.bytes - offset + Math.max(5 * 1024 ** 3, plan.bytes * 3), free);
  await atomicJson(folder, metaName, plan); options.signal.throwIfAborted();
  const controller = new AbortController(), signal = AbortSignal.any([options.signal, controller.signal, AbortSignal.timeout(30 * 60_000)]);
  let idle = setTimeout(() => controller.abort(new Error("Download sem resposta por 30 segundos.")), 30000);
  const remote = options.remote ?? openRemote;
  let response: Awaited<ReturnType<OpenRemote>> | undefined;
  try {
    if (offset < plan.bytes) {
      response = await remote(plan.url, "GET", offset ? { Range: `bytes=${offset}-`, "If-Range": plan.etag! } : {}, signal);
      const range = response.headers.get("content-range"), encoding = response.headers.get("content-encoding");
      if (encoding && encoding !== "identity") throw new Error("A fonte alterou a codificação do extrato.");
      if (response.status === 200) offset = 0;
      else if (response.status !== 206 || !offset || range !== `bytes ${offset}-${plan.bytes - 1}/${plan.bytes}` || response.headers.get("etag") !== plan.etag) throw new Error(`A fonte não confirmou a retomada (HTTP ${response.status}).`);
      const receivedLength = Number(response.headers.get("content-length"));
      if (!Number.isSafeInteger(receivedLength) || receivedLength !== plan.bytes - offset) throw new Error("Tamanho da resposta do download diverge.");
      const file = await open(part, offset ? "a" : "w", 0o600); let received = offset, lastCheck = Date.now(); const resumed = offset > 0;
      try {
        for await (const bytes of response.body) {
          signal.throwIfAborted(); clearTimeout(idle); idle = setTimeout(() => controller.abort(new Error("Download sem resposta por 30 segundos.")), 30000);
          if (received + bytes.length > plan.bytes) throw new Error("Extrato excede o tamanho/limite publicado.");
          // FileHandle.write may perform a short write; never advance past bytes actually persisted.
          let at = 0; while (at < bytes.length) { const written = await file.write(bytes, at, bytes.length - at); if (!written.bytesWritten) throw new Error("Falha ao gravar download."); at += written.bytesWritten; }
          received += bytes.length;
          if (Date.now() - lastCheck > 1000) { available = await requireSpace(root, 512 * 1024 ** 2, free); lastCheck = Date.now(); }
          options.onProgress?.({ received, total: plan.bytes, freeBytes: available, resumed });
        }
        if (received !== plan.bytes) throw new Error("Download interrompido antes do tamanho esperado; parcial preservado.");
        await file.sync();
      } finally { await file.close(); }
    }
    signal.throwIfAborted();
    if ((await hashFile(part, signal)).md5 !== plan.md5) {
      await rename(part, await resolveWithin(folder, `${basename}.bad-${randomUUID()}`));
      throw new Error("Checksum do download não confere; parcial isolado e uma nova tentativa reiniciará o download.");
    }
    signal.throwIfAborted(); await rename(part, target); return { file: target, plan };
  } finally { clearTimeout(idle); await response?.close(); }
}

