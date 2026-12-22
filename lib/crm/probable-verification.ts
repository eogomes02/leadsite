import { getDatabase, type AppDatabase } from "../db";
import type { RawBusiness } from "../providers/contracts";
import { isProbable, isConclusiveProbableReview, type ProbableMark } from "../scoring/probable";
import { reviewsFromDatabase } from "./osm-presence";
import { classifyWebsiteSource } from "../analysis/website-classification";
import type { PresenceReview } from "../scoring/presence-review";

// Called by the production search route after duplicate detection, before human review.
export async function observeProbables(items: RawBusiness[], signal: AbortSignal, database?: AppDatabase, now = Date.now()) {
  const candidates = items.filter(isProbable); if (!candidates.length) return;
  const db = database ?? await getDatabase(); signal.throwIfAborted();
  db.native.transaction(() => {
    const reviews = reviewsFromDatabase(candidates.map(item=>item.osmRef),db.native);
    const saved = db.native.prepare("SELECT website_raw,social_json FROM leads WHERE osm_ref=?");
    const insert = db.native.prepare("INSERT OR IGNORE INTO probable_verifications(osm_ref,selected_at,rule_version) VALUES(?,?,1)");
    for (const item of candidates) {
      const review = reviews[item.osmRef]; if (review && review.state !== "unverified") continue;
      const row = saved.get(item.osmRef) as { website_raw: string | null; social_json: string } | undefined;
      if (row && (row.website_raw || Object.values(JSON.parse(row.social_json)).some(Boolean))) continue;
      insert.run(item.osmRef,now);
    }
  })();
}
export function probableMarks(refs: string[], db: AppDatabase): Record<string,ProbableMark> {
  if (!refs.length) return {};
  const rows = db.native.prepare(`SELECT osm_ref,selected_at FROM probable_verifications WHERE osm_ref IN (${refs.map(()=>"?").join(",")})`).all(...refs) as {osm_ref:string;selected_at:number}[];
  return Object.fromEntries(rows.map(row=>[row.osm_ref,{selectedAt:row.selected_at}]));
}
export function probableConfirmationSummary(db: AppDatabase) {
  const rows = db.native.prepare("SELECT p.selected_at,l.website_raw,l.social_json,r.state,r.origin,r.reviewed_at,e.website_conflict FROM probable_verifications p LEFT JOIN leads l ON l.osm_ref=p.osm_ref LEFT JOIN presence_reviews r ON r.subject_ref=p.osm_ref LEFT JOIN presence_review_events e ON e.id=(SELECT id FROM presence_review_events WHERE subject_ref=p.osm_ref AND created_at=r.reviewed_at ORDER BY id DESC LIMIT 1)").iterate() as Iterable<{selected_at:number;website_raw:string|null;social_json:string|null;state:PresenceReview['state']|null;origin:PresenceReview['origin']|null;reviewed_at:number|null;website_conflict:number|null}>;
  let total = 0, evaluated = 0, noSiteIdentified = 0, ownSite = 0, socialOnly = 0, inconclusive = 0;
  for (const row of rows) {
    total++;
    const review: PresenceReview | null = row.state && row.origin && row.reviewed_at ? {state:row.state,origin:row.origin,reviewedAt:row.reviewed_at,url:null} : null;
    if (!isConclusiveProbableReview(review,row.selected_at)) { if (review?.state === "not_found" && review.origin === "manual" && review.reviewedAt >= row.selected_at) inconclusive++; continue; }
    if (review!.state !== "own_site" && (row.website_conflict !== 0 || classifyWebsiteSource(row.website_raw,row.social_json ? JSON.parse(row.social_json) : {}) === "site")) { inconclusive++; continue; }
    evaluated++;
    if (review!.state === "own_site") ownSite++;
    else { noSiteIdentified++; if (review!.state === "social_only") socialOnly++; }
  }
  return { total, evaluated, noSiteIdentified, ownSite, socialOnly, inconclusive, pending: total-evaluated, rate: evaluated ? Math.round(noSiteIdentified/evaluated*100) : null };
}

