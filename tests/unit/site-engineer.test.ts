import { describe, expect, it } from "vitest";
import { createSiteSpec, siteInputSchema, siteSpecSchema } from "../../lib/site-engineer/spec";
import { archetypes } from "../../lib/site-engineer/archetypes";
import { renderSite } from "../../lib/site-engineer/render";
import { checkStaticQuality } from "../../lib/site-engineer/quality-static";

export const business = { name: "Casa Aurora", city: "Rio de Janeiro", niche: "gastronomy", email: "contato@example.com", address: "Rua das Flores, 25", services: [{ name: "Almoço", description: "Consulte o cardápio do dia." }], differentials: ["Atendimento por reserva"], finalUrl: "https://example.com" };

describe("SiteSpec and deterministic renderer", () => {
  it("requires a real contact channel and rejects raw HTML, unsafe URLs and extra fields", () => {
    expect(() => siteInputSchema.parse({ name: "Casa", city: "Rio", niche: "health" })).toThrow();
    expect(() => createSiteSpec({ ...business, name: '<img src=x onerror=alert(1)>' })).toThrow();
    expect(() => createSiteSpec({ ...business, finalUrl: "javascript:alert(1)" })).toThrow();
    expect(() => siteSpecSchema.parse({ ...createSiteSpec(business), html: "unsafe" })).toThrow();
  });
  it("omits unsupported services, testimonials, photos, map coordinates and canonical", async () => {
    const spec = createSiteSpec({ name: "Casa", city: "Rio", niche: "health", email: "contato@example.com" });
    expect(spec.sections.some((section) => ["services", "proof", "gallery"].includes(section.type))).toBe(false);
    const bundle = await renderSite(spec);
    const html = bundle.files["index.html"]!.toString();
    expect(html).not.toContain('rel="canonical"'); expect(html).not.toContain('property="og:url"');
    expect(bundle.files["sitemap.xml"]).toBeUndefined();
    expect(bundle.files["LEIA-ME.txt"]!.toString()).toContain("URL final");
    expect(html).not.toMatch(/wa\.me|<iframe|Adicione sua foto|depoimento/i);
    expect(html).toContain("mailto:contato@example.com");
  });
  it("provides six compositions, two heroes each, local fonts and valid bundles", async () => {
    expect(Object.keys(archetypes)).toHaveLength(6);
    const styles = new Set<string>();
    for (const niche of Object.keys(archetypes)) {
      for (const heroVariant of ["split", "poster"]) {
        const spec = createSiteSpec({ ...business, niche, heroVariant });
        const bundle = await renderSite(spec);
        const report = await checkStaticQuality(spec, bundle);
        expect(report.filter((check) => check.status === "failed"), JSON.stringify(report)).toEqual([]);
        expect(bundle.files["index.html"]!.toString()).toContain(`hero-${heroVariant}`);
        expect(bundle.files["sitemap.xml"]!.toString()).toContain("https://example.com/");
        styles.add(bundle.files["assets/site.css"]!.toString());
      }
    }
    expect(styles.size).toBeGreaterThanOrEqual(6);
  });
  it("renders four to six pages with complete navigation and contact fallbacks", async () => {
    const spec = createSiteSpec({ ...business, kind: "website", phone: "+552121234567", email: "", whatsapp: "" });
    const bundle = await renderSite(spec);
    expect(Object.keys(bundle.files).filter((path) => path.endsWith(".html"))).toHaveLength(5);
    expect(bundle.files["contato.html"]!.toString()).toContain("tel:+552121234567");
    const report = await checkStaticQuality(spec, bundle);
    expect(report.filter((check) => check.status === "failed"), JSON.stringify(report)).toEqual([]);
  });
  it("formats continuous opening hours without treating Todos as a TODO placeholder", async () => {
    const spec = createSiteSpec({ ...business, openingHours: "24/7" });
    const bundle = await renderSite(spec);
    expect(bundle.files["index.html"]!.toString()).toContain("Todos os dias, 24 horas");
    expect((await checkStaticQuality(spec, bundle)).find((check) => check.id === "facts")?.status).toBe("passed");
  });
  it("fails unsupported claims, broken anchors, event handlers, external scripts and contrast", async () => {
    const spec = createSiteSpec(business);
    const bundle = await renderSite(spec);
    bundle.files["index.html"] = Buffer.from(bundle.files["index.html"]!.toString().replace("</main>", '<p>Melhor atendimento garantido em 99 minutos</p><a href="#missing" onclick="alert(1)">Abrir</a><script src="https://example.com/track.js"></script></main>'));
    spec.brand.primary = "#ffffff"; spec.brand.onPrimary = "#ffffff";
    const report = await checkStaticQuality(spec, bundle);
    for (const id of ["facts", "links", "security", "contrast"]) expect(report.find((check) => check.id === id)?.status).toBe("failed");
  });
});

