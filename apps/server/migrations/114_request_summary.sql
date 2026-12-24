-- 1.0.60: request_summaries: what the model wrote for the team about a request for a person, shown at the top of the
--   request in the console: its lines, their language, and which request it is about (the conversation's handoff_at when
--   it was written). One for each conversation, its latest; none when none was written.
-- A table of its own, no column on conversations: its row type stays, so a server of the previous version still running
--   during the update keeps its prepared statements on it (as 061 did for messages). It goes with its conversation, by
--   retention, erasure or hand.
-- Additive: older versions ignore the table. One running beside this version starts a new request without deleting the
--   summary of the one before: request_at tells, and it is not shown for another.
-- Locks: the new table starts empty; the key holds writes to conversations (not reads) for an instant, waited for at most
--   5 s, then nothing changes and the server stops, to be started again.
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS request_summaries (
  conversation_id text PRIMARY KEY,
  tenant_id       text NOT NULL,
  request_at      timestamptz NOT NULL,
  points          text[] NOT NULL,
  lang            text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE
);
