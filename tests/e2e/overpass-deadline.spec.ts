import { expect, test, type Page } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";

async function slowSearch(page: Page) {
  await page.evaluate(() => {
    const original = window.fetch.bind(window);
    const state = window as typeof window & { cancelledSearches: number };
    state.cancelledSearches = 0;
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url.endsWith("/api/search")) return original(input, init);
      const payload = JSON.parse(String(init?.body));
      if (payload.cacheOnly) return Response.json({ step: "results", center: { lat: -22.97, lon: -43.18 }, items: [], savedAt: 1793448000000 });
      let step = 1; const timers: number[] = [];
      const stream = new ReadableStream({
        start(controller) {
          const send = () => controller.enqueue(new TextEncoder().encode(JSON.stringify({ type: "progress", progress: { phase: "overpass", current: step, total: 3, elapsedMs: (step - 1) * 20000, cache: { savedAt: 1793448000000 }, endpoints: [1, 2, 3].map((index) => ({ endpoint: `https://server${index}.test/api`, index, state: index < step ? "failed" : index === step ? "running" : "waiting", detail: index < step ? "timeout: não respondeu" : index === step ? "Consulta em andamento." : "Aguardando tentativa.", elapsedMs: index < step ? 20000 : 0 })) } }) + "\n"));
          send(); for (const next of [2, 3]) timers.push(window.setTimeout(() => { step = next; send(); }, (next - 1) * 20000));
        },
        cancel() { timers.forEach(clearTimeout); state.cancelledSearches++; },
      });
      return new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } });
    };
  });
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await page.getByLabel("Localização", { exact: true }).fill("-22.97,-43.18");
  await page.getByRole("button", { name: "Buscar", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Tentando servidor 1 de 3" })).toBeVisible();
}
test("busca acaba em 60 s, mostra três motivos e oferece cache e cadastro manual", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/buscar");
  await slowSearch(page);
  await page.setViewportSize({ width: 360, height: 900 });
  await page.locator(".search-progress-panel").evaluate((element) => element.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "tests/e2e/__screens__/search-progress-360.png", fullPage: true });
  await page.clock.runFor(20_000); await expect(page.getByRole("status").filter({ hasText: "Tentando servidor 2 de 3" })).toBeVisible();
  await page.clock.runFor(20_000); await expect(page.getByRole("status").filter({ hasText: "Tentando servidor 3 de 3" })).toBeVisible();
  await page.clock.runFor(19_999); await expect(page.getByRole("button", { name: "Cancelar", exact: true })).toBeVisible();
  await page.clock.runFor(1); await expect(page.locator(".search-feedback[role=alert]")).toContainText("60 segundos");
  await expect(page.getByRole("button", { name: "Buscar", exact: true })).toBeEnabled();
  await expect(page.locator(".search-progress-panel li")).toHaveCount(3);
  await expect(page.locator(".search-progress-panel")).toContainText("timeout");
  await expect(page.locator(".search-progress-panel li").last()).toContainText("60 segundos");
  await expect(page.getByRole("button", { name: "Tentar de novo", exact: true })).toBeVisible();
  const cached = page.getByRole("button", { name: /Usar resultado salvo de/ }); await expect(cached).toBeVisible();
  expect(await page.evaluate(() => (window as typeof window & { cancelledSearches: number }).cancelledSearches)).toBe(1);
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 }); await page.locator(".search-progress-panel").evaluate((element) => element.scrollIntoView({ block: "start" }));
    if (width > 700) await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.screenshot({ path: `tests/e2e/__screens__/search-timeout-${width}.png`, fullPage: true });
  }
  await page.getByRole("button", { name: "Adicionar lead manualmente", exact: true }).click(); await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: /Fechar/ }).click();
  await cached.click(); await expect(page.getByRole("status").filter({ hasText: /Resultado salvo de/ })).toBeVisible();
});
test("cancelar, fechar a página e navegar interrompem a requisição sem resposta tardia", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/buscar"); await slowSearch(page);
  await page.getByRole("button", { name: "Cancelar", exact: true }).click(); await expect(page.locator(".search-feedback[role=alert]")).toContainText("cancelada");
  await page.getByRole("button", { name: "Tentar de novo", exact: true }).click(); await expect(page.getByRole("button", { name: "Cancelar", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Tentando servidor 1 de 3" })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide"))); await expect(page.locator(".search-feedback[role=alert]")).toContainText("sair da tela");
  await page.getByRole("button", { name: "Tentar de novo", exact: true }).click(); await expect(page.getByRole("button", { name: "Cancelar", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Tentando servidor 1 de 3" })).toBeVisible();
  await page.getByRole("link", { name: "Leads", exact: true }).first().click();
  await page.clock.runFor(100);
  await expect(page).toHaveURL(/\/leads$/);
  await expect.poll(() => page.evaluate(() => (window as typeof window & { cancelledSearches: number }).cancelledSearches)).toBe(3);
});

