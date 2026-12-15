-- 1.0.51: the console for many sites and teams.
-- console_users.widget_scope: the sites (widget ids) a person works on; null = every site. Their conversations, handoff
--   requests and visitor quotes only (the server filters every conversation route). After a rollback everyone sees every
--   site again: the column stays and is ignored.
-- console_users.public_name: the name visitors see when this person answers, set in My account; null = their first name.
-- tenants.inbox_stale_hours: a request nobody took for this long is shown as unanswered; null = 24.
-- tenants.takeover_greeting: the message a person sends by itself on taking a request over, {"enabled", "texts": {lang: text}};
--   null = on, with the built-in text of the visitor's language.
-- saved_replies: the team's quick replies (owner_id null) and each person's own, per language (null = any).
-- message_authors: who wrote a person's message (console user or API key id), so a person greets a visitor once
--   whatever name they use; no row for older messages and for the visitor's and the AI's. A table of its own, as
--   handoff_proposals in 057: messages and runs keep their row type, so a server of the previous version still running
--   during the update keeps using its prepared statements on them (a question and its answer write both, with
--   RETURNING *, inside a transaction, where a changed row type would fail them once on each connection).
-- Additive: older versions ignore all six. No default on existing tables, nothing rewritten, no index built on an
-- existing table (the new tables start empty); lock waited for at most 5 s.
SET LOCAL lock_timeout = '5s';
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS widget_scope text[];
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS public_name text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS inbox_stale_hours integer;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS takeover_greeting jsonb;
CREATE TABLE IF NOT EXISTS saved_replies (
  id         text PRIMARY KEY,
  tenant_id  text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  owner_id   text REFERENCES console_users(id) ON DELETE CASCADE,
  title      text NOT NULL,
  body       text NOT NULL,
  language   text,
  position   integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS saved_replies_tenant ON saved_replies (tenant_id, position, id);
CREATE TABLE IF NOT EXISTS message_authors (
  message_id      text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  author_id       text NOT NULL
);
-- Whether a person already wrote in a conversation; deleting a conversation deletes its rows through it.
CREATE INDEX IF NOT EXISTS message_authors_conversation ON message_authors (conversation_id, author_id);
