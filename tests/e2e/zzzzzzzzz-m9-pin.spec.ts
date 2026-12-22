import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
test("M9 PIN protege APIs, não pode ser sobrescrito e rejeita desbloqueio forjado", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await ensureOnboardingCompleted(page);
  const origin = "http://127.0.0.1:3211";
  async function post(context: typeof page.request, data: unknown) { const { token } = await (await context.get("/api/csrf")).json(); return context.post("/api/pin", { data, headers: { Origin: origin, "Sec-Fetch-Site": "same-origin", "X-LeadSite-CSRF": token } }); }
  const csrf = await (await page.request.get("/api/csrf")).json();
  const job = await (await page.request.post("/api/sites/jobs", { data: { name: "DEMONSTRAÇÃO — prévia com PIN", city: "Recife", niche: "professional", email: "demo@example.test" }, headers: { Origin: origin, "Sec-Fetch-Site": "same-origin", "X-LeadSite-CSRF": csrf.token } })).json();
  await expect.poll(async () => (await (await page.request.get(`/api/sites/jobs?id=${job.id}`)).json()).state, { timeout: 60_000 }).toBe("completed");
  const enabled = await post(page.request, { action: "enable", pin: "517834", confirmation: "517834" }); expect(enabled.ok()).toBe(true);
  const other = await browser.newContext({ baseURL: origin });
  try {
    await page.goto("/sites"); await page.locator(".studio-project-card").filter({ hasText: "DEMONSTRAÇÃO — prévia com PIN" }).click();
    const frame = page.frameLocator("iframe[title='Prévia do site gerado']");
    await expect(frame.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await frame.locator("body").evaluate(async () => { await document.fonts.ready; return document.fonts.check("16px Heading") && getComputedStyle(document.body).fontFamily.includes("Body"); })).toBe(true);
    const visitor = await other.newPage(); await visitor.addInitScript(() => sessionStorage.setItem("leadsite-unlocked", "true"));
    for (const path of ["/api/leads", "/api/settings", "/api/backup", "/api/studio", "/api/google/settings"]) expect((await other.request.get(path)).status(), path).toBe(423);
    expect((await post(other.request, { action: "enable", pin: "000000", confirmation: "000000" })).status()).toBe(409);
    await visitor.goto("/"); await expect(visitor.getByRole("heading", { name: "LeadSite bloqueado" })).toBeVisible();
    const verified = await post(other.request, { action: "verify", pin: "517834" }); expect(verified.ok()).toBe(true);
    expect(verified.headers()["set-cookie"]).toContain("HttpOnly"); expect(verified.headers()["set-cookie"]).toContain("SameSite=Strict");
    expect((await other.request.get("/api/leads")).status()).toBe(200);
    const replay = await browser.newContext({ baseURL: origin }); try { const cookies = await other.cookies(); const tokenCookie = cookies.find((cookie) => cookie.name === "leadsite-unlock")!; await replay.addCookies([tokenCookie]); expect((await replay.request.get("/api/leads")).status()).toBe(423); } finally { await replay.close(); }
  } finally { await other.close(); const disabled = await post(page.request, { action: "disable", pin: "517834" }); expect(disabled.ok()).toBe(true); }
});

