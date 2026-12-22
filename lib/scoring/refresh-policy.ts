import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { presenceReviewSchema } from "./presence-review";
import { scoreStoredLead, type ScoreRow } from "./stored-lead";
export function refreshLegacyScores(db: Database.Database) {
  const rows = db.prepare("SELECT * FROM leads WHERE score_policy_version<2").all() as (ScoreRow & { id: string; osm_ref: string | null; need: number | null; reach: number | null; opportunity: number | null; tier: string | null; reasons_json: string })[];
  if (!rows.length) return;
  db.transaction(() => {
    for (const row of rows) {
      const before = { need: row.need, reach: row.reach, opportunity: row.opportunity, tier: row.tier, reasonsJson: row.reasons_json }, now = Date.now();
      const stored = db.prepare("SELECT state,reviewed_at AS reviewedAt,url,origin FROM presence_reviews WHERE subject_ref=?").get(row.osm_ref ?? `lead:${row.id}`);
      const review = stored ? presenceReviewSchema.parse(stored) : null, score = scoreStoredLead(row, review);
      db.prepare("INSERT OR IGNORE INTO lead_score_history VALUES(?,?,?,?)").run(row.id, 1, JSON.stringify(before), now);
      db.prepare("UPDATE leads SET need=?,reach=?,opportunity=?,tier=?,reasons_json=?,score_policy_version=2 WHERE id=?").run(score.need, score.reach, score.opportunity, score.tier, JSON.stringify(score.reasons), row.id);
      db.prepare("INSERT INTO lead_events(id,lead_id,kind,payload_json,created_at) VALUES(?,?,?,?,?)").run(randomUUID(), row.id, "score_policy_updated", JSON.stringify({ policyVersion: 2, before, after: score }), now);
    }
  })();
}

