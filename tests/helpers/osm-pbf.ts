import { deflateSync } from "node:zlib";
export function v(value: bigint | number): Buffer {
  let n = BigInt(value); const out: number[] = [];
  while (n > 127n) { out.push(Number(n & 127n) | 128); n >>= 7n; } out.push(Number(n)); return Buffer.from(out);
}
export function zz(n: bigint | number) { const x = BigInt(n); return v(x < 0n ? -2n * x - 1n : 2n * x); }
export function msg(field: number, value: Buffer | string): Buffer { const b = typeof value === "string" ? Buffer.from(value) : value; return Buffer.concat([v(field * 8 + 2), v(b.length), b]); }
export function num(field: number, value: bigint | number | Buffer) { return Buffer.concat([v(field * 8), Buffer.isBuffer(value) ? value : v(value)]); }
export function frame(type: string, raw: Buffer, declaredSize = raw.length) {
  const blob = Buffer.concat([num(2, declaredSize), msg(3, deflateSync(raw))]);
  const header = Buffer.concat([msg(1, type), num(3, blob.length)]), length = Buffer.alloc(4); length.writeUInt32BE(header.length);
  return Buffer.concat([length, header, blob]);
}
export function fixturePbf(big = 9007199254740993n, missingNode = false, name = "Café de prova") {
  const strings = ["", "name", name, "amenity", "cafe", "outer", "type", "multipolygon"];
  const tags = Buffer.concat([msg(2, Buffer.from([1, 3])), msg(3, Buffer.from([2, 4]))]);
  const nodes = [[big, -229711000n, -431822000n], [big + 1n, -229712000n, -431822000n], [big + 2n, -229712000n, -431821000n], [big + 3n, -229711000n, -431821000n]];
  if (missingNode) nodes.pop();
  const dense = Buffer.concat([msg(1, Buffer.concat(nodes.map((n, i) => zz(i ? n[0]! - nodes[i - 1]![0]! : n[0]!)))), msg(8, Buffer.concat(nodes.map((n, i) => zz(i ? n[1]! - nodes[i - 1]![1]! : n[1]!)))), msg(9, Buffer.concat(nodes.map((n, i) => zz(i ? n[2]! - nodes[i - 1]![2]! : n[2]!)))), msg(10, Buffer.from([1, 2, 3, 4, 0, ...Array<number>(nodes.length - 1).fill(0)]))]);
  const way = Buffer.concat([num(1, 9223372036854775807n), tags, msg(8, Buffer.concat([zz(big), zz(1), zz(1), zz(1), zz(-3)]))]);
  const relation = Buffer.concat([num(1, 30000001), tags, msg(2, Buffer.from([6])), msg(3, Buffer.from([7])), msg(8, Buffer.from([5])), msg(9, zz(9223372036854775807n)), msg(10, Buffer.from([1]))]);
  const header = frame("OSMHeader", Buffer.concat([msg(4, "OsmSchema-V0.6"), msg(4, "DenseNodes"), num(32, 1793481786)]));
  const block = (group: Buffer) => frame("OSMData", Buffer.concat([msg(1, Buffer.concat(strings.map((s) => msg(1, s)))), msg(2, group)]));
  return Buffer.concat([header, block(msg(2, dense)), block(msg(3, way)), block(msg(4, relation))]);
}

