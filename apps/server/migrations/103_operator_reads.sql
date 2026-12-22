-- 1.0.55: e-mail reminders to the people who answer requests, and what each of them has read. Additive: older versions
-- ignore both tables (after a rollback no reminder is sent; the console's read marks are refused and change nothing).
SET LOCAL lock_timeout = '5s';

-- A person who turned on the e-mail reminder (one row per person; none: off, the default). `since`: when it was turned
-- on (only requests that wait from then on are reminded of); `language`: the console's language then, for the e-mail;
-- `refused_at`, `refusals`: when the mail server last refused their reminder and how many times in a row (the person is
-- left out for a while that grows with each refusal; cleared by one that is sent).
CREATE TABLE IF NOT EXISTS operator_reminders (
  user_id     text PRIMARY KEY REFERENCES console_users(id) ON DELETE CASCADE,
  tenant_id   text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  language    text NOT NULL DEFAULT 'en',
  since       timestamptz NOT NULL DEFAULT now(),
  refused_at  timestamptz,
  refusals    integer NOT NULL DEFAULT 0
);

-- What one person has seen of one conversation: `read_at`, the time of the newest thing the console showed them when
-- they had it open in front of them (a request, a message); `reminded_at`, when an e-mail reminder about it last went
-- to them (at most once for each time the request waits). Deleted with the person and with the conversation. No
-- conversation text.
CREATE TABLE IF NOT EXISTS operator_reads (
  user_id          text NOT NULL REFERENCES console_users(id) ON DELETE CASCADE,
  conversation_id  text NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  tenant_id        text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  read_at          timestamptz,
  reminded_at      timestamptz,
  PRIMARY KEY (user_id, conversation_id)
);
CREATE INDEX IF NOT EXISTS operator_reads_conversation ON operator_reads (conversation_id);
SET LOCAL lock_timeout = DEFAULT;
