import { expect, it } from "vitest";
import { fixtureBusiness } from "../helpers/triage-business";
import { isProbable, orderProbablesFirst } from "../../lib/scoring/probable";
import { scoreLead } from "../../lib/scoring/score-lead";
import { orderTriage, triageSummary, filterTriage } from "../../lib/crm/triage";

const candidate = { ...fixtureBusiness, name: "Restaurante FICTÍCIO Aurora", phone: "+5521999991234" };
it("prioritizes unknown OSM presence without changing scores or creating a hot classification", () => {
  const score = scoreLead(candidate), item = { ...candidate, ...score };
  expect(isProbable(item)).toBe(true);
  expect(score).toMatchObject({ need: 10, tier: "Não analisado" });
  const other = { ...item, osmRef: "way/9", phone: null, opportunity: 100, distanceM: 0 };
  expect(orderProbablesFirst([other,item])[0]).toBe(item);
  expect(orderTriage([other,item],"distance")[0]).toBe(item);
  expect(filterTriage([other,item],"probable")).toEqual([item]);
  expect(triageSummary([other,item],{})).toMatchObject({ loaded: 2, probable: 1, hot: 0 });
});
it.each([
  { website: "https://example.test" }, { crmWebsite: "https://example.test" },
  { facebook: "facebook.com/exemplo" }, { instagram: "@exemplo" },
  { phone: "12345" }, { phone: "+12125551234" }, { category: "varejo" as const },
  { probablePublicBody: true }, { name: "Clínica da Família FICTÍCIA" },
  { name: "Restaurante" }, { name: "Bar e Restaurante 123" }, { name: "Não informado" },
  { possibleDuplicates: [{ osmRef: "way/1", distanceM: 2, reasons: ["indício"] }] },
  { presenceReview: { state: "not_identified" as const, origin: "manual" as const, reviewedAt: 123, url: null } },
  { websiteConfirmedAt: 123 },
])("excludes an ineligible candidate: %j", patch => expect(isProbable({ ...candidate,...patch })).toBe(false));
it("accepts valid WhatsApp and D=8; rejects arbitrary WhatsApp text and includes unverified records only", () => {
  expect(isProbable({ ...candidate,category:"fitness",phone:null,whatsapp:"(21) 99999-1234" })).toBe(true);
  expect(isProbable({ ...candidate,phone:null,whatsapp:"sim" })).toBe(false);
  expect(isProbable({ ...candidate,phone:null,whatsapp:"+14155552671" })).toBe(true);
  expect(isProbable({ ...candidate,presenceReview:{state:"unverified",origin:"manual",reviewedAt:123,url:null} })).toBe(true);
});

