import { scoreQualifiedLead as scoreLead } from "./qualified-lead";
import type { PresenceReview } from "./presence-review";
import { websiteAnalysisSchema } from "@/lib/analysis/types";
export type ScoreRow = { category: string; website_raw: string | null; social_json: string; analysis_json: string | null; phone_e164: string | null; whatsapp_e164: string | null; email: string | null; street: string | null; house_number: string | null; opening_hours: string | null };
function json(value: string | null): unknown { try { return value ? JSON.parse(value) as unknown : null; } catch { return null; } }
export function scoreStoredLead(row: ScoreRow, presenceReview?: PresenceReview | null) {
  const parsed = websiteAnalysisSchema.safeParse(json(row.analysis_json)), socials = json(row.social_json);
  return scoreLead({ category: row.category, website: row.website_raw, presenceReview: presenceReview ?? null, socials: socials && typeof socials === "object" && !Array.isArray(socials) ? socials as Record<string, unknown> : {}, analysis: parsed.success ? parsed.data : null, phone: row.phone_e164, whatsapp: row.whatsapp_e164, email: row.email, street: row.street, houseNumber: row.house_number, openingHours: row.opening_hours });
}

