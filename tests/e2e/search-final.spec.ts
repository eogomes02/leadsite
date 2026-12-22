import { expect,test } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
import { fixtureBusiness } from "../helpers/triage-business";
import { scoreLead } from "../../lib/scoring/score-lead";
const item=(n:number,website:string|null=null)=>({...fixtureBusiness,osmRef:`node/${93000+n}`,name:`Restaurante FICTÍCIO rápido ${n}`,distanceM:n,website,...scoreLead({category:"restaurante",website})});
test("rapid verification advances, supports undo/keys, and keeps not-found and public bodies conservative",async({page})=>{
 await ensureOnboardingCompleted(page);await page.goto("/buscar");await page.getByLabel("Fonte da consulta").selectOption("osm");
 const items=[item(1),item(2),item(3,"https://fixture.example.test"),item(4),item(5),{...item(6),name:"UPA FICTÍCIA",probablePublicBody:true}];
 await page.route("**/api/search",r=>r.fulfill({json:{step:"results",center:{lat:-22.97,lon:-43.18},items,provenance:{kind:"overpass-online",endpoint:"https://fixture.example.test"},summary:{returned:6,totalMatches:null,limit:150,limited:false}}}));
 await page.route("**/api/osm-local/analyze",r=>r.fulfill({json:{score:{...scoreLead({category:"restaurante"}),tier:"Frio"}}}));
 await page.getByLabel("Localização",{exact:true}).fill("-22.97,-43.18");await page.getByRole("button",{name:"Buscar",exact:true}).click();
 await expect(page.getByText("UPA FICTÍCIA",{exact:true})).toHaveCount(0);await page.getByRole("button",{name:"Fila de verificação",exact:true}).click();
 const queue=page.getByRole("region",{name:"Fila de verificação",exact:true});
 await page.getByRole("button",{name:"1 · Sem site",exact:true}).click();await expect(queue.locator('.search-result-card[data-osm-ref="node/93002"]')).toBeVisible();
 await expect(queue.locator(".triage-metrics")).toContainText("Verificados1");
 await page.getByRole("button",{name:"Desfazer última verificação",exact:true}).click();await expect(queue.locator('.search-result-card[data-osm-ref="node/93001"]')).toBeVisible();await expect(queue.locator(".triage-metrics")).toContainText("Verificados0");
 await page.keyboard.press("1");await expect(queue.locator('.search-result-card[data-osm-ref="node/93002"]')).toBeVisible();await page.keyboard.press("2");await expect(queue.locator('.search-result-card[data-osm-ref="node/93003"]')).toBeVisible();
 await page.getByRole("button",{name:"3 · Tem site",exact:true}).click();await page.getByLabel("URL encontrada",{exact:true}).fill("https://fixture.example.test");await page.getByRole("button",{name:"Confirmar, analisar e avançar",exact:true}).click();await expect(queue.locator('.search-result-card[data-osm-ref="node/93004"]')).toBeVisible();
 await page.getByRole("button",{name:"4 · Não encontrado",exact:true}).click();await expect(queue.locator('.search-result-card[data-osm-ref="node/93005"]')).toBeVisible();await page.keyboard.press("n");await expect(queue.locator(".triage-metrics")).toContainText("Verificados4");
 await page.getByRole("button",{name:/Exibir prováveis órgãos públicos/}).click();await expect(queue.getByRole("button").filter({hasText:"UPA FICTÍCIA"})).toBeVisible();
 for(const width of [360,1280])for(const theme of ["light","dark"]){await page.setViewportSize({width,height:900});await page.evaluate(value=>{localStorage.setItem("leadsite-theme",value);window.dispatchEvent(new Event("leadsite-theme-change"));},theme);await queue.locator(".rapid-review").scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);await page.screenshot({path:`tests/e2e/__screens__/final-rapid-${theme}-${width}.png`});}
});
test("loaded-site batch stops active requests on cancellation and never starts a fifth",async({page})=>{
 await ensureOnboardingCompleted(page);await page.goto("/buscar");await page.getByLabel("Fonte da consulta").selectOption("osm");
 const items=Array.from({length:9},(_,n)=>item(20+n,`https://fixture${n}.example.test`));
 await page.route("**/api/search",r=>r.fulfill({json:{step:"results",center:{lat:-22.97,lon:-43.18},items,provenance:{kind:"overpass-online",endpoint:"https://fixture.example.test"},summary:{returned:9,totalMatches:null,limit:150,limited:false}}}));
 let started=0;let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
 await page.route("**/api/osm-local/analyze",async r=>{started++;await gate;await r.abort().catch(()=>{});});
 await page.getByLabel("Localização",{exact:true}).fill("-22.97,-43.18");await page.getByRole("button",{name:"Buscar",exact:true}).click();await page.getByRole("button",{name:"Analisar sites dos carregados",exact:true}).click();await expect.poll(()=>started).toBe(4);
 await page.getByRole("button",{name:"Cancelar análises",exact:true}).click();await expect(page.getByText(/Finalizado ou cancelado/)).toBeVisible();expect(started).toBe(4);release();
});

test("individual diagnosis aborts on cancel and navigation", async ({ page }) => {
  await ensureOnboardingCompleted(page); await page.goto("/leads");
  const id = await page.evaluate(async business => {
    const csrf = await (await fetch("/api/csrf")).json();
    const response = await fetch("/api/leads", { method: "POST", headers: { "Content-Type": "application/json", "X-LeadSite-CSRF": csrf.token }, body: JSON.stringify({ items: [business] }) });
    return (await response.json()).items[0].id;
  }, { ...fixtureBusiness, osmRef: "node/939999", website: "https://fixture.example.test" });
  await page.goto(`/leads/${id}`);
  let started = 0, aborted = 0;
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  page.on("requestfailed", r => { if (r.url().endsWith("/analyze")) aborted++; });
  await page.route("**/api/leads/*/analyze", async route => { started++; await gate; await route.abort().catch(() => {}); });
  await page.getByRole("button", { name: "Analisar site", exact: true }).click();
  await expect.poll(() => started).toBe(1);
  await page.getByRole("button", { name: "Cancelar análise do site", exact: true }).click();
  await expect.poll(() => aborted).toBe(1);
  await page.getByRole("button", { name: "Analisar site", exact: true }).click();
  await expect.poll(() => started).toBe(2);
  await page.getByRole("link", { name: "Hoje", exact: true }).first().click();
  await expect.poll(() => aborted).toBe(2); release();
});

