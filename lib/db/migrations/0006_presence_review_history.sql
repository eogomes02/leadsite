CREATE TABLE presence_review_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject_ref TEXT NOT NULL,
  review_json TEXT NOT NULL,
  previous_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX presence_review_events_subject_idx ON presence_review_events(subject_ref,id DESC);
-- Preserve only the known current observation; older unsaved history cannot be reconstructed.
INSERT INTO presence_review_events(subject_ref,review_json,previous_json,created_at)
SELECT subject_ref,json_object('state',state,'reviewedAt',reviewed_at,'url',url,'origin',origin),NULL,reviewed_at FROM presence_reviews;

