-- 1.0.55: the conversation event streams send opaque positions instead of event numbers (src/lib/streamIds.ts). A widget
-- of an earlier version may still hold a number: until 1.0.58 the visitor's stream takes one, for the conversation's
-- own events only, up to the newest number when this version first ran, or written within 30 minutes after it (by
-- processes of the earlier version during a rolling update). Recorded once, here, before any process of this version
-- serves a stream: a later start, a second process or an upgrade after a rollback keeps the first. Additive: older
-- versions ignore the row.
SET LOCAL lock_timeout = '5s';
INSERT INTO instance_settings (key, value)
SELECT 'stream-numbers-until', jsonb_build_object('id', coalesce(max(id), 0), 'at', statement_timestamp())
FROM conversation_events
ON CONFLICT (key) DO NOTHING;
