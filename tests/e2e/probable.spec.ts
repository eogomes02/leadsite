import { expect,test, type Page } from "@playwright/test";
import { fixtureCatalog } from "../helpers/local-catalog";
import { ensureOnboardingCompleted } from "./helpers";

test("probables are prospective OSM verification priorities, persist in CRM and measure subsequent human observations",async({page})=>{
 const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
 await fixtureCatalog(process.env.LEADSITE_E2E_DATA_DIR!,"centro-oeste",{ids:{node:"9770001",way:"9770002",relation:"9770003"}});
 await ensureOnboardingCompleted(page);await page.goto("/buscar");
 await page.route("https://*.tile.openstreetmap.org/**",route=>route.abort());
 await page.getByLabel("Fonte da consulta").selectOption("osm-local");await page.getByLabel("Região do catálogo").selectOption("centro-oeste");
 await page.getByLabel("Localização",{exact:true}).fill("-22.9711,-43.1822");await page.getByRole("slider").press("Home");
 await page.getByRole("button",{name:"Buscar",exact:true}).click();
 const card=page.locator('.search-result-card[data-osm-ref="node/9770001"]');await expect(card).toBeVisible();
 await expect(card.getByText("Provável, conferir",{exact:true})).toBeVisible();await expect(card.locator(".tier-label")).toHaveText("Não analisado");
 await expect(page.locator(".probable-summary")).toContainText("1 provável");
 await page.getByRole("button",{name:"Prováveis",exact:true}).click();await expect(page.locator(".search-result-card")).toHaveCount(1);
 await page.getByRole("button",{name:"Fila de verificação",exact:true}).click();
 await expect(page.locator(".triage-metrics")).toContainText("Prováveis1");await expect(card).toBeVisible();
 await capture(page,"queue");
 await card.getByRole("button",{name:"Salvar no CRM",exact:true}).click();await card.getByRole("link",{name:/Salvo · novo/}).click();
 await expect(page).toHaveURL(/\/leads\//);const leadUrl=page.url();await page.reload();await expect(page.getByText("A verificar · provável",{exact:true})).toBeVisible();
 await expect(page.getByLabel("Etapa do funil")).toHaveValue("novo");await capture(page,"crm");
 await page.goto("/painel");const metric=page.getByRole("region",{name:"Taxa de confirmação dos prováveis"});
 await expect(metric).toContainText("Ainda sem base verificada");
 await page.goto(leadUrl);await page.locator(".presence-review-form summary").click();
 await page.getByLabel("Resultado da verificação",{exact:true}).selectOption("not_identified");
 await page.getByRole("button",{name:"Registrar verificação",exact:true}).click();await expect(page.locator(".tier-label-large")).toHaveText("Quente");
 await expect(page.getByText("A verificar · provável",{exact:true})).toHaveCount(0);
 await page.goto("/painel");await expect(metric).toContainText("100%");await expect(metric).toContainText("1 verificação humana conclusiva");await capture(page,"confirmation");
 await page.goto(leadUrl);await page.locator(".presence-review-form summary").click();
 await page.getByLabel("Resultado da verificação",{exact:true}).selectOption("own_site");await page.getByLabel("URL do site encontrado (opcional)").fill("https://fixture.example.test");
 const confirmed=page.waitForResponse(response=>response.url().endsWith("/api/osm-local/presence") && response.request().method()==="POST");
 await page.getByRole("button",{name:"Registrar verificação",exact:true}).click();expect((await confirmed).ok()).toBe(true);
 await page.goto("/painel");await expect(metric.locator(":scope > strong")).toHaveText("0%");await expect(metric).toContainText("1 com site encontrado");
 expect(errors).toEqual([]);
});
async function capture(page:Page,view:string){
 for(const width of [360,1280])for(const theme of ["light","dark"]){
  await page.setViewportSize({width,height:900});await page.evaluate(value=>{localStorage.setItem("leadsite-theme",value);window.dispatchEvent(new Event("leadsite-theme-change"));},theme);
  const target=view==="queue"?page.locator(".triage-detail .search-result-card"):view==="crm"?page.locator(".lead-detail-heading"):page.locator(".probable-confirmation");
  await target.scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
  await page.screenshot({path:`tests/e2e/__screens__/probable-${view}-${theme}-${width}.png`});
 }
 await page.setViewportSize({width:1280,height:900});
}

