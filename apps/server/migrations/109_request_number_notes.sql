-- A team that answers people: a short number for each request, notes among colleagues, a request passed to a person.
-- New: request_numbers and request_counters; conversation_notes and note_mentions; takeover_greetings; team_events takes two more kinds,
--   'passed' (to a colleague, to_user_id and to_user_name) and 'returned' (back to its queue, as whoever had it,
--   to_user_name, may no longer answer); an index on the requests in charge.
-- Tables of their own, no column on conversations: its row type stays, so a server of the previous version still running
--   during the update keeps its prepared statements on it (as 057 and 061 did for messages and runs).
-- Keys: every link is on (tenant_id, id), as in 091. All of it goes with its conversation, by retention, erasure or hand.
-- Rollback: an older version runs on this schema. Requests go on being numbered (the trigger is the database's), the
--   notes stay in their table and are read again after the next upgrade; meanwhile nobody sees or adds any, and that
--   version's console shows the two new kinds in a request's history as moves by «—».
-- Locks: conversations is read and numbered first, while everybody goes on writing; its writes (never its reads) are
--   held from the trigger to the commit, for the requests made meanwhile, the key and the index: on 200,000
--   conversations 1.2 s at most when all are requests and 0.6 s when a quarter are, of a migration of 1 to 8 s
--   (PostgreSQL 18.7, a busy machine). team_events is held at the end, its reads too: the Inbox's lists read it.
--   Writes to tenants are held from the first table's key to the commit, so saving an organization's settings waits for
--   the whole migration; those to console_users as long as those to conversations. Each lock is waited for at most 5 s,
--   then nothing changes and the server stops, to be started again.
-- On a large table, create the index by hand first with CREATE INDEX CONCURRENTLY under this name
--   (conversations_in_charge): IF NOT EXISTS then leaves it as it is.
SET LOCAL lock_timeout = '5s';

-- The number people say to each other («la 128»): one count per organization, from 1, given the first time a
-- conversation is asked for or taken over, and kept for its life, also when it is asked for again after a close. Never
-- given twice: a request deleted leaves a gap. Not told to visitors.
CREATE TABLE IF NOT EXISTS request_counters (
  tenant_id text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  last      integer NOT NULL
);
CREATE TABLE IF NOT EXISTS request_numbers (
  conversation_id text PRIMARY KEY,
  tenant_id       text NOT NULL,
  number          integer NOT NULL,
  -- Written when a person joins again and nobody asked: when it was closed or, handed back or out of time, the assistant's
  -- last answer since. What the visitor wrote before is no longer waiting for an answer; conversations forgets it then.
  closed_at       timestamptz,
  -- When it last left whoever had it for a queue (moved, or returned by itself), and since when the visitor waited then:
  -- conversations keeps only the new wait.
  moved_at        timestamptz,
  waits_since     timestamptz
);

-- The requests there are, oldest first, without holding anyone. Run again, an organization already counted keeps its
-- numbers, and what it lacks comes after them in the second pass.
INSERT INTO request_numbers (conversation_id, tenant_id, number)
  SELECT c.id, c.tenant_id, row_number() OVER (PARTITION BY c.tenant_id ORDER BY c.handoff_at, c.id)
  FROM conversations c WHERE c.handoff_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM request_numbers n WHERE n.tenant_id = c.tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS request_numbers_number ON request_numbers (tenant_id, number);

-- In the database, not in the code that writes: every way a request starts is counted once (the card, the channels, a
-- person joining unasked, a server of the previous version still running during the update or after going back), in the
-- transaction that starts it, so one rolled back takes no number. Requests of one organization take turns on its
-- counter's row, from there to their commit; those of two organizations never wait for each other. After the row, not
-- before: the number's key needs the conversation to be there.
CREATE OR REPLACE FUNCTION conversations_request_number() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  n integer;
BEGIN
  IF EXISTS (SELECT 1 FROM request_numbers WHERE conversation_id = NEW.id) THEN
    RETURN NULL;
  END IF;
  INSERT INTO request_counters AS c (tenant_id, last) VALUES (NEW.tenant_id, 1)
    ON CONFLICT (tenant_id) DO UPDATE SET last = c.last + 1 RETURNING c.last INTO n;
  INSERT INTO request_numbers (conversation_id, tenant_id, number) VALUES (NEW.id, NEW.tenant_id, n);
  RETURN NULL;
END $$;
-- The people first (the key of note_mentions, below), then the conversations: in the order a person's removal takes them.
LOCK TABLE console_users IN SHARE ROW EXCLUSIVE MODE;
DROP TRIGGER IF EXISTS conversations_request_number ON conversations;
CREATE TRIGGER conversations_request_number AFTER INSERT OR UPDATE OF handoff_at ON conversations
  FOR EACH ROW WHEN (NEW.handoff_at IS NOT NULL) EXECUTE FUNCTION conversations_request_number();

-- Writes to conversations wait from here. The requests made since the first pass, after those; the counters; and what
-- was deleted meanwhile, before the key that takes a number away with its conversation.
INSERT INTO request_numbers (conversation_id, tenant_id, number)
  SELECT c.id, c.tenant_id, (SELECT coalesce(max(n.number), 0) FROM request_numbers n WHERE n.tenant_id = c.tenant_id)
      + row_number() OVER (PARTITION BY c.tenant_id ORDER BY c.handoff_at, c.id)
  FROM conversations c WHERE c.handoff_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM request_numbers n WHERE n.conversation_id = c.id);
INSERT INTO request_counters AS c (tenant_id, last)
  SELECT tenant_id, max(number) FROM request_numbers GROUP BY tenant_id
  ON CONFLICT (tenant_id) DO UPDATE SET last = GREATEST(c.last, EXCLUDED.last);
DELETE FROM request_numbers n WHERE NOT EXISTS (SELECT 1 FROM conversations c WHERE c.tenant_id = n.tenant_id AND c.id = n.conversation_id);
ALTER TABLE request_numbers DROP CONSTRAINT IF EXISTS request_numbers_conversation;
ALTER TABLE request_numbers ADD CONSTRAINT request_numbers_conversation
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE;
-- Who has which requests now: each person's, and those whose person may no longer answer (looked for every 30 s).
CREATE INDEX IF NOT EXISTS conversations_in_charge ON conversations (tenant_id, assignee_id) WHERE mode = 'human';

-- What colleagues write to each other about a request: never sent to the visitor, to the model or into an export. The
-- author's id and name are kept as they were (a person or a key; a removed person's notes stay, under their name).
CREATE TABLE IF NOT EXISTS conversation_notes (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL,
  conversation_id text NOT NULL,
  author_id       text NOT NULL,
  author_name     text NOT NULL,
  content         text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS conversation_notes_tenant_key ON conversation_notes (tenant_id, id);
CREATE INDEX IF NOT EXISTS conversation_notes_conversation ON conversation_notes (tenant_id, conversation_id, created_at, id);
-- The colleagues a note names, told of it once.
CREATE TABLE IF NOT EXISTS note_mentions (
  tenant_id       text NOT NULL,
  note_id         text NOT NULL,
  user_id         text NOT NULL,
  PRIMARY KEY (note_id, user_id),
  FOREIGN KEY (tenant_id, note_id) REFERENCES conversation_notes (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, user_id) REFERENCES console_users (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS note_mentions_user ON note_mentions (tenant_id, user_id);

-- Which messages are the greeting sent by itself on a take-over: the visitor still waits for an answer after one. Greetings
-- sent before this release are not marked and count as answers.
CREATE TABLE IF NOT EXISTS takeover_greetings (
  message_id      text PRIMARY KEY,
  tenant_id       text NOT NULL,
  conversation_id text NOT NULL,
  FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS takeover_greetings_conversation ON takeover_greetings (tenant_id, conversation_id);

ALTER TABLE team_events ADD COLUMN IF NOT EXISTS to_user_id text;
ALTER TABLE team_events ADD COLUMN IF NOT EXISTS to_user_name text;
ALTER TABLE team_events DROP CONSTRAINT IF EXISTS team_events_kind_check;
ALTER TABLE team_events ADD CONSTRAINT team_events_kind_check CHECK (kind IN ('proposed', 'chosen', 'assigned', 'transferred', 'passed', 'returned'));
SET LOCAL lock_timeout = DEFAULT;
