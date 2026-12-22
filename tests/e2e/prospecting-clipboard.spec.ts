import { test, expect } from "@playwright/test";
import { ensureOnboardingCompleted } from "./helpers";
// This suite shares one SQLite fixture; preserve its first-use onboarding test before initializing it here.
test("a denied clipboard gives Portuguese recovery instructions and never sends the prepared message",async({page,context})=>{
 await ensureOnboardingCompleted(page);await page.goto("/leads");
 await page.getByRole("button",{name:"Adicionar lead",exact:true}).click();
 const dialog=page.getByRole("dialog",{name:"Adicionar lead"});
 await dialog.getByLabel("Nome do negócio").fill("Mensagem FICTÍCIA sem envio");
 await dialog.getByLabel("Telefone",{exact:true}).fill("21999991234");
 await dialog.getByRole("button",{name:"Salvar lead",exact:true}).click();
 await page.getByRole("link",{name:"Mensagem FICTÍCIA sem envio"}).click();await expect(page).toHaveURL(/\/leads\//);
 await page.evaluate(()=>{Object.defineProperty(navigator.clipboard,"writeText",{value:async()=>{throw new DOMException("Write permission denied","NotAllowedError");}});});
 const composer=page.locator(".message-composer");
 await composer.getByRole("button",{name:"Copiar mensagem",exact:true}).click();
 await expect(composer.getByRole("alert")).toContainText("O navegador bloqueou a área de transferência");
 await expect(composer.getByRole("alert")).toContainText("Nenhuma mensagem foi enviada");
 await expect(composer.locator(".message-preview")).toContainText("Mensagem FICTÍCIA sem envio");
 expect(context.pages()).toHaveLength(1);
});

