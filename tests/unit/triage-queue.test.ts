import { expect, it } from "vitest";
import { triageSummary, orderTriage, filterTriage } from "../../lib/crm/triage";
import { scoreLead } from "../../lib/scoring/score-lead";
import { fixtureBusiness } from "../helpers/triage-business";
const item = (osmRef: string, extras = {}) => ({ ...fixtureBusiness, ...scoreLead({ category: "restaurante" }), osmRef, ...extras });
it("counts only loaded records, distinguishing presence review from technical qualification and saved CRM leads", () => {
 const items = [item("node/1"), item("way/2", { presenceReview: { state: "own_site", reviewedAt: 1, url: null, origin: "manual" } }), item("node/3", { tier: "Quente", presenceReview: { state: "not_identified", reviewedAt: 2, url: null, origin: "manual" } })] as Parameters<typeof triageSummary>[0];
 expect(triageSummary(items, { "way/2": { id: "saved", status: "novo" } })).toMatchObject({ loaded: 3, reviewed: 2, pending: 1, saved: 1, hot: 1, warm: 0, cold: 0, unanalyzed: 2 });
 expect(filterTriage(items, "pending").map(v => v.osmRef)).toEqual(["node/1"]);
 expect(filterTriage(items, "unanalyzed")).toHaveLength(2);
});
it("sorts potential, distance and information without mutating scores, evidence or duplicate flags", () => {
 const items = [item("node/1", { distanceM: 100, opportunity: 30 }), item("way/2", { distanceM: 5, opportunity: 5, phone: "21912345678", website: "https://example.test", possibleDuplicates: [{ osmRef: "node/1", distanceM: 1, reasons: ["indício"] }] })];
 const before = structuredClone(items);
 expect(orderTriage(items, "potential")[0]!.osmRef).toBe("node/1");
 expect(orderTriage(items, "distance")[0]!.osmRef).toBe("way/2");
 expect(orderTriage(items, "information")[0]!.osmRef).toBe("way/2"); expect(items).toEqual(before);
});

