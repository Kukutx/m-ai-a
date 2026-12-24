-- 1.0.60: conversations.handoff_summary: what the model wrote for the team about the latest request for a person, shown at
--   the top of the request in the console: {"points": […], "lang": "it", "at": when, "request": the request's handoff_at}.
--   NULL when none was written. It goes with the conversation: deleting one, or a person's data, deletes it.
-- Additive: nullable without a default, so no row is written again, and older versions do not read it. One running beside
-- this version starts a new request without clearing it: `request` tells which one it is about, and it is not shown for
-- another. Lock on conversations waited for at most 5 s, then nothing changes and the server stops, to be started again.
SET LOCAL lock_timeout = '5s';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_summary jsonb;
