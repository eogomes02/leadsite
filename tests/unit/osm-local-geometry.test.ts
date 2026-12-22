import { expect, it } from "vitest";
import { representative, type GeometryStore, type Point } from "../../lib/osm-local/geometry";
import type { Member } from "../../lib/osm-local/primitives";
function store(points: Record<string, Point>, ways: Record<string, string[]>, relations: Record<string, { type: string; members: Member[] }> = {}): GeometryStore {
  return { node: (id) => points[id] ?? null, way: (id) => ways[id] ?? null, relation: (id) => relations[id] ?? null };
}
it("places a concave polygon inside its footprint rather than its bounding-box center", () => {
  const s = store({ a: [0, 0], b: [0, 4], c: [1, 4], d: [1, 1], e: [4, 1], f: [4, 0] }, { w: ["a", "b", "c", "d", "e", "f", "a"] });
  const result = representative("way", "w", s); expect(result.method).toBe("interior_scanline");
  expect(result.point[0] < 1 || result.point[1] < 1).toBe(true);
});
it("joins reversed outer fragments and keeps the representative out of courtyard holes", () => {
  const s = store({ a: [0, 0], b: [0, 6], c: [6, 6], d: [6, 0], e: [1, 1], f: [1, 5], g: [5, 5], h: [5, 1] }, { w1: ["a", "b", "c"], w2: ["a", "d", "c"], hole: ["e", "f", "g", "h", "e"] }, { r: { type: "multipolygon", members: [{ type: "way", ref: "w1", role: "outer" }, { type: "way", ref: "w2", role: "outer" }, { type: "way", ref: "hole", role: "inner" }] } });
  const { point } = representative("relation", "r", s);
  expect(point[0] < 1 || point[0] > 5 || point[1] < 1 || point[1] > 5).toBe(true);
});
it("resolves nested multipolygons, rejects cycles and missing references explicitly", () => {
  const s = store({ a: [0, 0], b: [0, 1], c: [1, 0] }, { w: ["a", "b", "c", "a"], missing: ["a", "x"] }, { child: { type: "multipolygon", members: [{ type: "way", ref: "w", role: "outer" }] }, parent: { type: "multipolygon", members: [{ type: "relation", ref: "child", role: "outer" }] }, cycle: { type: "multipolygon", members: [{ type: "relation", ref: "cycle", role: "outer" }] } });
  expect(representative("relation", "parent", s).point).toHaveLength(2);
  expect(() => representative("relation", "cycle", s)).toThrow("relation_cycle");
  expect(() => representative("way", "missing", s)).toThrow("missing_node");
});
it("uses the midpoint along an open way and a real member for generic site relations", () => {
  const s = store({ a: [0, 0], b: [0, 2], c: [0, 4] }, { w: ["a", "b", "c"] }, { r: { type: "site", members: [{ type: "way", ref: "w", role: "" }] } });
  expect(representative("way", "w", s)).toMatchObject({ point: [0, 2], method: "line_midpoint" });
  expect(representative("relation", "r", s).method).toBe("existing_member");
});
it("bounds repeated relation expansions before allocating coordinates and shares the work budget across retries", () => {
  const refs = Array<string>(50001).fill("a");
  const s = store({}, { w: refs }, { r: { type: "multipolygon", members: Array.from({ length: 5 }, () => ({ type: "way" as const, ref: "w", role: "outer" })) }, generic: { type: "site", members: Array.from({ length: 50 }, () => ({ type: "way" as const, ref: "absent", role: "" })) } });
  expect(() => representative("relation", "r", s)).toThrow("geometry_limit");
  expect(() => representative("relation", "generic", s, new Set(), { remaining: 10 })).toThrow("geometry_limit");
});

