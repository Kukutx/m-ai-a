-- 1.0.49: the leave-a-contact form. What the visitor left for the latest request for a person (e-mail or phone and an
-- optional message, as JSON: {email, phone, message, at}); null = none. On the conversation's row, so it is deleted with
-- the conversation (retention, erasure). Additive: older versions ignore it (after a rollback the Inbox no longer shows
-- the contact; the webhook already sent it).
-- No default and no index: nothing is rewritten or scanned; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_contact jsonb;
