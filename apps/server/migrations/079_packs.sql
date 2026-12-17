-- 1.0.55: packs (export and import of an assistant's configuration, docs/export-import.md). Two new tables; no change
-- to existing ones, so an older version runs on this schema and ignores them (after a rollback, exports start new pack
-- ids and slugs, and earlier imports cannot be undone). Nothing existing is rewritten or scanned; the locks on the
-- referenced tables (for the foreign keys) are waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';

-- Where each object of an assistant stands in a pack: its slug, and the checksum of its export form when it was last
-- exported or imported. The assistant's own row (kind 'assistant') holds the pack's id. Read by the next export (the
-- same id and slugs, so a renamed widget keeps its place) and by an import (exact matching, "changed here").
CREATE TABLE IF NOT EXISTS pack_links (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assistant_id text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('assistant', 'widget', 'source', 'action', 'mcp_server', 'playbook', 'eval_suite')),
  object_id    text NOT NULL,
  slug         text NOT NULL,
  pack_id      text,
  checksum     text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (assistant_id, kind, object_id),
  UNIQUE (assistant_id, kind, slug),
  CHECK ((kind = 'assistant') = (pack_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS pack_links_tenant ON pack_links (tenant_id, assistant_id);

-- One import that was applied. `file` and `copies` (what a replace was about to change, as the admin API reads it:
-- no header value, no identity secret) can be deleted by an admin; the line stays. No secret is ever stored here:
-- `answers` holds the answers to address and text inputs, addresses cut like an export's suggestions.
CREATE TABLE IF NOT EXISTS pack_runs (
  id             text PRIMARY KEY,
  tenant_id      text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  assistant_id   text NOT NULL REFERENCES assistants(id) ON DELETE CASCADE,
  mode           text NOT NULL CHECK (mode IN ('new', 'replace')),
  pack_id        text NOT NULL,
  pack_version   text,
  checksum       text NOT NULL,
  answers        jsonb NOT NULL DEFAULT '{}',
  summary        jsonb NOT NULL DEFAULT '{}',
  created        jsonb NOT NULL DEFAULT '{}',
  file           jsonb,
  copies         jsonb,
  copies_deleted_at timestamptz,
  undone_at      timestamptz,
  undone_by      text,
  created_by     text,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pack_runs_assistant ON pack_runs (tenant_id, assistant_id, created_at DESC);
