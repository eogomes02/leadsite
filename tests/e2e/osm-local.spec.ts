import { expect, test } from "@playwright/test";
import { pausedCatalogJob } from "../helpers/catalog-job";
import { ensureOnboardingCompleted } from "./helpers";

test("L2 resumes a real PBF worker, searches locally, confirms presence and saves without losing int64 IDs", async ({ page }) => {
  await pausedCatalogJob(process.env.LEADSITE_E2E_DATA_DIR!);
  await ensureOnboardingCompleted(page);
  await page.goto("/buscar");
  await page.getByLabel("Fonte da consulta").selectOption("osm-local");
  await page.getByLabel("Região do catálogo").selectOption("norte");
  await page.getByRole("button", { name: "Retomar instalação", exact: true }).click();
  await expect(page.getByText("Catálogo pronto para buscar", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("3 registros · 0 recusados", { exact: false })).toBeVisible();
  await page.getByLabel("Localização", { exact: true }).fill("-22.9711,-43.1822");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const card = page.locator('article[data-osm-ref="node/9007199254740993"]');
  await expect(card).toBeVisible();
  await expect(page.getByLabel("Origem dos resultados")).toContainText("OSM local");
  await expect(page.getByLabel("Origem dos resultados")).toContainText("3 registros OSM no raio");
  await expect(page.locator('[data-osm-ref^="way/"]')).toHaveCount(1);
  await expect(page.locator('[data-osm-ref^="relation/"]')).toHaveCount(1);
  const link = card.getByRole("link", { name: "Conferir presença online" });
  expect(new URL((await link.getAttribute("href"))!).hostname).toBe("www.google.com");
  await expect(link).toHaveAttribute("target", "_blank");
  await card.locator(".presence-review-form summary").click();
  await card.getByLabel("Resultado da verificação", { exact: true }).selectOption("own_site");
  await card.getByRole("button", { name: "Registrar verificação", exact: true }).click();
  await expect(card.getByLabel("Resultado da verificação", { exact: true })).toHaveValue("own_site");
  await expect(card.locator(".reason-tags").getByText("Site confirmado manualmente", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Sem website informado", exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Sem website informado", exact: true }).click();
  await card.getByRole("button", { name: "Salvar no CRM" }).click();
  await expect(card.getByRole("link", { name: /Salvo · novo/ })).toBeVisible();
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(card.getByLabel("Resultado da verificação", { exact: true })).toHaveValue("own_site");
  for (const theme of ["light", "dark"]) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) await page.getByRole("button", { name: "Alternar aparência" }).click();
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      await page.screenshot({ path: `tests/e2e/__screens__/l2-local-${theme}-${width}.png`, fullPage: true });
      await card.scrollIntoViewIfNeeded();
      const layout = await card.evaluate((el) => { const r = el.getBoundingClientRect(), nav = document.querySelector(".mobile-navigation")?.getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom, navTop: nav?.top ?? innerHeight }; });
      expect(layout.left).toBeGreaterThanOrEqual(0); expect(layout.right).toBeLessThanOrEqual(width);
      if (width === 360) expect(layout.bottom).toBeLessThanOrEqual(layout.navTop + 1);
      await page.screenshot({ path: `tests/e2e/__screens__/l2-results-${theme}-${width}.png`, fullPage: true });
      await page.getByRole("heading", { name: "Catálogo no seu computador" }).scrollIntoViewIfNeeded();
    }
  }
  await card.getByRole("link", { name: /Salvo · novo/ }).click();
  await expect(page.getByText(/URL não informada/)).toBeVisible();
  await expect(page.getByLabel("Resultado da verificação", { exact: true })).toHaveValue("own_site");
});

test("L2 catalog and presence routes enforce CSRF, Host and strict region/path contracts", async ({ page }) => {
  const origin = "http://127.0.0.1:3211";
  for (const path of ["/api/osm-local", "/api/osm-local/presence"]) {
    expect((await page.request.post(path, { data: {}, headers: { Origin: origin } })).status()).toBe(403);
    expect((await page.request.get(path, { headers: { Host: "evil.test" } })).status()).toBe(403);
  }
  const { token } = await (await page.request.get("/api/csrf")).json();
  const headers = { Origin: origin, "X-LeadSite-CSRF": token, "Sec-Fetch-Site": "same-origin" };
  expect((await page.request.post("/api/osm-local", { headers, data: { region: "../evil", action: "install" } })).status()).toBe(400);
  expect((await page.request.post("/api/osm-local", { headers, data: { region: "norte", action: "install", url: "http://127.0.0.1" } })).status()).toBe(400);
  expect((await page.request.get("/api/osm-local?region=../evil")).status()).toBe(400);
  expect((await page.request.post("/api/osm-local/presence", { headers, data: { business: {}, confirmed: true } })).status()).toBe(400);
});

test("L2 explains a missing catalog and offers the secondary source without silent failover", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/buscar");
  await page.getByLabel("Fonte da consulta").selectOption("osm-local");
  await page.getByLabel("Região do catálogo").selectOption("sul");
  await expect(page.getByText("Não instalado", { exact: true })).toBeVisible();
  await page.getByLabel("Localização", { exact: true }).fill("-22.9711,-43.1822");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Instale o catálogo desta região" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Buscar", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Usar Overpass", exact: true }).click();
  await expect(page.getByLabel("Fonte da consulta")).toHaveValue("osm");
  await expect(page.getByRole("region", { name: "Catálogo OSM local" })).toHaveCount(0);
});

