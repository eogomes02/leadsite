import { scoreLead, type ScoreLeadInput } from "./score-lead";
import { presenceReviewSchema } from "./presence-review";

// Also protect old/restored persisted labels when filtering the CRM or counting the dashboard.
export const qualifiedTierSql = "CASE WHEN tier='Quente' AND NOT EXISTS (SELECT 1 FROM presence_reviews r WHERE r.subject_ref=COALESCE(leads.osm_ref,'lead:'||leads.id) AND r.state IN ('own_site','social_only','not_identified')) THEN 'Verificar' ELSE tier END";

// The six technical vectors stay unchanged; commercial Hot additionally requires human evidence.
export function scoreQualifiedLead(input: ScoreLeadInput) {
  const score = scoreLead(input), review = presenceReviewSchema.safeParse(input.presenceReview);
  const human = input.websiteConfirmed || (review.success && ["own_site","social_only","not_identified"].includes(review.data.state));
  if (score.tier !== "Quente" || human) return score;
  return { ...score, tier: "Verificar" as const, reasons: [...score.reasons,"Classificação Quente depende de verificação humana"] };
}

