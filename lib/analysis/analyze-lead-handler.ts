import { reviewsFromDatabase } from "@/lib/crm/osm-presence";
import type { PresenceReview } from "@/lib/scoring/presence-review";
import { z } from "zod";
import type { AppDatabase } from "@/lib/db";
import { getDatabase } from "@/lib/db";
import { ApiError, errorResponse } from "@/lib/security/api";
import { consumeRateLimit } from "@/lib/security/rate-limit";
import type { LeadScore } from "@/lib/scoring/score-lead";
import { scoreQualifiedLead as scoreLead } from "@/lib/scoring/qualified-lead";
import { analyzeWebsite } from "./website-analyzer";
import { websiteAnalysisSchema, type WebsiteAnalysis } from "./types";

const routeParamsSchema = z.object({ id: z.string().min(1).max(100).regex(/^[A-Za-z0-9_-]+$/) }).strict();
const leadRowSchema = z.object({
  id: z.string().max(100),
  osm_ref: z.string().nullable(),
  category: z.string().max(100),
  street: z.string().max(500).nullable(),
  house_number: z.string().max(500).nullable(),
  phone_e164: z.string().max(100).nullable(),
  whatsapp_e164: z.string().max(100).nullable(),
  email: z.string().max(500).nullable(),
  website_raw: z.string().max(2_048).nullable(),
  social_json: z.string().max(100_000),
  opening_hours: z.string().max(500).nullable(),
}).strict();

export type AnalyzeLeadRouteContext = { params: Promise<{ id: string }> };
export type StoredLead = {
  websiteConfirmed?: boolean;
  presenceReview?: PresenceReview | null;
  id: string;
  category: string;
  street: string | null;
  houseNumber: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  website: string | null;
  socials: Record<string, unknown>;
  openingHours: string | null;
};
export type AnalyzeLeadDependencies = {
  getDatabase?: () => Promise<AppDatabase>;
  findLead?: (id: string) => Promise<StoredLead | null>;
  saveAnalysis?: (id: string, analysis: WebsiteAnalysis, score: LeadScore, updatedAt: number) => Promise<void>;
  analyze?: typeof analyzeWebsite;
  rateLimit?: () => { allowed: boolean; retryAfterMs: number };
};

export function createAnalyzeLeadHandler(dependencies: AnalyzeLeadDependencies = {}) {
  const analyze = dependencies.analyze ?? analyzeWebsite;
  const rateLimit = dependencies.rateLimit ?? (() => consumeRateLimit("website-analysis", { limit: 10, windowMs: 60_000 }));

  return async (request: Request, context: AnalyzeLeadRouteContext): Promise<Response> => {
    try {
      const params = routeParamsSchema.safeParse(await context.params);
      if (!params.success) throw new ApiError(400, "invalid_lead_id", "O identificador do lead é inválido.");
      const limit = rateLimit();
      if (!limit.allowed) {
        return errorResponse(429, "rate_limited", "Aguarde " + Math.max(1, Math.ceil(limit.retryAfterMs / 1000)) + " segundos antes de analisar outro site.");
      }

      const findLead = dependencies.findLead ?? ((id: string) => findDatabaseLead(id, dependencies.getDatabase));
      let expectedWebsite: string | null = null, expectedReviewDate: number | null = null;
      const saveAnalysis = dependencies.saveAnalysis ?? ((id: string, analysis: WebsiteAnalysis, score: LeadScore, updatedAt: number) =>
        saveDatabaseAnalysis(id, analysis, score, updatedAt, dependencies.getDatabase, expectedWebsite, expectedReviewDate, request.signal));
      const lead = await findLead(params.data.id);
      if (!lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");

      expectedWebsite = lead.website; expectedReviewDate = lead.presenceReview?.reviewedAt ?? null;
      const analysis = websiteAnalysisSchema.parse(await analyze({ website: lead.website, socials: lead.socials }, { signal: request.signal }));
      if (request.signal.aborted) throw new ApiError(499, "analysis_cancelled", "Análise cancelada; diagnóstico anterior preservado.");
      const score = scoreLead({
        category: lead.category,
        website: lead.website,
        websiteConfirmed: lead.websiteConfirmed ?? false,
        presenceReview: lead.presenceReview ?? null,
        socials: lead.socials,
        phone: lead.phone,
        whatsapp: lead.whatsapp,
        email: lead.email,
        street: lead.street,
        houseNumber: lead.houseNumber,
        openingHours: lead.openingHours,
        analysis,
      });
      await saveAnalysis(lead.id, analysis, score, Date.now());
      return Response.json({ analysis, score }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error.status, error.code, error.message);
      return errorResponse(500, "internal_error", "Não foi possível concluir a análise.");
    }
  };
}

async function findDatabaseLead(id: string, databaseProvider: AnalyzeLeadDependencies["getDatabase"]): Promise<StoredLead | null> {
  const database = await (databaseProvider ?? getDatabase)();
  const row = database.native.prepare("SELECT id, osm_ref, category, street, house_number, phone_e164, whatsapp_e164, " +
    "email, website_raw, social_json, opening_hours FROM leads WHERE id = ?").get(id) as unknown;
  if (row === undefined) return null;
  const lead = leadRowSchema.parse(row);
  return {
    id: lead.id,
    presenceReview: reviewsFromDatabase([lead.osm_ref ?? `lead:${lead.id}`], database.native)[lead.osm_ref ?? `lead:${lead.id}`] ?? null,
    category: lead.category,
    street: lead.street,
    houseNumber: lead.house_number,
    phone: lead.phone_e164,
    whatsapp: lead.whatsapp_e164,
    email: lead.email,
    website: lead.website_raw,
    socials: parseSocials(lead.social_json),
    openingHours: lead.opening_hours,
  };
}

async function saveDatabaseAnalysis(
  id: string,
  analysis: WebsiteAnalysis,
  score: LeadScore,
  updatedAt: number,
  databaseProvider: AnalyzeLeadDependencies["getDatabase"],
  expectedWebsite: string | null, expectedReviewDate: number | null,
  signal: AbortSignal,
): Promise<void> {
  const database = await (databaseProvider ?? getDatabase)();
  if (signal.aborted) throw new ApiError(499, "analysis_cancelled", "Análise cancelada; diagnóstico anterior preservado.");
  const current = database.native.prepare("SELECT osm_ref,website_raw FROM leads WHERE id=?").get(id) as { osm_ref: string | null; website_raw: string | null } | undefined;
  if (!current) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
  const review = reviewsFromDatabase([current.osm_ref ?? `lead:${id}`], database.native)[current.osm_ref ?? `lead:${id}`];
  if (current.website_raw !== expectedWebsite || (review?.reviewedAt ?? null) !== expectedReviewDate) throw new ApiError(409, "analysis_stale", "A URL ou a verificação manual mudou durante a análise. O resultado antigo foi descartado; analise novamente.");
  const updated = database.native.prepare("UPDATE leads SET analysis_json = ?, need = ?, reach = ?, opportunity = ?, " +
    "tier = ?, reasons_json = ?, updated_at = ? WHERE id = ? AND website_raw IS ? AND COALESCE((SELECT reviewed_at FROM presence_reviews WHERE subject_ref=?),0)=?").run(
    JSON.stringify(analysis),
    score.need,
    score.reach,
    score.opportunity,
    score.tier,
    JSON.stringify(score.reasons),
    updatedAt,
    id, expectedWebsite, current.osm_ref ?? `lead:${id}`, expectedReviewDate ?? 0,
  );
  if (updated.changes === 0) throw new ApiError(409, "analysis_stale", "Os dados mudaram durante a análise. Tente novamente.");
}

function parseSocials(value: string): Record<string, unknown> {
  try {
    const parsed = z.record(z.string(), z.unknown()).safeParse(JSON.parse(value) as unknown);
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

