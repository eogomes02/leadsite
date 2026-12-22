import { MAP_SCRIPT, embedUrl } from "./maps";
import { displayPhone } from "./presentation";
import { load } from "cheerio";
import { HtmlValidate } from "html-validate";
import { contrastRatio, readableHours, type SiteSpec } from "./spec";
import type { SiteBundle } from "./render";

export type QualityCheck = { id: string; status: "passed" | "failed" | "unverified"; detail: string; evidence?: Record<string, unknown> };
export function qualityCheck(id: string, ok: boolean, detail: string): QualityCheck { return { id, status: ok ? "passed" : "failed", detail }; }
export async function checkStaticQuality(spec: SiteSpec, bundle: SiteBundle): Promise<QualityCheck[]> {
  const failures: Record<string, string[]> = { html: [], seo: [], links: [], security: [], facts: [], images: [] };
  const validator = new HtmlValidate({ extends: ["html-validate:recommended"] });
  const source = JSON.stringify(spec.source).toLocaleLowerCase("pt-BR");
  const sourceNumbers = new Set(([source, readableHours(spec.source.openingHours), displayPhone(spec.contact.phone), displayPhone(spec.contact.whatsapp)].join(" ")).match(/\d+(?:[.,]\d+)?/g) ?? []);
  const claims = /\b(melhor(?:es)?|líder(?:es)?|garantid[oa]s?|resultados|número\s+1|anos de experiência)\b/gi;
  for (const [file, buffer] of Object.entries(bundle.files).filter(([name]) => name.endsWith(".html"))) {
    const html = buffer.toString(), $ = load(html);
    const validation = await validator.validateString(html, file);
    if (!validation.valid) failures.html!.push(...validation.results.flatMap((result) => result.messages.filter((message) => message.severity === 2).map((message) => `${file}: ${message.ruleId}: ${message.message}`)));
    const visible = $("body").clone(); visible.find("script,style,svg").remove();
    const content = visible.text();
    const inventedNumbers = (content.match(/\d+(?:[.,]\d+)?/g) ?? []).filter((value) => !sourceNumbers.has(value));
    const inventedClaims = (content.match(claims) ?? []).filter((value) => !source.includes(value.toLocaleLowerCase("pt-BR")));
    if (inventedNumbers.length || inventedClaims.length || /lorem ipsum|placeholder|adicionar? sua foto|\bTODO\b/i.test(content)) failures.facts!.push(`${file}: texto sem origem ou provisório (${[...inventedNumbers, ...inventedClaims].join(", ")})`);
    const ld = $("script[type='application/ld+json']");
    try {
      const data = JSON.parse(ld.text()) as Record<string, unknown>;
      if (ld.length !== 1 || data["@context"] !== "https://schema.org" || data["@type"] !== spec.seo.subtype || data.name !== spec.meta.businessName || data.telephone !== (spec.contact.phone || spec.contact.whatsapp || undefined) || JSON.stringify(data.address) !== JSON.stringify(spec.contact.address ? { "@type": "PostalAddress", streetAddress: spec.contact.address, addressLocality: spec.meta.city } : undefined)) failures.seo!.push(`${file}: JSON-LD/NAP não coincide com os dados do rodapé`);
    } catch { failures.seo!.push(`${file}: JSON-LD inválido`); }
    const expectedCanonical = spec.seo.canonical ? new URL(file === "index.html" ? "" : file, spec.seo.canonical).href : undefined;
    if ($("html").attr("lang") !== "pt-BR" || $("h1").length !== 1 || !$("title").text().length || $("title").text().length > 60 || !$("meta[name=description]").attr("content")?.length || $("meta[name=description]").attr("content")!.length > 160 || $("link[rel=canonical]").attr("href") !== expectedCanonical || $("meta[property='og:url']").attr("content") !== expectedCanonical || !$("meta[property='og:title']").length || !$("meta[property='og:description']").length || (spec.seo.canonical && $("meta[property='og:image']").attr("content") !== new URL("assets/og.png", spec.seo.canonical).href)) failures.seo!.push(`${file}: metadados ou título inválidos`);
    $("[href],[src]").each((_, element) => {
      const node = $(element), value = node.attr("href") ?? node.attr("src") ?? "";
      if (/^(https?:|mailto:|tel:)/i.test(value)) {
        if (value.startsWith("tel:") && !/^tel:\+[1-9]\d{7,14}$/.test(value)) failures.links!.push(`${file}: telefone inválido`);
        if (value.includes("wa.me/") && !/^https:\/\/wa\.me\/[1-9]\d{7,14}$/.test(value)) failures.links!.push(`${file}: WhatsApp inválido`);
        return;
      }
      const [target, anchor] = value.split("#");
      if (target && !bundle.files[target]) failures.links!.push(`${file}: arquivo ausente ${target}`);
      if (anchor) { const targetDoc = target && bundle.files[target] ? load(bundle.files[target]!.toString()) : $; if (!targetDoc("[id]").toArray().some((el) => targetDoc(el).attr("id") === anchor)) failures.links!.push(`${file}: âncora ausente ${anchor}`); }
    });
    $("*").each((_, element) => { if (element.type !== "tag" && element.type !== "script") return; for (const [key, value] of Object.entries(element.attribs ?? {})) if (/^on/i.test(key) || key === "style" || /^(?:javascript|data|vbscript):/i.test(value)) failures.security!.push(`${file}: atributo inseguro ${key}`); });
    if ($("script:not([type='application/ld+json']):not([src='assets/map.js']),iframe,object,embed,form,base,style").length || $("script[src='assets/map.js']").length > (embedUrl(spec) && bundle.files["assets/map.js"]?.toString() === MAP_SCRIPT ? 1 : 0) || $("link[rel=stylesheet][href^='http'],link[rel=preload][href^='http'],img[src^='http']").length) failures.security!.push(`${file}: script, formulário ou recurso externo`);
    $("[data-map-url]").each((_, node) => { if (!embedUrl(spec) || $(node).attr("data-map-url") !== embedUrl(spec)) failures.security!.push(`${file}: mapa não autorizado`); });
    $("img").each((_, element) => { const img = $(element); if (!img.attr("alt") || !Number(img.attr("width")) || !Number(img.attr("height"))) failures.images!.push(`${file}: imagem sem alt/dimensões`); });
  }
  for (const section of spec.sections) {
    if (section.type === "about" && section.body !== spec.source.about) failures.facts!.push("Texto sobre sem origem na entrada");
    if (section.type === "services" && section.items.some((item) => !spec.source.services.some((real) => JSON.stringify(real) === JSON.stringify(item)))) failures.facts!.push("Serviço não informado na entrada");
    if (section.type === "differentials" && section.items.some((item) => !spec.source.differentials.includes(item))) failures.facts!.push("Diferencial não informado na entrada");
    if (section.type === "proof" && section.quotes.some((item) => !spec.source.testimonials.some((real) => JSON.stringify(real) === JSON.stringify(item)))) failures.facts!.push("Depoimento sem origem na entrada");
  }
  if (spec.meta.businessName !== spec.source.name || spec.meta.city !== spec.source.city || ["phone", "whatsapp", "email", "address", "openingHours"].some((key) => spec.contact[key as keyof SiteSpec["contact"]] !== spec.source[key as keyof SiteSpec["source"]])) failures.facts!.push("Contato ou identidade diferente dos dados fornecidos");
  const size = (extension: string) => Object.entries(bundle.files).filter(([name]) => name.endsWith(extension)).map(([, body]) => body.length);
  const budgets = { html: Math.max(0, ...size(".html")), css: size(".css").reduce((a, b) => a + b, 0), js: size(".js").reduce((a, b) => a + b, 0), fonts: size(".woff2").reduce((a, b) => a + b, 0) };
  const css = bundle.files["assets/site.css"]?.toString() ?? "";
  if (!bundle.files["robots.txt"] || !bundle.files["assets/og.png"] || !bundle.files["favicon.svg"] || (spec.seo.canonical && !bundle.files["sitemap.xml"])) failures.seo!.push("Artefatos SEO ausentes");
  if (/@import|url\(\s*['"]?(?:https?:|\/\/|data:)/i.test(css)) failures.security!.push("CSS externo");
  return [
    ...Object.entries(failures).map(([id, errors]) => qualityCheck(id, !errors.length, errors.length ? errors.slice(0, 15).join("; ") : `${id}: checagens estáticas aprovadas`)),
    qualityCheck("contrast", contrastRatio(spec.brand.ink, spec.brand.paper) >= 4.5 && contrastRatio(spec.brand.ink, spec.brand.accent) >= 4.5 && contrastRatio(spec.brand.primary, spec.brand.onPrimary) >= 4.5, "Contraste AA ≥ 4,5:1 para texto, superfícies e ação principal"),
    qualityCheck("budget", budgets.html <= 60 * 1024 && budgets.css <= 40 * 1024 && budgets.js <= 5 * 1024 && budgets.fonts <= 120 * 1024, `Bytes: HTML máximo ${budgets.html}, CSS ${budgets.css}, JS ${budgets.js}, fontes ${budgets.fonts}`),
    qualityCheck("font-display", /font-display:\s*swap/.test(css) && !/@font-face\{(?![^}]*font-display)/.test(css), "Fontes locais com font-display: swap"),
  ];
}

