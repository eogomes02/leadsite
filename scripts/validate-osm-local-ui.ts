import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:net";
import { chromium, expect } from "@playwright/test";
import type { CatalogStatus } from "../lib/osm-local/job-model";
import { resolveWithin } from "../lib/security/path-guard";
// Opt-in real Geofabrik download through the production UI, in an isolated data directory.
async function main() {
  const port = 3212, origin = `http://127.0.0.1:${port}`;
  await new Promise<void>((resolve, reject) => { const probe = createServer(); probe.once("error", reject); probe.listen(port, "127.0.0.1", () => probe.close(() => resolve())); });
  const root = await mkdtemp(join(tmpdir(), "leadsite-osm-ui-")), started = Date.now();
  const browser = await chromium.launch({ headless: true });
  const server = spawn(process.execPath, [join(process.cwd(), "scripts/start.mjs")], { env: { ...process.env, PORT: String(port), LEADSITE_DATA_DIR: join(root, "data") }, windowsHide: true, stdio: "ignore" });
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(origin)).ok) break; } catch { /* server startup */ } if (i > 60 || server.exitCode !== null) throw new Error("Servidor isolado não iniciou."); await delay(500); }
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(origin); await page.getByLabel("Nome da agência").fill("DEMONSTRAÇÃO FICTÍCIA — catálogo local"); await page.getByRole("button", { name: "Continuar", exact: true }).click(); await page.getByLabel("E-mail de contato para as consultas").fill("demo@example.test"); await page.getByRole("button", { name: "Continuar", exact: true }).click(); await page.getByRole("button", { name: "Concluir e abrir o painel", exact: true }).click();
    await page.goto(`${origin}/buscar`); await page.getByLabel("Fonte da consulta").selectOption("osm-local"); await page.getByLabel("Região do catálogo").selectOption("norte");
    const status = async () => { const r = await page.request.get(`${origin}/api/osm-local?region=norte`); if (!r.ok()) throw new Error(`Status HTTP ${r.status()}`); return await r.json() as CatalogStatus; };
    await page.getByRole("button", { name: "Baixar e importar", exact: true }).click();
    let cancelled = false, resumed = false, lastStage = "", lastPrint = 0, final: CatalogStatus | null = null;
    const observations: { stage: string; state: string; bytesOrRecords: number; elapsedMs: number }[] = [];
    while (Date.now() - started < 35 * 60_000) {
      const current = await status(), job = current.job;
      if (job && (job.stage !== lastStage || Date.now() - lastPrint > 10000)) { const observation = { stage: job.stage, state: job.state, bytesOrRecords: job.current, elapsedMs: Date.now() - started }; observations.push(observation); process.stdout.write(JSON.stringify(observation) + "\n"); lastPrint = Date.now(); lastStage = job.stage; }
      if (job?.state === "failed") throw new Error(job.error ?? "Importação falhou");
      if (!cancelled && job?.stage === "download" && job.current > 1024 ** 2 && current.canCancel) {
        await page.getByRole("button", { name: "Cancelar instalação", exact: true }).click(); cancelled = true;
      }
      if (cancelled && !resumed && !current.active && job?.state === "paused") { await page.getByRole("button", { name: "Retomar instalação", exact: true }).click(); resumed = true; }
      if (job?.state === "completed" && !current.active) { final = current; break; }
      await delay(1000);
    }
    if (!final?.catalog) throw new Error("Prazo de validação excedido.");
    expect(cancelled && resumed).toBe(true);
    await expect(page.getByText("Catálogo pronto para buscar", { exact: true })).toBeVisible();
    await page.getByLabel("Localização", { exact: true }).fill("-1.4558,-48.4902");
    const response = page.waitForResponse((r) => r.url().endsWith("/api/search") && r.request().method() === "POST");
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    const search = await response;
    expect(search.ok()).toBe(true);
    // The app consumes an NDJSON stream; inspect its rendered result instead of rereading it through CDP.
    await expect(page.locator(".search-result-card").first()).toBeVisible();
    const resultCount = await page.locator(".search-result-card").count();
    expect(resultCount).toBeGreaterThan(0);
    for (const width of [360, 1280]) { await page.setViewportSize({ width, height: 900 }); await page.getByRole("heading", { name: "Catálogo no seu computador" }).scrollIntoViewIfNeeded(); expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false); await page.screenshot({ path: await resolveWithin(process.cwd(), `tests/e2e/__screens__/l2-real-catalog-${width}.png`), fullPage: true }); await page.locator(".search-result-card").first().scrollIntoViewIfNeeded(); await page.screenshot({ path: await resolveWithin(process.cwd(), `tests/e2e/__screens__/l2-real-results-${width}.png`), fullPage: true }); }
    const report = { checkedAt: new Date().toISOString(), platform: process.platform, node: process.version, isolatedDirectory: root, elapsedMs: Date.now() - started, realDownload: true, cancelledAndResumed: cancelled && resumed, manifest: final.catalog, query: { lat: -1.4558, lon: -48.4902, radiusM: 3000, category: "restaurante", results: resultCount }, observations, note: "Dados reais consultados; nenhum lead salvo no CRM. Importação por clique na interface de produção; diretório isolado preservado." };
    await writeFile(await resolveWithin(process.cwd(), "tests/fixtures/osm-local-ui-report.json"), JSON.stringify(report, null, 2)); process.stdout.write(JSON.stringify({ status: "passed", results: resultCount, elapsedMs: report.elapsedMs, root }) + "\n");
  } finally {
    await browser.close();
    if (process.platform === "win32" && server.pid && server.exitCode === null) await new Promise<void>((resolve) => { const stop = spawn("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); stop.once("exit", () => resolve()); stop.once("error", () => resolve()); }); else server.kill();
  }
}
void main().catch((e: unknown) => { process.stderr.write(`${e instanceof Error ? e.stack : String(e)}\n`); process.exitCode = 1; });

