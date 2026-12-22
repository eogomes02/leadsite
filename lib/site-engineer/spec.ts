import { z } from "zod";
import { parsePhoneNumberFromString } from "libphonenumber-js";
import { normalizeSafeUrl } from "../security/safe-fetch";
import { archetypes, nicheNames } from "./archetypes";

const text = (max: number) => z.string().trim().max(max).refine((value) => !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value), "Use texto sem HTML.");
const optionalText = (max: number) => text(max).default("");
const publicUrl = z.union([z.literal(""), text(2000).refine((value) => { try { normalizeSafeUrl(value); return true; } catch { return false; } }, "Informe uma URL pública HTTP/HTTPS.")]);
const phone = optionalText(40).transform((value) => value ? parsePhoneNumberFromString(value, "BR")?.number ?? value : "").refine((value) => !value || Boolean(parsePhoneNumberFromString(value)?.isValid()), "Informe um telefone válido.");
const image = z.object({ path: z.string().regex(/^assets\/[a-f0-9-]+\.webp$/), width: z.number().int().min(1).max(1600), height: z.number().int().min(1).max(1600), alt: text(200).min(1) }).strict();
const service = z.object({ name: text(90).min(1), description: optionalText(300), price: optionalText(60) }).strict();
const faq = z.object({ question: text(160).min(1), answer: text(600).min(1) }).strict();
const contact = z.object({ phone, whatsapp: phone, email: z.union([z.literal(""), z.email().max(254)]).default(""), address: optionalText(300), openingHours: optionalText(300), latitude: z.number().min(-90).max(90).optional(), longitude: z.number().min(-180).max(180).optional(), socials: z.array(z.object({ label: text(40).min(1), url: publicUrl.refine(Boolean) }).strict()).max(8).default([]) });
export const siteInputSchema = contact.extend({ name: text(100).min(1), city: text(80).min(1), niche: z.enum(nicheNames), kind: z.enum(["landing", "website"]).default("landing"), style: z.enum(["modern", "elegant", "bold", "minimal"]).default("modern"), heroVariant: z.enum(["split", "poster"]).default("split"), primary: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), about: optionalText(1500), embedApiKey: z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9_-]{20,200}$/)]).default(""), fontAssets: z.array(z.object({ path: z.string().regex(/^fonts\/[a-f0-9-]+\.woff2$/), role: z.enum(["heading", "body"]), name: text(100) }).strict()).max(2).default([]), menuUrl: publicUrl.default(""), finalUrl: publicUrl.default(""), services: z.array(service).max(16).default([]), differentials: z.array(text(180).min(1)).max(8).default([]), testimonials: z.array(z.object({ author: text(100).min(1), quote: text(500).min(1) }).strict()).max(6).default([]), gallery: z.array(image).max(8).default([]), logo: image.optional(), faq: z.array(faq).max(8).default([]), hiddenSections: z.array(z.enum(["services", "differentials", "how_it_works", "gallery", "proof", "faq", "map", "about"])).max(8).default([]) }).strict().refine((value) => value.phone || value.whatsapp || value.email, "Informe ao menos um canal de contato.").refine((value) => (value.latitude === undefined) === (value.longitude === undefined), "Informe ambas as coordenadas.");
export type SiteInput = z.infer<typeof siteInputSchema>;
const sectionBase = { id: z.string().regex(/^[a-z][a-z0-9-]{0,39}$/), title: text(100).min(1) };
export const sectionSchema = z.discriminatedUnion("type", [
  z.object({ ...sectionBase, type: z.literal("hero"), subtitle: text(240), action: text(60) }).strict(),
  z.object({ ...sectionBase, type: z.literal("services"), items: z.array(service).min(1).max(16), confirmed: z.boolean() }).strict(),
  z.object({ ...sectionBase, type: z.literal("differentials"), items: z.array(text(180)).min(1).max(8) }).strict(),
  z.object({ ...sectionBase, type: z.literal("how_it_works"), steps: z.array(text(180)).length(3) }).strict(),
  z.object({ ...sectionBase, type: z.literal("gallery"), images: z.array(image).min(1).max(8) }).strict(),
  z.object({ ...sectionBase, type: z.literal("proof"), quotes: z.array(z.object({ author: text(100), quote: text(500) }).strict()).min(1).max(6) }).strict(),
  z.object({ ...sectionBase, type: z.literal("faq"), items: z.array(faq).min(1).max(8) }).strict(),
  z.object({ ...sectionBase, type: z.literal("about"), body: text(1500).min(1) }).strict(),
  z.object({ ...sectionBase, type: z.literal("map") }).strict(),
  z.object({ ...sectionBase, type: z.literal("cta"), action: text(60) }).strict(),
  z.object({ ...sectionBase, type: z.literal("footer") }).strict(),
]);
export const siteSpecSchema = z.object({
  meta: z.object({ title: text(60).min(1), description: text(160).min(1), language: z.literal("pt-BR"), businessName: text(100).min(1), city: text(80).min(1) }).strict(),
  brand: z.object({ niche: z.enum(nicheNames), archetype: z.enum(nicheNames), style: z.enum(["modern", "elegant", "bold", "minimal"]), heroVariant: z.enum(["split", "poster"]), titleScale: z.enum(["normal", "large"]).default("normal"), primary: z.string().regex(/^#[0-9a-fA-F]{6}$/), onPrimary: z.string().regex(/^#[0-9a-fA-F]{6}$/), ink: z.string().regex(/^#[0-9a-fA-F]{6}$/), paper: z.string().regex(/^#[0-9a-fA-F]{6}$/), accent: z.string().regex(/^#[0-9a-fA-F]{6}$/), headingFont: z.enum(["inter", "playfair", "space"]), bodyFont: z.enum(["inter", "playfair", "space"]), logo: image.optional() }).strict(),
  contact: contact.strict(), sections: z.array(sectionSchema).min(3).max(12), pages: z.array(z.object({ file: z.string().regex(/^(?:index|servicos|sobre|galeria|contato|faq)\.html$/), title: text(90).min(1), sections: z.array(z.string()).max(12) }).strict()).min(1).max(6),
  seo: z.object({ subtype: z.enum(["Restaurant", "BeautySalon", "MedicalClinic", "ExerciseGym", "LocalBusiness", "ProfessionalService"]), canonical: publicUrl, openGraph: z.literal(true) }).strict(),
  source: siteInputSchema,
}).strict().superRefine((spec, ctx) => {
  const ids = spec.sections.map((section) => section.id);
  if (new Set(ids).size !== ids.length || spec.sections.filter((section) => section.type === "hero").length !== 1 || spec.sections.filter((section) => section.type === "footer").length !== 1) ctx.addIssue({ code: "custom", message: "Seções precisam de IDs únicos, um hero e um rodapé." });
  if (new Set(spec.pages.map((page) => page.file)).size !== spec.pages.length || spec.pages[0]?.file !== "index.html" || spec.pages.some((page) => page.sections.some((id) => !ids.includes(id)))) ctx.addIssue({ code: "custom", message: "Páginas inválidas." });
});
export type SiteSpec = z.infer<typeof siteSpecSchema>;
export function readableHours(value: string) {
  const days: Record<string, string> = { Mo: "segunda", Tu: "terça", We: "quarta", Th: "quinta", Fr: "sexta", Sa: "sábado", Su: "domingo" };
  if (value === "24/7") return "Todos os dias, 24 horas";
  return value.replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su)\b/g, (day) => days[day]!).replace(/(segunda|terça|quarta|quinta|sexta|sábado|domingo)-(segunda|terça|quarta|quinta|sexta|sábado|domingo)/g, "$1 a $2").replace(/\boff\b/g, "fechado");
}
export function createSiteSpec(raw: unknown): SiteSpec {
  const input = siteInputSchema.parse(raw), design = archetypes[input.niche];
  const primary = input.primary ?? design.primary;
  const sections: SiteSpec["sections"] = [
    { id: "inicio", type: "hero", title: design.title, subtitle: design.subtitle, action: design.action },
    ...(input.services.length ? [{ id: "servicos", type: "services" as const, title: design.servicesTitle, items: input.services, confirmed: false }] : []),
    ...(input.differentials.length ? [{ id: "diferenciais", type: "differentials" as const, title: "O que você encontra aqui", items: input.differentials }] : []),
    { id: "como-funciona", type: "how_it_works", title: "Como funciona", steps: ["Entre em contato pelo canal de sua preferência.", "Conte o que procura e esclareça suas dúvidas.", "Combine os próximos passos diretamente com a equipe."] },
    ...(input.about ? [{ id: "sobre", type: "about" as const, title: "Sobre o negócio", body: input.about }] : []),
    ...(input.gallery.length ? [{ id: "galeria", type: "gallery" as const, title: "De perto", images: input.gallery }] : []),
    ...(input.testimonials.length ? [{ id: "depoimentos", type: "proof" as const, title: "Relatos de quem conhece", quotes: input.testimonials }] : []),
    { id: "duvidas", type: "faq", title: "Antes de entrar em contato", items: input.faq.length ? input.faq : [{ question: "Como saber mais?", answer: "Entre em contato para consultar as informações sobre o atendimento." }, { question: "Como combinar uma visita?", answer: "Consulte a equipe sobre disponibilidade antes de se deslocar." }] },
    ...(input.address || input.latitude !== undefined ? [{ id: "localizacao", type: "map" as const, title: "Onde encontrar" }] : []),
    { id: "contato", type: "cta", title: "Vamos conversar?", action: design.action }, { id: "rodape", type: "footer", title: input.name },
  ].filter((section) => !input.hiddenSections.includes(section.type as SiteInput["hiddenSections"][number])) as SiteSpec["sections"];
  const ids = (types: string[]) => sections.filter((section) => types.includes(section.type)).map((section) => section.id);
  const pages = input.kind === "landing" ? [{ file: "index.html", title: "Início", sections: sections.map((section) => section.id) }] : [
    { file: "index.html", title: "Início", sections: ids(["hero", "cta"]) }, { file: "servicos.html", title: "Serviços", sections: ids(["services", "cta"]) },
    { file: "sobre.html", title: "Sobre", sections: ids(["about", "differentials", "how_it_works", "proof"]) }, ...(ids(["gallery"]).length ? [{ file: "galeria.html", title: "Galeria", sections: ids(["gallery"]) }] : []),
    { file: "contato.html", title: "Contato", sections: ids(["map", "cta"]) }, { file: "faq.html", title: "Dúvidas", sections: ids(["faq"]) },
  ];
  return siteSpecSchema.parse({ meta: { title: `${input.name} · ${input.city}`.slice(0, 60), description: `${input.name} em ${input.city}. ${design.subtitle}`.slice(0, 160), language: "pt-BR", businessName: input.name, city: input.city }, brand: { niche: input.niche, archetype: input.niche, style: input.style, heroVariant: input.heroVariant, primary, onPrimary: contrastRatio(primary, "#ffffff") >= 4.5 ? "#ffffff" : "#111111", ink: design.ink, paper: design.paper, accent: design.accent, headingFont: design.heading, bodyFont: design.body, ...(input.logo ? { logo: input.logo } : {}) }, contact: { phone: input.phone, whatsapp: input.whatsapp, email: input.email, address: input.address, openingHours: input.openingHours, socials: input.socials, ...(input.latitude !== undefined ? { latitude: input.latitude, longitude: input.longitude } : {}) }, sections, pages, seo: { subtype: design.subtype, canonical: input.finalUrl ? `${normalizeSafeUrl(input.finalUrl).href.replace(/[?#].*$/, "").replace(/\/$/, "")}/` : "", openGraph: true }, source: input });
}
export function contrastRatio(a: string, b: string) {
  const luminance = (hex: string) => hex.slice(1).match(/../g)!.map((part) => parseInt(part, 16) / 255).map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i]!, 0);
  const first = luminance(a), second = luminance(b); return (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
}

