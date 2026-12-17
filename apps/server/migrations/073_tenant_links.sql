-- 1.0.55: a row of one organization can no longer point to another organization's row. The database itself checks it,
-- whatever query writes the row.
-- Keys: each of the 35 links between two tables that both have tenant_id (a message's conversation, a conversation's
--   widget, a passage's document, a quality test run's suite...) gets a second foreign key on (tenant_id, column), so
--   the row it points to must belong to the same organization. Each parent gets a unique index on (tenant_id, id) for
--   it. The keys repeat the link's own ON DELETE (CASCADE, or SET NULL of the link's column only); the old one-column
--   keys stay. A parent's tenant_id cannot change while rows point to it.
-- Rows already there: the keys are added NOT VALID, then validated (step 3). A row that points to another
--   organization's row fails its key's validation: the whole update is rolled back, nothing changes, and the server
--   stops saying to list those rows with deploy/check-tenant-links.sql, read-only, on any version (run it before the
--   update: docs/operations.md, "Rows linked across organizations").
-- Locks: every table it changes is locked at once, in SHARE ROW EXCLUSIVE mode: reads go on, writes wait until the
--   commit (a few hundred milliseconds on a database of today's size, see CHANGELOG.md); each lock is waited for at
--   most 5 s, then nothing changes and the server stops, to be started again. messages and runs keep their row type
--   (no column added), so a server of the previous version still running keeps its prepared statements.
-- Safe to run twice: each key and index is added only if missing, never dropped first, which would lock the table
--   against reads.
-- Rollback: an older version runs on this schema unchanged; the keys stay and keep checking its writes.

SET LOCAL lock_timeout = '5s';

-- Every table it changes, locked at once (reads go on; writes wait until the commit).
LOCK TABLE assistant_versions, attachments, channel_connections, channel_inbound, channel_outbound, chunks, eval_cases, eval_runs, handoff_proposals, handoff_waits, message_authors, runs, saved_replies, suggestion_checks, suggestion_items, suggestion_origins, suggestion_runs, verified_answers, messages, channel_threads, conversations, documents, eval_suites, console_users, knowledge_sources, widgets, assistants
  IN SHARE ROW EXCLUSIVE MODE;

-- 1. Each parent's (tenant_id, id), which the keys below point to.
CREATE UNIQUE INDEX IF NOT EXISTS assistants_tenant_key ON assistants (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS channel_threads_tenant_key ON channel_threads (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS console_users_tenant_key ON console_users (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS conversations_tenant_key ON conversations (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS documents_tenant_key ON documents (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS eval_suites_tenant_key ON eval_suites (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS knowledge_sources_tenant_key ON knowledge_sources (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS messages_tenant_key ON messages (tenant_id, id);
CREATE UNIQUE INDEX IF NOT EXISTS widgets_tenant_key ON widgets (tenant_id, id);

-- 2. The keys, each with its link's own ON DELETE (CASCADE, or SET NULL of the link's column only), added NOT VALID:
--    from here on every new or changed row is checked. A key is added only if missing (the migration can run twice);
--    dropping one first would lock its table against reads.
CREATE OR REPLACE FUNCTION tenant_key_073(child regclass, col name, parent regclass, on_delete text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  key name := format('%s_%s_tenant_fkey', child, col);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = child AND conname = key) THEN
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY (tenant_id, %I) REFERENCES %s (tenant_id, id) ON DELETE %s NOT VALID',
      child, key, col, parent, on_delete);
  END IF;
END $$;
SELECT tenant_key_073('assistant_versions', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('attachments', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('attachments', 'message_id', 'messages', 'CASCADE');
SELECT tenant_key_073('channel_connections', 'widget_id', 'widgets', 'CASCADE');
SELECT tenant_key_073('channel_inbound', 'thread_id', 'channel_threads', 'CASCADE');
SELECT tenant_key_073('channel_inbound', 'widget_id', 'widgets', 'CASCADE');
SELECT tenant_key_073('channel_outbound', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('channel_outbound', 'thread_id', 'channel_threads', 'CASCADE');
SELECT tenant_key_073('channel_outbound', 'widget_id', 'widgets', 'CASCADE');
SELECT tenant_key_073('channel_threads', 'conversation_id', 'conversations', 'SET NULL (conversation_id)');
SELECT tenant_key_073('channel_threads', 'widget_id', 'widgets', 'CASCADE');
SELECT tenant_key_073('chunks', 'document_id', 'documents', 'CASCADE');
SELECT tenant_key_073('chunks', 'source_id', 'knowledge_sources', 'CASCADE');
SELECT tenant_key_073('conversations', 'assignee_id', 'console_users', 'SET NULL (assignee_id)');
SELECT tenant_key_073('conversations', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('conversations', 'widget_id', 'widgets', 'CASCADE');
SELECT tenant_key_073('documents', 'source_id', 'knowledge_sources', 'CASCADE');
SELECT tenant_key_073('eval_cases', 'suite_id', 'eval_suites', 'CASCADE');
SELECT tenant_key_073('eval_runs', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('eval_runs', 'suite_id', 'eval_suites', 'CASCADE');
SELECT tenant_key_073('eval_suites', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('handoff_proposals', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('handoff_waits', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('message_authors', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('messages', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('runs', 'conversation_id', 'conversations', 'CASCADE');
SELECT tenant_key_073('saved_replies', 'owner_id', 'console_users', 'CASCADE');
SELECT tenant_key_073('suggestion_checks', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('suggestion_items', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('suggestion_items', 'source_id', 'knowledge_sources', 'CASCADE');
SELECT tenant_key_073('suggestion_origins', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('suggestion_runs', 'assistant_id', 'assistants', 'CASCADE');
SELECT tenant_key_073('verified_answers', 'document_id', 'documents', 'CASCADE');
SELECT tenant_key_073('verified_answers', 'source_id', 'knowledge_sources', 'CASCADE');
SELECT tenant_key_073('widgets', 'assistant_id', 'assistants', 'CASCADE');
DROP FUNCTION tenant_key_073(regclass, name, regclass, text);

-- 3. Rows already there. One that points to another organization's row stops the update here, rolled back whole.
ALTER TABLE assistant_versions VALIDATE CONSTRAINT assistant_versions_assistant_id_tenant_fkey;
ALTER TABLE attachments VALIDATE CONSTRAINT attachments_conversation_id_tenant_fkey;
ALTER TABLE attachments VALIDATE CONSTRAINT attachments_message_id_tenant_fkey;
ALTER TABLE channel_connections VALIDATE CONSTRAINT channel_connections_widget_id_tenant_fkey;
ALTER TABLE channel_inbound VALIDATE CONSTRAINT channel_inbound_thread_id_tenant_fkey;
ALTER TABLE channel_inbound VALIDATE CONSTRAINT channel_inbound_widget_id_tenant_fkey;
ALTER TABLE channel_outbound VALIDATE CONSTRAINT channel_outbound_conversation_id_tenant_fkey;
ALTER TABLE channel_outbound VALIDATE CONSTRAINT channel_outbound_thread_id_tenant_fkey;
ALTER TABLE channel_outbound VALIDATE CONSTRAINT channel_outbound_widget_id_tenant_fkey;
ALTER TABLE channel_threads VALIDATE CONSTRAINT channel_threads_conversation_id_tenant_fkey;
ALTER TABLE channel_threads VALIDATE CONSTRAINT channel_threads_widget_id_tenant_fkey;
ALTER TABLE chunks VALIDATE CONSTRAINT chunks_document_id_tenant_fkey;
ALTER TABLE chunks VALIDATE CONSTRAINT chunks_source_id_tenant_fkey;
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_assignee_id_tenant_fkey;
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_assistant_id_tenant_fkey;
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_widget_id_tenant_fkey;
ALTER TABLE documents VALIDATE CONSTRAINT documents_source_id_tenant_fkey;
ALTER TABLE eval_cases VALIDATE CONSTRAINT eval_cases_suite_id_tenant_fkey;
ALTER TABLE eval_runs VALIDATE CONSTRAINT eval_runs_assistant_id_tenant_fkey;
ALTER TABLE eval_runs VALIDATE CONSTRAINT eval_runs_suite_id_tenant_fkey;
ALTER TABLE eval_suites VALIDATE CONSTRAINT eval_suites_assistant_id_tenant_fkey;
ALTER TABLE handoff_proposals VALIDATE CONSTRAINT handoff_proposals_conversation_id_tenant_fkey;
ALTER TABLE handoff_waits VALIDATE CONSTRAINT handoff_waits_conversation_id_tenant_fkey;
ALTER TABLE message_authors VALIDATE CONSTRAINT message_authors_conversation_id_tenant_fkey;
ALTER TABLE messages VALIDATE CONSTRAINT messages_conversation_id_tenant_fkey;
ALTER TABLE runs VALIDATE CONSTRAINT runs_conversation_id_tenant_fkey;
ALTER TABLE saved_replies VALIDATE CONSTRAINT saved_replies_owner_id_tenant_fkey;
ALTER TABLE suggestion_checks VALIDATE CONSTRAINT suggestion_checks_assistant_id_tenant_fkey;
ALTER TABLE suggestion_items VALIDATE CONSTRAINT suggestion_items_assistant_id_tenant_fkey;
ALTER TABLE suggestion_items VALIDATE CONSTRAINT suggestion_items_source_id_tenant_fkey;
ALTER TABLE suggestion_origins VALIDATE CONSTRAINT suggestion_origins_assistant_id_tenant_fkey;
ALTER TABLE suggestion_runs VALIDATE CONSTRAINT suggestion_runs_assistant_id_tenant_fkey;
ALTER TABLE verified_answers VALIDATE CONSTRAINT verified_answers_document_id_tenant_fkey;
ALTER TABLE verified_answers VALIDATE CONSTRAINT verified_answers_source_id_tenant_fkey;
ALTER TABLE widgets VALIDATE CONSTRAINT widgets_assistant_id_tenant_fkey;
