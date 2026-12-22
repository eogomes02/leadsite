// L3/v2: original numeric weights/vectors retain explicit dated manual evidence; unknown-source cases are in qualification.test.ts.
import { describe, expect, it } from "vitest";
import { demandForCategory, scoreLead } from "../../lib/scoring/score-lead";
import type { WebsiteAnalysis } from "../../lib/analysis/types";

const healthySite: WebsiteAnalysis = {
  analyzedAt: 0,
  websiteType: "site",
  status: "reachable",
  signals: { https: true, viewport: true, slow: false, outdated: false, weakMeta: false, noContactCta: false },
  message: "Site acessível.",
};

describe("lead scoring contract", () => {
  it("matches vector 1: restaurant without a site", () => {
    const score = scoreLead({ category: "restaurante", presenceReview: { state: "not_identified", reviewedAt: 123, url: null, origin: "manual" }, phone: "+55 11 91234-5678", openingHours: "Mo-Sa 09:00-18:00", street: "Rua Central", houseNumber: "10" });
    expect(score).toMatchObject({ need: 90, reach: 90, opportunity: 85, tier: "Quente" });
    expect(score.reasons).toContain("Nenhum site identificado na verificação");
  });

  it("matches vector 2: fitness business with Instagram and fixed line", () => {
    const score = scoreLead({ category: "fitness", presenceReview: { state: "social_only", reviewedAt: 123, url: null, origin: "manual" }, website: "https://www.instagram.com/academia/", phone: "+55 11 3333-1212", street: "Rua Central" });
    expect(score).toMatchObject({ need: 76, reach: 40, opportunity: 53, tier: "Quente" });
    expect(score.reasons).toContain("Na verificação: apenas redes sociais");
  });

  it("matches vector 3: reachable automotive site with known weaknesses", () => {
    const score = scoreLead({
      category: "automotivo", website: "https://oficina.example",
      phone: "+55 11 91234-5678", email: "contato@example.test",
      analysis: { ...healthySite, signals: { https: true, viewport: false, slow: true, outdated: true, weakMeta: false, noContactCta: true } },
    });
    expect(score).toMatchObject({ need: 36, reach: 80, opportunity: 32, tier: "Morno" });
    expect(score.reasons).toEqual(expect.arrayContaining(["Não funciona bem no celular", "Site lento", "Site desatualizado"]));
  });

  it("matches vector 4: business with a broken site, fixed line, and hours", () => {
    const score = scoreLead({
      category: "alimentos", website: "https://padaria.example",
      phone: "+55 11 3333-1212", openingHours: "Mo-Sa 08:00-18:00",
      analysis: { ...healthySite, status: "broken", signals: null, message: "Site fora do ar." },
    });
    expect(score).toMatchObject({ need: 77, reach: 50, opportunity: 57, tier: "Quente" });
    expect(score.reasons).toContain("Site fora do ar");
  });

  it("matches vector 5: healthy clinic site", () => {
    const score = scoreLead({ category: "saude", website: "https://clinica.example", analysis: healthySite });
    expect(score).toMatchObject({ need: 10, reach: 0, opportunity: 5, tier: "Frio" });
  });

  it("matches vector 6: clothing store without site or contact signals", () => {
    const score = scoreLead({ category: "varejo", presenceReview: { state: "not_identified", reviewedAt: 123, url: null, origin: "manual" } });
    expect(score).toMatchObject({ need: 86, reach: 0, opportunity: 43, tier: "Quente" });
  });

  it("keeps unanalysed and inconclusive sites estimated at category demand", () => {
    const unanalysed = scoreLead({ category: "fitness", website: "https://site.example" });
    const inconclusive = scoreLead({
      category: "fitness", website: "https://site.example",
      analysis: { ...healthySite, status: "inconclusive", signals: null, message: "Não foi possível verificar; confira manualmente." },
    });
    expect(unanalysed).toMatchObject({ need: 8, tier: "Não analisado", estimated: true });
    expect(inconclusive).toMatchObject({ need: 8, tier: "Verificar", estimated: true });
  });

  it("uses D=4 for unknown categories, validates Brazilian phones, and caps reach at 100", () => {
    expect(scoreLead({ category: "unknown", presenceReview: { state: "not_identified", reviewedAt: 123, url: null, origin: "manual" } }).need).toBe(84);
    expect(scoreLead({ category: "restaurante", phone: "1234", whatsapp: "(11) 91234-5678", openingHours: "24h", street: "Rua", houseNumber: "1", email: "a@b.test" }).reach).toBe(100);
    expect(scoreLead({ category: "outros", phone: "1234" }).reach).toBe(0);
  });

  it("keeps provisional demand for malformed analysis states and reports remaining weak signals", () => {
    const invalidState = scoreLead({
      category: "pet", website: "https://pet.example",
      analysis: { ...healthySite, status: "social", signals: null, message: "Presença social." },
    });
    const reachableWithoutSignals = scoreLead({
      category: "pet", website: "https://pet.example",
      analysis: { ...healthySite, signals: null },
    });
    const weakSite = scoreLead({
      category: "unknown", website: "http://old.example",
      analysis: { ...healthySite, signals: { https: false, viewport: true, slow: false, outdated: false, weakMeta: true, noContactCta: false } },
      email: "invalid-email",
    });
    expect(invalidState).toMatchObject({ need: 8, tier: "Verificar", estimated: true });
    expect(reachableWithoutSignals).toMatchObject({ need: 8, tier: "Verificar", estimated: true });
    expect(weakSite).toMatchObject({ need: 16, reach: 0, tier: "Frio" });
    expect(weakSite.reasons).toEqual(expect.arrayContaining(["Site sem HTTPS", "Metadados fracos"]));
  });

  it("exposes the demand lookup for the closed OSM category table", () => {
    expect(demandForCategory("restaurante")).toBe(10);
    expect(demandForCategory("unknown")).toBe(4);
  });
});

