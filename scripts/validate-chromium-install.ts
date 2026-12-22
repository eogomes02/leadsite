import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { chromium, expect } from "@playwright/test";
import { resolveWithin } from "../lib/security/path-guard";
// Opt-in real download. Uses a new browser directory, never removes the user's browser.
async function main() {
  const port = process.env.LEADSITE_INSTALL_TEST_PORT ?? "3212";
  if (!/^\d{4,5}$/.test(port) || +port < 1024 || +port > 65535) throw new Error("Porta de teste inválida.");
  await new Promise<void>((resolve, reject) => { const probe = createServer(); probe.once("error", () => reject(new Error("A porta do teste está ocupada; selecione LEADSITE_INSTALL_TEST_PORT livre. Nenhuma configuração foi alterada."))); probe.listen(+port, "127.0.0.1", () => probe.close(() => resolve())); });
  const root = await mkdtemp(join(tmpdir(), "leadsite-chromium-ui-")), origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [join(process.cwd(), "scripts/start.mjs")], { env: { ...process.env, PORT: port, LEADSITE_DATA_DIR: join(root, "data"), PLAYWRIGHT_BROWSERS_PATH: join(root, "browsers") }, stdio: "ignore", windowsHide: true });
  const browser = await chromium.launch({ headless: true });
  const started = Date.now();
  try {
    for (let attempt = 0; ; attempt++) { try { if ((await fetch(origin)).ok) break; } catch { /* startup */ } if (attempt > 60 || server.exitCode !== null) throw new Error("Servidor isolado não iniciou; confira a porta 3212."); await new Promise((resolve) => setTimeout(resolve, 500)); }
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(origin); await page.getByLabel("Nome da agência").fill("DEMONSTRAÇÃO — instalação do Chromium"); await page.getByRole("button", { name: "Continuar", exact: true }).click(); await page.getByLabel("E-mail de contato para as consultas").fill("demo@example.test"); await page.getByRole("button", { name: "Continuar", exact: true }).click(); await page.getByRole("button", { name: "Concluir e abrir o painel", exact: true }).click();
    await page.goto(`${origin}/ajustes`);
    const install = page.getByRole("button", { name: "Instalar verificador de qualidade", exact: true }); await expect(install).toBeEnabled();
    const captures = await resolveWithin(process.cwd(), "tests/e2e/__screens__"); await mkdir(captures, { recursive: true });
    await install.scrollIntoViewIfNeeded(); await page.screenshot({ path: await resolveWithin(captures, "m9-chromium-before-1280.png"), fullPage: true });
    await install.click(); await expect(page.getByRole("button", { name: "Instalando…", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Verificador instalado", exact: true })).toBeVisible({ timeout: 600_000 });
    await page.screenshot({ path: await resolveWithin(captures, "m9-chromium-installed-1280.png"), fullPage: true });
    await page.setViewportSize({ width: 360, height: 900 }); await page.getByRole("button", { name: "Verificador instalado", exact: true }).scrollIntoViewIfNeeded(); await page.screenshot({ path: await resolveWithin(captures, "m9-chromium-installed-360.png"), fullPage: true });
    const result = { realDownload: true, freshBrowserDirectory: true, status: "installed", checkedAt: new Date().toISOString(), platform: process.platform, node: process.version, elapsedMs: Date.now() - started, isolatedDirectory: root, note: "Fluxo real da interface; nenhum navegador existente foi removido. Diretório temporário preservado para inspeção." };
    await writeFile(await resolveWithin(process.cwd(), "tests/fixtures/chromium-install-report.json"), JSON.stringify(result, null, 2)); process.stdout.write(JSON.stringify(result) + "\n");
  } finally { await browser.close(); if (process.platform === "win32" && server.pid && server.exitCode === null) { await new Promise<void>((resolve) => { const stop = spawn("taskkill.exe", ["/PID", String(server.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); stop.once("exit", () => resolve()); stop.once("error", () => resolve()); }); } else server.kill(); }
}
void main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });

