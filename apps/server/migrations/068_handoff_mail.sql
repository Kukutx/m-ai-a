-- 1.0.55: an e-mail to the office when a person waits for the team. Two new tables, empty: nothing existing changes.
-- Their foreign keys lock tenants and conversations briefly (against writes, not reads); the lock is waited for at most
-- 5 s (then nothing changes and the server stops, to be started again). Rolling back leaves the tables unused: no e-mail
-- is sent, the addresses stay in the table and are used again after upgrading once more.
SET LOCAL lock_timeout = '5s';

-- The office's addresses, one row per organization that saved some (no row, or no address: nothing is sent).
CREATE TABLE IF NOT EXISTS handoff_mail_settings (
  tenant_id        text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  addresses        text[] NOT NULL DEFAULT '{}',
  -- Minutes from the start of a wait to its one reminder; null: no reminder.
  reminder_minutes integer,
  -- When the list went from empty to some addresses: requests that started waiting before are not mailed about.
  since            timestamptz,
  -- When the last e-mail went: the next one waits at least two minutes, so a burst of requests is one e-mail.
  last_sent_at     timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- What was mailed about one conversation's current request; a row for an earlier request (requested_at older than the
-- conversation's handoff_at) counts as none. Gone with the conversation.
CREATE TABLE IF NOT EXISTS handoff_mail_sent (
  conversation_id text PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  tenant_id       text NOT NULL,
  requested_at    timestamptz NOT NULL,
  -- The first e-mail about this request: someone waits, or left a contact.
  first_at        timestamptz,
  -- The time of the contact mailed about (the `at` of conversations.handoff_contact), so a new contact is mailed again.
  contact_at      text,
  reminded_at     timestamptz
);
