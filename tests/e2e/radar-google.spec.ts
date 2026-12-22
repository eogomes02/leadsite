import {expect,test,type Page} from "@playwright/test";
import {ensureOnboardingCompleted} from "./helpers";
const googleName="Google FICTÍCIO — SENTINELA NÃO CADASTRAR",googleId="GOOGLE_ID_SENTINEL_NO_CRM";
function status(used=0){return {settings:{enabled:true,monthlyLimit:5,dailyLimit:3,termsUrl:"https://example.com/terms",privacyUrl:"https://example.com/privacy"},keyConfigured:true,usage:{month:"2026-11",day:"2026-11-07",monthUsed:used,dayUsed:used,monthRemaining:5-used,dayRemaining:3-used,monthlyLimit:5,dailyLimit:3,timeZone:"America/Sao_Paulo"}};}
async function enterGoogle(page:Page){await ensureOnboardingCompleted(page);await page.goto("/buscar");await page.getByLabel("Fonte da consulta").selectOption("google");await expect(page.getByRole("button",{name:"Buscar no Google",exact:true})).toBeEnabled();await page.getByLabel("Consulta no Google").fill("consulta FICTÍCIA independente");}
test("Google radar opens Maps and an empty independent form; results never enter storage or manual payload",async({page})=>{
 let used=0,confirmations=0;
 await page.route("**/api/google/settings",r=>r.fulfill({json:status(used)}));
 await page.route("**/api/google/confirm",r=>{confirmations++;return r.fulfill({json:{token:"x".repeat(43),message:`Esta busca gasta 1 requisição, restam ${5-used} neste mês. Restam ${3-used} hoje. Confirmar?`}});});
 await page.route("**/api/google/search",r=>{used++;return r.fulfill({json:{source:"google",items:[{source:"google",id:googleId,name:googleName,mapsUrl:null,attributions:[]}]}});});
 await enterGoogle(page);page.once("dialog",async dialog=>{expect(dialog.message()).toContain("gasta 1 requisição");await dialog.accept();});
 await page.getByRole("button",{name:"Buscar no Google",exact:true}).click();const results=page.getByLabel("Resultados Google Maps");await expect(results).toContainText(googleName);
 const maps=results.getByRole("link",{name:"Abrir no Google Maps",exact:true});await expect(maps).toHaveAttribute("href",/https:\/\/www\.google\.com\/maps\/search\//);await expect(maps).toHaveAttribute("target","_blank");
 await results.getByRole("button",{name:"Adicionar lead manualmente",exact:true}).click();const dialog=page.getByRole("dialog",{name:"Adicionar lead",exact:true});
 await expect(dialog).toContainText("Formulário vazio");expect(await dialog.locator("input,textarea").evaluateAll(nodes=>nodes.map(node=>(node as HTMLInputElement).value).filter(Boolean))).toEqual([]);
 await dialog.getByLabel("Nome do negócio",{exact:true}).fill("Cadastro FICTÍCIO obtido independentemente");
 const sent=page.waitForRequest(r=>r.url().endsWith("/api/leads/manual")&&r.method()==="POST");await dialog.getByRole("button",{name:"Salvar lead",exact:true}).click();const payload=(await sent).postDataJSON();
 expect(JSON.stringify(payload)).not.toContain(googleName);expect(JSON.stringify(payload)).not.toContain(googleId);await expect(dialog).toHaveCount(0);
 await results.getByRole("button",{name:"Adicionar lead manualmente",exact:true}).click();await expect(dialog.getByLabel("Nome do negócio",{exact:true})).toHaveValue("");await dialog.getByRole("button",{name:"Cancelar",exact:true}).click();
 expect(await page.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).not.toContain(googleId);
 await capture(page,"results");await results.getByRole("button",{name:"Adicionar lead manualmente",exact:true}).click();await capture(page,"empty-form");await dialog.getByRole("button",{name:"Cancelar",exact:true}).click();
 page.once("dialog",dialog=>dialog.dismiss());await page.getByRole("button",{name:"Buscar no Google",exact:true}).click();await expect(page.getByText(/Nenhuma requisição foi enviada ao Google/)).toBeVisible();expect(used).toBe(1);expect(confirmations).toBe(2);
 await page.reload();await page.getByLabel("Fonte da consulta").selectOption("google");await expect(page.getByLabel("Resultados Google Maps")).toHaveCount(0);
});
test("counter read failures block further searches until refreshed; errors and cancellation never trigger retries",async({page})=>{
 let used=0,fail=false,calls=0;
 await page.route("**/api/google/settings",r=>r.fulfill(fail?{status:503,json:{error:{message:"Falha FICTÍCIA"}}}:{json:status(used)}));
 await page.route("**/api/google/confirm",r=>r.fulfill({json:{token:"x".repeat(43),message:"Esta busca gasta 1 requisição, restam 5 neste mês. Confirmar?"}}));
 await page.route("**/api/google/search",r=>{calls++;used++;fail=true;return r.fulfill({status:502,json:{error:{message:"O Google recusou o acesso (HTTP 403). Confira as permissões."}}});});
 await enterGoogle(page);page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Buscar no Google",exact:true}).click();await expect(page.locator(".google-search-panel").getByRole("alert")).toContainText("HTTP 403");await expect(page.getByRole("button",{name:"Buscar no Google",exact:true})).toBeDisabled();await expect(page.getByText(/Contador indisponível/)).toBeVisible();expect(calls).toBe(1);
 fail=false;await page.getByRole("button",{name:"Atualizar contador local",exact:true}).click();await expect(page.getByRole("button",{name:"Buscar no Google",exact:true})).toBeEnabled();await expect(page.locator(".google-usage")).toContainText("1 / 5");
 let release!:()=>void;const pending=new Promise<void>(resolve=>release=resolve);await page.unroute("**/api/google/search");
 await page.route("**/api/google/search",async r=>{calls++;await pending;await r.abort().catch(()=>{});});
 page.once("dialog",d=>d.accept());await page.getByRole("button",{name:"Buscar no Google",exact:true}).click();await expect.poll(()=>calls).toBe(2);
 const aborted=page.waitForEvent("requestfailed",r=>r.url().endsWith("/api/google/search"));await page.getByRole("button",{name:"Cancelar consulta Google",exact:true}).click();await aborted;release();await expect(page.getByText(/Consulta cancelada/)).toBeVisible();expect(calls).toBe(2);
});
async function capture(page:Page,view:string){for(const width of [360,1280])for(const theme of ["light","dark"]){await page.setViewportSize({width,height:900});await page.evaluate(v=>{localStorage.setItem("leadsite-theme",v);window.dispatchEvent(new Event("leadsite-theme-change"));},theme);await page.locator(view==="empty-form"?".entry-dialog":".google-results").scrollIntoViewIfNeeded();expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);await page.screenshot({path:`tests/e2e/__screens__/radar-google-${view}-${theme}-${width}.png`});}await page.setViewportSize({width:1280,height:900});}

