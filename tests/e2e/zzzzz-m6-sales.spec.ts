import { expect, test, type Page } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

test("M6 configura vendas, prepara mensagem, aceita proposta com Pix e imprime proposta e contrato em A4", async ({ page }) => {
  test.setTimeout(120_000);
  await ensureOnboardingCompleted(page);
  await page.goto("/ajustes");
  await page.getByLabel("Aparência", { exact: true }).selectOption("light");
  await page.getByRole("button", { name: "Salvar ajustes" }).click();
  const sales = page.locator(".sales-settings");
  await sales.getByLabel("Chave Pix", { exact: true }).fill("pagamento@example.com");
  await sales.getByLabel("Nome do recebedor").fill("Agência de teste");
  await sales.getByLabel("Cidade do recebedor").fill("Rio de Janeiro");
  await sales.getByRole("button", { name: "Salvar preços e modelos" }).click();
  await expect(sales.getByRole("status")).toContainText("salvos neste computador");
  await matrix(page, "sales-settings", ".sales-settings");

  const leadName = `Negócio M6 ${Date.now().toString().slice(-6)}`;
  await page.goto("/leads");
  await page.getByRole("button", { name: "Adicionar lead" }).click();
  const dialog = page.getByRole("dialog", { name: "Adicionar lead" });
  await dialog.getByLabel("Nome do negócio").fill(leadName);
  await dialog.getByLabel("Categoria").selectOption("restaurante");
  await dialog.getByLabel("Telefone").fill("21988887766");
  await dialog.getByLabel("E-mail", { exact: true }).fill("contato@example.com");
  await dialog.getByLabel("Cidade").fill("Rio de Janeiro");
  await dialog.getByRole("button", { name: "Salvar lead" }).click();
  await page.getByRole("link", { name: new RegExp(leadName) }).click();
  const composer = page.locator(".message-composer");
  await expect(composer.getByText(/Se não quiser receber/)).toBeVisible();
  await expect(composer.locator(".message-preview")).not.toContainText("já montei", { ignoreCase: true });
  await matrix(page, "message", ".message-composer");
  await composer.getByLabel("Canal da mensagem").selectOption("email");
  await expect(composer.getByRole("button", { name: "Abrir e-mail" })).toBeEnabled();
  await page.getByRole("link", { name: "Criar proposta para este lead" }).click();
  const first = page.locator(".proposal-item-editor").first();
  await first.getByLabel("Preço unitário (R$)").fill("1000");
  await first.getByLabel("Quantidade").fill("2");
  await first.getByLabel("Desconto (%)").fill("10");
  await expect(page.locator(".proposal-totals")).toContainText(/1\.800,00/);
  await matrix(page, "proposal-editor", ".proposal-editor");
  await page.getByRole("button", { name: "Criar versão da proposta" }).click();
  await expect(page).toHaveURL(/\/propostas\/[\w-]+$/);
  await expect(page.locator(".proposal-document")).toContainText(leadName);
  await expect(page.getByRole("img", { name: /QR Code Pix/ })).toBeVisible();
  await expect(page.locator(".pix-code")).toContainText("000201");
  await matrix(page, "proposal", ".proposal-document");
  await page.getByRole("button", { name: "Marcar como enviada" }).click();
  await expect(page.getByRole("status")).toContainText("Status da proposta atualizado");
  await page.getByRole("button", { name: "Registrar aceite" }).click();
  await expect(page.getByRole("status")).toContainText("lead foi fechado");
  await page.getByRole("button", { name: "Gerar contrato simples" }).click();
  await expect(page.getByLabel("Texto do contrato")).toHaveValue(/CONTRATO DE PRESTAÇÃO/);
  await page.getByLabel("Texto do contrato").fill(`${await page.getByLabel("Texto do contrato").inputValue()}\nRevisão de teste concluída.`);
  await page.getByRole("button", { name: "Salvar contrato", exact: true }).click();
  await expect(page.getByRole("button", { name: "Imprimir contrato" })).toBeEnabled();
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(page.locator(".mobile-navigation")).toBeHidden();
  const pdf = await page.pdf({ path: "tests/e2e/__screens__/m6-proposal.pdf", format: "A4", preferCSSPageSize: true });
  checkA4(pdf);
  await page.evaluate(() => { window.print = () => undefined; });
  await page.emulateMedia({ media: "screen" });
  await page.getByRole("button", { name: "Imprimir contrato" }).click();
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".proposal-document")).toBeHidden();
  await expect(page.locator(".contract-document")).toBeVisible();
  checkA4(await page.pdf({ path: "tests/e2e/__screens__/m6-contract.pdf", format: "A4", preferCSSPageSize: true }));
  await page.emulateMedia({ media: "screen" });
});

async function matrix(page: Page, name: string, selector: string) {
  for (const theme of ["light", "dark"]) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) await page.getByRole("button", { name: "Alternar aparência" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator(selector).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), `${name}: sem overflow em ${width}`).toBe(false);
      await page.screenshot({ path: `tests/e2e/__screens__/m6-${name}-${theme}-${width}.png`, fullPage: true });
    }
  }
  if (await page.locator("html").getAttribute("data-theme") !== "light") await page.getByRole("button", { name: "Alternar aparência" }).click();
}
function checkA4(pdf: Buffer) {
  expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
  const match = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString("latin1"));
  expect(match).not.toBeNull();
  expect(Number(match![1])).toBeCloseTo(595.28, 0);
  expect(Number(match![2])).toBeCloseTo(841.89, 0);
}

