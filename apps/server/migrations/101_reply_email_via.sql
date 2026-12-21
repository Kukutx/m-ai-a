-- 1.0.55: a person's reply sent by e-mail to the address a visitor left (POST /v1/admin/conversations/{id}/reply/email)
-- is kept in the conversation like a reply in the chat; message_authors.via says it went by e-mail and via_address to
-- which address, so the Inbox shows it as such and the next person does not take it for a message the visitor read in
-- the chat. request_key: the key of the console's send (one per dialog), so a repeat returns the first e-mail instead of
-- sending another. Null: a reply in the chat (every row before, and every row a server of the previous version writes).
-- On message_authors, not messages, as in 061: messages keeps its row type. The address goes with the message (and the
-- conversation), under the conversation's retention.
-- tenants.mail_reply: the organization replies by e-mail from the Inbox (on by default; it works only where the server
-- sends e-mail). No default rewrites a row (constant defaults are stored once); the locks are waited for at most 5 s.
-- Rolling back leaves the columns unused.
SET LOCAL lock_timeout = '5s';
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS via text CHECK (via IN ('email'));
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS via_address text;
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS request_key text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS mail_reply boolean NOT NULL DEFAULT true;
