import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getDatabase, type AppDatabase } from "../db";
import { ApiError, errorResponse, parseJsonBody } from "../security/api";
import { normalizeSafeUrl } from "../security/safe-fetch";
import { businessSchema } from "./leads-handler";
import { reviewsFromDatabase, scoreBusiness, knownWebsitesFromHistory } from "./osm-presence";
import { scoreStoredLead, type ScoreRow } from "../scoring/stored-lead";
import { presenceStateSchema, presenceReviewSchema, type PresenceReview } from "../scoring/presence-review";
import { classifyWebsiteSource } from "../analysis/website-classification";
const reviewFields = { state: presenceStateSchema, url: z.string().trim().max(2048).nullable().optional() };
const bodySchema = z.union([
  z.object({business:businessSchema,undo:z.literal(true),expectedReviewedAt:z.number().int().positive()}).strict(),
  z.object({ business: businessSchema, ...reviewFields }).strict(),
  z.object({ leadId: z.string().min(1).max(100).regex(/^[\w-]+$/), ...reviewFields }).strict(),
  z.object({ business: businessSchema, confirmed: z.boolean() }).strict(),
]);
type LeadRow = ScoreRow & { id: string; osm_ref: string | null };
export function createPresenceHandler(database: () => Promise<AppDatabase> = getDatabase) {
  return async (request: Request) => {
    try {
      let input = await parseJsonBody(request, bodySchema); const db = await database();
      if ("undo" in input) {
        const current = reviewsFromDatabase([input.business.osmRef],db.native)[input.business.osmRef];
        if (!current || current.reviewedAt !== input.expectedReviewedAt) throw new ApiError(409,"review_changed","A verificação mudou. Reconsulte antes de desfazer.");
        const last = db.native.prepare("SELECT previous_json FROM presence_review_events WHERE subject_ref=? ORDER BY id DESC LIMIT 1").get(input.business.osmRef) as {previous_json:string|null}|undefined;
        const previous = last?.previous_json ? presenceReviewSchema.parse(JSON.parse(last.previous_json)) : null;
        input = {business:input.business,state:previous?.state ?? "unverified",url:previous?.url ?? null};
      }
      let lead = ("leadId" in input ? db.native.prepare("SELECT * FROM leads WHERE id=?").get(input.leadId) : db.native.prepare("SELECT * FROM leads WHERE osm_ref=?").get(input.business.osmRef)) as LeadRow | undefined;
      if ("leadId" in input && !lead) throw new ApiError(404, "lead_not_found", "Lead não encontrado.");
      const key = "business" in input ? input.business.osmRef : lead!.osm_ref ?? `lead:${lead!.id}`;
      const state = "confirmed" in input ? input.confirmed ? "own_site" : "unverified" : input.state;
      const rawUrl = "url" in input ? input.url : null;
      let url: string | null = null;
      if (rawUrl) {
        if (state !== "own_site") throw new ApiError(400, "invalid_presence_url", "Informe URL apenas ao registrar site próprio.");
        try { url = normalizeSafeUrl(rawUrl).href; } catch { throw new ApiError(400, "invalid_presence_url", "Informe uma URL pública HTTP ou HTTPS válida."); }
        if (classifyWebsiteSource(url) !== "site") throw new ApiError(400, "invalid_presence_url", "Para redes sociais, selecione a opção correspondente.");
      }
      const before = reviewsFromDatabase([key], db.native)[key] ?? null;
      const catalogSite = "business" in input && classifyWebsiteSource(input.business.website) === "site" ? input.business.website : null;
      const knownWebsite = url ?? lead?.website_raw ?? catalogSite ?? knownWebsitesFromHistory([key],db)[key] ?? null;
      const review: PresenceReview = { state, reviewedAt: Math.max(Date.now(), (before?.reviewedAt ?? 0)+1), url, origin: "manual" };
      let score = "business" in input ? scoreBusiness({...input.business,website:knownWebsite ?? input.business.website}, review) : scoreStoredLead(lead!, review);
      db.native.transaction(() => {
        db.native.prepare("INSERT INTO presence_reviews VALUES(?,?,?,?,?) ON CONFLICT(subject_ref) DO UPDATE SET state=excluded.state,reviewed_at=excluded.reviewed_at,url=excluded.url,origin=excluded.origin").run(key, state, review.reviewedAt, url, review.origin);
        if ("business" in input || lead?.osm_ref) {
          if (state === "own_site") db.native.prepare("INSERT INTO osm_presence VALUES(?,?) ON CONFLICT(osm_ref) DO UPDATE SET confirmed_at=excluded.confirmed_at").run(key, review.reviewedAt);
          else db.native.prepare("DELETE FROM osm_presence WHERE osm_ref=?").run(key);
        }
        if (lead) {
          const previousWebsite = lead.website_raw, previousAnalysisJson = lead.analysis_json;
          let previousCanonical: string | null = null;
          try { if (lead.website_raw) previousCanonical = normalizeSafeUrl(lead.website_raw).href; } catch { /* Invalid source URL is retained in audit if replaced explicitly. */ }
          // A newer catalog URL must not disappear merely because the CRM was saved earlier.
          // Retain it as a source fact, never as a positive human confirmation or an automatic fetch.
          const catalogWebsite = !lead.website_raw ? catalogSite : null;
          const nextWebsite = url ?? (!lead.website_raw ? knownWebsite : null);
          if (nextWebsite && nextWebsite !== previousCanonical) {
            db.native.prepare("UPDATE leads SET website_raw=?,analysis_json=NULL WHERE id=?").run(nextWebsite, lead.id);
            lead = { ...lead, website_raw: nextWebsite, analysis_json: null };
          }
          score = scoreStoredLead(lead, review);
          db.native.prepare("UPDATE leads SET need=?,reach=?,opportunity=?,tier=?,reasons_json=?,score_policy_version=2,updated_at=? WHERE id=?").run(score.need, score.reach, score.opportunity, score.tier, JSON.stringify(score.reasons), review.reviewedAt, lead.id);
          db.native.prepare("INSERT INTO lead_events(id,lead_id,kind,payload_json,created_at) VALUES(?,?,?,?,?)").run(randomUUID(), lead.id, "website_confirmation", JSON.stringify({ confirmed: state === "own_site", source: "manual", confirmedAt: state === "own_site" ? review.reviewedAt : null, review, before, previousWebsite, previousAnalysisJson, catalogWebsite }), review.reviewedAt);
        }
        const conflict = ["social_only", "not_identified"].includes(state) && score.tier === "Verificar";
        db.native.prepare("INSERT INTO presence_review_events(subject_ref,review_json,previous_json,created_at,website_conflict,website_context) VALUES(?,?,?,?,?,?)").run(key, JSON.stringify(review), before ? JSON.stringify(before) : null, review.reviewedAt, Number(conflict), knownWebsite);
      })();
      return Response.json({ confirmedAt: state === "own_site" ? review.reviewedAt : null, presenceReview: review, score, crmWebsite: lead?.website_raw ?? null, knownWebsite }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : errorResponse(500, "presence_failed", "Não foi possível guardar a verificação manual."); }
  };
}

export function createPresenceHistoryHandler(database: () => Promise<AppDatabase> = getDatabase) {
  return async (request: Request) => {
    try {
      const query = z.object({ osmRef: z.string().regex(/^(?:node|way|relation)\/\d{1,20}$/) }).strict().safeParse(Object.fromEntries(new URL(request.url).searchParams));
      if (!query.success) throw new ApiError(400, "invalid_presence_query", "Informe uma referência OSM válida.");
      const db = await database();
      const rows = db.native.prepare("SELECT id,review_json,previous_json FROM presence_review_events WHERE subject_ref=? ORDER BY id DESC LIMIT 20").all(query.data.osmRef) as { id: number; review_json: string; previous_json: string | null }[];
      const total = (db.native.prepare("SELECT count(*) n FROM presence_review_events WHERE subject_ref=?").get(query.data.osmRef) as { n: number }).n;
      return Response.json({ total, items: rows.map((r) => ({ id: r.id, review: JSON.parse(r.review_json), previous: r.previous_json ? JSON.parse(r.previous_json) : null })) }, { headers: { "Cache-Control": "no-store" } });
    } catch (error) { return error instanceof ApiError ? errorResponse(error.status, error.code, error.message) : errorResponse(500, "presence_history_failed", "Não foi possível carregar o histórico de verificações."); }
  };
}

