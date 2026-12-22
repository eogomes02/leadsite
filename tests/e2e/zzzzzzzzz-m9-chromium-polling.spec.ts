import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
test("instalação continua consultando enquanto o Chromium ainda não terminou", async ({ page }) => {
  await ensureOnboardingCompleted(page);
  let started = false, polls = 0;
  await page.route("**/api/system/chromium", async (route) => {
    if (route.request().method() === "POST") { started = true; await route.fulfill({ json: { status: "installing" } }); return; }
    if (started) polls++;
    await route.fulfill({ json: { status: !started ? "not-installed" : polls >= 3 ? "installed" : "installing" } });
  });
  await page.goto("/ajustes"); await page.getByRole("button", { name: "Instalar verificador de qualidade", exact: true }).click();
  await expect(page.getByRole("button", { name: "Verificador instalado", exact: true })).toBeVisible({ timeout: 15_000 }); expect(polls).toBeGreaterThanOrEqual(3);
});

