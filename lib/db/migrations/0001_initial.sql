CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS secrets (
  key TEXT PRIMARY KEY NOT NULL,
  ciphertext TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS geocode_cache (
  query_hash TEXT PRIMARY KEY NOT NULL,
  normalized_query TEXT NOT NULL,
  result_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS overpass_cache (
  query_hash TEXT PRIMARY KEY NOT NULL,
  result_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY NOT NULL,
  osm_ref TEXT UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  street TEXT,
  house_number TEXT,
  suburb TEXT,
  city TEXT,
  postcode TEXT,
  latitude REAL,
  longitude REAL,
  phone_e164 TEXT,
  whatsapp_e164 TEXT,
  email TEXT,
  website_raw TEXT,
  social_json TEXT NOT NULL DEFAULT '{}',
  opening_hours TEXT,
  analysis_json TEXT,
  need INTEGER,
  reach INTEGER,
  opportunity INTEGER,
  tier TEXT,
  reasons_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'novo',
  deal_value_cents INTEGER NOT NULL DEFAULT 0,
  closed_at INTEGER,
  mrr_cents INTEGER NOT NULL DEFAULT 0,
  renewal_date TEXT,
  payment_status TEXT NOT NULL DEFAULT 'em_dia',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'osm',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(status);
CREATE INDEX IF NOT EXISTS leads_opportunity_idx ON leads(opportunity);
CREATE INDEX IF NOT EXISTS leads_osm_ref_idx ON leads(osm_ref);
CREATE TABLE IF NOT EXISTS lead_events (
  id TEXT PRIMARY KEY NOT NULL,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS lead_events_lead_idx ON lead_events(lead_id, created_at);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY NOT NULL,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta',
  dedupe_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS suppression (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL,
  value_normalized TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(type, value_normalized)
);
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY NOT NULL,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  items_json TEXT NOT NULL,
  total_setup_cents INTEGER NOT NULL,
  monthly_cents INTEGER NOT NULL,
  valid_until TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'rascunho',
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY NOT NULL,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  proposal_id TEXT REFERENCES proposals(id) ON DELETE SET NULL,
  rendered_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'rascunho',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY NOT NULL,
  lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  style TEXT NOT NULL,
  final_url TEXT,
  published_url TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS site_versions (
  id TEXT PRIMARY KEY NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  spec_json TEXT NOT NULL,
  file_path TEXT NOT NULL,
  quality_report_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(site_id, version)
);

