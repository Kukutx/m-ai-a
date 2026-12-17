-- Rows linked across organizations: a read-only check to run before upgrading to m-ai-a 1.0.55 or later.
--
-- From 1.0.55 (migration 073) the database refuses a row that points to a row of another organization through one of
-- the 35 links it keys: a message whose conversation, a conversation whose widget, a passage whose document...
-- belongs to another organization. A database that already holds such a row stops the upgrade with nothing changed,
-- until the row is fixed. This lists each of them, with what it points to and both organizations, then (to look at,
-- not stopping the update) the ids with no key that name another organization's row. It changes nothing, runs on any
-- version (links whose tables a version does not have yet are skipped) and takes seconds on a database of a few
-- hundred thousand rows. It needs PostgreSQL built with libxml (query_to_xml), as the official images and the
-- distributions' packages are.
--
--   psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -f /tmp/check-tenant-links.sql
--   Docker Compose (in /opt/m-ai-a):
--     sudo docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U postgres -d "$POSTGRES_DB"' < /tmp/check-tenant-links.sql
--   Any other SQL client: run this file as it is, in the server's database.
--
-- The result is the table's last line: «ready» when no row stops the update. psql then prints ROLLBACK, which only
-- ends this read-only transaction. Each other line is a row to fix or to look at; see docs/operations.md, "Rows linked
-- across organizations", for how.
BEGIN TRANSACTION READ ONLY;
WITH links (child, col, parent, kind) AS (VALUES
  -- The links 073 keys: a row listed here stops the update.
  ('assistant_versions', 'assistant_id', 'assistants', 'key'),
  ('attachments', 'conversation_id', 'conversations', 'key'),
  ('attachments', 'message_id', 'messages', 'key'),
  ('channel_connections', 'widget_id', 'widgets', 'key'),
  ('channel_inbound', 'thread_id', 'channel_threads', 'key'),
  ('channel_inbound', 'widget_id', 'widgets', 'key'),
  ('channel_outbound', 'conversation_id', 'conversations', 'key'),
  ('channel_outbound', 'thread_id', 'channel_threads', 'key'),
  ('channel_outbound', 'widget_id', 'widgets', 'key'),
  ('channel_threads', 'conversation_id', 'conversations', 'key'),
  ('channel_threads', 'widget_id', 'widgets', 'key'),
  ('chunks', 'document_id', 'documents', 'key'),
  ('chunks', 'source_id', 'knowledge_sources', 'key'),
  ('conversations', 'assignee_id', 'console_users', 'key'),
  ('conversations', 'assistant_id', 'assistants', 'key'),
  ('conversations', 'widget_id', 'widgets', 'key'),
  ('documents', 'source_id', 'knowledge_sources', 'key'),
  ('eval_cases', 'suite_id', 'eval_suites', 'key'),
  ('eval_runs', 'assistant_id', 'assistants', 'key'),
  ('eval_runs', 'suite_id', 'eval_suites', 'key'),
  ('eval_suites', 'assistant_id', 'assistants', 'key'),
  ('handoff_proposals', 'conversation_id', 'conversations', 'key'),
  ('handoff_waits', 'conversation_id', 'conversations', 'key'),
  ('message_authors', 'conversation_id', 'conversations', 'key'),
  ('messages', 'conversation_id', 'conversations', 'key'),
  ('runs', 'conversation_id', 'conversations', 'key'),
  ('saved_replies', 'owner_id', 'console_users', 'key'),
  ('suggestion_checks', 'assistant_id', 'assistants', 'key'),
  ('suggestion_items', 'assistant_id', 'assistants', 'key'),
  ('suggestion_items', 'source_id', 'knowledge_sources', 'key'),
  ('suggestion_origins', 'assistant_id', 'assistants', 'key'),
  ('suggestion_runs', 'assistant_id', 'assistants', 'key'),
  ('verified_answers', 'document_id', 'documents', 'key'),
  ('verified_answers', 'source_id', 'knowledge_sources', 'key'),
  ('widgets', 'assistant_id', 'assistants', 'key'),
  -- Ids with no key (a row may outlive what it names, or the id may name a row of another table): listed to look at,
  -- they do not stop the update. 'ids': an array of ids.
  ('channel_inbound', 'message_id', 'messages', 'id'),
  ('channel_inbound', 'run_id', 'runs', 'id'),
  ('channel_threads', 'noticed_conversation_id', 'conversations', 'id'),
  ('channel_threads', 'out_cursor_id', 'messages', 'id'),
  ('conversations', 'assignee_key_id', 'admin_keys', 'id'),
  ('handoff_proposals', 'message_id', 'messages', 'id'),
  ('law_reads', 'assistant_id', 'assistants', 'id'),
  ('memories', 'conversation_id', 'conversations', 'id'),
  ('message_authors', 'author_id', 'admin_keys', 'id'),
  ('message_authors', 'author_id', 'console_users', 'id'),
  ('message_authors', 'message_id', 'messages', 'id'),
  ('messages', 'run_id', 'runs', 'id'),
  ('model_usage', 'deployment_id', 'model_connections', 'id'),
  ('official_searches', 'assistant_id', 'assistants', 'id'),
  ('readiness_confirmations', 'widget_id', 'widgets', 'id'),
  ('runs', 'assistant_message_id', 'messages', 'id'),
  ('runs', 'deployment_id', 'model_connections', 'id'),
  ('runs', 'user_message_id', 'messages', 'id'),
  ('runs', 'widget_id', 'widgets', 'id'),
  ('searches', 'assistant_id', 'assistants', 'id'),
  ('searches', 'widget_id', 'widgets', 'id'),
  ('suggestion_checks', 'verified_answer_id', 'verified_answers', 'id'),
  ('topic_reports', 'assistant_id', 'assistants', 'id'),
  ('usage_ledger', 'widget_id', 'widgets', 'id'),
  ('assistants', 'action_ids', 'actions', 'ids'),
  ('assistants', 'mcp_server_ids', 'mcp_servers', 'ids'),
  ('assistants', 'playbook_ids', 'playbooks', 'ids'),
  ('assistants', 'source_ids', 'knowledge_sources', 'ids'),
  ('console_users', 'widget_scope', 'widgets', 'ids'),
  ('model_orders', 'deployment_ids', 'model_connections', 'ids'),
  ('model_orders', 'unused_ids', 'model_connections', 'ids')
), present AS (
  SELECT l.*,
    coalesce((SELECT CASE WHEN count(*) = 1 AND min(a.attname::text) = 'id' THEN 'c.id'
            ELSE 'jsonb_build_object(' || string_agg(quote_literal(a.attname) || ', c.' || quote_ident(a.attname), ', ' ORDER BY k.ord) || ')::text' END
     FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k (n, ord)
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n
     WHERE i.indrelid = to_regclass('public.' || l.child) AND i.indisprimary), 'c.ctid::text') AS row_key,
    -- Emptied only where the column may be null and no CHECK of its table names it (a suggestion's assistant or source).
    (SELECT NOT a.attnotnull AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = a.attrelid AND k.contype = 'c' AND a.attnum = ANY (k.conkey))
     FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || l.child) AND a.attname = l.col) AS can_be_emptied,
    -- The tables whose rows point to a row of this one, and those of them deleted with it.
    (SELECT string_agg(DISTINCT f.conrelid::regclass::text, ', ') FROM pg_constraint f
     WHERE f.contype = 'f' AND f.confrelid = to_regclass('public.' || l.child) AND f.conrelid <> f.confrelid) AS hanging,
    (SELECT string_agg(DISTINCT f.conrelid::regclass::text, ', ') FROM pg_constraint f
     WHERE f.contype = 'f' AND f.confrelid = to_regclass('public.' || l.child) AND f.conrelid <> f.confrelid AND f.confdeltype = 'c') AS deleted_with_it
  FROM links l
  WHERE to_regclass('public.' || l.child) IS NOT NULL AND to_regclass('public.' || l.parent) IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || l.child) AND a.attname = l.col AND NOT a.attisdropped)
    AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || l.parent) AND a.attname = 'tenant_id' AND NOT a.attisdropped)
), found AS (
  SELECT p.child, p.col, p.parent, p.kind, p.can_be_emptied, p.hanging, p.deleted_with_it, r.*
  FROM present p
  CROSS JOIN LATERAL query_to_xml(format(
    'SELECT %s AS row_key, c.tenant_id AS organization, v.id AS points_to, t.tenant_id AS its_organization '
    'FROM public.%I c CROSS JOIN LATERAL %s AS v (id) JOIN public.%I t ON t.id = v.id WHERE t.tenant_id <> c.tenant_id',
    p.row_key, p.child, CASE WHEN p.kind = 'ids' THEN format('unnest(c.%I)', p.col) ELSE format('(SELECT c.%I)', p.col) END, p.parent),
    false, false, '') AS q (x)
  CROSS JOIN LATERAL xmltable('/table/row' PASSING q.x
    COLUMNS row_key text, organization text, points_to text, its_organization text) AS r
), counts AS (
  SELECT (SELECT count(*) FROM present WHERE kind = 'key') AS keyed, (SELECT count(*) FROM links WHERE kind = 'key') AS known,
    (SELECT count(*) FROM found WHERE kind = 'key') AS to_fix, (SELECT count(DISTINCT (child, col)) FROM found WHERE kind = 'key') AS fix_links,
    (SELECT count(*) FROM found WHERE kind <> 'key') AS to_look_at
)
SELECT link, "row", organization, points_to, its_organization, what_to_do FROM (
  SELECT CASE WHEN kind = 'key' THEN 0 ELSE 1 END AS last, child || '.' || col || ' -> ' || parent AS link, row_key AS "row",
    organization, points_to, its_organization,
    CASE WHEN kind = 'key' THEN
      -- Most likely the row was written with the wrong organization: it moves to the one of what it points to.
      format('If the row belongs to %s, set its tenant_id to %s%s. Else point %s to a %s row of %s%s. Delete the row only as a last resort%s.',
        its_organization, its_organization,
        CASE WHEN hanging IS NOT NULL THEN format(', and that of the rows of %s that point to it', hanging) ELSE '' END,
        child || '.' || col, parent, organization, CASE WHEN can_be_emptied THEN ', or empty it' ELSE '' END,
        CASE WHEN deleted_with_it IS NOT NULL THEN format(' (it deletes the rows of %s that point to it)', deleted_with_it) ELSE '' END)
    ELSE 'To look at: no key checks this column, and the update does not stop for it.' END AS what_to_do
  FROM found
  UNION ALL
  SELECT 2, 'result', NULL, NULL, NULL, NULL,
    CASE WHEN keyed = 0 THEN 'not an m-ai-a database: none of its tables is here (run this in the server''s database)'
      WHEN to_fix = 0 THEN format('ready: no row to fix in the %s links 073 keys', keyed)
      ELSE format('not ready: %s %s to fix in %s of the %s links 073 keys, listed above', to_fix, CASE WHEN to_fix = 1 THEN 'row' ELSE 'rows' END,
        fix_links, keyed) END
      || CASE WHEN keyed > 0 AND keyed < known THEN format(' (%s links are not in this version yet)', known - keyed) ELSE '' END
      || CASE WHEN keyed > 0 AND to_look_at > 0 THEN format(', and %s other %s to look at, listed above', to_look_at, CASE WHEN to_look_at = 1 THEN 'id' ELSE 'ids' END) ELSE '' END
  FROM counts
) lines
ORDER BY last, link, "row", points_to;
ROLLBACK;
