import { expect, test, type Page } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

test("Google Places confirma custo, cancela sem consumo, exibe cota e bloqueia o teto com respostas simuladas", async ({ page }) => {
  test.setTimeout(90_000);
  let externalGoogleCalls = 0;
  await page.route("https://places.googleapis.com/**", async (route) => { externalGoogleCalls += 1; await route.abort(); });
  await ensureOnboardingCompleted(page);
  await page.goto("/ajustes");
  const panel = page.locator(".google-settings");
  await expect(panel.getByLabel("Ativar Google Places", { exact: true })).not.toBeChecked();
  await expect(panel.getByLabel("Teto mensal de requisições")).toHaveValue("900");
  await expect(panel.getByLabel("Teto diário de requisições")).toHaveValue("30");
  await panel.getByLabel("Chave da API Google", { exact: true }).fill("AIza_FICTITIOUS_E2E_KEY_NOT_REAL_12345");
  await panel.getByLabel("Teto mensal de requisições").fill("2");
  await panel.getByLabel("URL pública dos termos do aplicativo").fill("https://example.com/terms");
  await panel.getByLabel("URL pública da política de privacidade").fill("https://example.com/privacy");
  await panel.getByLabel("Ativar Google Places", { exact: true }).check();
  await panel.getByRole("button", { name: "Salvar configuração Google" }).click();
  await expect(panel.getByRole("status")).toContainText("Nenhuma chamada ao Google foi feita");
  await expect(panel.getByLabel("Chave da API Google", { exact: true })).toHaveValue("");
  const realStatus = await (await page.request.get("/api/google/settings")).json() as { settings: unknown; keyConfigured: boolean; usage: { monthUsed: number; dayUsed: number; monthRemaining: number; dayRemaining: number } };
  expect(JSON.stringify(realStatus)).not.toContain("FICTITIOUS_E2E");
  expect(realStatus.keyConfigured).toBe(true);
  await matrix(page, "google-settings", ".google-settings");

  let used = 0;
  let submitted = 0;
  await page.route("**/api/google/settings", async (route) => route.fulfill({ json: { ...realStatus, usage: { ...realStatus.usage, monthUsed: used, dayUsed: used, monthRemaining: 2 - used, dayRemaining: 30 - used } } }));
  await page.route("**/api/google/confirm", async (route) => route.fulfill({ json: { token: "x".repeat(43), message: `Esta busca gasta 1 requisição, restam ${2 - used} neste mês (${1 - used} após esta busca). Esta busca pode gerar custo. Confirmar?` } }));
  await page.route("**/api/google/search", async (route) => {
    submitted += 1; used += 1;
    if (submitted === 1) { await route.fulfill({ status: 429, json: { error: { code: "google_quota_exceeded", message: "A cota do Google foi excedida. Confira a cota e o faturamento no Google Cloud." } } }); return; }
    await route.fulfill({ json: { source: "google", items: [{ source: "google", id: "fake-google-id", name: "Negócio simulado Places", mapsUrl: "https://maps.google.com/?cid=123", attributions: [{ name: "Crédito simulado", uri: "https://example.com/credits" }] }] } });
  });
  await page.goto("/buscar");
  await page.getByLabel("Fonte da consulta").selectOption("google");
  await expect(page.locator(".leaflet-container")).toHaveCount(0);
  await page.getByLabel("Consulta no Google").fill("restaurantes em Copacabana, Rio de Janeiro");
  page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("Esta busca gasta 1 requisição, restam 2 neste mês"); await dialog.dismiss(); });
  await page.getByRole("button", { name: "Buscar no Google" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Busca cancelada" })).toBeVisible();
  expect(submitted).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Buscar no Google" }).click();
  await expect(page.locator(".google-search-panel").getByRole("alert")).toContainText("A cota do Google foi excedida");
  await expect(page.locator(".google-usage")).toContainText("1 / 2");
  page.once("dialog", async (dialog) => { expect(dialog.message()).toContain("restam 1 neste mês"); await dialog.accept(); });
  await page.getByRole("button", { name: "Buscar no Google" }).click();
  await expect(page.getByText("Negócio simulado Places")).toBeVisible();
  await expect(page.getByText("Crédito simulado", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buscar no Google" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Salvar no CRM" })).toHaveCount(0);
  await matrix(page, "google-search", ".google-search-panel");
  expect(submitted).toBe(2); expect(externalGoogleCalls).toBe(0);
  await page.getByLabel("Fonte da consulta").selectOption("osm");
  await expect(page.getByText("Negócio simulado Places")).toHaveCount(0);
  const denied = await page.request.post("/api/google/search", { data: { query: "sem CSRF", confirmationToken: "x".repeat(43) } });
  expect(denied.status()).toBe(403);
});

async function matrix(page: Page, name: string, selector: string) {
  for (const theme of ["light", "dark"]) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) await page.getByRole("button", { name: "Alternar aparência" }).click();
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator(selector).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await page.screenshot({ path: `tests/e2e/__screens__/${name}-${theme}-${width}.png`, fullPage: true });
    }
  }
}

