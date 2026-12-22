import { expect, test } from "@playwright/test";
import { fixtureCatalog } from "../helpers/local-catalog";
import { ensureOnboardingCompleted } from "./helpers";
test("L4 reviews temporary OSM records, keeps context and history, saves one lead, appends notes and creates requested follow-up", async ({ page }) => {
  await fixtureCatalog(process.env.LEADSITE_E2E_DATA_DIR!, "sudeste", { duplicates: true, ids: { node: "444444441", way: "444444442", relation: "444444443" } });
  await ensureOnboardingCompleted(page); await page.goto("/buscar");
  // No requests to Google/social sites are needed for manual observations in this controlled fixture.
  await page.route("https://*.tile.openstreetmap.org/**", route => route.abort());
  await page.getByLabel("Fonte da consulta").selectOption("osm-local"); await page.getByLabel("Localização", { exact: true }).fill("-22.9711,-43.1822"); await page.getByRole("slider").press("Home");
  await page.getByRole("button", { name: "Buscar", exact: true }).click(); await expect(page.locator(".search-result-card")).toHaveCount(3);
  await page.getByRole("button", { name: "Fila de verificação", exact: true }).click(); const queue = page.getByRole("region", { name: "Fila de verificação", exact: true });
  await expect(queue.getByText("Registro temporário OSM", { exact: false })).toBeVisible();
  const card = queue.locator('.search-result-card[data-osm-ref="node/444444441"]'); await expect(card).toBeVisible();
  await expect(card.locator(".tier-label")).toHaveText("Não analisado"); await expect(queue.locator(".triage-metrics")).toContainText("Pendentes3");
  await expect(card.getByRole("link", { name: "Conferir presença online" })).toHaveAttribute("href", /google.com\/search\?/);
  await expect(card.getByRole("link", { name: "Conferir presença online" })).toHaveAttribute("target", "_blank");
  await expect(card.locator(".duplicate-warning")).toHaveCount(1);
  await card.locator(".presence-review-form summary").click(); await card.getByLabel("Resultado da verificação", { exact: true }).selectOption("not_identified");
  await page.route("**/api/osm-local/presence", route=>route.fulfill({ status: 500, json: { error: { message: "Falha controlada FICTÍCIA — tente novamente" } } }));
  await card.getByRole("button", { name: "Registrar verificação", exact: true }).click();
  await expect(card.getByRole("alert")).toContainText("Falha controlada"); await expect(card.locator(".tier-label")).toHaveText("Não analisado");
  await page.unroute("**/api/osm-local/presence");
  await card.getByRole("button", { name: "Registrar verificação", exact: true }).click();
  await expect(card.locator(".tier-label")).toHaveText("Quente"); await expect(queue.locator(".triage-metrics")).toContainText("Verificados1"); await expect(queue.locator(".triage-metrics")).toContainText("Pendentes2");
  await expect(card).toBeVisible(); await expect(queue.getByText("Registro atualizado; fora do filtro atual", { exact: true })).toBeVisible();
  await queue.locator(".triage-history summary").click(); await expect(queue.locator(".triage-history")).toContainText("1 de 1 registros");
  await card.getByRole("button", { name: "Salvar no CRM", exact: true }).click(); await expect(card.getByRole("link", { name: /Salvo/ })).toBeVisible(); await expect(queue.locator(".triage-metrics")).toContainText("No CRM1");
  const savedHref = await card.getByRole("link", { name: /Salvo/ }).getAttribute("href");
  await queue.locator(".triage-crm-actions summary").click(); await queue.getByLabel("Adicionar observação comercial").fill("Observação comercial FICTÍCIA L4"); await queue.getByRole("button", { name: "Adicionar observação", exact: true }).click(); await expect(queue.getByText("Observação adicionada às notas do CRM.", { exact: true })).toBeVisible();
  await queue.getByLabel("Título do acompanhamento").fill("Conferir dados FICTÍCIOS L4"); await queue.getByLabel("Data e hora do acompanhamento").fill("2026-11-06T10:00"); await queue.getByRole("button", { name: "Criar acompanhamento", exact: true }).click(); await expect(queue.getByText("Tarefa criada no CRM. Nenhuma mensagem foi enviada.", { exact: true })).toBeVisible();
  await queue.getByRole("button", { name: "Próximo negócio →", exact: true }).click(); await expect(queue.locator('.search-result-card[data-osm-ref="relation/444444443"]')).toBeVisible();
  await page.reload(); await page.getByRole("button", { name: "Retomar última busca local", exact: true }).click();
  await expect(queue.locator(".triage-metrics")).toContainText("Verificados1"); await expect(queue.locator(".triage-metrics")).toContainText("No CRM1");
  await queue.getByLabel("Exibir na fila").selectOption("reviewed"); await expect(card).toBeVisible(); await expect(card.locator(".tier-label")).toHaveText("Quente");
  // A manually found URL in CRM must survive a later negative observation and catalog re-query.
  await card.locator(".presence-review-form summary").click(); await card.getByLabel("Resultado da verificação", { exact: true }).selectOption("own_site"); await card.getByLabel("URL do site encontrado (opcional)").fill("https://l4-fixture.example.test"); await card.getByRole("button", { name: "Registrar verificação", exact: true }).click(); await expect(card.locator(".tier-label")).toHaveText("Não analisado");
  await card.locator(".presence-review-form summary").click(); await card.getByLabel("Resultado da verificação", { exact: true }).selectOption("not_identified"); await card.getByRole("button", { name: "Registrar verificação", exact: true }).click(); await expect(card.locator(".tier-label")).toHaveText("Verificar");
  await page.reload(); await page.getByRole("button", { name: "Retomar última busca local", exact: true }).click(); await queue.getByLabel("Exibir na fila").selectOption("reviewed"); await expect(card.locator(".tier-label")).toHaveText("Verificar");
  for (const width of [360,1280]) for (const theme of ["light","dark"]) {
    await page.setViewportSize({ width, height: 900 }); await page.evaluate(value => { localStorage.setItem("leadsite-theme",value); window.dispatchEvent(new Event("leadsite-theme-change")); }, theme);
    await queue.locator(".triage-metrics").scrollIntoViewIfNeeded(); expect(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.screenshot({ path: `tests/e2e/__screens__/l4-triage-${theme}-${width}.png`, fullPage: false });
    await card.scrollIntoViewIfNeeded();
    const bounds = await card.boundingBox(); expect(bounds).not.toBeNull();
    if (width === 360) { expect(bounds!.y).toBeGreaterThanOrEqual(58); expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(835); }
    await page.screenshot({ path: `tests/e2e/__screens__/l4-triage-detail-${theme}-${width}.png` });
  }
  await page.goto(savedHref!); await expect(page.getByLabel("Notas internas")).toHaveValue("Observação comercial FICTÍCIA L4");
  await expect(page.getByText("Conferir dados FICTÍCIOS L4", { exact: true }).first()).toBeVisible();
  await page.goto("/buscar"); await page.getByRole("button", { name: "Retomar última busca local", exact: true }).click(); await expect(queue.locator(".triage-metrics")).toContainText("Verificados1");
  // Cancelling a later search cannot undo an already committed manual observation.
  await page.route("**/api/search", async route => { await new Promise(resolve=>setTimeout(resolve,1000)); await route.abort().catch(()=>{}); });
  await page.getByRole("button", { name: "Buscar", exact: true }).click(); await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.unroute("**/api/search"); await page.reload(); await page.getByRole("button", { name: "Retomar última busca local", exact: true }).click(); await expect(queue.locator(".triage-metrics")).toContainText("Verificados1");
});

