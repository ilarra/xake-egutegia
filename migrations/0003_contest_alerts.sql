-- Per-contest email alert subscriptions ("Watch this contest") and idempotent send log

CREATE TABLE IF NOT EXISTS contest_watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  slug TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  lang TEXT NOT NULL DEFAULT 'eu',
  triggers_json TEXT NOT NULL,
  baseline_json TEXT NOT NULL,
  consent_version TEXT NOT NULL DEFAULT 'v1',
  confirm_token TEXT UNIQUE,
  manage_token TEXT NOT NULL UNIQUE,
  consent_at TEXT NOT NULL,
  confirmed_at TEXT,
  last_confirm_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(email, slug)
);

CREATE TABLE IF NOT EXISTS contest_alert_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id INTEGER NOT NULL REFERENCES contest_watches(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL,
  error TEXT,
  sent_at TEXT NOT NULL,
  UNIQUE(watch_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_contest_watches_status_slug ON contest_watches(status, slug);
CREATE INDEX IF NOT EXISTS idx_contest_watches_email ON contest_watches(email);
CREATE INDEX IF NOT EXISTS idx_contest_alert_sends_watch_status ON contest_alert_sends(watch_id, status);
