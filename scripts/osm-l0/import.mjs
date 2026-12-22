// L0 experiment: candidate extraction only, no application/provider integration.
import { mkdir, stat, statfs, readFile, writeFile, readdir } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { cpus, totalmem, release } from "node:os";
import Database from "better-sqlite3";
import { z } from "zod";
import { resolveWithin } from "../../lib/security/path-guard.ts";
import { classifyOsmCategory } from "../../lib/providers/osm/categories.ts";
import { haversineDistance } from "../../lib/providers/osm/overpass-parser.ts";
import { readPbf, safeId } from "./pbf.mjs";

const nameSchema = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$/);
const repo = process.cwd();
const root = await resolveWithin(repo, "data/osm-l0"); await mkdir(root, { recursive: true });
const input = await resolveWithin(root, nameSchema.parse(process.argv[2] ?? "sudeste-261031.osm.pbf"));
const sourceInfo = await stat(input), free = await statfs(root);
if (free.bavail * free.bsize < 5 * 1024 ** 3) throw new Error("L0 exige reserva de 5 GiB livres antes de importar.");
const expectedMd5 = (await readFile(await resolveWithin(root, "source.md5"), "utf8")).trim().split(/\s+/)[0];
const md5 = createHash("md5"), sha256 = createHash("sha256"), hashStart = performance.now();
for await (const chunk of createReadStream(input)) { md5.update(chunk); sha256.update(chunk); }
const actualMd5 = md5.digest("hex"), sha = sha256.digest("hex");
if (!/^[a-f0-9]{32}$/.test(expectedMd5 ?? "") || actualMd5 !== expectedMd5) throw new Error("Checksum MD5 não confere; não importar.");
const hashMs = performance.now() - hashStart;
const runName = nameSchema.parse(process.argv[3] ?? `run-${new Date().toISOString().replaceAll(/[:.]/g, "-")}`);
const run = await resolveWithin(root, runName); await mkdir(run);
const dbPath = await resolveWithin(run, "catalog.sqlite");
process.env.SQLITE_TMPDIR = run;
const db = new Database(dbPath), baselineRss = process.memoryUsage().rss;
const startedAt = new Date().toISOString(), start = performance.now(), cpuStart = process.cpuUsage();
let peakFilesBytes = 0, lastLog = start, metadata = null;
const seen = { node: 0, way: 0, relation: 0 }, retained = { node: 0, way: 0, relation: 0 };
let named = 0, blocks = 0, maxId = 0;
async function sampleDisk() {
  let bytes = 0;
  for (const entry of await readdir(run, { withFileTypes: true })) if (entry.isFile()) bytes += (await stat(await resolveWithin(run, entry.name))).size;
  peakFilesBytes = Math.max(peakFilesBytes, bytes); return bytes;
}
try {
  db.pragma("journal_mode = WAL"); db.pragma("synchronous = NORMAL"); db.pragma("cache_size = -32768"); db.pragma("temp_store = FILE");
  db.exec(`CREATE TABLE candidates (
    id INTEGER PRIMARY KEY, osm_type TEXT NOT NULL, osm_id TEXT NOT NULL, name TEXT NOT NULL,
    category TEXT NOT NULL, lat REAL, lon REAL, tags_json TEXT NOT NULL, references_json TEXT NOT NULL,
    UNIQUE(osm_type,osm_id));
    CREATE VIRTUAL TABLE spatial USING rtree(id,min_lon,max_lon,min_lat,max_lat);
    CREATE TABLE metadata (key TEXT PRIMARY KEY,value TEXT NOT NULL);`);
  const insert = db.prepare("INSERT INTO candidates(osm_type,osm_id,name,category,lat,lon,tags_json,references_json) VALUES(?,?,?,?,?,?,?,?)");
  const batch = db.transaction((objects) => {
    for (const item of objects) {
      seen[item.type]++; maxId = Math.max(maxId, item.id);
      const tags = item.tags;
      if (!tags || !Object.hasOwn(tags, "name") || typeof tags.name !== "string" || !tags.name.trim()) continue;
      named++; const category = classifyOsmCategory(tags); if (!category) continue;
      const refs = item.type === "way" ? item.refs.map(safeId) : item.type === "relation" ? item.members.map((member) => ({ ...member, ref: safeId(member.ref) })) : [];
      insert.run(item.type, safeId(item.id), tags.name.trim(), category, item.type === "node" ? item.lat : null, item.type === "node" ? item.lon : null, JSON.stringify(tags), JSON.stringify(refs));
      retained[item.type]++;
    }
  });
  for (const block of readPbf(input)) {
    blocks++; if (block.metadata) metadata = block.metadata; else batch(block.objects);
    await sampleDisk();
    if (performance.now() - lastLog > 5000) {
      process.stderr.write(`${(100 * block.offset / sourceInfo.size).toFixed(1)}% · ${Object.values(seen).reduce((a, b) => a + b, 0)} objetos · RSS ${(process.memoryUsage().rss / 1024 ** 2).toFixed(0)} MiB\n`);
      lastLog = performance.now();
      const space = await statfs(run); if (space.bavail * space.bsize < 1024 ** 3) throw new Error("Importação interrompida: reserva de disco abaixo de 1 GiB.");
    }
  }
  const scanMs = performance.now() - start, indexStart = performance.now();
  db.exec("INSERT INTO spatial SELECT id,lon,lon,lat,lat FROM candidates WHERE lat IS NOT NULL; CREATE INDEX candidates_category ON candidates(category);");
  const indexMs = performance.now() - indexStart; await sampleDisk();
  const put = db.prepare("INSERT INTO metadata VALUES(?,?)");
  for (const [key, value] of Object.entries({ source: "https://download.geofabrik.de/south-america/brazil/sudeste-261031.osm.pbf", timestamp: metadata.osmosis_replication_timestamp, attribution: "© OpenStreetMap contributors", license: "https://opendatacommons.org/licenses/odbl/1-0/", scope: "L0 candidates; only nodes spatially indexed; ways/relations keep unresolved references" })) put.run(key, String(value));
  const verifyStart = performance.now(), integrity = db.pragma("integrity_check", { simple: true });
  if (integrity !== "ok") throw new Error(`SQLite integrity_check: ${integrity}`);
  const indexed = db.prepare("SELECT count(*) AS n FROM spatial").get().n;
  if (indexed !== retained.node) throw new Error("Contagem espacial divergente.");
  const verifyMs = performance.now() - verifyStart;
  const query = db.prepare("SELECT c.lat,c.lon FROM spatial s JOIN candidates c ON c.id=s.id WHERE s.min_lon<=? AND s.max_lon>=? AND s.min_lat<=? AND s.max_lat>=? AND c.category=?");
  const queries = [];
  for (const [place, lat, lon] of [["Copacabana", -22.9711, -43.1822], ["São Paulo", -23.5505, -46.6333], ["Belo Horizonte", -19.9167, -43.9345]]) {
    const latDelta = 500 / 111000 * 1.01, lonDelta = latDelta / Math.cos(lat * Math.PI / 180), times = []; let matches = 0;
    for (let attempt = 0; attempt < 21; attempt++) { const t = performance.now(); const rows = query.all(lon + lonDelta, lon - lonDelta, lat + latDelta, lat - latDelta, "restaurante"); matches = rows.filter((r) => haversineDistance(lat, lon, r.lat, r.lon) <= 500).length; times.push(performance.now() - t); }
    const sorted = times.slice(1).sort((a, b) => a - b);
    queries.push({ place, radiusM: 500, category: "restaurante", nodeMatches: matches, firstMs: times[0], warmSamplesMs: times.slice(1), warmMedianMs: (sorted[9] + sorted[10]) / 2 });
  }
  const categories = db.prepare("SELECT category,count(*) AS count FROM candidates GROUP BY category ORDER BY category").all();
  await sampleDisk(); db.pragma("wal_checkpoint(TRUNCATE)"); db.close();
  const finalFilesBytes = await sampleDisk(), elapsedMs = performance.now() - start, cpu = process.cpuUsage(cpuStart);
  const report = {
    experiment: "L0 only; no application changes", startedAt, finishedAt: new Date().toISOString(),
    environment: { platform: process.platform, release: release(), arch: process.arch, node: process.version, cpu: cpus()[0].model, logicalCpus: cpus().length, physicalMemoryBytes: totalmem() },
    source: { url: "https://download.geofabrik.de/south-america/brazil/sudeste-261031.osm.pbf", bytes: sourceInfo.size, md5: actualMd5, sha256: sha, replicationTimestamp: metadata.osmosis_replication_timestamp },
    parser: { package: "osm-pbf-parser-node", version: "1.1.4", pbfVersion: "3.3.0", status: "deprecated; experiment only", unsafeIds: "rejected, not supported" },
    timing: { checksumMs: hashMs, scanMs, indexMs, integrityMs: verifyMs, totalImportMs: elapsedMs, cpuUserMs: cpu.user / 1000, cpuSystemMs: cpu.system / 1000 },
    memory: { baselineRssBytes: baselineRss, processPeakRssBytes: process.resourceUsage().maxRSS * 1024 },
    disk: { databaseBytes: (await stat(dbPath)).size, finalRunFilesBytes: finalFilesBytes, sampledPeakRunFilesBytes: peakFilesBytes, inputPlusSampledPeakBytes: sourceInfo.size + peakFilesBytes, freeBeforeBytes: free.bavail * free.bsize },
    counts: { blocks, seen, named, retained, indexed, maxObservedId: String(maxId) }, integrity, categories, queries,
    limitations: ["Only nodes have spatial coordinates; ways/relations retain tags and references for L1.", "RSS is OS process high-water mark; disk peak sampled after each block/phase, not system-wide temporary I/O.", "One run on one computer; input was read for checksum before import, first query is not cold OS cache.", "Parser lacks exact arbitrary int64 support and is deprecated; not approved for production."],
  };
  await writeFile(await resolveWithin(run, "report.json"), JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  process.stdout.write(JSON.stringify({ report: resolve(run, "report.json"), ...report }, null, 2) + "\n");
} finally { if (db.open) db.close(); }

