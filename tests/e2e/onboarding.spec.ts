import { expect, test } from "@playwright/test";

test("first-use wizard saves the agency and Nominatim contact locally", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Conte um pouco sobre sua agência" })).toBeVisible();

  await page.getByLabel("Nome da agência").fill("Agência de Teste Local");
  await page.getByLabel("Cidade").fill("Curitiba");
  await page.getByRole("button", { name: "Continuar" }).click();
  await page.getByLabel("E-mail de contato para as consultas").fill("nominatim@example.test");
  await page.getByRole("button", { name: "Continuar" }).click();
  await expect(dialog.getByRole("heading", { name: "Pronto para começar" })).toBeVisible();
  await page.getByRole("button", { name: "Concluir e abrir o painel" }).click();

  await expect(page.getByRole("heading", { name: "Sua prospecção começa aqui" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Sua prospecção começa aqui" })).toBeVisible();
  const saved = await page.request.get("/api/settings");
  const result = await saved.json() as { settings: { agencyName: string; agencyCity: string; nominatimContact: string } };
  expect(result.settings).toMatchObject({ agencyName: "Agência de Teste Local", agencyCity: "Curitiba", nominatimContact: "nominatim@example.test" });
});

