-- 1.0.55: an anonymous visitor id of a widget closed to one conversation. When a visitor keeps a conversation on their
-- device with the question at the first close, the id the device keeps is closed to it: it can start no other
-- conversation, and the visitor routes read no other through it. Closed only while the id owns exactly that
-- conversation, counted under the lock conversation creation takes too (store.ts closeIdentity, createConversation).
-- Never lifted, also when the conversation is deleted. The key is the owner of chat.ts: tenant, widget and subject.
-- `until`: the end of the days the widget keeps it on the device, as the server read them; `revoked_at`: the visitor
-- deleted it from the device. Safe to run again. The lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS closed_identities (
  tenant_id       text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  widget_id       text NOT NULL REFERENCES widgets(id) ON DELETE CASCADE,
  subject_id      text NOT NULL,
  conversation_id text NOT NULL,
  until           timestamptz NOT NULL,
  revoked_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, widget_id, subject_id)
);
