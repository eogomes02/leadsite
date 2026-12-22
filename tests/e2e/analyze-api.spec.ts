import { expect, test } from "@playwright/test";

test("site analysis endpoint keeps the local Host, Origin, and CSRF guard", async ({ page }) => {
  await page.goto("/");
  const csrfResponse = await page.request.get("/api/csrf");
  expect(csrfResponse.status()).toBe(200);
  const csrf = await csrfResponse.json() as { token: string };

  const missingCsrf = await page.request.post("/api/leads/missing/analyze", {
    headers: { Origin: "http://127.0.0.1:3211", "Sec-Fetch-Site": "same-origin" },
  });
  expect(missingCsrf.status()).toBe(403);

  const missingLead = await page.request.post("/api/leads/missing/analyze", {
    headers: {
      Origin: "http://127.0.0.1:3211",
      "Sec-Fetch-Site": "same-origin",
      "X-LeadSite-CSRF": csrf.token,
    },
  });
  expect(missingLead.status()).toBe(404);
});

