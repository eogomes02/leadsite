import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

const screensDirectory = join(process.cwd(), "tests", "e2e", "__screens__");

test("status das fontes é local até uma busca ser iniciada", async ({ page }) => {
  mkdirSync(screensDirectory, { recursive: true });
  let externalRequests = 0;
  page.on("request", (request) => {
    if (/nominatim\.openstreetmap\.org|overpass-api\.de|overpass\.private\.coffee|maps\.mail\.ru/.test(request.url())) externalRequests += 1;
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await ensureOnboardingCompleted(page);
  await page.goto("/ajustes");
  await expect(page.getByRole("heading", { name: "Status das fontes" })).toBeVisible();
  await expect(page.getByText("Aguardando busca")).toHaveCount(2);
  expect(externalRequests).toBe(0);

  await page.getByLabel("Aparência", { exact: true }).selectOption("light");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Preferências salvas neste computador." })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Aguardando busca")).toHaveCount(2);

  for (const width of [360, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    if (width === 360) {
      await page.getByRole("heading", { name: "Status das fontes" }).evaluate((element) => element.scrollIntoView({ block: "start" }));
      await page.locator(".source-status-card").screenshot({ path: join(screensDirectory, `sources-${width}-light.png`) });
    } else {
      await page.screenshot({ path: join(screensDirectory, `sources-${width}-light.png`), fullPage: true });
    }
  }
  expect(externalRequests).toBe(0);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByLabel("Aparência", { exact: true }).selectOption("dark");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Preferências salvas neste computador." })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByText("Aguardando busca")).toHaveCount(2);
  await page.screenshot({ path: join(screensDirectory, "sources-1280-dark.png"), fullPage: true });
  expect(externalRequests).toBe(0);
});

