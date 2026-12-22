import { websiteAnalysisSchema, type WebsiteAnalysis } from "../analysis/types";
import { scoreStoredLead, type ScoreRow } from "../scoring/stored-lead";
import { getDatabase, type AppDatabase } from "../db";
import type { RawBusiness } from "../providers/contracts";
import { presenceReviewSchema, type PresenceReview } from "../scoring/presence-review";
import { scoreQualifiedLead as scoreLead } from "../scoring/qualified-lead";
export async function readOsmPresence(refs: string[], database?: AppDatabase): Promise<Record<string, number>> {
  if (!refs.length) return {};
  const db = database ?? await getDatabase();
  const rows = db.native.prepare(`SELECT osm_ref,confirmed_at FROM osm_presence WHERE osm_ref IN (${refs.map(() => "?").join(",")})`).all(...refs) as { osm_ref: string; confirmed_at: number }[];
  return Object.fromEntries(rows.map((r) => [r.osm_ref, r.confirmed_at]));
}
export function scoreBusiness(business: RawBusiness, review?: PresenceReview | number | null, analysis?: WebsiteAnalysis | null) {
  return scoreLead({ category: business.category, analysis: analysis ?? null, website: typeof review === "object" && review?.state === "own_site" ? review.url ?? business.website : business.website, presenceReview: typeof review === "number" ? { state: "own_site", reviewedAt: review, url: null, origin: "legacy" } : review ?? null, socials: { facebook: business.facebook, instagram: business.instagram }, phone: business.phone, whatsapp: business.whatsapp, email: business.email, street: business.street, houseNumber: business.houseNumber, openingHours: business.openingHours });
}

export async function readPresenceReviews(refs: string[], database?: AppDatabase): Promise<Record<string, PresenceReview>> {
  if (!refs.length) return {};
  const db = database ?? await getDatabase(); return reviewsFromDatabase(refs, db.native);
}
export function reviewsFromDatabase(refs: string[], native: AppDatabase["native"]): Record<string, PresenceReview> {
  if (!refs.length) return {};
  const rows = native.prepare(`SELECT subject_ref,state,reviewed_at AS reviewedAt,url,origin FROM presence_reviews WHERE subject_ref IN (${refs.map(() => "?").join(",")})`).all(...refs) as { subject_ref: string }[];
  return Object.fromEntries(rows.map(({ subject_ref, ...review }) => [subject_ref, presenceReviewSchema.parse(review)]));
}

export async function readSavedLeadScores(refs: string[], database?: AppDatabase) {
  const result: Record<string, { score?: ReturnType<typeof scoreStoredLead>; website: string | null; hasSocials?: boolean; knownWebsite?: string }> = {};
  if (!refs.length) return result;
  const db = database ?? await getDatabase(), reviews = reviewsFromDatabase(refs, db.native);
  const known = knownWebsitesFromHistory(refs,db);
  for (const [ref,website] of Object.entries(known)) result[ref] = {website:null,knownWebsite:website};
  const rows = db.native.prepare(`SELECT * FROM leads WHERE osm_ref IN (${refs.map(()=>"?").join(",")})`).all(...refs) as (ScoreRow & { osm_ref: string })[];
  for (const row of rows) result[row.osm_ref] = { score: scoreStoredLead(row, reviews[row.osm_ref]), website: row.website_raw, hasSocials: Object.values(JSON.parse(row.social_json)).some(Boolean), ...(known[row.osm_ref] ? {knownWebsite:known[row.osm_ref]} : {}) };
  return result;
}

// Reuse the existing audit trail. Undo changes the observation, without silently erasing a discovered URL.
export function knownWebsitesFromHistory(refs:string[],db:AppDatabase):Record<string,string> {
 if(!refs.length)return {};
 const rows=db.native.prepare(`SELECT subject_ref,COALESCE(website_context,json_extract(review_json,'$.url')) AS website FROM presence_review_events WHERE id IN (SELECT MAX(id) FROM presence_review_events WHERE subject_ref IN (${refs.map(()=>"?").join(",")}) AND (website_context IS NOT NULL OR (json_extract(review_json,'$.state')='own_site' AND json_extract(review_json,'$.url') IS NOT NULL)) GROUP BY subject_ref)`).all(...refs) as {subject_ref:string;website:string}[];
 return Object.fromEntries(rows.map(row=>[row.subject_ref,row.website]));
}

export async function readOsmAnalyses(refs:string[], database?:AppDatabase) {
 const result:Record<string,{website:string;analysis:WebsiteAnalysis}>={};if(!refs.length)return result;
 const db=database ?? await getDatabase();
 const rows=db.native.prepare(`SELECT osm_ref,website,analysis_json FROM osm_site_analyses WHERE osm_ref IN (${refs.map(()=>"?").join(",")})`).all(...refs) as {osm_ref:string;website:string;analysis_json:string}[];
 for(const row of rows){const parsed=websiteAnalysisSchema.safeParse(JSON.parse(row.analysis_json));if(parsed.success)result[row.osm_ref]={website:row.website,analysis:parsed.data};}return result;
}
export function analysisMatches(website:string|null|undefined, stored:{website:string;analysis:WebsiteAnalysis}|undefined) {
 try { const url=website ? new URL(/^[a-z][a-z\d+.-]*:/i.test(website)?website:"https://"+website).href : null;return stored && url===stored.website?stored.analysis:null;}catch{return null;}
}

