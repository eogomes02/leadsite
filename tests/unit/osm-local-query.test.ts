import { afterEach, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureCatalog } from "../helpers/local-catalog";
import { queryCatalog } from "../../lib/osm-local/query";
const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });
it("uses RTree then exact distance, preserving int64 references and applying category/limit", async () => {
  const dataDirectory = await mkdtemp(join(tmpdir(), "catalog-query-")); dirs.push(dataDirectory); await fixtureCatalog(dataDirectory);
  const q = { lat: -22.9711, lon: -43.1822, radiusM: 500, categories: ["restaurante"], limit: 150 };
  const result = await queryCatalog("sudeste", q, { dataDirectory }); expect(result.items.map((b) => b.osmRef)).toEqual(["node/9007199254740993", "way/9223372036854775807"]);
  expect(result.items[0]!.phone).toBe("+5521999999999"); expect((await queryCatalog("sudeste", { ...q, limit: 1 }, { dataDirectory })).items).toHaveLength(1);
  expect((await queryCatalog("sudeste", { ...q, limit: 1 }, { dataDirectory })).totalMatches).toBe(2);
  expect((await queryCatalog("sudeste", { ...q, categories: ["pet"] }, { dataDirectory })).items).toHaveLength(0);
  await expect(queryCatalog("norte", q, { dataDirectory })).rejects.toThrow(/Instale/);
  const c = new AbortController(); c.abort(); await expect(queryCatalog("sudeste", q, { dataDirectory, signal: c.signal })).rejects.toThrow();
});

