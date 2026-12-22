import { afterEach, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import { deflateSync } from "node:zlib";
import { readPbf, safeId } from "../../scripts/osm-l0/pbf.mjs";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function varint(value: bigint): Buffer { const bytes = []; while (value > 127n) { bytes.push(Number(value & 127n) | 128); value >>= 7n; } bytes.push(Number(value)); return Buffer.from(bytes); }
function sint(value: bigint) { return varint(value < 0n ? -value * 2n - 1n : value * 2n); }
function field(id: number, value: Buffer | string) { const data = typeof value === "string" ? Buffer.from(value) : value; return Buffer.concat([varint(BigInt(id * 8 + 2)), varint(BigInt(data.length)), data]); }
function number(id: number, value: bigint | Buffer) { return Buffer.concat([varint(BigInt(id * 8)), typeof value === "bigint" ? varint(value) : value]); }
function block(type: string, raw: Buffer, compressed = true) {
  const blob = compressed ? Buffer.concat([number(2, BigInt(raw.length)), field(3, deflateSync(raw))]) : field(1, raw);
  const header = Buffer.concat([field(1, type), number(3, BigInt(blob.length))]); const length = Buffer.alloc(4); length.writeUInt32BE(header.length);
  return Buffer.concat([length, header, blob]);
}
function fixture(id = 10000000001n) {
  const strings = Buffer.concat(["", "name", "Café de prova", "amenity", "cafe", "outer"].map((s) => field(1, s)));
  const tags = Buffer.concat([field(2, Buffer.from([1, 3])), field(3, Buffer.from([2, 4]))]);
  const node = Buffer.concat([number(1, sint(id)), tags, number(8, sint(-229711000n)), number(9, sint(-431822000n))]);
  const dense = Buffer.concat([field(1, sint(10000000002n)), field(8, sint(-229711001n)), field(9, sint(-431822001n)), field(10, Buffer.from([1, 2, 3, 4, 0]))]);
  const way = Buffer.concat([number(1, 2000000001n), tags, field(8, Buffer.concat([sint(id), sint(1n), sint(-1n)]))]);
  const relation = Buffer.concat([number(1, 30000001n), tags, field(8, Buffer.from([5])), field(9, sint(2000000001n)), field(10, Buffer.from([1]))]);
  const group = Buffer.concat([field(1, node), field(2, dense), field(3, way), field(4, relation)]);
  return Buffer.concat([block("OSMHeader", Buffer.concat([field(4, "OsmSchema-V0.6"), field(4, "DenseNodes")])), block("OSMData", Buffer.concat([field(1, strings), field(2, group)]))]);
}
function file(bytes: Buffer) { const dir = mkdtempSync(join(tmpdir(), "leadsite-l0-")); dirs.push(dir); const path = join(dir, "fixture.pbf"); writeFileSync(path, bytes); return path; }
it("reads real protobuf/zlib framing, dense nodes, way deltas and relation roles without 32-bit ID truncation", () => {
  const batches = [...readPbf(file(fixture()))], objects = batches[1]!.objects;
  expect(objects).toMatchObject([
    { type: "node", id: 10000000001, tags: { name: "Café de prova" }, lat: -22.9711, lon: -43.1822 },
    { type: "node", id: 10000000002 },
    { type: "way", refs: [10000000001, 10000000002, 10000000001] },
    { type: "relation", members: [{ type: "way", ref: 2000000001, role: "outer" }] },
  ]);
  expect(safeId(10000000001)).toBe("10000000001");
});
it("rejects IDs outside the parser's exact integer range instead of silently persisting a rounded ID", () => {
  expect(() => [...readPbf(file(fixture(9007199254740993n)))]).toThrow(/faixa segura/);
});
it("rejects truncated, corrupt, oversized and unsupported files", () => {
  const valid = fixture();
  expect(() => [...readPbf(file(valid.subarray(0, -1)))]).toThrow(/truncado/);
  const corrupt = Buffer.from(valid); corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 255;
  expect(() => [...readPbf(file(corrupt))]).toThrow();
  expect(() => [...readPbf(file(Buffer.from([0, 1, 0, 0])))]).toThrow(/Cabeçalho/);
  expect(() => [...readPbf(file(block("OSMHeader", field(4, "UnknownFeature"))))]).toThrow(/não suportado/);
  expect(() => [...readPbf(file(Buffer.alloc(0)))]).toThrow(/vazio/);
});
it("checks cancellation between bounded blocks", () => {
  const controller = new AbortController(), reader = readPbf(file(fixture()), controller.signal);
  reader.next(); controller.abort(new Error("cancelado")); expect(() => reader.next()).toThrow("cancelado");
});
it("imports an isolated fixture into SQLite, preserves area references and validates RTree/integrity", () => {
  const dir = mkdtempSync(join(tmpdir(), "leadsite-l0-import-")); dirs.push(dir);
  const root = join(dir, "data", "osm-l0"); mkdirSync(root, { recursive: true });
  const bytes = fixture(); writeFileSync(join(root, "fixture.pbf"), bytes);
  writeFileSync(join(root, "source.md5"), createHash("md5").update(bytes).digest("hex") + "  fixture.pbf\n");
  const result = spawnSync(process.execPath, ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href, resolve("scripts/osm-l0/import.mjs"), "fixture.pbf", "fixture-run"], { cwd: dir, encoding: "utf8", timeout: 20000 });
  expect(result.stderr).toBe(""); expect(result.status).toBe(0);
  const report = JSON.parse(result.stdout);
  expect(report.counts.retained).toEqual({ node: 2, way: 1, relation: 1 }); expect(report.counts.indexed).toBe(2); expect(report.integrity).toBe("ok");
  for (const query of report.queries as { warmSamplesMs: number[]; warmMedianMs: number }[]) {
    const samples = [...query.warmSamplesMs].sort((a, b) => a - b); expect(samples).toHaveLength(20);
    expect(query.warmMedianMs).toBe((samples[9]! + samples[10]!) / 2);
  }
  const db = new Database(join(root, "fixture-run", "catalog.sqlite"), { readonly: true });
  try {
    expect(db.prepare("SELECT osm_id,lat,references_json FROM candidates WHERE osm_type='way'").get()).toEqual({ osm_id: "2000000001", lat: null, references_json: '["10000000001","10000000002","10000000001"]' });
  } finally { db.close(); }
});

