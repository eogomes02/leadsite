import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

const screensDirectory = join(process.cwd(), "tests", "e2e", "__screens__");
const widths = [360, 768, 1280];

test("shell navigation stays within the viewport at supported widths", async ({ page }) => {
  mkdirSync(screensDirectory, { recursive: true });

  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Sua prospecção começa aqui" })).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow, `overflow at ${width}px`).toBe(false);

    await page.screenshot({ path: join(screensDirectory, `shell-${width}-light.png`) });
  }
});

test("navigation opens each milestone screen and theme can switch to dark", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/ajustes");
  await page.getByLabel("Aparência", { exact: true }).selectOption("light");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Preferências salvas neste computador." })).toBeVisible();

  await page.goto("/");
  await page.getByRole("link", { name: "Buscar" }).click();
  await expect(page).toHaveURL(/\/buscar$/);
  await expect(page.getByRole("heading", { name: "Buscar negócios" })).toBeVisible();

  await page.getByRole("button", { name: "Alternar aparência" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(screensDirectory, "shell-1280-dark.png") });
});

