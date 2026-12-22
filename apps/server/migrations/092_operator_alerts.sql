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

-- How many times the handling of a request changed (who handles it, since when, asked for, handed back, closed): raised
-- under the request's row lock by every such change, whatever writes it, and by every take-over even when it changes
-- nothing else. The console's «Mark as resolved» compares it (the request's `assignment`), so a take-over is never taken
-- for an earlier one. Additive: older versions do not read it, and the trigger only raises the number.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS assignment_rev integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION conversations_assignment_rev() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.assignment_rev := OLD.assignment_rev + 1;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS conversations_assignment_rev ON conversations;
CREATE TRIGGER conversations_assignment_rev
  BEFORE UPDATE OF mode, assignee_id, assignee_key_id, assigned_at, handoff_at, handoff_released_at, handoff_resolved_at, assignment_rev
  ON conversations FOR EACH ROW
  WHEN ((OLD.mode, OLD.assignee_id, OLD.assignee_key_id, OLD.assigned_at, OLD.handoff_at, OLD.handoff_released_at, OLD.handoff_resolved_at, OLD.assignment_rev)
    IS DISTINCT FROM (NEW.mode, NEW.assignee_id, NEW.assignee_key_id, NEW.assigned_at, NEW.handoff_at, NEW.handoff_released_at, NEW.handoff_resolved_at, NEW.assignment_rev))
  EXECUTE FUNCTION conversations_assignment_rev();

-- Who closed the request: the name in the console of the person on the team, or the name of the key, that closed it,
-- shown with «Resolved». NULL when nobody did (nobody joined in time, the person cancelled, an idle channel), while the
-- request is open again, and for requests closed before 1.0.55.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS handoff_resolved_by text;
