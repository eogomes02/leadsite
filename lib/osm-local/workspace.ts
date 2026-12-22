import Database from "better-sqlite3";
import { z } from "zod";
import type { Entity, Member } from "./primitives";
import { classifyOsmCategory } from "../providers/osm/categories";
import { setImmediate as yieldNow } from "node:timers/promises";
const refSchema = z.string().regex(/^[1-9]\d{0,18}$/).refine((s) => BigInt(s) <= 9223372036854775807n);
const refsSchema = z.array(refSchema).max(200000);
const membersSchema = z.array(z.object({ type: z.enum(["node", "way", "relation"]), ref: refSchema, role: z.string().max(65536) })).max(200000);
export const refsFrom = (json: string): string[] => refsSchema.parse(JSON.parse(json));
export const membersFrom = (json: string): Member[] => membersSchema.parse(JSON.parse(json));
export function workspace(path: string) {
  const db = new Database(path); db.pragma("journal_mode = WAL"); db.pragma("synchronous = FULL"); db.pragma("cache_size = -32768");
  db.exec(`CREATE TABLE IF NOT EXISTS state(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blocks(offset INTEGER PRIMARY KEY,next_offset INTEGER NOT NULL,kinds INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS candidates(rowid INTEGER PRIMARY KEY,osm_type TEXT NOT NULL,osm_id TEXT NOT NULL,name TEXT NOT NULL,category TEXT NOT NULL,tags_json TEXT NOT NULL,lat REAL,lon REAL,method TEXT,error TEXT, UNIQUE(osm_type,osm_id));
    CREATE TABLE IF NOT EXISTS ways(id TEXT PRIMARY KEY,refs TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS relations(id TEXT PRIMARY KEY,kind TEXT NOT NULL,members TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS needs(type TEXT NOT NULL,id TEXT NOT NULL,PRIMARY KEY(type,id));
    CREATE TABLE IF NOT EXISTS positions(id TEXT PRIMARY KEY,lat REAL NOT NULL,lon REAL NOT NULL);`);
  const get = db.prepare("SELECT value FROM state WHERE key=?"), put = db.prepare("INSERT INTO state VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  const saveWay = db.prepare("INSERT INTO ways VALUES(?,?) ON CONFLICT(id) DO UPDATE SET refs=excluded.refs");
  const saveRelation = db.prepare("INSERT INTO relations VALUES(?,?,?)");
  const insert = db.prepare("INSERT INTO candidates(osm_type,osm_id,name,category,tags_json,lat,lon,method) VALUES(?,?,?,?,?,?,?,?)");
  return {
    db, get: (key: string) => (get.get(key) as { value: string } | undefined)?.value,
    put: (key: string, value: string | number) => { put.run(key, String(value)); },
    saveWay: (id: string, refs: string[]) => { saveWay.run(id, JSON.stringify(refs)); },
    save: (entity: Entity) => {
      if (entity.type === "relation") saveRelation.run(entity.id, entity.tags.type ?? "", JSON.stringify(entity.members));
      const category = classifyOsmCategory(entity.tags), name = entity.tags.name?.trim();
      if (!name || !category) return;
      insert.run(entity.type, entity.id, name, category, JSON.stringify(entity.tags), entity.lat ?? null, entity.lon ?? null, entity.type === "node" ? "node" : null);
      if (entity.type === "way") saveWay.run(entity.id, JSON.stringify(entity.refs));
    },
  };
}
export type Workspace = ReturnType<typeof workspace>;
export async function collectNeeds(work: Workspace, signal?: AbortSignal) {
  const { db } = work, insert = db.prepare("INSERT OR IGNORE INTO needs VALUES(?,?)"), lookup = db.prepare("SELECT members FROM relations WHERE id=?");
  const roots = db.prepare("SELECT osm_id FROM candidates WHERE osm_type='relation'").all() as { osm_id: string }[];
  const seen = new Set<string>(), queued = new Set(roots.map((r) => r.osm_id)), queue = [...queued]; let edges = 0;
    db.exec("DELETE FROM needs");
    while (queue.length) {
      const id = queue.pop()!; if (seen.has(id)) continue; seen.add(id);
      if (seen.size > 200000) throw new Error("Relações necessárias excedem o orçamento da importação.");
      const row = lookup.get(id) as { members: string } | undefined;
      if (!row) continue;
      const members = membersFrom(row.members);
      for (let i = 0; i < members.length; i += 5000) {
        db.transaction(() => { for (const m of members.slice(i, i + 5000)) {
          if (++edges > 2_000_000) throw new Error("Membros necessários excedem o orçamento da importação.");
          if (m.type === "relation") { if (!queued.has(m.ref)) { queued.add(m.ref); queue.push(m.ref); if (queued.size > 200000) throw new Error("Relações necessárias excedem o orçamento."); } } else insert.run(m.type, m.ref);
        } })();
        await yieldNow(); signal?.throwIfAborted();
      }
    }
}
export async function collectNodes(work: Workspace, signal?: AbortSignal) {
  const insert = work.db.prepare("INSERT OR IGNORE INTO needs VALUES('node',?)");
  let cursor = "", count = (work.db.prepare("SELECT count(*) AS n FROM needs WHERE type='node'").get() as { n: number }).n;
  while (true) {
    const rows = work.db.prepare("SELECT id,refs FROM ways WHERE id>? ORDER BY id LIMIT 100").all(cursor) as { id: string; refs: string }[];
    if (!rows.length) break;
    for (const row of rows) {
      const refs = refsFrom(row.refs);
      for (let i = 0; i < refs.length; i += 5000) {
        work.db.transaction(() => { for (const id of refs.slice(i, i + 5000)) { count += insert.run(id).changes; if (count > 2_000_000) throw new Error("Nodes necessários excedem o limite de 2 milhões; a base ativa foi preservada."); } })();
        await yieldNow(); signal?.throwIfAborted();
      }
      cursor = row.id;
    }
  }
}

