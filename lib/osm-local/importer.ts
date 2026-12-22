import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { setImmediate as yieldNow } from "node:timers/promises";
import { z } from "zod";
import { resolveWithin } from "../security/path-guard";
import { directory, freeBytes, hashFile, localRoot, readActive, requireSpace } from "./files";
import { regionSchema, sourceSchema, type CatalogManifest, type ImportPhase, type ImportProgress, type Region } from "./model";
import { readPbf, type PbfBlock } from "./pbf";
import { collectNeeds, collectNodes, membersFrom, refsFrom, workspace } from "./workspace";
import { GeometryError, representative, type GeometryStore, type Point } from "./geometry";
import { publishCatalog } from "./publish";
type Options = { dataDirectory: string; input: string; region: Region; source: z.input<typeof sourceSchema>; buildId?: string; signal?: AbortSignal; onProgress?: (progress: ImportProgress) => void; getFreeBytes?: () => Promise<number> };
export async function importCatalog(options: Options): Promise<CatalogManifest> {
  const region = regionSchema.parse(options.region), source = sourceSchema.parse(options.source), buildId = z.uuid().parse(options.buildId ?? randomUUID());
  if (!new RegExp(`/${region}-\\d{6}\\.osm\\.pbf$`).test(source.url)) throw new Error("A fonte precisa ser um snapshot datado da região escolhida.");
  const root = await localRoot(options.dataDirectory), input = await resolveWithin(options.dataDirectory, options.input), info = await stat(input);
  if (!info.isFile() || info.size !== source.bytes) throw new Error("Tamanho do PBF diverge da fonte.");
  const getFree = options.getFreeBytes ?? (() => freeBytes(root));
  let available = await requireSpace(root, Math.max(5 * 1024 ** 3, source.bytes * 3), getFree);
  const started = Date.now(); let lastSpace = started;
  function report(phase: ImportPhase, current: number, total: number) { options.onProgress?.({ buildId, region, phase, current, total, freeBytes: available, elapsedMs: Date.now() - started }); if (phase !== "complete") options.signal?.throwIfAborted(); }
  async function tick(phase: ImportPhase, current: number, total: number) {
    if (Date.now() - lastSpace >= 1000) { available = await requireSpace(root, 512 * 1024 ** 2, getFree); lastSpace = Date.now(); }
    report(phase, current, total); await yieldNow(); options.signal?.throwIfAborted();
  }
  const locks = await directory(root, "locks"), lock = new Database(await resolveWithin(locks, `${region}.sqlite`), { timeout: 0 });
  try { lock.exec("CREATE TABLE IF NOT EXISTS lock(id INTEGER PRIMARY KEY)"); lock.exec("BEGIN EXCLUSIVE"); } catch { lock.close(); throw new Error("Já existe uma importação desta região em outro processo."); }
  let work: ReturnType<typeof workspace> | undefined;
  try {
    report("checksum", 0, info.size);
    const hash = await hashFile(input, options.signal); if (hash.md5 !== source.md5) throw new Error("Checksum MD5 do PBF não confere; base ativa preservada.");
    const job = await directory(root, `jobs/${buildId}`); work = workspace(await resolveWithin(job, "work.sqlite"));
    const w = work, identity = JSON.stringify({ region, source, sha256: hash.sha256, readerVersion: 1 });
    if (w.get("identity") && w.get("identity") !== identity) throw new Error("A fonte mudou desde o checkpoint; inicie uma importação nova.");
    if (!w.get("identity")) w.db.transaction(() => { w.put("identity", identity); w.put("input", options.input); w.put("phase", "scan"); w.put("cursor", 0); })();
    const phase = () => z.enum(["scan", "references", "ways", "nodes", "geometry", "publish", "complete"]).parse(w.get("phase"));
    const advance = (next: string) => { w.put("phase", next); w.put("cursor", 0); };
    if (phase() === "complete") { const active = await readActive(root, region); if (active?.manifest.buildId !== buildId) throw new Error("Este job já foi concluído; não reative uma versão antiga por retomada."); return active.manifest; }
    w.put("status", "running");
    if (phase() === "scan") {
      const addBlock = w.db.prepare("INSERT INTO blocks VALUES(?,?,?)");
      const commit = w.db.transaction((block: PbfBlock) => {
        if (block.timestamp !== undefined) { if (!Number.isSafeInteger(block.timestamp) || block.timestamp <= 0 || block.timestamp > Date.now() / 1000 + 86400) throw new Error("Data do snapshot PBF inválida."); w.put("timestamp", block.timestamp); }
        for (const entity of block.entities) w.save(entity);
        addBlock.run(block.offset, block.nextOffset, block.kinds); w.put("cursor", block.nextOffset);
      });
      for await (const block of readPbf(input, { start: Number(w.get("cursor")), nodes: "tagged", ...(options.signal ? { signal: options.signal } : {}) })) { commit(block); await tick("scan", block.nextOffset, info.size); }
      advance("references");
    }
    if (phase() === "references") { await tick("references", 0, 1); await collectNeeds(w, options.signal); w.db.transaction(() => advance("ways"))(); }
    if (phase() === "ways" || phase() === "nodes") {
      const runPass = async (kind: "ways" | "nodes") => {
        const nodePass = kind === "nodes", cursor = Number(w.get("cursor"));
        const wanted = new Set((w.db.prepare("SELECT id FROM needs WHERE type=?").all(nodePass ? "node" : "way") as { id: string }[]).map((r) => r.id));
        if (wanted.size > 2_000_000) throw new Error("Conjunto de referências excede o orçamento de memória.");
        const offsets = (w.db.prepare("SELECT offset FROM blocks WHERE (kinds & ?) != 0 AND offset>=? ORDER BY offset").all(nodePass ? 1 : 2, cursor) as { offset: number }[]).map((r) => r.offset);
        const position = w.db.prepare("INSERT INTO positions VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET lat=excluded.lat,lon=excluded.lon"); let done = 0;
        for await (const block of readPbf(input, { offsets, nodes: nodePass ? "all" : "none", ...(nodePass ? { neededNodes: wanted } : {}), ...(options.signal ? { signal: options.signal } : {}) })) {
          w.db.transaction(() => { for (const e of block.entities) { if (!wanted.has(e.id)) continue; if (nodePass && e.type === "node") position.run(e.id, e.lat, e.lon); else if (!nodePass && e.type === "way") w.saveWay(e.id, e.refs!); } w.put("cursor", block.nextOffset); })();
          await tick(kind, ++done, offsets.length);
        }
      };
      if (phase() === "ways") { await runPass("ways"); await collectNodes(w, options.signal); w.db.transaction(() => advance("nodes"))(); }
      if (phase() === "nodes") { await runPass("nodes"); w.db.transaction(() => advance("geometry"))(); }
    }
    if (phase() === "geometry") {
      const pos = w.db.prepare("SELECT lat,lon FROM positions WHERE id=?"), way = w.db.prepare("SELECT refs FROM ways WHERE id=?"), rel = w.db.prepare("SELECT kind,members FROM relations WHERE id=?");
      const store: GeometryStore = {
        node: (id) => { const p = pos.get(id) as { lat: number; lon: number } | undefined; return p ? [p.lat, p.lon] as Point : null; },
        way: (id) => { const r = way.get(id) as { refs: string } | undefined; return r ? refsFrom(r.refs) : null; },
        relation: (id) => { const r = rel.get(id) as { kind: string; members: string } | undefined; return r ? { type: r.kind, members: membersFrom(r.members) } : null; },
      };
      const update = w.db.prepare("UPDATE candidates SET lat=?,lon=?,method=?,error=? WHERE rowid=?"), count = (w.db.prepare("SELECT count(*) AS n FROM candidates").get() as { n: number }).n;
      while (true) {
        const rows = w.db.prepare("SELECT rowid,osm_type,osm_id FROM candidates WHERE rowid>? ORDER BY rowid LIMIT 25").all(Number(w.get("cursor"))) as { rowid: number; osm_type: "node" | "way" | "relation"; osm_id: string }[];
        if (!rows.length) break;
        const updates: [number | null, number | null, string | null, string | null, number][] = [];
          for (const row of rows) {
            if (row.osm_type !== "node") {
              try { const r = representative(row.osm_type, row.osm_id, store); updates.push([r.point[0], r.point[1], r.method, null, row.rowid]); }
              catch (error) { if (!(error instanceof GeometryError)) throw error; updates.push([null, null, null, error.message, row.rowid]); }
            }
            await yieldNow(); options.signal?.throwIfAborted();
          }
        w.db.transaction(() => { for (const values of updates) update.run(...values); w.put("cursor", rows.at(-1)!.rowid); })();
        await tick("geometry", Number(w.get("cursor")), count);
      }
      w.db.transaction(() => advance("publish"))();
    }
    report("publish", 0, 1);
    if ((await hashFile(input, options.signal)).sha256 !== hash.sha256) throw new Error("O arquivo PBF mudou durante a importação; base ativa preservada.");
    const timestamp = Number(w.get("timestamp"));
    const manifest = await publishCatalog(root, region, buildId, w, { ...source, sha256: hash.sha256, timestamp }, options.signal);
    w.db.transaction(() => { advance("complete"); w.put("status", "complete"); })(); report("complete", 1, 1); return manifest;
  } catch (error) { if (work) work.put("status", options.signal?.aborted ? "paused" : "failed"); throw error; }
  finally { work?.db.close(); if (lock.inTransaction) lock.exec("ROLLBACK"); lock.close(); }
}

