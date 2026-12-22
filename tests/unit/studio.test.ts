import { describe, expect, it } from "vitest";
import { createSiteSpec } from "../../lib/site-engineer/spec";
import { applySitePatch, interpretLocalCommand } from "../../lib/site-engineer/patches";
import { completeness } from "../../lib/site-engineer/completeness";
import { renderSite } from "../../lib/site-engineer/render";
import { generateSite } from "../../lib/site-engineer/pipeline";
import { preserveAssetEdits } from "../../lib/site-engineer/studio-actions";
const input = { name: "Aurora", city: "Rio", niche: "gastronomy", email: "contato@example.com" };
describe("conversational studio contracts", () => {
  it("keeps authored copy and order when adding an asset", () => {
    const previous = applySitePatch(createSiteSpec(input), { changes: [{ type: "text", target: "hero.title", value: "Título informado pelo usuário" }] });
    const ids = previous.sections.map((section) => section.id).reverse();
    const ordered = applySitePatch(previous, { changes: [{ type: "order", ids }] });
    const next = preserveAssetEdits(ordered, createSiteSpec(ordered.source));
    expect(next.sections.map((section) => section.id)).toEqual(ids);
    expect(next.sections.find((section) => section.type === "hero")?.title).toBe("Título informado pelo usuário");
  });
  it("applies local commands immutably and rejects arbitrary paths and invented services", () => {
    const spec = createSiteSpec(input), before = JSON.stringify(spec);
    const next = applySitePatch(spec, interpretLocalCommand("Deixar o título maior", spec));
    expect(next.brand.titleScale).toBe("large"); expect(JSON.stringify(spec)).toBe(before);
    expect(() => applySitePatch(spec, { changes: [{ type: "set", path: "__proto__.polluted", value: "true" }] })).toThrow();
    expect(() => applySitePatch(spec, interpretLocalCommand("mostrar serviços", spec))).toThrow(/dados reais/);
    expect(() => interpretLocalCommand("invente depoimentos", spec)).toThrow(/Pedidos livres/);
  });
  it("scores actual content, not fabricated completion", () => {
    const spec = createSiteSpec(input); expect(completeness(spec.source).percent).toBe(40);
    expect(completeness({ ...spec.source, about: "Texto informado pelo negócio" }).percent).toBe(50);
  });
  it("loads an optional map only on demand and keeps the normal site offline", async () => {
    const plain = await renderSite(createSiteSpec(input)); expect(plain.files["assets/map.js"]).toBeUndefined();
    const map = await generateSite({ ...input, address: "Rua do Teste, 25", embedApiKey: "FAKE_EMBED_PUBLIC_KEY_ONLY_12345" }, { forceStatic: true });
    expect(map.report.passed, JSON.stringify(map.report)).toBe(true);
    const html = map.bundle.files["index.html"]!.toString();
    expect(html).toContain("data-map-url"); expect(html).not.toContain("<iframe");
    expect(map.bundle.files["assets/map.js"]!.toString()).toContain("frame.loading='lazy'");
  });
});

