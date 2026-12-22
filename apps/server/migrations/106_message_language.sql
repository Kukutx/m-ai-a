-- 1.0.55: message_languages: the language an answer is written in (Message.lang), stored with it so that an answer
--   shown again (another page, the history) is read aloud and marked for screen readers in its own language. No row for
--   quotes from the sources, replies by a person, the visitor's messages and older answers. A table of its own, as
--   message_authors in 061: messages keeps its row type for a server of the previous version still running during the
--   update. Deleting a conversation deletes its rows.
-- Additive: older versions ignore the table (after a rollback their answers get no row and are read in the chat's
-- language). The new table starts empty; lock on conversations waited for at most 5 s.
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS message_languages (
  message_id      text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  lang            text NOT NULL
);
CREATE INDEX IF NOT EXISTS message_languages_conversation ON message_languages (conversation_id);
