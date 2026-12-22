import { spawn } from "node:child_process";
import { copyFile, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import Database from "better-sqlite3";
import { chromium, expect } from "@playwright/test";
import { localRoot, readActive, directory, atomicJson } from "../lib/osm-local/files";
import { getDataDirectory } from "../lib/security/secret-file";
import { resolveWithin } from "../lib/security/path-guard";
import { categoryIds, type RawBusiness } from "../lib/providers/contracts";
import type { ScoredBusiness } from "../components/search-types";
import { scoreBusiness } from "../lib/crm/osm-presence";
import { firstValue } from "../lib/providers/osm/overpass-parser";
import type { SearchSource, SearchSummary } from "../lib/providers/osm/search-provenance";
import type { SearchAudit } from "../lib/providers/osm/search-log";
// Opt-in validation: reuse an installed catalog, isolate CRM, never download/import or save real leads.
type Row = { osm_type: string; osm_id: string; name: string; category: RawBusiness["category"]; lat: number; lon: number; tags_json: string };
function distance(lat: number, lon: number, row: { lat: number; lon: number }) {
  const rad = Math.PI / 180, a = Math.sin((row.lat - lat) * rad / 2) ** 2 + Math.cos(lat * rad) * Math.cos(row.lat * rad) * Math.sin((row.lon - lon) * rad / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
function business(row: Row, lat: number, lon: number): RawBusiness {
  const tags = JSON.parse(row.tags_json) as Record<string, string>, get = (key: string) => firstValue(tags[key], 2048);
  return { source: "osm", osmRef: `${row.osm_type}/${row.osm_id}`, name: row.name, category: row.category, latitude: row.lat, longitude: row.lon, distanceM: distance(lat, lon, row), street: get("addr:street"), houseNumber: get("addr:housenumber"), suburb: get("addr:suburb"), city: get("addr:city"), postcode: get("addr:postcode"), phone: get("phone") ?? get("contact:phone"), whatsapp: get("contact:whatsapp") ?? get("whatsapp"), email: get("email") ?? get("contact:email"), website: get("website") ?? get("contact:website") ?? get("url"), facebook: get("contact:facebook") ?? get("facebook"), instagram: get("contact:instagram") ?? get("instagram"), openingHours: get("opening_hours") };
}
function statistics(items: RawBusiness[]) {
  const scored = items.map((b) => ({ ...b, ...scoreBusiness(b) }));
  const possiblePairs: { left: string; right: string; distanceM: number; sameStreetAndNumber: boolean; samePhone: boolean }[] = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (items[i]!.name.normalize("NFC").toLocaleLowerCase("pt-BR") === items[j]!.name.normalize("NFC").toLocaleLowerCase("pt-BR") && distance(items[i]!.latitude, items[i]!.longitude, { lat: items[j]!.latitude, lon: items[j]!.longitude }) <= 25) possiblePairs.push({ left: items[i]!.osmRef, right: items[j]!.osmRef, distanceM: distance(items[i]!.latitude, items[i]!.longitude, { lat: items[j]!.latitude, lon: items[j]!.longitude }), sameStreetAndNumber: Boolean(items[i]!.street && items[i]!.houseNumber && items[i]!.street === items[j]!.street && items[i]!.houseNumber === items[j]!.houseNumber), samePhone: Boolean(items[i]!.phone && items[i]!.phone === items[j]!.phone) });
  const tiers = Object.fromEntries(["Quente", "Morno", "Frio", "Não analisado", "Verificar"].map((tier) => [tier, scored.filter((b) => b.tier === tier).length]));
  expect(Object.values(tiers).reduce((a, b) => a + b, 0)).toBe(items.length);
  return { total: items.length, tiers, websiteFieldPresent: items.filter((b) => Boolean(b.website)).length, osmTypes: Object.fromEntries(["node", "way", "relation"].map((type) => [type, items.filter((b) => b.osmRef.startsWith(type + "/")).length])), duplicateOsmRefs: items.length - new Set(items.map((b) => b.osmRef)).size, possibleSameNamePairsWithin25m: possiblePairs.length, possiblePairs };
}
async function main() {
  const active = await readActive(await localRoot(getDataDirectory()), "sudeste");
  if (!active) throw new Error("Sudeste não instalado. Use Buscar → OSM local → Sudeste → Baixar e importar; este validador não simula nem instala dados.");
  const root = await mkdtemp(join(tmpdir(), "leadsite-source-validation-")), catalogRoot = await localRoot(root), snapshot = await directory(catalogRoot, `snapshots/${active.manifest.buildId}`);
  await copyFile(active.path, await resolveWithin(snapshot, "catalog.sqlite"));
  const sourceRoot = await localRoot(getDataDirectory());
  await copyFile(await resolveWithin(sourceRoot, `snapshots/${active.manifest.buildId}/manifest.json`), await resolveWithin(snapshot, "manifest.json"));
  await atomicJson(catalogRoot, "active-sudeste.json", JSON.parse(await readFile(await resolveWithin(sourceRoot, "active-sudeste.json"), "utf8")));
  const port = 3213, origin = `http://127.0.0.1:${port}`;
  await new Promise<void>((resolve, reject) => { const probe = createServer(); probe.once("error", reject); probe.listen(port, "127.0.0.1", () => probe.close(() => resolve())); });
  const db = new Database(active.path, { readonly: true, fileMustExist: true });
  const browser = await chromium.launch({ headless: true });
  const server = spawn(process.execPath, [join(process.cwd(), "scripts/start.mjs")], { env: { ...process.env, PORT: String(port), LEADSITE_DATA_DIR: root, NEXT_TELEMETRY_DISABLED: "1", LEADSITE_OVERPASS_ENDPOINTS: "https://127.0.0.1/api/interpreter" }, windowsHide: true, stdio: "ignore" });
  try {
    for (let i = 0; ; i++) { if (server.exitCode !== null) throw new Error("Servidor isolado não iniciou."); try { if ((await fetch(origin)).ok) break; } catch { /* startup */ } if (i > 60) throw new Error("Prazo de inicialização excedido."); await delay(500); }
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); let blockedExternalRequests = 0;
    await page.route("**/*", (route) => { if (new URL(route.request().url()).origin !== origin) { blockedExternalRequests++; return route.abort(); } return route.continue(); });
    await page.goto(origin); await page.getByLabel("Nome da agência").fill("DEMONSTRAÇÃO FICTÍCIA — validação de fontes"); await page.getByRole("button", { name: "Continuar", exact: true }).click(); await page.getByLabel("E-mail de contato para as consultas").fill("demo@example.test"); await page.getByRole("button", { name: "Continuar", exact: true }).click(); await page.getByRole("button", { name: "Concluir e abrir o painel", exact: true }).click();
    const results = [];
    for (const scenario of [{ place: "Penha, Rio de Janeiro", lat: -22.8381127, lon: -43.2764454, all: true }, { place: "Copacabana, Rio de Janeiro", lat: -22.971974, lon: -43.1842997, all: false }]) {
      await page.goto(`${origin}/buscar`); await expect(page.getByLabel("Fonte da consulta")).toHaveValue("osm-local");
      await page.evaluate(() => {
        const state = window as typeof window & { validationResult?: unknown }, original = window.fetch.bind(window); delete state.validationResult;
        window.fetch = async (input, init) => { const response = await original(input, init); if (typeof input === "string" && input === "/api/search") void response.clone().text().then((text) => { const last = text.trim().split("\n").at(-1); state.validationResult = last ? JSON.parse(last) : null; }); return response; };
      });
      if (scenario.all) for (const chip of await page.getByRole("group", { name: "Categorias", exact: true }).getByRole("button").all()) if (await chip.getAttribute("aria-pressed") !== "true") await chip.click();
      const radius = page.getByRole("slider"); await radius.press("Home"); await radius.press("ArrowRight"); await expect(radius).toHaveValue("1000");
      await page.getByLabel("Localização", { exact: true }).fill(`${scenario.lat},${scenario.lon}`);
      const started = performance.now(); await page.getByRole("button", { name: "Buscar", exact: true }).click();
      await expect(page.getByLabel("Origem dos resultados")).toContainText("OSM local");
      await expect.poll(() => page.evaluate(() => Boolean((window as typeof window & { validationResult?: unknown }).validationResult))).toBe(true);
      const uiElapsedMs = performance.now() - started;
      const event = await page.evaluate(() => (window as typeof window & { validationResult: { type: string; status: number; body: { items: ScoredBusiness[]; summary: SearchSummary; provenance: SearchSource; requestId: string; elapsedMs: number } } }).validationResult);
      expect(event.status).toBe(200); expect(event.body.provenance.kind).toBe("osm-local"); expect(event.body.provenance.catalogBuildId).toBe(active.manifest.buildId);
      const categories = scenario.all ? [...categoryIds] : ["restaurante"];
      // Independent full scan: no RTree or queryCatalog reuse. Recompute exact distance and score.
      const independentStart = performance.now();
      const rows = (db.prepare(`SELECT osm_type,osm_id,name,category,lat,lon,tags_json FROM businesses WHERE category IN (${categories.map(() => "?").join(",")})`).all(...categories) as Row[]).filter((row) => distance(scenario.lat, scenario.lon, row) <= 1000);
      const all = rows.map((row) => business(row, scenario.lat, scenario.lon)).sort((a, b) => a.distanceM - b.distanceM || a.osmRef.localeCompare(b.osmRef));
      const independentMs = performance.now() - independentStart;
      expect(event.body.summary.totalMatches).toBe(all.length); expect(event.body.items.map((b) => b.osmRef).sort()).toEqual(all.slice(0, 150).map((b) => b.osmRef).sort());
      const expected = new Map(all.map((b) => [b.osmRef, scoreBusiness(b)])); for (const b of event.body.items) expect(b.tier).toBe(expected.get(b.osmRef)!.tier);
      expect(await page.locator(".search-result-card").count()).toBe(event.body.items.length);
      for (const width of [360, 1280]) {
        await page.setViewportSize({ width, height: 900 }); await page.getByLabel("Origem dos resultados").evaluate((el) => el.scrollIntoView({ block: "start" }));
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await page.screenshot({ path: `tests/e2e/__screens__/source-real-${scenario.all ? "penha" : "copacabana"}-${width}.png`, fullPage: false });
      }
      results.push({ place: scenario.place, lat: scenario.lat, lon: scenario.lon, radiusM: 1000, categories, provenance: event.body.provenance, requestId: event.body.requestId, serverMs: event.body.elapsedMs, uiElapsedMs, independentMs, allMatches: statistics(all), displayed: statistics(event.body.items), summary: event.body.summary, independentlyVerified: true });
    }
    await delay(200); const journal = (await readFile(join(root, "logs/search.ndjson"), "utf8")).trim().split("\n").map((line) => JSON.parse(line) as SearchAudit);
    for (const result of results) expect(journal.find((event) => event.requestId === result.requestId)).toMatchObject({ source: { kind: "osm-local" }, resultCount: result.displayed.total, totalMatches: result.allMatches.total, errorCode: null });
    const catalogRowsByType = db.prepare("SELECT osm_type,count(*) AS count FROM businesses GROUP BY osm_type").all();
    const report = { catalogRowsByType, checkedAt: new Date().toISOString(), platform: process.platform, node: process.version, catalog: active.manifest, results, browserExternalRequestsBlocked: blockedExternalRequests, note: "Production UI → CSRF/NDJSON API → SQLite catalog. Copied existing catalog and isolated fictitious CRM; no import/download, no real leads saved. Numeric coordinates from existing Nominatim cache; no geocoding needed. Overpass configured to forbidden loopback, browser external requests blocked. Full independent SQLite scan verifies RTree selection, exact radius, totals, nearest limit, scores and references. Manual website evidence absent in isolated CRM." };
    await writeFile(await resolveWithin(process.cwd(), "tests/fixtures/search-source-validation-latest.json"), JSON.stringify(report, null, 2) + "\n");
    await writeFile(await resolveWithin(process.cwd(), "data/source-validation-location.txt"), root);
    process.stdout.write(JSON.stringify({ checkedAt: report.checkedAt, results: results.map((r) => ({ place: r.place, all: r.allMatches, displayed: r.displayed.total, serverMs: r.serverMs, uiElapsedMs: r.uiElapsedMs })), root }, null, 2) + "\n");
  } finally {
    db.close(); await browser.close();
    if (process.platform === "win32" && server.pid && server.exitCode === null) await new Promise<void>((resolve) => { const stop = spawn("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); stop.once("exit", () => resolve()); stop.once("error", () => resolve()); }); else server.kill();
  }
}
main().catch((error: unknown) => { process.stderr.write((error instanceof Error ? error.stack : String(error)) + "\n"); process.exitCode = 1; });

