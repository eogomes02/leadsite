import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
test("online cache is never identified as an installed local catalog and old provenance clears on error", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/buscar"); await page.getByLabel("Fonte da consulta").selectOption("osm");
  await expect(page.getByLabel("Fonte da consulta")).toContainText("OpenStreetMap online");
  let fail = false;
  await page.route("**/api/search", (route) => route.fulfill({ status: fail ? 503 : 200, json: fail ? { error: { code: "sources_unavailable", message: "Fonte indisponível." } } : { step: "results", center: { lat: -22.8381127, lon: -43.2764454 }, items: [], provenance: { kind: "overpass-cache", savedAt: 1793448000000 }, summary: { returned: 0, totalMatches: null, limit: 150, limited: false } } }));
  await page.getByLabel("Localização", { exact: true }).fill("-22.8381127,-43.2764454"); await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByLabel("Origem dos resultados")).toContainText("resultado salvo do Overpass");
  await expect(page.getByLabel("Origem dos resultados")).toContainText("não o catálogo OSM local");
  fail = true; await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.locator(".search-feedback[role=alert]")).toContainText("Fonte indisponível");
  await expect(page.getByLabel("Origem dos resultados")).toHaveCount(0);
});
test("sidebar stays viewport-high while scrolling normal short and long pages", async ({ page }) => {
  await ensureOnboardingCompleted(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const path of ["/buscar", "/ajustes"]) {
    await page.goto(path);
    for (const position of [0, 500, 100000]) {
      await page.evaluate((top) => window.scrollTo(0, top), position);
      const r = await page.locator(".sidebar").boundingBox(); expect(r).not.toBeNull();
      expect(r!.y).toBeGreaterThanOrEqual(-1); expect(r!.y).toBeLessThanOrEqual(1); expect(r!.height).toBe(900);
    }
  }
  await page.screenshot({ path: "tests/e2e/__screens__/sidebar-source-validation-1280.png" });
});

