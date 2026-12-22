import { z } from "zod";
import { createSiteSpec, siteSpecSchema, type SiteSpec } from "./spec";
const plain = z.string().trim().min(1).max(240).refine((value) => !/[<>]/.test(value));
export const patchSchema = z.object({ changes: z.array(z.discriminatedUnion("type", [
  z.object({ type: z.literal("color"), value: z.string().regex(/^#[0-9a-fA-F]{6}$/) }).strict(),
  z.object({ type: z.literal("style"), value: z.enum(["modern", "elegant", "bold", "minimal"]) }).strict(),
  z.object({ type: z.literal("title-size"), value: z.enum(["normal", "large"]) }).strict(),
  z.object({ type: z.literal("text"), target: z.enum(["hero.title", "hero.subtitle"]), value: plain }).strict(),
  z.object({ type: z.literal("visibility"), section: z.enum(["services", "differentials", "how_it_works", "gallery", "proof", "faq", "map", "about"]), visible: z.boolean() }).strict(),
  z.object({ type: z.literal("order"), ids: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)).min(3).max(12) }).strict(),
  z.object({ type: z.literal("regenerate"), section: z.enum(["all", "hero", "services", "faq", "cta"]) }).strict(),
])).min(1).max(12) }).strict();
export type SitePatch = z.infer<typeof patchSchema>;
export function applySitePatch(raw: SiteSpec, rawPatch: unknown) {
  let spec = siteSpecSchema.parse(structuredClone(raw));
  for (const change of patchSchema.parse(rawPatch).changes) {
    if (change.type === "color") { spec.brand.primary = change.value; spec.source.primary = change.value; }
    else if (change.type === "style") { spec.brand.style = change.value; spec.source.style = change.value; }
    else if (change.type === "title-size") spec.brand.titleScale = change.value;
    else if (change.type === "text") { const hero = spec.sections.find((section) => section.type === "hero")!; if (hero.type === "hero") { if (change.target === "hero.title") hero.title = change.value; else hero.subtitle = change.value; } }
    else if (change.type === "visibility") {
      const input = { ...spec.source, hiddenSections: change.visible ? spec.source.hiddenSections.filter((type) => type !== change.section) : [...new Set([...spec.source.hiddenSections, change.section])] };
      const next = createSiteSpec(input);
      if (change.visible && !next.sections.some((section) => section.type === change.section)) throw new Error("Adicione os dados reais dessa seção em Dados do negócio antes de exibi-la.");
      spec = { ...next, brand: spec.brand, sections: next.sections.map((section) => spec.sections.find((old) => old.type === section.type) ?? section) };
    } else if (change.type === "regenerate") {
      const next = createSiteSpec(spec.source);
      spec = change.section === "all" ? { ...next, brand: spec.brand } : { ...spec, sections: spec.sections.map((section) => section.type === change.section ? next.sections.find((item) => item.type === section.type) ?? section : section) };
    } else {
      if (change.ids.length !== spec.sections.length || new Set(change.ids).size !== spec.sections.length || change.ids.some((id) => !spec.sections.some((section) => section.id === id))) throw new Error("A ordem deve conter cada seção uma vez.");
      spec.sections.sort((a, b) => change.ids.indexOf(a.id) - change.ids.indexOf(b.id));
      spec.pages.forEach((page) => page.sections.sort((a, b) => change.ids.indexOf(a) - change.ids.indexOf(b)));
    }
  }
  return siteSpecSchema.parse(spec);
}
export function interpretLocalCommand(prompt: string, spec: SiteSpec): SitePatch {
  const command = prompt.trim().toLocaleLowerCase("pt-BR");
  if (/^(gerar|criar|regenerar)( tudo| site| o site)?[.!]?$/.test(command)) return { changes: [{ type: "regenerate", section: "all" }] };
  if (/deixar o título maior|aumentar.*título/.test(command)) return { changes: [{ type: "title-size", value: "large" }] };
  if (/trocar a paleta/.test(command)) return { changes: [{ type: "color", value: spec.brand.primary === "#205a54" ? "#733824" : "#205a54" }] };
  const color = /^cor\s*:?\s*(#[0-9a-f]{6})[.!]?$/.exec(command); if (color) return { changes: [{ type: "color", value: color[1]! }] };
  const styles: Record<string, SiteSpec["brand"]["style"]> = { elegante: "elegant", moderno: "modern", ousado: "bold", minimalista: "minimal" };
  for (const [word, value] of Object.entries(styles)) if (command === `mais ${word}` || command === `estilo ${word}`) return { changes: [{ type: "style", value }] };
  const text = /^(?:editar\s+)?(título|titulo|subtítulo|subtitulo)\s*:\s*(.+)$/is.exec(prompt.trim());
  if (text) return patchSchema.parse({ changes: [{ type: "text", target: /^sub/i.test(text[1]!) ? "hero.subtitle" : "hero.title", value: text[2] }] });
  const names: Record<string, string> = { serviços: "services", servicos: "services", faq: "faq", diferenciais: "differentials", galeria: "gallery", depoimentos: "proof", localização: "map", mapa: "map", sobre: "about", "como funciona": "how_it_works" };
  const visibility = /^(mostrar|exibir|adicionar|ocultar|esconder)\s+(.+?)[.!]?$/.exec(command);
  if (visibility && names[visibility[2]!]) return patchSchema.parse({ changes: [{ type: "visibility", section: names[visibility[2]!], visible: !/ocultar|esconder/.test(visibility[1]!) }] });
  const regenerate = /^regenerar (?:seção )?(hero|serviços|servicos|faq|cta)$/.exec(command);
  if (regenerate) return patchSchema.parse({ changes: [{ type: "regenerate", section: names[regenerate[1]!] ?? regenerate[1] }] });
  throw new Error("Sem IA: use os chips, cor: #205a54, título: seu texto, subtítulo: seu texto, mostrar/ocultar seção ou estilo elegante. Pedidos livres exigem um provedor de IA configurado.");
}

