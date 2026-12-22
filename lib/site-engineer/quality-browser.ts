import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";
import type axe from "axe-core";
import { JSDOM } from "jsdom";
import { runInContext } from "node:vm";
import { resolveWithin } from "../security/path-guard";
import type { SiteBundle } from "./render";
import { siteCsp } from "./security";
import { MAP_SCRIPT } from "./maps";
import { load } from "cheerio";
import { checkLighthouse } from "./lighthouse";
import { qualityCheck, type QualityCheck } from "./quality-static";

const contentTypes: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css", js: "application/javascript", txt: "text/plain; charset=utf-8", xml: "application/xml", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png", webp: "image/webp" };
export type BrowserEvidence = { checks: QualityCheck[]; screenshots: Record<string, Buffer> };
export async function checkBrowserQuality(bundle: SiteBundle, signal?: AbortSignal, forceStatic = false): Promise<BrowserEvidence> {
  signal?.throwIfAborted();
  const axeSource = await readFile(await resolveWithin(process.cwd(), "node_modules/axe-core/axe.min.js"), "utf8");
  let browser;
  try { if (forceStatic) throw new Error("Chromium desativado para validar o fallback"); browser = await chromium.launch({ headless: true, timeout: 15_000 }); }
  catch (error) {
    const fallback = await checkAxeInJsdom(bundle, axeSource);
    return { screenshots: {}, checks: [fallback, ...["lighthouse", "responsive", "runtime"].map((id) => ({ id, status: "unverified" as const, detail: `Chromium indisponível: ${error instanceof Error ? error.message.slice(0, 180) : "falha de inicialização"}. Apenas checagens estáticas e axe/jsdom sem contraste de layout.` }))] };
  }
  const mapUrls = new Set(Object.entries(bundle.files).filter(([name]) => name.endsWith(".html")).flatMap(([, body]) => { const $ = load(body.toString()); return $("[data-map-url]").toArray().map((node) => $(node).attr("data-map-url")!); }));
  const mapEnabled = bundle.files["assets/map.js"]?.toString() === MAP_SCRIPT && mapUrls.size > 0;
  let mapConsent = false, chosenMapRequests = 0;
  const server = createServer((request, response) => {
    const address = server.address(), host = address && typeof address !== "string" ? `127.0.0.1:${address.port}` : "";
    if (request.headers.host !== host || !["GET", "HEAD"].includes(request.method ?? "")) { response.writeHead(403).end(); return; }
    const path = (request.url ?? "/").split("?")[0]!.slice(1) || "index.html";
    const body = bundle.files[path];
    if (!body) { response.writeHead(404).end(); return; }
    response.writeHead(200, { "Content-Type": contentTypes[path.split(".").pop()!] ?? "application/octet-stream", "Content-Security-Policy": siteCsp(mapEnabled), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }); response.end(body);
  });
  const screenshots: Record<string, Buffer> = {}, errors: string[] = [], violations: string[] = [], overflow: string[] = [], overlaps: string[] = [], requests: string[] = [];
  try {
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const address = server.address(); if (!address || typeof address === "string") throw new Error("Falha ao iniciar verificação local");
    const origin = `http://127.0.0.1:${address.port}`;
    const context = await browser.newContext({ bypassCSP: true });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { if (mapConsent && mapEnabled && mapUrls.has(url.href)) { chosenMapRequests++; await route.fulfill({ contentType: "text/html", body: "<!DOCTYPE html><html lang=pt-BR><title>Mapa: requisição voluntária interceptada na auditoria</title><body>Conexão ao Google não exercitada nesta verificação.</body></html>" }); } else { requests.push(url.origin); await route.abort(); } } else await route.continue();
    });
    const page = await context.newPage();
    const abort = () => { void browser.close().catch(() => undefined); };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      page.on("response", (response) => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${new URL(response.url()).pathname}`); });
      for (const file of Object.keys(bundle.files).filter((path) => path.endsWith(".html"))) {
        for (const width of [360, 768, 1280]) {
          signal?.throwIfAborted();
          await page.setViewportSize({ width, height: 900 });
          mapConsent = false;
          await page.goto(`${origin}/${file}`, { waitUntil: "networkidle", timeout: 15_000 });
          await page.evaluate(() => document.fonts.ready);
          const outside = await page.evaluate(() => Array.from(document.querySelectorAll("body *")).filter((element) => { const r = element.getBoundingClientRect(); const css = getComputedStyle(element); return css.visibility !== "hidden" && r.width > 0 && (r.right > innerWidth + 1 || (r.left < -1 && !element.classList.contains("skip"))); }).map((element) => element.tagName + "." + element.className));
          if (outside.length) overflow.push(`${file}/${width}: ${outside.slice(0, 8).join(", ")}`);
          if (width !== 768) {
            await page.addScriptTag({ content: axeSource });
            const result = await page.evaluate(async () => (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } }));
            violations.push(...result.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? "")).map((item) => `${file}/${width}: ${item.id} (${item.nodes.map((node) => node.target.join(" ")).join(", ")})`));
          }
          screenshots[`${file.replace(".html", "")}-${width}.png`] = await page.screenshot({ fullPage: true });
          if (width === 360) {
            const audit = await page.evaluate(() => {
              const scroll = document.querySelector<HTMLElement>(".site-scroll"), dock = document.querySelector<HTMLElement>(".contact-dock");
              if (!scroll || !dock) return [];
              const issues: string[] = [];
              for (const section of scroll.querySelectorAll<HTMLElement>("section,.site-footer")) {
                scroll.scrollTop = section.offsetTop;
                if (scroll.getBoundingClientRect().bottom > dock.getBoundingClientRect().top + 1) issues.push(section.id || "rodape");
              }
              scroll.scrollTop = 0; return issues;
            });
            if (mapEnabled && await page.locator("[data-map-url]").count()) { mapConsent = true; const pending = page.waitForRequest((request) => mapUrls.has(request.url())); await page.locator("[data-map-url]").click(); await pending; }
            overlaps.push(...audit.map((id) => `${file}: ${id}`));
            if (await page.locator(".with-contact #servicos").count()) {
              await page.locator("#servicos").scrollIntoViewIfNeeded();
              screenshots[`${file.replace(".html", "")}-360-services.png`] = await page.screenshot();
            }
          }
        }
      }
      const lighthouse = await checkLighthouse(`${origin}/index.html`, signal);
      return { screenshots, checks: [...(mapEnabled ? [qualityCheck("map-user-choice", chosenMapRequests > 0, "Mapa opcional: zero conexões antes do clique. Após Ver mapa, requisição explicitamente escolhida e interceptada na auditoria; resposta real Google não verificada.")] : []), qualityCheck("axe", !violations.length, violations.join("; ") || "axe-core em 360/1280 px: zero violações sérias/críticas"), qualityCheck("responsive", !overflow.length, overflow.join("; ") || "360/768/1280 px: nenhum elemento ultrapassa a viewport"), qualityCheck("contact-overlap", !overlaps.length, overlaps.join("; ") || "360 px: área de contato fora da região de conteúdo, inclusive ao percorrer as seções"), qualityCheck("runtime", !errors.length && !requests.length, [...errors, ...requests.map((url) => `Recurso externo bloqueado: ${url}`)].join("; ") || "Zero requisições externas e zero erros de console"), lighthouse] };
    } finally { signal?.removeEventListener("abort", abort); }
  } finally { await browser.close(); await new Promise<void>((resolve) => server.close(() => resolve())); }
}
async function checkAxeInJsdom(bundle: SiteBundle, axeSource: string): Promise<QualityCheck> {
  const failures: string[] = [];
  for (const [file, body] of Object.entries(bundle.files).filter(([file]) => file.endsWith(".html"))) {
    const dom = new JSDOM(body.toString(), { runScripts: "outside-only", url: "https://local.invalid/" });
    try {
      // Executa somente o axe empacotado; scripts do documento e rede ficam desativados.
      runInContext(axeSource, dom.getInternalVMContext());
      const result = await (dom.window as unknown as { axe: typeof axe }).axe.run(dom.window.document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] }, rules: { "color-contrast": { enabled: false } } });
      failures.push(...result.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? "")).map((item) => `${file}: ${item.id}`));
    } finally { dom.window.close(); }
  }
  return qualityCheck("axe-static", !failures.length, failures.join("; ") || "axe/jsdom: zero violações sérias/críticas verificáveis; sem contraste de layout");
}

