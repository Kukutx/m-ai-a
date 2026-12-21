-- 1.0.55: alerts to the people who answer requests, on a computer where they turned them on, also while the console is
-- closed (Web Push). One row per browser, kept only while the console sign-in it was turned on with lasts: signing out,
-- the sign-in ending or the person being removed deletes it. The browser's push address and keys are stored encrypted
-- with SECRET_KEY (the address lets anyone send to that browser); its hash finds a browser that turns them on again.
-- No conversation text is stored. Additive: older versions ignore the table (after a rollback no alert is sent).
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS operator_push_devices (
  id            text PRIMARY KEY,
  tenant_id     text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id       text NOT NULL REFERENCES console_users(id) ON DELETE CASCADE,
  session_hash  bytea NOT NULL UNIQUE REFERENCES console_sessions(token_hash) ON DELETE CASCADE,
  endpoint_hash bytea NOT NULL UNIQUE,
  subscription  text NOT NULL,
  -- The language of the alert's words: the console's language when it was turned on.
  language      text NOT NULL DEFAULT 'en',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_sent_at  timestamptz,
  -- Sends refused in a row (not counting a gone browser, which is deleted at once).
  failures      integer NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS operator_push_devices_user ON operator_push_devices (tenant_id, user_id);
