-- 1.0.55: a person's reply sent by e-mail to the address a visitor left (POST /v1/admin/conversations/{id}/reply/email)
-- is kept in the conversation like a reply in the chat; message_authors.via says it went by e-mail, so the Inbox shows
-- it as such and the next person does not take it for a message the visitor read in the chat. Null: a reply in the
-- chat (every row before, and every row a server of the previous version writes). On message_authors, not messages, as
-- in 061: messages keeps its row type. No default, nothing rewritten; the lock is waited for at most 5 s. Rolling back
-- leaves the column unused.
SET LOCAL lock_timeout = '5s';
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS via text CHECK (via IN ('email'));
