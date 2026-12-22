import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

test("M7/M8 gera sem IA, verifica, salva versão e isola a prévia", async ({ page }) => {
  test.setTimeout(150_000);
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  await ensureOnboardingCompleted(page); await page.goto("/sites");
  await page.getByRole("button", { name: "Novo site", exact: true }).click();
  await page.getByLabel("Nome do negócio").fill("Oficina do teste");
  await page.getByLabel("Cidade", { exact: true }).fill("Rio de Janeiro");
  await page.getByLabel("Nicho", { exact: true }).selectOption("technical");
  await page.getByLabel("E-mail", { exact: true }).fill("oficina@example.com");
  await page.getByLabel("Serviços reais, um por linha").fill("Revisão informada pelo negócio");
  await page.getByRole("button", { name: "Criar site", exact: true }).click();
  await page.getByLabel("O que deseja mudar no site?").fill("Gerar site");
  await page.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
  await expect(page.getByText(/Portão de qualidade aprovado/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Deixar o título maior", exact: true }).click();
  await expect(page.getByText(/Portão de qualidade aprovado/)).toHaveCount(2, { timeout: 60_000 });
  const iframe = page.locator("iframe[title='Prévia do site gerado']");
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
  const frame = page.frameLocator("iframe[title='Prévia do site gerado']");
  await expect(frame.getByRole("heading", { level: 1 })).toContainText("Conte o que precisa resolver");
  await expect(frame.getByRole("heading", { name: "Revisão informada pelo negócio" })).toBeVisible();
  expect(await frame.getByRole("heading", { level: 1 }).evaluate((element) => getComputedStyle(element).fontFamily)).toContain("Heading");
  expect(await frame.locator("body").evaluate(async () => { await document.fonts.ready; return document.fonts.size >= 2 && document.fonts.check("16px Heading"); })).toBe(true);
  const previewPath = await iframe.getAttribute("src");
  const preview = await page.request.get(previewPath!);
  expect(preview.headers()["content-security-policy"]).toContain("script-src 'none'");
  expect(preview.headers()["content-security-policy"]).not.toContain("unsafe-inline");
  expect(await iframe.evaluate((element: HTMLIFrameElement) => element.contentDocument === null)).toBe(true);
  const missingGuard = await page.request.post("/api/studio", { data: {} }); expect(missingGuard.status()).toBe(403);
  await page.getByRole("button", { name: "Seu site está", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Checagens disponíveis aprovadas" })).toBeVisible();
  await page.getByRole("button", { name: "Fechar painel" }).click();
  for (const theme of ["light", "dark"]) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) await page.getByRole("button", { name: "Alternar aparência" }).click();
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
      if (width === 360) await page.getByRole("button", { name: "Conversa", exact: true }).click();
      await page.screenshot({ path: `tests/e2e/__screens__/m8-conversation-${theme}-${width}.png`, fullPage: true });
      if (width === 360) await page.getByRole("button", { name: "Prévia e código", exact: true }).click();
      await iframe.scrollIntoViewIfNeeded();
      await expect(frame.getByRole("heading", { level: 1 })).toBeVisible();
      await page.getByRole("button", { name: width === 360 ? "Celular" : "Desktop", exact: true }).click();
      await frame.locator("body").evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await page.screenshot({ path: `tests/e2e/__screens__/m8-preview-${theme}-${width}.png`, fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Código", exact: true }).click();
  await expect(page.locator(".studio-code pre")).toContainText("<!DOCTYPE html>");
  await page.getByRole("button", { name: "Histórico e comparação" }).click();
  await expect(page.locator(".studio-version-list").getByText("Versão 1", { exact: true })).toBeVisible();
  await page.getByLabel("Comparar com a versão selecionada").selectOption({ index: 2 });
  await expect(page.locator(".studio-comparison")).toContainText("titleScale");
  await page.getByRole("button", { name: "Fechar painel" }).click();
  await page.getByRole("button", { name: "Publicar", exact: true }).click();
  await page.getByRole("button", { name: "Baixar ZIP estático" }).click();
  await expect(page.getByRole("status")).toContainText("Confirme");
  await page.getByLabel("Confirmei que os serviços exibidos são reais e revisei os dados.").check();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Baixar ZIP estático" }).click();
  const downloaded = await download;
  expect(downloaded.suggestedFilename()).toBe("site.zip");
  const files = unzipSync(await readFile((await downloaded.path())!)), external: string[] = [];
  const staticContext = await page.context().browser()!.newContext();
  await staticContext.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://exported-site.example") { external.push(url.href); await route.abort(); return; }
    const name = url.pathname.slice(1) || "index.html", bytes = files[name];
    if (!bytes) { await route.fulfill({ status: 404 }); return; }
    const types: Record<string, string> = { html: "text/html", css: "text/css", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png" };
    await route.fulfill({ body: Buffer.from(bytes), contentType: types[name.split(".").pop()!] ?? "application/octet-stream" });
  });
  const exportedPage = await staticContext.newPage(); await exportedPage.goto("https://exported-site.example/");
  await expect(exportedPage.getByRole("heading", { level: 1 })).toContainText("Conte o que precisa resolver");
  expect(await exportedPage.evaluate(async () => { await document.fonts.ready; return document.fonts.check("16px Heading"); })).toBe(true);
  expect(external).toEqual([]); await staticContext.close();
  await page.getByLabel("URL publicada", { exact: true }).fill("https://oficina.example.com/");
  await page.getByRole("button", { name: "Salvar URL e associação" }).click();
  await expect(page.getByRole("status")).toContainText("URL e associação salvas");
  await page.getByRole("button", { name: "Fechar painel" }).click();
  const briefing = page.waitForEvent("download"); await page.getByRole("button", { name: "Exportar briefing" }).click(); expect((await briefing).suggestedFilename()).toBe("briefing.txt");
  expect(consoleErrors).toEqual([]);
});

