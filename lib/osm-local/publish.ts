import Database from "better-sqlite3";
import { rename, stat, open, rm } from "node:fs/promises";
import { resolveWithin } from "../security/path-guard";
import { activate, atomicJson, directory, hashFile, readActive, readJson } from "./files";
import { manifestSchema, type CatalogManifest, type Region } from "./model";
import type { Workspace } from "./workspace";
export async function publishCatalog(root: string, region: Region, buildId: string, work: Workspace, source: CatalogManifest["source"], signal?: AbortSignal) {
  const snapshot = await directory(root, `snapshots/${buildId}`), part = await resolveWithin(snapshot, "catalog.sqlite.part"), target = await resolveWithin(snapshot, "catalog.sqlite");
  const current = await readActive(root, region);
  if (current?.manifest.buildId === buildId) return current.manifest;
  try {
    const done = manifestSchema.parse(await readJson(snapshot, "manifest.json"));
    if (done.buildId !== buildId || done.region !== region || done.source.sha256 !== source.sha256) throw new Error("Snapshot existente diverge do job.");
    await activate(root, done, signal); return done;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  for (const file of ["catalog.sqlite.part", "catalog.sqlite.part-journal"]) await rm(await resolveWithin(snapshot, file), { force: true });
  // This file belongs only to the unpublished build. Existing active files are never opened for writing.
  const db = new Database(part);
  try {
    db.pragma("journal_mode = DELETE"); db.pragma("synchronous = FULL"); db.pragma("temp_store = FILE");
    db.exec("DROP TABLE IF EXISTS businesses; DROP TABLE IF EXISTS spatial; DROP TABLE IF EXISTS metadata;");
    db.exec(`CREATE TABLE businesses(rowid INTEGER PRIMARY KEY,osm_type TEXT NOT NULL,osm_id TEXT NOT NULL,name TEXT NOT NULL,normalized_name TEXT NOT NULL,category TEXT NOT NULL,lat REAL NOT NULL,lon REAL NOT NULL,tags_json TEXT NOT NULL,geometry_method TEXT NOT NULL,UNIQUE(osm_type,osm_id));
      CREATE VIRTUAL TABLE spatial USING rtree(id,min_lon,max_lon,min_lat,max_lat);
      CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
    const insert = db.prepare("INSERT INTO businesses VALUES(?,?,?,?,?,?,?,?,?,?)");
    const rows = work.db.prepare("SELECT * FROM candidates WHERE method IS NOT NULL AND error IS NULL ORDER BY rowid");
    let batch: unknown[][] = [];
    const commit = db.transaction((values: unknown[][]) => { for (const value of values) insert.run(...value); });
    for (const row of rows.iterate() as Iterable<{ rowid: number; osm_type: string; osm_id: string; name: string; category: string; lat: number; lon: number; tags_json: string; method: string }>) {
      signal?.throwIfAborted();
      batch.push([row.rowid, row.osm_type, row.osm_id, row.name, row.name.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim(), row.category, row.lat, row.lon, row.tags_json, row.method]);
      if (batch.length === 500) { commit(batch); batch = []; await new Promise<void>((resolve) => setImmediate(resolve)); }
    }
    commit(batch); signal?.throwIfAborted();
    db.exec("INSERT INTO spatial SELECT rowid,lon,lon,lat,lat FROM businesses; CREATE INDEX business_category ON businesses(category); CREATE INDEX business_name ON businesses(normalized_name);");
    const put = db.prepare("INSERT INTO metadata VALUES(?,?)");
    for (const [key, value] of Object.entries({ region, buildId, source, attribution: "© OpenStreetMap contributors", license: "https://opendatacommons.org/licenses/odbl/1-0/", geometryVersion: 1 })) put.run(key, JSON.stringify(value));
    const count = (db.prepare("SELECT count(*) AS n FROM businesses").get() as { n: number }).n;
    if (!count || db.pragma("integrity_check", { simple: true }) !== "ok" || (db.prepare("SELECT count(*) AS n FROM spatial").get() as { n: number }).n !== count) throw new Error("Validação do catálogo novo falhou; base ativa preservada.");
    const bad = db.prepare("SELECT count(*) AS n FROM businesses WHERE lat NOT BETWEEN -90 AND 90 OR lon NOT BETWEEN -180 AND 180 OR trim(name)='' OR osm_id GLOB '*[^0-9]*'").get() as { n: number };
    if (bad.n) throw new Error("Dados inválidos no catálogo novo.");
  } finally { db.close(); }
  signal?.throwIfAborted();
  const file = await open(part, "r+"); try { await file.sync(); } finally { await file.close(); }
  await rename(part, target);
  const counts = work.db.prepare("SELECT count(*) AS candidates,sum(CASE WHEN method IS NOT NULL AND error IS NULL THEN 1 ELSE 0 END) AS resolved,sum(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) AS rejected FROM candidates").get() as { candidates: number; resolved: number; rejected: number };
  if (counts.candidates !== counts.resolved + counts.rejected) throw new Error("Contagens da importação não fecham.");
  const byType = Object.fromEntries((work.db.prepare("SELECT osm_type,count(*) AS n FROM candidates GROUP BY osm_type").all() as { osm_type: string; n: number }[]).map((r) => [r.osm_type, r.n]));
  const rejectedByReason = Object.fromEntries((work.db.prepare("SELECT error,count(*) AS n FROM candidates WHERE error IS NOT NULL GROUP BY error").all() as { error: string; n: number }[]).map((r) => [r.error, r.n]));
  const manifest = manifestSchema.parse({ version: 1, buildId, region, createdAt: new Date().toISOString(), source, database: { file: "catalog.sqlite", bytes: (await stat(target)).size, sha256: (await hashFile(target, signal)).sha256 }, counts: { ...counts, byType, rejectedByReason }, attribution: "© OpenStreetMap contributors", license: "https://opendatacommons.org/licenses/odbl/1-0/", geometryVersion: 1 });
  await atomicJson(snapshot, "manifest.json", manifest); signal?.throwIfAborted(); await activate(root, manifest, signal); return manifest;
}

