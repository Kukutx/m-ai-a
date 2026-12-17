-- Rows linked across organizations: a read-only check to run before upgrading to m-ai-a 1.0.55 or later.
--
-- From 1.0.55 (migration 073) the database refuses a row that points to a row of another organization: a message
-- whose conversation, a conversation whose widget, a passage whose document... belongs to another organization. A
-- database that already holds such a row stops the upgrade with nothing changed, until the row is fixed. This lists
-- each of them, with what it points to and both organizations. It changes nothing, runs on any version (links whose
-- tables a version does not have yet are skipped) and takes seconds on a database of a few hundred thousand rows.
--
--   psql "$DATABASE_URL" -f check-tenant-links.sql
--   Docker Compose (in /opt/m-ai-a): sudo docker compose exec -T db sh -c 'psql -U postgres -d "$POSTGRES_DB"' < check-tenant-links.sql
--   Any other SQL client: run this file as it is, in the server's database.
--
-- The last line is the result: «ready» when no row needs fixing. Each other line is a row to fix; see
-- docs/operations.md, "Rows linked across organizations", for how.
BEGIN TRANSACTION READ ONLY;
WITH links (child, col, parent) AS (VALUES
  ('assistant_versions', 'assistant_id', 'assistants'),
  ('attachments', 'conversation_id', 'conversations'),
  ('attachments', 'message_id', 'messages'),
  ('channel_connections', 'widget_id', 'widgets'),
  ('channel_inbound', 'thread_id', 'channel_threads'),
  ('channel_inbound', 'widget_id', 'widgets'),
  ('channel_outbound', 'conversation_id', 'conversations'),
  ('channel_outbound', 'thread_id', 'channel_threads'),
  ('channel_outbound', 'widget_id', 'widgets'),
  ('channel_threads', 'conversation_id', 'conversations'),
  ('channel_threads', 'widget_id', 'widgets'),
  ('chunks', 'document_id', 'documents'),
  ('chunks', 'source_id', 'knowledge_sources'),
  ('conversations', 'assignee_id', 'console_users'),
  ('conversations', 'assistant_id', 'assistants'),
  ('conversations', 'widget_id', 'widgets'),
  ('documents', 'source_id', 'knowledge_sources'),
  ('eval_cases', 'suite_id', 'eval_suites'),
  ('eval_runs', 'assistant_id', 'assistants'),
  ('eval_runs', 'suite_id', 'eval_suites'),
  ('eval_suites', 'assistant_id', 'assistants'),
  ('handoff_proposals', 'conversation_id', 'conversations'),
  ('handoff_waits', 'conversation_id', 'conversations'),
  ('message_authors', 'conversation_id', 'conversations'),
  ('messages', 'conversation_id', 'conversations'),
  ('runs', 'conversation_id', 'conversations'),
  ('saved_replies', 'owner_id', 'console_users'),
  ('suggestion_checks', 'assistant_id', 'assistants'),
  ('suggestion_items', 'assistant_id', 'assistants'),
  ('suggestion_items', 'source_id', 'knowledge_sources'),
  ('suggestion_origins', 'assistant_id', 'assistants'),
  ('suggestion_runs', 'assistant_id', 'assistants'),
  ('verified_answers', 'document_id', 'documents'),
  ('verified_answers', 'source_id', 'knowledge_sources'),
  ('widgets', 'assistant_id', 'assistants')
), present AS (
  SELECT l.*,
    (SELECT CASE WHEN count(*) = 1 AND min(a.attname::text) = 'id' THEN 'c.id'
            ELSE 'jsonb_build_object(' || string_agg(quote_literal(a.attname) || ', c.' || quote_ident(a.attname), ', ' ORDER BY k.ord) || ')::text' END
     FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY k (n, ord)
     JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n
     WHERE i.indrelid = to_regclass('public.' || l.child) AND i.indisprimary) AS row_key,
    (SELECT NOT a.attnotnull FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || l.child) AND a.attname = l.col) AS can_be_empty
  FROM links l
  WHERE to_regclass('public.' || l.child) IS NOT NULL AND to_regclass('public.' || l.parent) IS NOT NULL
    AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.' || l.child) AND a.attname = l.col AND NOT a.attisdropped)
), found AS (
  SELECT p.child, p.col, p.parent, p.can_be_empty, r.*
  FROM present p
  CROSS JOIN LATERAL query_to_xml(format(
    'SELECT %s AS row_key, c.tenant_id AS organization, c.%I AS points_to, t.tenant_id AS its_organization '
    'FROM public.%I c JOIN public.%I t ON t.id = c.%I WHERE t.tenant_id <> c.tenant_id',
    p.row_key, p.col, p.child, p.parent, p.col), false, false, '') AS q (x)
  CROSS JOIN LATERAL xmltable('/table/row' PASSING q.x
    COLUMNS row_key text, organization text, points_to text, its_organization text) AS r
)
SELECT link, "row", organization, points_to, its_organization, what_to_do FROM (
  SELECT 0 AS last, child || '.' || col || ' -> ' || parent AS link, row_key AS "row", organization, points_to, its_organization,
    format('point %s.%s to a %s row of %s%s, or delete the row', child, col, parent, organization,
      CASE WHEN can_be_empty THEN ', empty it' ELSE '' END) AS what_to_do
  FROM found
  UNION ALL
  SELECT 1, 'result', NULL, NULL, NULL, NULL,
    CASE WHEN (SELECT count(*) FROM found) = 0
      THEN format('ready: no row to fix in %s links', (SELECT count(*) FROM present))
      ELSE format('not ready: %s %s to fix in %s of %s links, listed above', (SELECT count(*) FROM found),
        CASE WHEN (SELECT count(*) FROM found) = 1 THEN 'row' ELSE 'rows' END,
        (SELECT count(DISTINCT (child, col)) FROM found), (SELECT count(*) FROM present)) END
      || CASE WHEN (SELECT count(*) FROM present) < (SELECT count(*) FROM links)
           THEN format(' (%s links are not in this version yet)', (SELECT count(*) FROM links) - (SELECT count(*) FROM present)) ELSE '' END
) lines
ORDER BY last, link, "row";
ROLLBACK;
