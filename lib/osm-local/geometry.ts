import { haversineDistance } from "../providers/osm/overpass-parser";
import type { Member } from "./primitives";
export type Point = [number, number]; // latitude, longitude
export type GeometryStore = { node(id: string): Point | null; way(id: string): string[] | null; relation(id: string): { type: string; members: Member[] } | null };
type Result = { point: Point; method: "node" | "interior_scanline" | "line_midpoint" | "existing_member" };
type Budget = { remaining: number };
export class GeometryError extends Error {}
const fail = (reason: string): never => { throw new GeometryError(reason); };
function coordinates(refs: string[], store: GeometryStore, budget: Budget) { budget.remaining -= refs.length; if (refs.length > 200000 || budget.remaining < 0) fail("geometry_limit"); return refs.map((ref) => store.node(ref) ?? fail("missing_node")); }
function inside(point: Point, ring: Point[], budget: { remaining: number }) {
  budget.remaining -= ring.length; if (budget.remaining < 0) fail("geometry_limit");
  let result = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[0] > point[0]) !== (b[0] > point[0]) && point[1] < (b[1] - a[1]) * (point[0] - a[0]) / (b[0] - a[0]) + a[1]) result = !result;
  }
  return result;
}
function interior(outer: Point[][], holes: Point[][], budget: Budget): Point {
  if (!outer.length) return fail("missing_outer");
  const all = [...outer, ...holes]; let vertices = 0;
  for (const ring of all) { vertices += ring.length; if (ring.length < 4 || vertices > 200000) fail("geometry_limit"); }
  const longitudes = all.flat().map((p) => p[1]);
  if (longitudes.reduce((a, b) => Math.max(a, b), -180) - longitudes.reduce((a, b) => Math.min(a, b), 180) > 180) fail("antimeridian_geometry");
  const allYs = [...new Set(all.flat().map((p) => p[0]))].sort((a, b) => a - b);
  let best: Point | undefined, width = 0;
  for (const ring of outer) {
    budget.remaining -= allYs.length; if (budget.remaining < 0) fail("geometry_limit");
    const min = ring.reduce((a, p) => Math.min(a, p[0]), 90), max = ring.reduce((a, p) => Math.max(a, p[0]), -90);
    const ys = allYs.filter((y) => y >= min && y <= max); if (ys.length < 2) continue;
    let largest = 0, middle = ys[0]!;
    for (let i = 1; i < ys.length; i++) if (ys[i]! - ys[i - 1]! > largest) { largest = ys[i]! - ys[i - 1]!; middle = (ys[i]! + ys[i - 1]!) / 2; }
    const center = (min + max) / 2;
    for (const y of [ys.includes(center) ? middle : center, middle]) {
      budget.remaining -= vertices; if (budget.remaining < 0) fail("geometry_limit");
      const xs: number[] = [];
      for (const path of all) for (let i = 1; i < path.length; i++) { const a = path[i - 1]!, b = path[i]!; if ((a[0] > y) !== (b[0] > y)) xs.push(a[1] + (y - a[0]) * (b[1] - a[1]) / (b[0] - a[0])); }
      xs.sort((a, b) => a - b);
      for (let i = 1; i < xs.length; i++) {
        const candidate: Point = [y, (xs[i - 1]! + xs[i]!) / 2], span = xs[i]! - xs[i - 1]!;
        if (span > width && inside(candidate, ring, budget) && !holes.some((h) => inside(candidate, h, budget))) { width = span; best = candidate; }
      }
    }
  }
  return best ?? fail("degenerate_polygon");
}
function rings(parts: string[][]): string[][] {
  const remaining = new Set(parts.map((_, i) => i)), endpoints = new Map<string, Set<number>>();
  parts.forEach((part, i) => { if (part.length < 2) fail("degenerate_way"); for (const ref of [part[0]!, part.at(-1)!]) { const ids = endpoints.get(ref) ?? new Set<number>(); ids.add(i); endpoints.set(ref, ids); } });
  const output: string[][] = [];
  while (remaining.size) {
    const index = remaining.values().next().value!; remaining.delete(index); const path = [...parts[index]!];
    while (path[0] !== path.at(-1)) {
      const next = [...(endpoints.get(path.at(-1)!) ?? [])].filter((i) => remaining.has(i));
      if (next.length !== 1) return fail(next.length ? "ambiguous_ring" : "open_ring");
      const i = next[0]!, segment = parts[i]!; remaining.delete(i);
      const ordered = segment[0] === path.at(-1) ? segment : [...segment].reverse();
      if (path.length + ordered.length > 200000) fail("geometry_limit");
      for (let j = 1; j < ordered.length; j++) path.push(ordered[j]!);
    }
    output.push(path);
  }
  return output;
}
export function representative(type: Member["type"], ref: string, store: GeometryStore, visiting = new Set<string>(), budget: Budget = { remaining: 5_000_000 }): Result {
  if (--budget.remaining < 0) return fail("geometry_limit");
  if (visiting.size >= 32) return fail("relation_depth");
  if (type === "node") return { point: store.node(ref) ?? fail("missing_node"), method: "node" };
  if (type === "way") {
    const refs = store.way(ref) ?? fail("missing_way"), points = coordinates(refs, store, budget);
    if (points.length < 2) return fail("degenerate_way");
    if (refs.length >= 4 && refs[0] === refs.at(-1)) return { point: interior([points], [], budget), method: "interior_scanline" };
    if (points.some((p, i) => i > 0 && Math.abs(p[1] - points[i - 1]![1]) > 180)) fail("antimeridian_geometry");
    const lengths = points.slice(1).map((p, i) => haversineDistance(points[i]![0], points[i]![1], p[0], p[1]));
    const total = lengths.reduce((a, b) => a + b, 0); if (!total) return fail("degenerate_way"); let left = total / 2;
    for (let i = 0; i < lengths.length; i++) { const length = lengths[i]!; if (length && left <= length) { const a = points[i]!, b = points[i + 1]!, t = left / length; return { point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], method: "line_midpoint" }; } left -= length; }
    return fail("degenerate_way");
  }
  if (visiting.has(ref)) return fail("relation_cycle");
  const relation = store.relation(ref) ?? fail("missing_relation"), next = new Set(visiting).add(ref);
  if (["multipolygon", "boundary"].includes(relation.type)) {
    const outer: string[][] = [], holes: string[][] = []; let members = 0, vertices = 0;
    function collect(value: { type: string; members: Member[] }, inner: boolean, seen: Set<string>) {
      for (const member of value.members) {
        if (++members > 200000 || --budget.remaining < 0) fail("geometry_limit");
        if (member.type === "node") continue;
        if (!["", "outer", "inner"].includes(member.role)) fail("unknown_ring_role");
        const isInner = inner !== (member.role === "inner");
        if (member.type === "way") { const refs = store.way(member.ref) ?? fail("missing_way"); vertices += refs.length; if (vertices > 200000) fail("geometry_limit"); (isInner ? holes : outer).push(refs); }
        else { if (seen.has(member.ref)) fail("relation_cycle"); if (seen.size >= 32) fail("relation_depth"); const child = store.relation(member.ref) ?? fail("missing_relation"); if (!["multipolygon", "boundary"].includes(child.type)) fail("unsupported_nested_relation"); collect(child, isInner, new Set(seen).add(member.ref)); }
      }
    }
    collect(relation, false, next);
    return { point: interior(rings(outer).map((r) => coordinates(r, store, budget)), rings(holes).map((r) => coordinates(r, store, budget)), budget), method: "interior_scanline" };
  }
  let reason = "empty_relation";
  for (const member of relation.members) { try { return { point: representative(member.type, member.ref, store, next, budget).point, method: "existing_member" }; } catch (error) { if (!(error instanceof GeometryError)) throw error; if (error.message === "geometry_limit") throw error; reason = error.message; } }
  return fail(reason);
}

