import { expect, test } from "@playwright/test";
import { fixtureCatalog } from "../helpers/local-catalog";
import { ensureOnboardingCompleted } from "./helpers";
test("L3 keeps unknown leads unqualified, records explicit four-state reviews, evidence and duplicate warnings", async ({ page }) => {
  await fixtureCatalog(process.env.LEADSITE_E2E_DATA_DIR!, "sudeste", { duplicates: true });
  await ensureOnboardingCompleted(page); await page.goto("/buscar"); await page.getByLabel("Fonte da consulta").selectOption("osm-local");
  await page.getByLabel("Localização", { exact: true }).fill("-22.9711,-43.1822"); await page.getByRole("slider").press("Home");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  const card = page.locator('[data-osm-ref="node/111111111"]'); await expect(card).toBeVisible();
  await expect(card.locator(".tier-label")).toHaveText("Não analisado"); await expect(page.getByRole("button", { name: "Salvar 0 quentes carregados", exact: true })).toBeDisabled();
  const link = card.getByRole("link", { name: "Conferir presença online" }); expect(new URL((await link.getAttribute("href"))!).hostname).toBe("www.google.com"); await expect(link).toHaveAttribute("target", "_blank");
  await card.locator(".lead-evidence summary").click(); await expect(card.locator(".lead-evidence")).toContainText("Informações ausentes"); await expect(card.locator(".lead-evidence")).toContainText("Conferir presença");
  await card.locator(".duplicate-warning summary").click(); await expect(card.locator(".duplicate-warning")).toContainText("não exclui nem mescla");
  expect(await page.locator(".search-result-card").count()).toBe(3);
  for (const [state, tier] of [["not_identified", "Quente"], ["social_only", "Quente"], ["own_site", "Não analisado"], ["unverified", "Não analisado"]]) {
    await card.locator(".presence-review-form summary").click();
    const previousTier = await card.locator(".tier-label").textContent();
    await card.getByLabel("Resultado da verificação", { exact: true }).selectOption(state!);
    await expect(card.locator(".tier-label")).toHaveText(previousTier!);
    // Selecting a value is not a confirmation until the explicit save.
    const pending = page.waitForResponse((r) => r.url().endsWith("/api/osm-local/presence") && r.request().method() === "POST");
    await card.getByRole("button", { name: "Registrar verificação", exact: true }).click();
    const response = await pending; expect(response.ok()).toBe(true); expect((await response.json()).presenceReview.state).toBe(state);
    await expect(card.locator(".tier-label")).toHaveText(tier!); await expect(card.locator(".presence-review-editor small").first()).toContainText(/\d{2}\/\d{2}\/\d{4}/);
  }
  await card.locator(".lead-evidence summary").click();
  await card.locator(".duplicate-warning summary").click();
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 }); await card.scrollIntoViewIfNeeded(); expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    const bounds = await card.boundingBox(); expect(bounds).not.toBeNull();
    if (width === 360) { expect(bounds!.y).toBeGreaterThanOrEqual(58); expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(835); }
    await page.screenshot({ path: `tests/e2e/__screens__/l3-qualification-${width}.png` });
  }
  await card.getByRole("button", { name: "Salvar no CRM", exact: true }).click(); await card.getByRole("link", { name: /Salvo/ }).click();
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);
  await expect(page.getByLabel("Resultado da verificação", { exact: true })).toHaveValue("unverified");
  await page.locator(".presence-review-form summary").click();
  await page.getByLabel("Resultado da verificação", { exact: true }).selectOption("not_identified"); await page.getByRole("button", { name: "Registrar verificação", exact: true }).click();
  await expect(page.getByText("Observação manual registrada com data.", { exact: false })).toBeVisible();
  await page.locator(".lead-evidence summary").click(); await expect(page.locator(".lead-evidence")).toContainText("Nenhum site identificado na verificação");
});
test("L3 loads more only on request and distinguishes the radius total from the qualification scope", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/buscar"); await page.getByLabel("Fonte da consulta").selectOption("osm-local");
  const limits: number[] = [], radii: number[] = [];
  await page.route("**/api/search", (route) => {
    const limit = route.request().postDataJSON().limit as number; limits.push(limit); radii.push(route.request().postDataJSON().radiusM);
    const count = limit === 300 ? 151 : 150;
    const items = Array.from({ length: count }, (_, i) => ({ source: "osm", osmRef: `node/${900+i}`, name: `Negócio FICTÍCIO ${i}`, category: "restaurante", latitude: -22.97, longitude: -43.18, distanceM: i, website: null, phone: null, whatsapp: null, city: null, suburb: null, reasons: [], tier: "Não analisado", need: 10, reach: 0, opportunity: 5 }));
    return route.fulfill({ json: { step: "results", center: { lat: -22.97, lon: -43.18 }, items, provenance: { kind: "osm-local", region: "sudeste" }, summary: { returned: count, totalMatches: 151, limit, limited: count < 151 } } });
  });
  await page.getByLabel("Localização", { exact: true }).fill("-22.97,-43.18"); await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.locator(".search-result-card")).toHaveCount(150); await expect(page.getByLabel("Origem dos resultados")).toContainText("151 registros OSM no raio"); await expect(page.getByLabel("Origem dos resultados")).toContainText("apenas os resultados carregados");
  expect(limits).toEqual([150]);
  await page.getByRole("slider").press("Home"); await expect(page.getByLabel("Origem dos resultados")).toContainText("Raio da consulta: 3 km");
  await page.getByRole("button", { name: "Carregar mais registros (até 300)", exact: true }).click();
  await expect(page.locator(".search-result-card")).toHaveCount(151); expect(limits).toEqual([150, 300]); expect(radii).toEqual([3000, 3000]);
  await expect(page.getByRole("button", { name: "Carregar mais registros (até 300)", exact: true })).toHaveCount(0);
});

