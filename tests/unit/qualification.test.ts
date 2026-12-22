import { expect, it } from "vitest";
import { scoreLead } from "../../lib/scoring/score-lead";
it("does not promote an empty website or a reported social profile without verification", () => {
  for (const input of [{ category: "restaurante" }, { category: "restaurante", website: "https://instagram.com/fixture" }]) {
    const score = scoreLead(input);
    expect(score).toMatchObject({ need: 10, tier: "Não analisado", estimated: true });
    expect(score.reasons).not.toContain("Sem site");
  }
});

it("keeps manual observations dated, estimated and distinct from proven absence", () => {
  const reviewedAt = 1793818800000;
  const none = scoreLead({ category: "restaurante", presenceReview: { state: "not_identified", reviewedAt, origin: "manual", url: null } });
  expect(none).toMatchObject({ need: 90, tier: "Quente", estimated: true });
  expect(none.reasons).toContain("Verificação pontual não comprova inexistência de site");
  expect(none.evidence!.confirmed.join()).toContain("Observação manual");
  const social = scoreLead({ category: "restaurante", presenceReview: { state: "social_only", reviewedAt, origin: "manual", url: null } });
  expect(social).toMatchObject({ need: 78, tier: "Quente", estimated: true });
  const own = scoreLead({ category: "restaurante", presenceReview: { state: "own_site", reviewedAt, origin: "manual", url: "https://example.test" } });
  expect(own).toMatchObject({ need: 10, tier: "Não analisado", estimated: true });
  const undone = scoreLead({ category: "restaurante", presenceReview: { state: "unverified", reviewedAt, origin: "manual", url: null } });
  expect(undone).toMatchObject({ need: 10, tier: "Não analisado" }); expect(undone.evidence!.confirmed).toEqual([]);
});
it("separates source reports, missing data, observations and pending checks", () => {
  const score = scoreLead({ category: "restaurante", phone: "(21) 91234-5678", website: "https://example.test" });
  expect(score.evidence!.reported.join()).toContain("Website informado na fonte");
  expect(score.evidence!.missing.join()).toContain("E-mail não informado");
  expect(score.evidence!.pending.join()).toContain("Conferir presença"); expect(score.evidence!.confirmed).toEqual([]);
});
it("does not erase a supplied website or overrule conflicting evidence with a negative search", () => {
  const score = scoreLead({ category: "restaurante", website: "https://example.test", presenceReview: { state: "not_identified", reviewedAt: 123, url: null, origin: "manual" } });
  expect(score).toMatchObject({ need: 10, tier: "Verificar", estimated: true }); expect(score.evidence!.pending.join()).toContain("conflito");
});

it("does not promote an observation missing a valid date", () => {
  const score = scoreLead({ category: "restaurante", presenceReview: { state: "not_identified", reviewedAt: 0, origin: "manual", url: null } });
  expect(score).toMatchObject({ need: 10, tier: "Não analisado" }); expect(score.evidence!.confirmed).toEqual([]);
});

