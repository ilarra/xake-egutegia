CREATE TABLE IF NOT EXISTS community_channels (
  id TEXT PRIMARY KEY,
  community_id TEXT NOT NULL,
  community_name TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'subgroup',
  lang TEXT NOT NULL DEFAULT 'eu',
  filters_json TEXT NOT NULL,
  lookahead_days INTEGER NOT NULL DEFAULT 42,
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
  message_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  transport TEXT NOT NULL DEFAULT 'manual_whatsapp',
  external_message_id TEXT,
  published_at TEXT NOT NULL,
  UNIQUE(channel_id, post_key)
);

CREATE INDEX IF NOT EXISTS idx_community_channels_community_sort ON community_channels(community_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_community_publish_log_channel_status ON community_publish_log(channel_id, status);
