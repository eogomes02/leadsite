CREATE TABLE google_usage (
  period_type TEXT NOT NULL CHECK (period_type IN ('day', 'month')),
  period_key TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0 CHECK (requests >= 0),
  PRIMARY KEY (period_type, period_key)
);
CREATE TABLE google_confirmations (
  token_hash TEXT PRIMARY KEY NOT NULL,
  session_hash TEXT NOT NULL,
  query_hash TEXT NOT NULL,
  revision TEXT NOT NULL,
  month_key TEXT NOT NULL,
  day_key TEXT NOT NULL,
  month_used INTEGER NOT NULL,
  day_used INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

