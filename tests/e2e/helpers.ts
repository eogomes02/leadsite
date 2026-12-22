import { expect, type Page } from "@playwright/test";

export async function ensureOnboardingCompleted(page: Page) {
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  const firstUseTitle = page.getByRole("heading", { name: "Conte um pouco sobre sua agência" });
  const dashboardTitle = page.getByRole("heading", { name: "Sua prospecção começa aqui" });
  await expect.poll(async () => {
    if (await firstUseTitle.isVisible().catch(() => false)) return "setup";
    if (await dashboardTitle.isVisible().catch(() => false)) return "ready";
    return "loading";
  }).not.toBe("loading");
  if (await firstUseTitle.isVisible()) {
    await page.getByLabel("Nome da agência").fill("Agência de Teste Local");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(dialog.getByRole("heading", { name: "Contato para o OpenStreetMap" })).toBeVisible();
    await page.getByLabel("E-mail de contato para as consultas").fill("contato@example.test");
    await page.getByRole("button", { name: "Continuar" }).click();
    await expect(dialog.getByRole("heading", { name: "Pronto para começar" })).toBeVisible();
    await page.getByRole("button", { name: "Concluir e abrir o painel" }).click();
  }
  await expect(dashboardTitle).toBeVisible();
}

