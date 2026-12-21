-- 1.0.55: a photo or document a person sends on a channel can reach the person of the team handling the chat (with the
-- widget's files to a person on). How the provider names the file ({"ref", "mime", "name"}) waits here with the
-- incoming message until it is fetched, and goes with the message's text once the message is in the conversation.
-- Additive: a nullable column, no rewrite of the table; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE channel_inbound ADD COLUMN IF NOT EXISTS media jsonb;
