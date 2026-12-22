import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { stat } from "node:fs/promises";
import { localRoot, directory, hashFile, atomicJson, activate } from "../../lib/osm-local/files";
import { manifestSchema, type Region } from "../../lib/osm-local/model";
export async function fixtureCatalog(data: string, region: Region = "sudeste", options: { duplicates?: boolean; ids?: { node: string; way: string; relation: string } } = {}) {
  const root = await localRoot(data), buildId = randomUUID(), folder = await directory(root, `snapshots/${buildId}`), file = folder + "/catalog.sqlite";
  const db = new Database(file);
  try {
    db.exec("CREATE TABLE businesses(rowid INTEGER PRIMARY KEY,osm_type TEXT,osm_id TEXT,name TEXT,category TEXT,lat REAL,lon REAL,tags_json TEXT); CREATE VIRTUAL TABLE spatial USING rtree(id,min_lon,max_lon,min_lat,max_lat)");
    const insert = db.prepare("INSERT INTO businesses VALUES(?,?,?,?,?,?,?,?)");
    insert.run(1, "node", options.ids?.node ?? (options.duplicates ? "111111111" : "9007199254740993"), "Restaurante FICTÍCIO de teste", "restaurante", -22.9711, -43.1822, JSON.stringify({ phone: "+5521999999999", "addr:city": "Rio de Janeiro", "addr:suburb": "Copacabana" }));
    insert.run(2, "way", options.ids?.way ?? "9223372036854775807", options.duplicates ? "Restaurante FICTÍCIO de teste" : "Área FICTÍCIA de teste", "restaurante", -22.9712, -43.1822, JSON.stringify({ website: "https://example.test" }));
    insert.run(3, "node", "77", "Canto fora do raio — FICTÍCIO", "restaurante", -22.9671, -43.1782, "{}");
    if (options.duplicates) insert.run(4, "relation", options.ids?.relation ?? "111111112", "Restaurante FICTÍCIO de teste", "restaurante", -22.97115, -43.1822, "{}");
    db.exec("INSERT INTO spatial SELECT rowid,lon,lon,lat,lat FROM businesses");
  } finally { db.close(); }
  const manifest = manifestSchema.parse({ version: 1, buildId, region, createdAt: new Date().toISOString(), source: { url: `https://download.geofabrik.de/south-america/brazil/${region}-261031.osm.pbf`, md5: "0".repeat(32), sha256: "0".repeat(64), bytes: 1, timestamp: 1793481786 }, database: { file: "catalog.sqlite", sha256: (await hashFile(file)).sha256, bytes: (await stat(file)).size }, counts: { candidates: options.duplicates ? 4 : 3, resolved: options.duplicates ? 4 : 3, rejected: 0, byType: { node: 2, way: 1, ...(options.duplicates ? { relation: 1 } : {}) }, rejectedByReason: {} }, attribution: "© OpenStreetMap contributors", license: "https://opendatacommons.org/licenses/odbl/1-0/", geometryVersion: 1 });
  await atomicJson(folder, "manifest.json", manifest); await activate(root, manifest); return manifest;
}

