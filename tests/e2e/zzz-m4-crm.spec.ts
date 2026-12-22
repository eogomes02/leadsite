import { expect, test, type Page } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

test("M4 busca negócios, salva no CRM e abre o histórico do lead", async ({ page }) => {
  await ensureOnboardingCompleted(page);
  let searchCount = 0;
  await page.route("**/api/search", async (route) => {
    searchCount += 1;
    if (searchCount === 1) {
      await route.fulfill({ json: { step: "select_location", locations: [{
        id: "way:copacabana", label: "Copacabana, Rio de Janeiro, Brasil", latitude: -22.9711, longitude: -43.1823,
        city: "Rio de Janeiro", state: "RJ",
      }] } });
      return;
    }
    await route.fulfill({ json: { step: "results", center: { lat: -22.9711, lon: -43.1823 }, items: [{
      source: "osm", osmRef: "way/987654", name: "Restaurante Teste Copacabana", category: "restaurante",
      latitude: -22.9715, longitude: -43.1828, distanceM: 85, street: "Rua Teste", houseNumber: "10",
      suburb: "Copacabana", city: "Rio de Janeiro", postcode: "22000-000", phone: "+5521999991234",
      whatsapp: "+5521999991234", email: null, website: null, facebook: null, instagram: null,
      openingHours: "Mo-Sa 10:00-22:00", need: 10, reach: 80, opportunity: 9, tier: "Não analisado", estimated: true,
      reasons: ["Website não informado na fonte", "WhatsApp provável"],
    }] } });
  });

  await page.goto("/buscar");
  await expect(page.getByRole("heading", { name: "Buscar negócios" })).toBeVisible();
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await page.getByRole("button", { name: /Copacabana, Rio de Janeiro, Brasil/ }).click();
  await expect(page.getByText("Restaurante Teste Copacabana")).toBeVisible();
  await page.getByRole("button", { name: "Salvar no CRM" }).click();
  const savedLink = page.getByRole("link", { name: /Salvo · novo/ });
  await expect(savedLink).toBeVisible();
  await captureScreenMatrix(page, "search");

  await savedLink.click();
  await expect(page.getByRole("heading", { name: "Restaurante Teste Copacabana" })).toBeVisible();
  await page.getByLabel("Notas internas").fill("Preparar apresentação de site responsivo.");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Alterações salvas neste computador." })).toBeVisible();
  await captureScreenMatrix(page, "detail");

  await page.goto("/leads");
  await expect(page.getByRole("link", { name: /Restaurante Teste Copacabana/ })).toBeVisible();
  await captureScreenMatrix(page, "leads");
});

async function captureScreenMatrix(page: Page, screen: string) {
  for (const theme of ["light", "dark"] as const) {
    if (await page.locator("html").getAttribute("data-theme") !== theme) {
      await page.getByRole("button", { name: "Alternar aparência" }).click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    }
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await page.evaluate(() => {
        const content = document.querySelector(".main-content")?.getBoundingClientRect();
        const navigation = document.querySelector(".mobile-navigation")?.getBoundingClientRect();
        return {
          pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
          contentOverflow: (document.querySelector(".main-content")?.scrollWidth ?? 0) > (document.querySelector(".main-content")?.clientWidth ?? 0) + 1,
          navigationOverlap: Boolean(content && navigation && window.innerWidth <= 700 && content.bottom > navigation.top + 1),
        };
      });
      expect(layout.pageOverflow || layout.contentOverflow, `${screen} ${theme} ${width}px sem rolagem horizontal`).toBe(false);
      expect(layout.navigationOverlap, `${screen} ${theme} ${width}px sem sobreposição com navegação`).toBe(false);
      await page.screenshot({ path: `tests/e2e/__screens__/m4-${screen}-${theme}-${width}.png`, fullPage: true });
    }
  }
  if (await page.locator("html").getAttribute("data-theme") !== "light") {
    await page.getByRole("button", { name: "Alternar aparência" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

