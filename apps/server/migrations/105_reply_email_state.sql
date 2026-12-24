-- 1.0.55: what a reply by e-mail (101) needs besides `via`. via_address: the address it went to, so the console shows it to
-- those who reply to visitors. request_key: the key of the console's send (one per dialog), unique per conversation and
-- author, so a repeat returns the first e-mail instead of sending another. via_state: 'sending' while the mail server has
-- it, 'uncertain' when the mail server did not confirm it (a timeout, a lost connection): it may have gone out, so the
-- console says so and nothing sends it again; null once sent. The address goes with the message (and the conversation),
-- under the conversation's retention.
-- tenants.mail_reply: the organization replies by e-mail from the Inbox (on by default; it works only where the server
-- sends e-mail). No default rewrites a row (constant defaults are stored once); the locks are waited for at most 5 s, and
-- the index holds only rows with a key (none before this version). Rolling back leaves the columns unused.
SET LOCAL lock_timeout = '5s';
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS via_address text;
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS request_key text;
ALTER TABLE message_authors ADD COLUMN IF NOT EXISTS via_state text CHECK (via_state IN ('sending', 'uncertain'));
CREATE UNIQUE INDEX IF NOT EXISTS message_authors_request_key ON message_authors (conversation_id, author_id, request_key) WHERE request_key IS NOT NULL;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS mail_reply boolean NOT NULL DEFAULT true;
