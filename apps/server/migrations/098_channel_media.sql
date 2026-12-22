-- 1.0.55: a photo or document a person sends on a channel can reach the person of the team handling the chat (with the
-- widget's files to a person on). How the provider names the file ({"ref", "mime", "name"}) waits here with the
-- incoming message until it is fetched, and goes with the message's text once the message is in the conversation.
-- Additive: a nullable column, no rewrite of the table; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE channel_inbound ADD COLUMN IF NOT EXISTS media jsonb;

-- A person erased by chat command (1.0.55): their thread and its rows go, and so would the record of the provider's
-- message ids that drops a repeated delivery. What stays, for as long as a repeat can come (DEDUPE_DAYS), is only a hash
-- of the address and when it was erased: a delivery for that address sent before then is dropped, so neither a second
-- tap on the confirmation nor a provider's repeat brings the person back. New table, no lock on existing ones.
CREATE TABLE IF NOT EXISTS channel_erasures (
  tenant_id    text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  widget_id    text NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  address_hash text NOT NULL,
  erased_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (widget_id, address_hash)
);
CREATE INDEX IF NOT EXISTS channel_erasures_at ON channel_erasures (erased_at);
