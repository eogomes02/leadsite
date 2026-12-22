import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

test("Overpass mostra falha por endpoint e permite tentar novamente ou recuperar cache datado", async ({ page }) => {
  await ensureOnboardingCompleted(page);
  let attempts = 0;
  await page.route("**/api/search", async (route) => {
    const input = route.request().postDataJSON() as { cacheOnly?: boolean; refresh?: boolean };
    if (input.cacheOnly) {
      await route.fulfill({ json: { step: "results", center: { lat: -22.9711, lon: -43.1822 }, items: [], savedAt: 1793448000000 } });
    } else {
      attempts += 1;
      if (attempts === 2) expect(input.refresh).toBe(true);
      await route.fulfill({ status: 503, json: { error: { message: "HTTP 502" }, cache: { savedAt: 1793448000000 } } });
    }
  });
  await page.goto("/buscar");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("button", { name: /Usar resultado salvo de/ })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByRole("button", { name: /Usar resultado salvo de/ }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "tests/e2e/__screens__/overpass-recovery-360.png", fullPage: true });
  await page.getByRole("button", { name: /Usar resultado salvo de/ }).click();
  await expect(page.getByRole("status").filter({ hasText: /Resultado salvo de/ })).toBeVisible();
  expect(attempts).toBe(2);
  await page.route("**/api/system/sources", (route) => route.fulfill({ json: {
    nominatim: { state: "waiting", checkedAt: null, latencyMs: null, endpoint: null, detail: null },
    overpass: { state: "offline", checkedAt: 1793448000000, latencyMs: 30_000, endpoint: "https://overpass-api.de", detail: "HTTP 502", endpoints: [
      { endpoint: "https://overpass-api.de", checkedAt: 1793448000000, status: 502, errorType: "http_error", detail: "HTTP 502", latencyMs: 900, responseBytes: 534, retryAt: 0, success: false },
      { endpoint: "https://overpass.private.coffee", checkedAt: 1793448000000, status: null, errorType: "timeout", detail: "A consulta excedeu o tempo permitido.", latencyMs: 30_000, responseBytes: null, retryAt: 0, success: false },
    ] },
  } }));
  await page.goto("/ajustes");
  await expect(page.locator(".source-endpoint-result")).toHaveCount(2);
  await expect(page.locator(".source-endpoint-result").last()).toContainText("timeout");
  await page.locator(".source-status-card").screenshot({ path: "tests/e2e/__screens__/overpass-status-360.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
});

