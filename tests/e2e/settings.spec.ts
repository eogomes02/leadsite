import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

const screensDirectory = join(process.cwd(), "tests", "e2e", "__screens__");

test("Ajustes persistem perfil, tema e exibem o estado do verificador local", async ({ page }) => {
  mkdirSync(screensDirectory, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await ensureOnboardingCompleted(page);
  await page.goto("/ajustes");
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  await page.getByLabel("Cidade", { exact: true }).fill("São Paulo");
  await page.getByLabel("Aparência", { exact: true }).selectOption("light");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Preferências salvas neste computador." })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Cidade", { exact: true })).toHaveValue("São Paulo");
  await expect(page.getByLabel("Aparência", { exact: true })).toHaveValue("light");

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: join(screensDirectory, `settings-${width}-light.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel("Aparência", { exact: true }).selectOption("dark");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Preferências salvas neste computador." })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: join(screensDirectory, "settings-1280-dark.png") });
});

