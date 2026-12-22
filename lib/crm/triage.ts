import { demandForCategory } from "../scoring/score-lead";
import type { RawBusiness } from "../providers/contracts";
import type { LeadScore } from "../scoring/score-lead";
import { isProbable } from "../scoring/probable";
type ScoredBusiness = RawBusiness & LeadScore;
export type TriageFilter = "probable" | "pending" | "unanalyzed" | "reviewed" | "conflict" | "all";
export type TriageSort = "contact" | "potential" | "distance" | "information";
export function isPresenceReviewed(item: ScoredBusiness) { return item.presenceReview ? item.presenceReview.state !== "unverified" : Boolean(item.websiteConfirmedAt); }
export function informationCount(item: ScoredBusiness) {
  return [item.phone || item.whatsapp, item.email, item.website, item.facebook || item.instagram, item.street && item.houseNumber, item.openingHours].filter(Boolean).length;
}
export function filterTriage(items: ScoredBusiness[], filter: TriageFilter) {
  return items.filter(item => filter === "probable" ? isProbable(item) : filter === "pending" ? !isPresenceReviewed(item) : filter === "reviewed" ? isPresenceReviewed(item) : filter === "unanalyzed" ? item.tier === "Não analisado" : filter === "conflict" ? item.tier === "Verificar" : true);
}
export function orderTriage(items: ScoredBusiness[], sort: TriageSort) {
  return [...items].sort((a,b) => Number(isProbable(b))-Number(isProbable(a)) || (sort === "contact" ? b.reach-a.reach || demandForCategory(b.category)-demandForCategory(a.category) : sort === "potential" ? b.opportunity-a.opportunity : sort === "information" ? informationCount(b)-informationCount(a) : a.distanceM-b.distanceM) || a.distanceM-b.distanceM || a.osmRef.localeCompare(b.osmRef));
}
export function triageSummary(items: ScoredBusiness[], saved: Record<string, { id: string; status: string }>) {
  const reviewed = items.filter(isPresenceReviewed).length;
  return { probable: items.filter(isProbable).length, loaded: items.length, reviewed, pending: items.length-reviewed, saved: items.filter(v => Boolean(saved[v.osmRef])).length, hot: items.filter(v => v.tier === "Quente").length, warm: items.filter(v => v.tier === "Morno").length, cold: items.filter(v => v.tier === "Frio").length, unanalyzed: items.filter(v => v.tier === "Não analisado").length, conflict: items.filter(v => v.tier === "Verificar").length };
}

