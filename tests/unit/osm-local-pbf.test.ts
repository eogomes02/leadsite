import { afterEach, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixturePbf, frame, msg, num, v } from "../helpers/osm-pbf";
import { readPbf } from "../../lib/osm-local/pbf";
import { Proto } from "../../lib/osm-local/protobuf";
import { primitives } from "../../lib/osm-local/primitives";
const dirs: string[] = [];
afterEach(() => { dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });
function file(bytes: Buffer) { const dir = mkdtempSync(join(tmpdir(), "osm-reader-")); dirs.push(dir); const f = join(dir, "input.pbf"); writeFileSync(f, bytes); return f; }
it("preserves full positive int64 IDs and signed deltas exactly, including dense nodes and relation references", async () => {
  const blocks = []; for await (const b of readPbf(file(fixturePbf()), { nodes: "all" })) blocks.push(b);
  expect(blocks[0]!.timestamp).toBe(1793481786);
  expect(blocks[1]!.entities.map((e) => e.id)).toEqual(["9007199254740993", "9007199254740994", "9007199254740995", "9007199254740996"]);
  expect(blocks[2]!.entities[0]).toMatchObject({ type: "way", id: "9223372036854775807", refs: ["9007199254740993", "9007199254740994", "9007199254740995", "9007199254740996", "9007199254740993"] });
  expect(blocks[3]!.entities[0]).toMatchObject({ members: [{ type: "way", ref: "9223372036854775807", role: "outer" }] });
});
it("rejects varint overflow, truncated protobuf and unknown wire groups without looping", () => {
  expect(new Proto(v(18446744073709551615n)).u64()).toBe(18446744073709551615n);
  expect(() => new Proto(Buffer.from([128])).u64()).toThrow();
  expect(() => new Proto(Buffer.alloc(11, 128)).u64()).toThrow();
  expect(() => new Proto(Buffer.from([11])).fields()).toThrow();
});
it("rejects bad framing, CRC, decompressed length and missing string tables", async () => {
  async function consume(b: Buffer) { for await (const block of readPbf(file(b))) void block; }
  await expect(consume(fixturePbf().subarray(0, -1))).rejects.toThrow(/truncado/);
  await expect(consume(frame("OSMHeader", msg(4, "Other")))).rejects.toThrow();
  await expect(consume(frame("OSMHeader", msg(4, "OsmSchema-V0.6"), 999))).rejects.toThrow();
  await expect(consume(Buffer.concat([frame("OSMHeader", msg(4, "OsmSchema-V0.6")), frame("OSMData", num(17, 100))]))).rejects.toThrow();
  const corrupt = fixturePbf(); corrupt[corrupt.length - 1] = corrupt[corrupt.length - 1]! ^ 255;
  await expect(consume(corrupt)).rejects.toThrow();
});
it("rejects missing dense tag terminators, invalid string references and malformed UTF-8", () => {
  const table = msg(1, Buffer.concat([msg(1, ""), msg(1, "name"), msg(1, "x")]));
  const dense = (kv: Buffer) => msg(2, msg(2, Buffer.concat([msg(1, Buffer.from([2])), msg(8, Buffer.from([0])), msg(9, Buffer.from([0])), msg(10, kv)])));
  expect(() => primitives(Buffer.concat([table, dense(Buffer.from([1, 2]))]), {})).toThrow(/terminador/);
  expect(() => primitives(Buffer.concat([table, dense(Buffer.from([1, 99, 0]))]), {})).toThrow(/string/);
  expect(() => primitives(msg(1, Buffer.concat([msg(1, ""), msg(1, Buffer.from([255]))])), {})).toThrow();
});

