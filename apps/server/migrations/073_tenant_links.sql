-- 1.0.55: a row of one organization can no longer point to another organization's row, and a finished state never
-- goes back. Both are checked by the database itself, whatever query writes the row.
-- Keys: each of the 35 links between two tables that both have tenant_id (a message's conversation, a conversation's
--   widget, a passage's document, a quality test run's suite...) gets a second foreign key on (tenant_id, column), so
--   the row it points to must belong to the same organization. Each parent gets a unique index on (tenant_id, id) for
--   it. The keys repeat the link's own ON DELETE (CASCADE, or SET NULL of the link's column only); the old one-column
--   keys stay. A parent's tenant_id cannot change while rows point to it.
-- Rows already there: the keys are added NOT VALID, then validated (step 3). A row that points to another
--   organization's row fails its key's validation: the whole update is rolled back, nothing changes, and the server
--   stops saying to list those rows with deploy/check-tenant-links.sql, read-only, on any version (run it before the
--   update: docs/operations.md, "Rows linked across organizations").
-- Final states: runs, messages, quality test runs, jobs, topic reports and the channels' texts (step 4).
-- Locks: every table it changes is locked first, in SHARE ROW EXCLUSIVE mode, one after the other in the order the
--   server writes them (so a transaction of a server still running finishes instead of crossing it): reads go on,
--   writes wait until the commit (about 2 s with 1M messages, 200k runs and 500k passages, see CHANGELOG.md); each
--   lock is waited for at most 5 s, then nothing changes and the server stops, to be started again. messages and runs
--   keep their row type (no column added), so a server of the previous version still running keeps its prepared
--   statements.
-- Safe to run twice: each key, index and trigger is added only if missing (or replaced), never dropped first, which
--   would lock the table against reads.
-- Rollback: an older version runs on this schema unchanged; the keys and triggers stay and keep checking its writes.

SET LOCAL lock_timeout = '5s';

-- Every table it changes, locked first in the order the server writes them (reads go on; writes wait until the commit).
LOCK TABLE handoff_proposals, messages, message_authors, attachments, runs, channel_outbound, conversations, handoff_waits, channel_threads, channel_inbound, eval_runs, jobs, assistant_versions, channel_connections, chunks, eval_cases, saved_replies, suggestion_checks, suggestion_items, suggestion_origins, suggestion_runs, verified_answers, documents, eval_suites, console_users, knowledge_sources, widgets, assistants, topic_reports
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
--    dropping one first would lock its table against reads. Each statement is written out whole, as the function's
--    last argument, so the migration rules (test/migrations.test.ts) read it like any other.
CREATE OR REPLACE FUNCTION add_key_073(child regclass, key name, statement text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = child AND conname = key) THEN
    EXECUTE statement;
  END IF;
END $$;
SELECT add_key_073('assistant_versions', 'assistant_versions_assistant_id_tenant_fkey',
  'ALTER TABLE assistant_versions ADD CONSTRAINT assistant_versions_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('attachments', 'attachments_conversation_id_tenant_fkey',
  'ALTER TABLE attachments ADD CONSTRAINT attachments_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('attachments', 'attachments_message_id_tenant_fkey',
  'ALTER TABLE attachments ADD CONSTRAINT attachments_message_id_tenant_fkey FOREIGN KEY (tenant_id, message_id) REFERENCES messages (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_connections', 'channel_connections_widget_id_tenant_fkey',
  'ALTER TABLE channel_connections ADD CONSTRAINT channel_connections_widget_id_tenant_fkey FOREIGN KEY (tenant_id, widget_id) REFERENCES widgets (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_inbound', 'channel_inbound_thread_id_tenant_fkey',
  'ALTER TABLE channel_inbound ADD CONSTRAINT channel_inbound_thread_id_tenant_fkey FOREIGN KEY (tenant_id, thread_id) REFERENCES channel_threads (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_inbound', 'channel_inbound_widget_id_tenant_fkey',
  'ALTER TABLE channel_inbound ADD CONSTRAINT channel_inbound_widget_id_tenant_fkey FOREIGN KEY (tenant_id, widget_id) REFERENCES widgets (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_outbound', 'channel_outbound_conversation_id_tenant_fkey',
  'ALTER TABLE channel_outbound ADD CONSTRAINT channel_outbound_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_outbound', 'channel_outbound_thread_id_tenant_fkey',
  'ALTER TABLE channel_outbound ADD CONSTRAINT channel_outbound_thread_id_tenant_fkey FOREIGN KEY (tenant_id, thread_id) REFERENCES channel_threads (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_outbound', 'channel_outbound_widget_id_tenant_fkey',
  'ALTER TABLE channel_outbound ADD CONSTRAINT channel_outbound_widget_id_tenant_fkey FOREIGN KEY (tenant_id, widget_id) REFERENCES widgets (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('channel_threads', 'channel_threads_conversation_id_tenant_fkey',
  'ALTER TABLE channel_threads ADD CONSTRAINT channel_threads_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE SET NULL (conversation_id) NOT VALID');
SELECT add_key_073('channel_threads', 'channel_threads_widget_id_tenant_fkey',
  'ALTER TABLE channel_threads ADD CONSTRAINT channel_threads_widget_id_tenant_fkey FOREIGN KEY (tenant_id, widget_id) REFERENCES widgets (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('chunks', 'chunks_document_id_tenant_fkey',
  'ALTER TABLE chunks ADD CONSTRAINT chunks_document_id_tenant_fkey FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('chunks', 'chunks_source_id_tenant_fkey',
  'ALTER TABLE chunks ADD CONSTRAINT chunks_source_id_tenant_fkey FOREIGN KEY (tenant_id, source_id) REFERENCES knowledge_sources (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('conversations', 'conversations_assignee_id_tenant_fkey',
  'ALTER TABLE conversations ADD CONSTRAINT conversations_assignee_id_tenant_fkey FOREIGN KEY (tenant_id, assignee_id) REFERENCES console_users (tenant_id, id) ON DELETE SET NULL (assignee_id) NOT VALID');
SELECT add_key_073('conversations', 'conversations_assistant_id_tenant_fkey',
  'ALTER TABLE conversations ADD CONSTRAINT conversations_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('conversations', 'conversations_widget_id_tenant_fkey',
  'ALTER TABLE conversations ADD CONSTRAINT conversations_widget_id_tenant_fkey FOREIGN KEY (tenant_id, widget_id) REFERENCES widgets (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('documents', 'documents_source_id_tenant_fkey',
  'ALTER TABLE documents ADD CONSTRAINT documents_source_id_tenant_fkey FOREIGN KEY (tenant_id, source_id) REFERENCES knowledge_sources (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('eval_cases', 'eval_cases_suite_id_tenant_fkey',
  'ALTER TABLE eval_cases ADD CONSTRAINT eval_cases_suite_id_tenant_fkey FOREIGN KEY (tenant_id, suite_id) REFERENCES eval_suites (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('eval_runs', 'eval_runs_assistant_id_tenant_fkey',
  'ALTER TABLE eval_runs ADD CONSTRAINT eval_runs_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('eval_runs', 'eval_runs_suite_id_tenant_fkey',
  'ALTER TABLE eval_runs ADD CONSTRAINT eval_runs_suite_id_tenant_fkey FOREIGN KEY (tenant_id, suite_id) REFERENCES eval_suites (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('eval_suites', 'eval_suites_assistant_id_tenant_fkey',
  'ALTER TABLE eval_suites ADD CONSTRAINT eval_suites_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('handoff_proposals', 'handoff_proposals_conversation_id_tenant_fkey',
  'ALTER TABLE handoff_proposals ADD CONSTRAINT handoff_proposals_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('handoff_waits', 'handoff_waits_conversation_id_tenant_fkey',
  'ALTER TABLE handoff_waits ADD CONSTRAINT handoff_waits_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('message_authors', 'message_authors_conversation_id_tenant_fkey',
  'ALTER TABLE message_authors ADD CONSTRAINT message_authors_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('messages', 'messages_conversation_id_tenant_fkey',
  'ALTER TABLE messages ADD CONSTRAINT messages_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('runs', 'runs_conversation_id_tenant_fkey',
  'ALTER TABLE runs ADD CONSTRAINT runs_conversation_id_tenant_fkey FOREIGN KEY (tenant_id, conversation_id) REFERENCES conversations (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('saved_replies', 'saved_replies_owner_id_tenant_fkey',
  'ALTER TABLE saved_replies ADD CONSTRAINT saved_replies_owner_id_tenant_fkey FOREIGN KEY (tenant_id, owner_id) REFERENCES console_users (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('suggestion_checks', 'suggestion_checks_assistant_id_tenant_fkey',
  'ALTER TABLE suggestion_checks ADD CONSTRAINT suggestion_checks_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('suggestion_items', 'suggestion_items_assistant_id_tenant_fkey',
  'ALTER TABLE suggestion_items ADD CONSTRAINT suggestion_items_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('suggestion_items', 'suggestion_items_source_id_tenant_fkey',
  'ALTER TABLE suggestion_items ADD CONSTRAINT suggestion_items_source_id_tenant_fkey FOREIGN KEY (tenant_id, source_id) REFERENCES knowledge_sources (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('suggestion_origins', 'suggestion_origins_assistant_id_tenant_fkey',
  'ALTER TABLE suggestion_origins ADD CONSTRAINT suggestion_origins_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('suggestion_runs', 'suggestion_runs_assistant_id_tenant_fkey',
  'ALTER TABLE suggestion_runs ADD CONSTRAINT suggestion_runs_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('verified_answers', 'verified_answers_document_id_tenant_fkey',
  'ALTER TABLE verified_answers ADD CONSTRAINT verified_answers_document_id_tenant_fkey FOREIGN KEY (tenant_id, document_id) REFERENCES documents (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('verified_answers', 'verified_answers_source_id_tenant_fkey',
  'ALTER TABLE verified_answers ADD CONSTRAINT verified_answers_source_id_tenant_fkey FOREIGN KEY (tenant_id, source_id) REFERENCES knowledge_sources (tenant_id, id) ON DELETE CASCADE NOT VALID');
SELECT add_key_073('widgets', 'widgets_assistant_id_tenant_fkey',
  'ALTER TABLE widgets ADD CONSTRAINT widgets_assistant_id_tenant_fkey FOREIGN KEY (tenant_id, assistant_id) REFERENCES assistants (tenant_id, id) ON DELETE CASCADE NOT VALID');
DROP FUNCTION add_key_073(regclass, name, text);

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

-- 4. A final state never turns back into a waiting or running one (a cancelled run started again, a sent text queued
--    again, a failed job claimed again). Final states may still follow each other where two workers race, as they do
--    today (a run whose cancel was asked for that completes anyway, a message the reaper marked failed whose answer
--    arrives); knowledge sources, organizations and conversations have no final state (they sync, resume and reopen).
--    The WHEN clause calls the function only for such an update: every other update costs nothing more.
CREATE OR REPLACE FUNCTION refuse_state_going_back() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, COLUMN = TG_ARGV[0], CONSTRAINT = TG_NAME,
    MESSAGE = format('%s %s: %s %s is final and cannot become %s', TG_TABLE_NAME, to_jsonb(OLD) ->> 'id', TG_ARGV[0],
      to_jsonb(OLD) ->> TG_ARGV[0], to_jsonb(NEW) ->> TG_ARGV[0]);
END $$;
CREATE OR REPLACE TRIGGER runs_status_final BEFORE UPDATE OF status ON runs FOR EACH ROW
  WHEN (OLD.status IN ('completed', 'failed', 'cancelled') AND NEW.status NOT IN ('completed', 'failed', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('status');
CREATE OR REPLACE TRIGGER messages_status_final BEFORE UPDATE OF status ON messages FOR EACH ROW
  WHEN (OLD.status IN ('complete', 'failed', 'cancelled') AND NEW.status NOT IN ('complete', 'failed', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('status');
CREATE OR REPLACE TRIGGER eval_runs_status_final BEFORE UPDATE OF status ON eval_runs FOR EACH ROW
  WHEN (OLD.status IN ('completed', 'failed', 'cancelled') AND NEW.status NOT IN ('completed', 'failed', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('status');
CREATE OR REPLACE TRIGGER jobs_status_final BEFORE UPDATE OF status ON jobs FOR EACH ROW
  WHEN (OLD.status IN ('succeeded', 'failed') AND NEW.status NOT IN ('succeeded', 'failed'))
  EXECUTE FUNCTION refuse_state_going_back('status');
CREATE OR REPLACE TRIGGER topic_reports_status_final BEFORE UPDATE OF status ON topic_reports FOR EACH ROW
  WHEN (OLD.status IN ('completed', 'failed') AND NEW.status NOT IN ('completed', 'failed'))
  EXECUTE FUNCTION refuse_state_going_back('status');
CREATE OR REPLACE TRIGGER channel_outbound_state_final BEFORE UPDATE OF state ON channel_outbound FOR EACH ROW
  WHEN (OLD.state IN ('sent', 'cancelled') AND NEW.state NOT IN ('sent', 'cancelled'))
  EXECUTE FUNCTION refuse_state_going_back('state');
CREATE OR REPLACE TRIGGER channel_inbound_state_final BEFORE UPDATE OF state ON channel_inbound FOR EACH ROW
  WHEN (OLD.state IN ('asked', 'posted', 'late', 'told', 'paused', 'dropped') AND NEW.state NOT IN ('asked', 'posted', 'late', 'told', 'paused', 'dropped'))
  EXECUTE FUNCTION refuse_state_going_back('state');
