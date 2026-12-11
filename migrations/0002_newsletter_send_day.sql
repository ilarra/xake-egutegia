-- Add per-subscriber preferred delivery weekday (ISO 1=Mon .. 7=Sun, default 3=Wednesday)
ALTER TABLE subscribers ADD COLUMN send_day INTEGER NOT NULL DEFAULT 3;
CREATE INDEX IF NOT EXISTS idx_subscribers_status_send_day ON subscribers(status, send_day);
