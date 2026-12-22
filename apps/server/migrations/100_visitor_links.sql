-- 1.0.55: the anonymous ids of one visitor, for counting visitors only. With the question at the first close
-- (features.keepAsk) each conversation starts under a new anonymous id; the widget names the session it came from
-- (POST /v1/sessions `previousSession`), and the server links the new id to the first id of that chain here, so the
-- most used verified answers count one person once (suggestions/answersUsed.ts). Never sent to a client, never used
-- to read anything. Deleted with erasure of either id (adminAgent.ts) and by retention once the id owns no
-- conversation (lib/retention.ts). Safe to run again. The lock is waited for at most 5 s (see 057).
-- Numbered 100 while 095-099 are other changes' (some ship later): it needs only tenants and widgets, so it holds
-- whichever of them run before or after it.
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS visitor_links (
  tenant_id       text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  widget_id       text NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  subject_id      text NOT NULL,
  root_subject_id text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, widget_id, subject_id)
);
CREATE INDEX IF NOT EXISTS visitor_links_root ON visitor_links (tenant_id, root_subject_id);
