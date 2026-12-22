import { expect, test } from "@playwright/test";

test("API refuses forged hosts and mutations without valid Origin and CSRF", async ({ page }) => {
  await page.goto("/");
  const forbiddenHost = await page.request.get("/api/settings", { headers: { Host: "127.0.0.1.evil.test:3211" } });
  expect(forbiddenHost.status()).toBe(403);

  const settings = await page.request.get("/api/settings");
  expect(settings.status()).toBe(200);
  const csrfResponse = await page.request.get("/api/csrf");
  expect(csrfResponse.status()).toBe(200);
  expect(csrfResponse.headers()["set-cookie"]).toContain("HttpOnly");
  expect(csrfResponse.headers()["set-cookie"]).toContain("SameSite=Strict");
  const csrf = await csrfResponse.json() as { token: string };
  const data = await settings.json() as { settings: Record<string, unknown> };

  const missingOrigin = await page.request.put("/api/settings", {
    data: data.settings,
    headers: { "Sec-Fetch-Site": "same-origin", "X-LeadSite-CSRF": csrf.token },
  });
  expect(missingOrigin.status()).toBe(403);

  const foreignOrigin = await page.request.put("/api/settings", {
    data: data.settings,
    headers: { Origin: "https://attacker.example", "Sec-Fetch-Site": "same-origin", "X-LeadSite-CSRF": csrf.token },
  });
  expect(foreignOrigin.status()).toBe(403);

  const missingToken = await page.request.put("/api/settings", {
    data: data.settings,
    headers: { Origin: "http://127.0.0.1:3211", "Sec-Fetch-Site": "same-origin" },
  });
  expect(missingToken.status()).toBe(403);

  const success = await page.request.put("/api/settings", {
    data: data.settings,
    headers: { Origin: "http://127.0.0.1:3211", "Sec-Fetch-Site": "same-origin", "X-LeadSite-CSRF": csrf.token },
  });
  expect(success.status()).toBe(200);
});

