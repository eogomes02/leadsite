ALTER TABLE presence_reviews RENAME TO presence_reviews_v4;
CREATE TABLE presence_reviews (
 subject_ref TEXT PRIMARY KEY NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('unverified','own_site','social_only','not_identified','not_found')),
 reviewed_at INTEGER NOT NULL, url TEXT, origin TEXT NOT NULL CHECK(origin IN ('manual','legacy'))
);
INSERT INTO presence_reviews SELECT * FROM presence_reviews_v4;
DROP TABLE presence_reviews_v4;
CREATE TABLE osm_site_analyses (osm_ref TEXT PRIMARY KEY NOT NULL, website TEXT NOT NULL, analysis_json TEXT NOT NULL, analyzed_at INTEGER NOT NULL);

