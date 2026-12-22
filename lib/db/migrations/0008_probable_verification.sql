CREATE TABLE probable_verifications (
  osm_ref TEXT PRIMARY KEY NOT NULL,
  selected_at INTEGER NOT NULL,
  rule_version INTEGER NOT NULL CHECK (rule_version = 1)
);

-- Only the business label changes. Preserve all numeric scores and existing CRM facts.
UPDATE leads SET tier='Verificar' WHERE tier='Quente' AND NOT EXISTS (
  SELECT 1 FROM presence_reviews r WHERE r.subject_ref=COALESCE(leads.osm_ref,'lead:'||leads.id)
  AND r.state IN ('own_site','social_only','not_identified')
);

