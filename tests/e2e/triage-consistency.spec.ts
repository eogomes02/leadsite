import { expect, test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
import { fixtureBusiness } from "../helpers/triage-business";
import { scoreLead } from "../../lib/scoring/score-lead";

test("a delayed CRM snapshot cannot erase the link of a lead saved while it was loading", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/buscar");
  await page.getByLabel("Fonte da consulta").selectOption("osm");
  const business = { ...fixtureBusiness, osmRef: "node/555111221", name: "Concorrência CRM FICTÍCIA" };
  await page.route("**/api/search", route => route.fulfill({ json: {
    step: "results", center: { lat: business.latitude, lon: business.longitude },
    items: [{ ...business, ...scoreLead({ category: business.category }) }],
    provenance: { kind: "overpass-online", endpoint: "https://fixture.example.test/api" },
    summary: { returned: 1, totalMatches: null, limit: 150, limited: false },
  } }));
  let release!: () => void, lookupStarted!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = new Promise<void>(resolve => { lookupStarted = resolve; });
  await page.route("**/api/leads?osmRefs=*", async route => {
    lookupStarted(); await gate; await route.fulfill({ json: { items: [] } });
  });
  await page.getByLabel("Localização", { exact: true }).fill("-22.97,-43.18");
  await page.getByRole("button", { name: "Buscar", exact: true }).click(); await started;
  const card = page.locator('[data-osm-ref="node/555111221"]');
  await card.getByRole("button", { name: "Salvar no CRM", exact: true }).click();
  await expect(card.getByRole("link", { name: /Salvo/ })).toBeVisible();
  const response = page.waitForResponse(r => r.url().includes("/api/leads?osmRefs="));
  release(); await response;
  await expect(card.getByRole("link", { name: /Salvo/ })).toBeVisible();
  await page.getByRole("button", { name: "Fila de verificação", exact: true }).click();
  await expect(page.locator(".triage-metrics")).toContainText("No CRM1");

  const savedHref = await card.getByRole("link", { name: /Salvo/ }).getAttribute("href");
  const updated = await page.evaluate(async path => {
    const csrf = await (await fetch("/api/csrf", { cache: "no-store" })).json();
    return (await fetch(path!.replace("/leads/", "/api/leads/"), {
      method: "PATCH", headers: { "Content-Type": "application/json", "X-LeadSite-CSRF": csrf.token },
      body: JSON.stringify({ status: "contatado" }),
    })).status;
  }, savedHref);
  expect(updated).toBe(200);
  // The unavailable/stale lookup must not make a deduplicated existing lead appear new.
  const nextLookup = page.waitForResponse(r => r.url().includes("/api/leads?osmRefs="));
  await page.getByRole("button", { name: "Buscar", exact: true }).click(); await nextLookup;
  await card.getByRole("button", { name: "Salvar no CRM", exact: true }).click();
  await expect(card.getByRole("link", { name: /Salvo/ })).toContainText("contatado");
  await expect(page.locator(".triage-metrics")).toContainText("No CRM1");
});

