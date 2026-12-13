ALTER TABLE community_publish_log ADD COLUMN included_slugs_json TEXT;
UPDATE community_channels SET lookahead_days = 21 WHERE lookahead_days IN (35, 42);
