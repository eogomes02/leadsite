import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

test("M5: cadastra, acompanha, bloqueia contato, importa CSV e faz backup", async ({ page }) => {
  test.setTimeout(90_000);
  await ensureOnboardingCompleted(page);
  const unique = Date.now().toString().slice(-7);
  const leadName = `Restaurante de Teste ${unique}`;

  await page.goto("/ajustes");
  await page.getByLabel("Aparência", { exact: true }).selectOption("light");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.goto("/leads");
  await page.getByRole("button", { name: "Adicionar lead" }).click();
  const dialog = page.getByRole("dialog", { name: "Adicionar lead" });
  await dialog.getByLabel("Nome do negócio").fill(leadName);
  await dialog.getByLabel("Categoria").selectOption("restaurante");
  await dialog.getByLabel("Telefone").fill("(21) 91234-5678");
  await dialog.getByLabel("Bairro").fill("Copacabana");
  await dialog.getByLabel("Cidade").fill("Rio de Janeiro");
  await dialog.getByRole("button", { name: "Salvar lead" }).click();
  await expect(page.getByRole("link", { name: new RegExp(leadName) })).toBeVisible();
  await page.getByRole("link", { name: new RegExp(leadName) }).click();
  await expect(page.getByRole("heading", { name: leadName })).toBeVisible();

  await page.getByLabel("Etapa do funil").selectOption("contatado");
  await expect(page.getByText("Status atualizado.")).toBeVisible();
  await expect(page.getByText("Retomar contato em 2 dias")).toBeVisible();
  await page.getByLabel("Etapa do funil").selectOption("fechado");
  await expect(page.getByLabel("Data de renovação")).not.toHaveValue("");
  await page.getByLabel("Valor estimado do negócio (R$)").fill("1200,00");
  await page.getByLabel("MRR (R$)").fill("149,90");
  await page.getByLabel("Pagamento").selectOption("atrasado");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByText("Pagamento atrasado")).toBeVisible();
  await page.screenshot({ path: "tests/e2e/__screens__/m5-detail-light-1280.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 800 });
  await checkMobileLayout(page, "detalhe mobile");
  await page.screenshot({ path: "tests/e2e/__screens__/m5-detail-light-360.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole("button", { name: "Adicionar à lista Não contatar" }).click();
  await expect(page.getByText(/Não contatar · Bloqueado manualmente/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Copiar telefone" })).toBeDisabled();

  await page.goto("/funil");
  await expect(page.getByRole("heading", { name: "Funil" })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(leadName) })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: "tests/e2e/__screens__/m5-funnel-light-1280.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 800 });
  await checkMobileLayout(page, "funil mobile");
  await page.screenshot({ path: "tests/e2e/__screens__/m5-funnel-light-360.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: "Alternar aparência" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({ path: "tests/e2e/__screens__/m5-funnel-dark-1280.png", fullPage: true });
  await page.getByRole("button", { name: "Alternar aparência" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.goto("/hoje");
  await page.locator(".task-create-form select").selectOption({ label: leadName });
  await page.getByLabel("Tarefa").fill(`Revisar proposta ${unique}`);
  // An explicit due time keeps this scenario on Hoje even when run after 23:00.
  await page.getByLabel("Data e hora").fill(await page.evaluate(() => {
    const due = new Date(Date.now() - 60_000);
    return new Date(due.getTime() - due.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }));
  await page.getByRole("button", { name: "Adicionar tarefa" }).click();
  await expect(page.getByText(`Revisar proposta ${unique}`)).toBeVisible();
  await page.screenshot({ path: "tests/e2e/__screens__/m5-today-light-1280.png", fullPage: true });

  await page.goto("/painel");
  await expect(page.getByText("Leads salvos")).toBeVisible();
  await expect(page.getByText("MRR em risco")).toBeVisible();
  await expect(page.getByText(/R\$\s*1\.200,00/)).toBeVisible();
  await expect(page.locator(".dashboard-metric").filter({ hasText: "MRR em risco" }).locator("strong")).toHaveText(/R\$\s*149,90/);
  await page.screenshot({ path: "tests/e2e/__screens__/m5-dashboard-light-1280.png", fullPage: true });

  await page.goto("/leads");
  await page.getByRole("button", { name: "Importar CSV" }).click();
  const csvDialog = page.getByRole("dialog", { name: "Importar CSV" });
  await csvDialog.getByLabel("Arquivo CSV").setInputFiles({ name: "leads.csv", mimeType: "text/csv", buffer: Buffer.from("nome;categoria;cidade\r\nCafé CSV;restaurante;Rio de Janeiro", "utf8") });
  await expect(csvDialog.getByText("1 primeiras linhas")).toBeVisible();
  await csvDialog.getByRole("button", { name: "Importar negócios" }).click();
  await expect(csvDialog.getByRole("status")).toContainText("1 importados");
  await csvDialog.getByRole("button", { name: "Fechar", exact: true }).last().click();
  await expect(page.getByRole("link", { name: /Café CSV/ })).toBeVisible();
  await page.screenshot({ path: "tests/e2e/__screens__/m5-leads-light-1280.png", fullPage: true });

  await page.goto("/ajustes");
  await page.screenshot({ path: "tests/e2e/__screens__/m5-settings-light-1280.png", fullPage: true });
  await page.setViewportSize({ width: 360, height: 800 });
  await checkMobileLayout(page, "ajustes mobile");
  await page.screenshot({ path: "tests/e2e/__screens__/m5-settings-light-360.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator(".suppression-upload input").setInputFiles({ name: "nao-contatar.csv", mimeType: "text/csv", buffer: Buffer.from("tipo;valor;motivo\r\ntelefone;5511998765432;Importado no teste", "utf8") });
  await expect(page.getByText(/1 registros importados/)).toBeVisible();
  await expect(page.getByText("5511998765432")).toBeVisible();
  await page.getByRole("button", { name: "Criar backup agora" }).click();
  await expect(page.getByText(/Backup criado:/)).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Restaurar" }).first().click();
  await expect(page.getByText(/Backup restaurado/)).toBeVisible();
  await page.goto("/leads");
  await expect(page.getByRole("link", { name: /Café CSV/ })).toBeVisible();
});

async function checkMobileLayout(page: import("@playwright/test").Page, label: string) {
  const layout = await page.evaluate(() => {
    const content = document.querySelector(".main-content")?.getBoundingClientRect();
    const navigation = document.querySelector(".mobile-navigation")?.getBoundingClientRect();
    return {
      pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
      overlap: Boolean(content && navigation && content.bottom > navigation.top + 1),
    };
  });
  expect(layout.pageOverflow, `${label}: sem rolagem horizontal da página`).toBe(false);
  expect(layout.overlap, `${label}: conteúdo sem sobrepor a navegação`).toBe(false);
}

