import { spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:net";
import { chromium, expect } from "@playwright/test";
import { resolveWithin } from "../lib/security/path-guard";
async function main() {
  const root = process.cwd(), origin = "http://127.0.0.1:3214";
  await new Promise<void>((resolve, reject) => { const probe = createServer(); probe.once("error", () => reject(new Error("Porta 3214 ocupada; feche o processo de teste antes de continuar."))); probe.listen(3214, "127.0.0.1", () => probe.close(() => resolve())); });
  const child = spawn(process.execPath, [join(root, "scripts/start.mjs")], { env: { ...process.env, PORT: "3214", LEADSITE_DATA_DIR: await resolveWithin(root, "data/demo") }, stdio: "ignore", windowsHide: true });
  const browser = await chromium.launch({ headless: true });
  try {
    for (let i = 0; ; i++) { try { if ((await fetch(origin)).ok) break; } catch { /* startup */ } if (i > 60 || child.exitCode !== null) throw new Error("Servidor de demonstração não iniciou."); await new Promise((resolve) => setTimeout(resolve, 500)); }
    const page = await browser.newPage(); await page.goto(origin);
    await expect(page.getByRole("note")).toContainText("Dados fictícios");
    await page.goto(`${origin}/leads`); await expect(page.locator(".selectable-lead-row").first()).toContainText("DEMONSTRAÇÃO");
    for (const width of [360, 1280]) { await page.setViewportSize({ width, height: 900 }); if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error("Demonstração ultrapassou a viewport."); await page.screenshot({ path: await resolveWithin(root, `tests/e2e/__screens__/m9-demo-${width}.png`), fullPage: true }); }
    await writeFile(await resolveWithin(root, "tests/fixtures/demo-ui-report.json"), JSON.stringify({ synthetic: true, checkedAt: new Date().toISOString(), widths: [360, 1280], status: "passed", note: "Aviso de demonstração e nomes fictícios verificados; nenhum contato enviado." }, null, 2)); process.stdout.write("Demonstração inspecionável em 360/1280 px, sem overflow.\n");
  } finally { await browser.close(); if (process.platform === "win32" && child.pid && child.exitCode === null) { await new Promise<void>((resolve) => { const stop = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); stop.once("exit", () => resolve()); stop.once("error", () => resolve()); }); } else child.kill(); }
}
void main().catch((error) => { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); process.exitCode = 1; });

