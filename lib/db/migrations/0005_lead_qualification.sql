CREATE TABLE presence_reviews (
  subject_ref TEXT PRIMARY KEY NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('unverified','own_site','social_only','not_identified')),
  reviewed_at INTEGER NOT NULL,
  url TEXT,
  origin TEXT NOT NULL CHECK(origin IN ('manual','legacy'))
);
INSERT INTO presence_reviews(subject_ref,state,reviewed_at,url,origin)
SELECT osm_ref,'own_site',confirmed_at,NULL,'legacy' FROM osm_presence;
ALTER TABLE leads ADD COLUMN score_policy_version INTEGER NOT NULL DEFAULT 2;
UPDATE leads SET score_policy_version=1;
CREATE TABLE lead_score_history (
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  policy_version INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  PRIMARY KEY(lead_id,policy_version)
);

