export const NEWSLETTER_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  lang TEXT NOT NULL DEFAULT 'eu',
  role TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  send_day INTEGER NOT NULL DEFAULT 3,
  consent_version TEXT NOT NULL DEFAULT 'v1',
  filters_json TEXT NOT NULL,
  confirm_token TEXT UNIQUE,
  manage_token TEXT NOT NULL UNIQUE,
  consent_at TEXT NOT NULL,
  confirmed_at TEXT,
  last_confirm_sent_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sponsors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'sponsor',
  active INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 0,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  provinces_json TEXT,
  audiences_json TEXT,
  title_eu TEXT NOT NULL,
  title_es TEXT NOT NULL,
  body_eu TEXT NOT NULL,
  body_es TEXT NOT NULL,
  cta_label_eu TEXT NOT NULL,
  cta_label_es TEXT NOT NULL,
  cta_url TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS digest_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
  week_key TEXT NOT NULL,
  tournament_count INTEGER NOT NULL DEFAULT 0,
  sponsor_id INTEGER REFERENCES sponsors(id) ON DELETE SET NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL,
  error TEXT,
  sent_at TEXT NOT NULL,
  UNIQUE(subscriber_id, week_key)
);

CREATE INDEX IF NOT EXISTS idx_subscribers_status ON subscribers(status);
CREATE INDEX IF NOT EXISTS idx_digest_sends_week_status ON digest_sends(week_key, status);
CREATE INDEX IF NOT EXISTS idx_sponsors_active_dates ON sponsors(active, start_date, end_date);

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

CREATE TABLE IF NOT EXISTS community_channels (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  community_name TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'subgroup',
  lang TEXT NOT NULL DEFAULT 'eu',
  filters_json TEXT NOT NULL,
  lookahead_days INTEGER NOT NULL DEFAULT 21,
  closing_soon_days INTEGER NOT NULL DEFAULT 5,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 100,
  external_target TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS community_publish_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel_id TEXT NOT NULL REFERENCES community_channels(id) ON DELETE CASCADE,
  post_key TEXT NOT NULL,
  post_kind TEXT NOT NULL,
  slug TEXT,
  included_slugs_json TEXT,
  message_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  transport TEXT NOT NULL DEFAULT 'manual_whatsapp',
  external_message_id TEXT,
  published_at TEXT NOT NULL,
  UNIQUE(channel_id, post_key)
);

CREATE INDEX IF NOT EXISTS idx_community_channels_community_sort ON community_channels(community_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_community_publish_log_channel_status ON community_publish_log(channel_id, status);
`;
