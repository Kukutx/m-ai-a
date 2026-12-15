-- 1.0.51: the console for many sites and teams.
-- console_users.widget_scope: the sites (widget ids) a person works on; null = every site. Their conversations, handoff
--   requests and visitor quotes only (the server filters every conversation route). After a rollback everyone sees every
--   site again: the column stays and is ignored.
-- console_users.public_name: the name visitors see when this person answers, set in My account; null = their first name.
-- tenants.inbox_stale_hours: a request nobody took for this long is shown as unanswered; null = 24.
-- tenants.takeover_greeting: the message a person sends by itself on taking a request over, {"enabled", "texts": {lang: text}};
--   null = on, with the built-in text of the visitor's language.
-- saved_replies: the team's quick replies (owner_id null) and each person's own, per language (null = any).
-- messages.author_id: who wrote a person's message (console user or API key id), so a person greets a visitor once
--   whatever name they use; null on older rows and on the visitor's and the AI's messages.
-- Additive: older versions ignore all six. No default on existing tables, nothing rewritten; lock waited for at most 5 s.
SET LOCAL lock_timeout = '5s';
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS widget_scope text[];
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS public_name text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS inbox_stale_hours integer;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS takeover_greeting jsonb;
ALTER TABLE messages ADD COLUMN IF NOT EXISTS author_id text;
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
