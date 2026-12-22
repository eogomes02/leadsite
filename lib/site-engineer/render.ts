import { readFile } from "node:fs/promises";
import { resolveWithin } from "../security/path-guard";
import sharp from "sharp";
import { siteSpecSchema, readableHours, type SiteSpec } from "./spec";
import { archetypes } from "./archetypes";
import { MAP_SCRIPT, embedUrl } from "./maps";
import { siteStyles } from "./styles";
import { displayPhone, capitalize, directions } from "./presentation";
import { siteCsp } from "./security";

export type SiteBundle = { files: Record<string, Buffer> };
export { SITE_CSP } from "./security";
export function esc(value: string | number) { return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!); }
export function channel(spec: SiteSpec) {
  const c = spec.contact;
  return c.whatsapp ? { href: `https://wa.me/${c.whatsapp.replace(/\D/g, "")}`, label: "Falar no WhatsApp" } : c.phone ? { href: `tel:${c.phone}`, label: "Ligar" } : { href: `mailto:${c.email}`, label: "Enviar e-mail" };
}
function action(spec: SiteSpec) { const target = spec.source.menuUrl && spec.brand.niche === "gastronomy" ? { href: spec.source.menuUrl, label: "Consultar o cardápio" } : channel(spec); return `<a class="action" href="${esc(target.href)}">${esc(target.label)}</a>`; }
function art(spec: SiteSpec) {
  const mark = esc(spec.meta.businessName.slice(0, 1).toLocaleUpperCase("pt-BR"));
  const shapes = { arch: '<path d="M45 380V195a155 155 0 0 1 310 0v185Z"/>', oval: '<ellipse cx="200" cy="210" rx="145" ry="185"/>', cross: '<path d="M145 35h110v115h110v110H255v115H145V260H35V150h110Z"/>', track: '<path d="M80 340 200 40l120 300M55 255h290M85 180h230M115 105h170"/>', gear: '<path d="m200 40 40 55 65-5 5 65 50 45-50 45-5 65-65-5-40 55-40-55-65 5-5-65-50-45 50-45 5-65 65 5Z"/>', columns: '<path d="M40 115h320M60 340h280M75 140v170m80-170v170m90-170v170m80-170v170M40 100l160-65 160 65"/>' };
  return `<svg class="art" viewBox="0 0 400 420" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-width="3"><circle cx="200" cy="210" r="165" stroke-dasharray="2 14"/><path d="M30 370Q200 250 370 370M30 50Q200 170 370 50" opacity=".4"/>${shapes[archetypes[spec.brand.archetype].form]}</g><text x="200" y="235" text-anchor="middle" fill="currentColor" font-size="90" font-family="Georgia,serif">${mark}</text></svg>`;
}
function imageMarkup(image: NonNullable<SiteSpec["brand"]["logo"]>, lazy = true) { return `<img src="${esc(image.path)}" width="${image.width}" height="${image.height}" alt="${esc(image.alt)}"${lazy ? ' loading="lazy"' : ""}>`; }
function renderSection(section: SiteSpec["sections"][number], spec: SiteSpec) {
  const heading = `<h2>${esc(section.title)}</h2>`;
  const open = `<section id="${esc(section.id)}"${["cta", "differentials"].includes(section.type) ? ' class="section-band"' : ""}><div class="wrap">`;
  switch (section.type) {
    case "hero": return `<section id="${esc(section.id)}" class="wrap hero hero-${spec.brand.heroVariant}"><div class="hero-copy"><p class="context">${esc(spec.meta.businessName)} · ${esc(spec.meta.city)}</p><h1>${esc(section.title)}</h1><p>${esc(section.subtitle)}</p>${action(spec)}</div>${art(spec)}</section>`;
    case "services": return `${open}${heading}<div class="items ${section.items.length <= 2 || section.items.every((item) => !item.description) ? "items-compact" : ""}">${section.items.map((item) => `<article class="item"><h3>${esc(capitalize(item.name))}</h3>${item.price ? `<p class="price">${esc(item.price)}</p>` : ""}${item.description ? `<p>${esc(item.description)}</p>` : ""}</article>`).join("")}</div></div></section>`;
    case "differentials": return `${open}${heading}<ul>${section.items.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></div></section>`;
    case "how_it_works": return `${open}${heading}<ol class="steps">${section.steps.map((step) => `<li>${esc(step)}</li>`).join("")}</ol></div></section>`;
    case "gallery": return `${open}${heading}<div class="gallery">${section.images.map((img) => imageMarkup(img)).join("")}</div></div></section>`;
    case "proof": return `${open}${heading}${section.quotes.map((quote) => `<blockquote><p>${esc(quote.quote)}</p><footer>${esc(quote.author)}</footer></blockquote>`).join("")}</div></section>`;
    case "faq": return `${open}${heading}${section.items.map((item) => `<details><summary>${esc(item.question)}</summary><p>${esc(item.answer)}</p></details>`).join("")}</div></section>`;
    case "about": return `${open}${heading}<p>${esc(section.body)}</p></div></section>`;
    case "map": return `${open}${heading}${spec.contact.address ? `<p>${esc(spec.contact.address)}</p>` : ""}<p>${esc(spec.meta.city)}</p><a href="${esc(directions(spec))}" target="_blank" rel="noopener noreferrer">Como chegar</a>${embedUrl(spec) ? `<div class="map-consent"><p>O mapa é um serviço do Google e só será carregado se você escolher. Ao abrir, dados da conexão são enviados ao Google.</p><button type="button" class="action" data-map-url="${esc(embedUrl(spec))}">Ver mapa</button></div>` : ""}</div></section>`;
    case "cta": return `${open}${heading}${action(spec)}</div></section>`;
    case "footer": return "";
  }
}
function footer(spec: SiteSpec, hasLocation: boolean) {
  const c = spec.contact;
  return `<footer id="rodape" class="site-footer"><div class="wrap"><div class="footer-grid"><div><p class="footer-name">${esc(spec.meta.businessName)}</p>${!hasLocation ? `${c.address ? `<p>${esc(c.address)}</p>` : ""}<p>${esc(spec.meta.city)}</p>` : ""}${c.openingHours ? `<p>${esc(readableHours(c.openingHours))}</p>` : ""}</div><div class="contact-links">${c.phone ? `<a href="tel:${esc(c.phone)}">${esc(displayPhone(c.phone)).replace(/ /g, "&nbsp;").replace(/-/g, "&#8209;")}</a>` : ""}${c.whatsapp ? `<a href="https://wa.me/${esc(c.whatsapp.replace(/\D/g, ""))}">WhatsApp: ${esc(displayPhone(c.whatsapp))}</a>` : ""}${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ""}${c.socials.map((social) => `<a href="${esc(social.url)}" target="_blank" rel="noopener noreferrer">${esc(social.label)}</a>`).join("")}</div></div><details class="privacy"><summary>Privacidade</summary><p>Este site não inclui formulários. Recursos externos, como o mapa opcional, dependem de sua escolha; ao ativá-los, aplicam-se as políticas do respectivo serviço. Ao abrir links externos, como WhatsApp e redes sociais, aplicam-se as políticas dos respectivos serviços. Informações enviadas por esses canais são recebidas diretamente pelo negócio.</p></details></div></footer>`;
}
export async function renderSite(raw: SiteSpec): Promise<SiteBundle> {
  const spec = siteSpecSchema.parse(raw), files: Record<string, Buffer> = {};
  const put = (path: string, value: string | Buffer) => { files[path] = typeof value === "string" ? Buffer.from(value) : value; };
  for (const font of new Set([...(spec.source.fontAssets.some((font) => font.role === "heading") ? [] : [spec.brand.headingFont]), ...(spec.source.fontAssets.some((font) => font.role === "body") ? [] : [spec.brand.bodyFont])])) {
    const fontFiles = { inter: "@fontsource/inter/files/inter-latin-400-normal.woff2", playfair: "@fontsource/playfair-display/files/playfair-display-latin-400-normal.woff2", space: "@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff2" };
    put(`fonts/${font}.woff2`, await readFile(await resolveWithin(process.cwd(), `node_modules/${fontFiles[font]}`)));
    const license = font === "inter" ? "inter" : font === "playfair" ? "playfair-display" : "space-grotesk";
    put(`fonts/${font}-LICENSE.txt`, await readFile(await resolveWithin(process.cwd(), `node_modules/@fontsource/${license}/LICENSE`)));
  }
  put("assets/site.css", siteStyles(spec));
  if (embedUrl(spec)) put("assets/map.js", MAP_SCRIPT);
  put("favicon.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${spec.brand.primary}"/><text x="32" y="45" text-anchor="middle" font-size="44" fill="${spec.brand.onPrimary}">${esc(spec.meta.businessName.slice(0, 1))}</text></svg>`);
  put("assets/og.png", await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="${spec.brand.paper}"/><rect x="80" y="100" width="12" height="400" fill="${spec.brand.primary}"/><text x="135" y="290" font-size="${spec.meta.businessName.length > 35 ? 27 : 48}" fill="${spec.brand.ink}">${esc(spec.meta.businessName)}</text><text x="135" y="370" font-size="30" fill="${spec.brand.ink}">${esc(spec.meta.city)}</text></svg>`)).png().toBuffer());
  for (const page of spec.pages) {
    const index = page.file === "index.html", canonical = spec.seo.canonical ? new URL(index ? "" : page.file, spec.seo.canonical).href : "";
    const sections = page.sections.map((id) => spec.sections.find((section) => section.id === id)!).filter((section) => section.type !== "footer");
    const nav = spec.pages.length === 1 ? spec.sections.filter((section) => ["services", "faq", "map", "cta"].includes(section.type)).map((section) => `<a href="#${esc(section.id)}">${esc(section.title)}</a>`).join("") : spec.pages.map((other) => `<a href="${esc(other.file)}"${other.file === page.file ? ' aria-current="page"' : ""}>${esc(other.title)}</a>`).join("");
    const ld = { "@context": "https://schema.org", "@type": spec.seo.subtype, name: spec.meta.businessName, ...(spec.contact.address ? { address: { "@type": "PostalAddress", streetAddress: spec.contact.address, addressLocality: spec.meta.city } } : {}), ...(spec.contact.phone || spec.contact.whatsapp ? { telephone: spec.contact.phone || spec.contact.whatsapp } : {}), ...(spec.contact.email ? { email: spec.contact.email } : {}), ...(canonical ? { url: spec.seo.canonical } : {}) };
    put(page.file, `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(siteCsp(Boolean(embedUrl(spec))).replace(/; frame-ancestors .*$/, ""))}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(spec.meta.title)}</title><meta name="description" content="${esc(spec.meta.description)}"><meta property="og:type" content="website"><meta property="og:title" content="${esc(spec.meta.title)}"><meta property="og:description" content="${esc(spec.meta.description)}"><meta property="og:locale" content="pt_BR">${canonical ? `<link rel="canonical" href="${esc(canonical)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:image" content="${esc(new URL("assets/og.png", spec.seo.canonical).href)}">` : ""}<link rel="icon" href="favicon.svg" type="image/svg+xml"><link rel="preload" href="${esc(spec.source.fontAssets.find((font) => font.role === "heading")?.path ?? `fonts/${spec.brand.headingFont}.woff2`)}" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="assets/site.css"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>${embedUrl(spec) ? '<script src="assets/map.js" defer></script>' : ""}</head><body${spec.contact.whatsapp ? ' class="with-contact"' : ""}><div class="site-scroll"><a class="skip" href="#conteudo">Pular para o conteúdo</a><header class="site-header"><div class="wrap header-inner"><a class="brand" href="index.html">${spec.brand.logo ? imageMarkup(spec.brand.logo, false) : esc(spec.meta.businessName)}</a><nav aria-label="Navegação principal">${nav}</nav></div></header><main id="conteudo">${!index ? `<div class="wrap page-title"><h1>${esc(page.title)}</h1></div>` : ""}${sections.map((section) => renderSection(section, spec)).join("")}${!index && !sections.some((section) => !["cta", "footer"].includes(section.type)) ? `<div class="wrap empty-copy"><p>${esc(page.title === "Serviços" ? "Consulte a equipe sobre os serviços disponíveis e as condições de atendimento." : "Entre em contato para saber mais.")}</p></div>` : ""}</main>${footer(spec, sections.some((section) => section.type === "map"))}</div>${spec.contact.whatsapp ? `<div class="contact-dock"><a class="action floating-contact" href="${esc(channel(spec).href)}">Falar no WhatsApp</a></div>` : ""}</body></html>`);
  }
  if (spec.seo.canonical) put("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${spec.pages.map((page) => `<url><loc>${esc(new URL(page.file === "index.html" ? "" : page.file, spec.seo.canonical).href)}</loc></url>`).join("")}</urlset>`);
  put("robots.txt", `User-agent: *\nAllow: /\n${spec.seo.canonical ? `Sitemap: ${new URL("sitemap.xml", spec.seo.canonical).href}\n` : ""}`);
  put("LEIA-ME.txt", `Site estático gerado localmente, sem IA.\n${!spec.seo.canonical ? "Preencha o campo URL final do site antes de publicar para incluir canonical, URLs Open Graph e sitemap.\n" : ""}Confirme os serviços e demais informações com o negócio antes de exportar/publicar.\nNenhum formulário, cookie, rastreador ou fonte externa foi adicionado.\nAs licenças das fontes acompanham a pasta fonts.\n`);
  return { files };
}

