import { test, expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fixtureCatalog } from "../helpers/local-catalog";
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

test("npm run demo: search to contract, studio, CRM and backup restore", async ({ page }) => {
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
  const demoName = process.env.LEADSITE_DEMO_NAME;
  if (!demoName || !/^demo-release-[a-zA-Z0-9_-]+$/.test(demoName)) throw new Error("O ensaio exige diretório de demonstração isolado.");
  await fixtureCatalog(join(process.cwd(), "data", demoName), "centro-oeste", { ids: { node: "9780001", way: "9780002", relation: "9780003" } });
  await page.route("https://*.tile.openstreetmap.org/**", route => route.abort());
  await page.goto("/");
  await expect(page.getByText(/DEMONSTRAÇÃO/i).first()).toBeVisible();
  const business = { name: "Restaurante FICTÍCIO de teste", email: "contato@example.test", website: "https://example.com" };
  await page.goto("/buscar"); await page.getByLabel("Fonte da consulta").selectOption("osm-local");
  await page.getByLabel("Região do catálogo").selectOption("centro-oeste");
  await page.getByLabel("Localização", { exact: true }).fill("-22.9711,-43.1822"); await page.getByRole("slider").press("Home");
  const searchResponse = page.waitForResponse(r => r.url().endsWith("/api/search") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  expect((await searchResponse).ok()).toBe(true);
  // The app consumes a streamed NDJSON response; assert its decoded UI rather than CDP's response-body cache.
  await expect(page.locator(".search-provenance")).toContainText("OSM local");
  await expect(page.locator(".search-provenance")).toContainText("2 registros OSM no raio");
  await expect(page.locator(".search-result-card")).toHaveCount(2);
  const returned = await page.locator(".search-result-card").count();
  const card = page.locator('.search-result-card[data-osm-ref="node/9780001"]'); await expect(card).toBeVisible();
  await expect(card.getByText("Provável, conferir", { exact: true })).toBeVisible(); await expect(card.locator(".tier-label")).toHaveText("Não analisado");
  await page.getByRole("button", { name: "Prováveis", exact: true }).click(); await expect(page.locator(".search-result-card")).toHaveCount(1);
  await page.getByRole("button", { name: "Fila de verificação", exact: true }).click(); await matrix(page, "probable-queue");
  await card.getByRole("button", { name: "Salvar no CRM", exact: true }).click();
  await card.getByRole("link", { name: /Salvo/ }).click(); await expect(page).toHaveURL(/\/leads\//);
  const leadUrl = page.url();
  await expect(page.getByText("A verificar · provável", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Etapa do funil")).toHaveValue("novo");
  await page.locator(".presence-review-form summary").click();
  await page.getByLabel("Resultado da verificação", { exact: true }).selectOption("not_identified");
  await page.getByRole("button", { name: "Registrar verificação", exact: true }).click(); await expect(page.locator(".tier-label-large")).toHaveText("Quente");
  await page.goto("/painel"); await expect(page.getByRole("region", { name: "Taxa de confirmação dos prováveis" })).toContainText("100%");
  await page.goto(leadUrl); await page.locator(".presence-review-form summary").click();
  await page.getByLabel("Resultado da verificação", { exact: true }).selectOption("own_site");
  await page.getByLabel("URL do site encontrado (opcional)").fill(business.website);
  const verified = page.waitForResponse(r => r.url().endsWith("/api/osm-local/presence") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Registrar verificação", exact: true }).click(); expect((await verified).ok()).toBe(true);
  await expect(page.locator(".side-navigation [aria-current=page]")).toHaveText("Leads");
  const pending = page.waitForResponse(r => r.url().endsWith("/analyze"));
  await page.getByRole("button", { name: "Analisar site", exact: true }).click();
  const analysis = await (await pending).json();
  expect(analysis.analysis?.status).toMatch(/reachable|broken|inconclusive/);
  await matrix(page, "lead");
  await page.getByLabel("Notas internas").fill("DEMONSTRAÇÃO — antes do backup");
  await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
  await page.locator(".message-composer").getByRole("button", { name: "Copiar mensagem" }).click();
  await expect(page.locator(".message-composer").getByRole("status")).toContainText("preparação registrada");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(business.name);
  await page.goto("/ajustes"); const sales = page.locator(".sales-settings");
  await sales.getByLabel("Chave Pix", { exact: true }).fill("pix@example.test");
  await sales.getByLabel("Nome do recebedor").fill("DEMONSTRAÇÃO FICTÍCIA");
  await sales.getByLabel("Cidade do recebedor").fill("Rio de Janeiro");
  await sales.getByRole("button", { name: "Salvar preços e modelos" }).click();
  await expect(sales.getByRole("status")).toContainText("salvos neste computador");
  await page.goto(leadUrl);
  await page.getByRole("link", { name: "Criar proposta para este lead" }).click();
  await page.getByRole("button", { name: "Criar versão da proposta" }).click();
  await expect(page.locator(".side-navigation [aria-current=page]")).toHaveText("Propostas");
  await expect(page.getByRole("img", { name: /QR Code Pix/ })).toBeVisible();
  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByRole("status")).toContainText("Status da proposta atualizado");
  await page.getByRole("button", { name: "Registrar aceite" }).click();
  await expect(page.getByRole("status")).toContainText("lead foi fechado");
  await page.getByRole("button", { name: "Gerar contrato simples" }).click();
  await expect(page.getByLabel("Texto do contrato")).toHaveValue(/CONTRATO DE PRESTAÇÃO/);
  await page.getByRole("button", { name: "Salvar contrato", exact: true }).click();
  await matrix(page, "proposal");
  await page.goto("/sites"); await page.getByRole("button", { name: "Novo site", exact: true }).click();
  await page.getByLabel("Nome do negócio").fill(business.name);
  await page.getByLabel("Cidade", { exact: true }).fill("Cidade fictícia");
  await page.getByLabel("Nicho", { exact: true }).selectOption("technical");
  await page.getByLabel("E-mail", { exact: true }).fill(business.email);
  await page.getByLabel("Serviços reais, um por linha").fill("Serviço fictício para validação");
  await page.getByRole("button", { name: "Criar site", exact: true }).click();
  await page.getByLabel("O que deseja mudar no site?").fill("Gerar site");
  await page.getByRole("button", { name: "Enviar mensagem", exact: true }).click();
  await expect(page.getByText(/Portão de qualidade aprovado/)).toBeVisible({ timeout: 90_000 });
  await expect(page.locator("iframe[title='Prévia do site gerado']")).toHaveAttribute("sandbox", "allow-scripts");
  await matrix(page, "studio");
  for (const [path, name] of [["/funil", "funnel"], ["/hoje", "today"], ["/painel", "dashboard"]]) {
    await page.goto(path!); await expect(page.locator("h1")).toBeVisible(); await matrix(page, name!);
  }
  await page.goto("/ajustes"); await page.getByRole("button", { name: "Criar backup agora" }).click();
  await expect(page.getByText(/Backup criado:/)).toBeVisible();
  await page.goto(leadUrl); await page.getByLabel("Notas internas").fill("DEMONSTRAÇÃO — depois do backup");
  await page.getByRole("button", { name: "Salvar alterações", exact: true }).click();
  await page.goto("/ajustes"); page.once("dialog", d => d.accept());
  await page.getByRole("button", { name: "Restaurar", exact: true }).first().click();
  await expect(page.getByText(/Backup restaurado/)).toBeVisible();
  await page.waitForLoadState("networkidle"); await page.goto(leadUrl);
  await expect(page.getByLabel("Notas internas")).toHaveValue("DEMONSTRAÇÃO — antes do backup");
  expect(errors).toEqual([]);
  await writeFile("data/final-demo-report.json", JSON.stringify({ checkedAt: new Date().toISOString(), demoName, synthetic: true, search: "real app route and SQLite/R*Tree query against a FICTITIOUS tiny catalog; no real OSM result claimed", searchProvenance: "osm-local", returned, probableSavedAsNew: true, humanConfirmation: "synthetic test only, subsequently corrected to own_site", messagePreparationRecorded: true, analysis: analysis.analysis, messagesSent: 0, pageErrors: errors }, null, 2));
});

async function matrix(page: Page, name: string) {
  for (const theme of ["light", "dark"]) for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(value => { localStorage.setItem("leadsite-theme", value); window.dispatchEvent(new Event("leadsite-theme-change")); }, theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme);
    await page.evaluate(()=>document.fonts.ready);
    if(name === "probable-queue") await page.locator(".triage-detail .search-result-card").scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.screenshot({ path: `tests/e2e/__screens__/final-demo-${name}-${theme}-${width}.png`,animations:"disabled" });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

