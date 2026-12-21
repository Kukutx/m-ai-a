-- 1.0.55: an organization's lifecycle on a multi-tenant installation (platform API). Why it is suspended (jsonb
-- {category, text}, cleared on reactivation); a deletion scheduled days ahead and cancellable until then (the job
-- deletes it once the time has passed and it is still suspended); the daily token ceiling the provider sets for the
-- whole organization (null = none); and the recovery of access when no owner can sign in: a set-password link sent
-- only after a wait, to an owner on record, or to a new address that a second operator approved.
-- Additive: older versions ignore the columns and the table (after a rollback a scheduled deletion is never carried
-- out, the ceiling is not applied, recoveries waiting are not sent, and DELETE deletes at once again).
-- No default and no index on an existing table's column, so nothing is rewritten or scanned; every lock is waited for
-- at most 5 s (see 057), the new table's foreign keys' too: the migrations run in one transaction, which holds tenants.
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS suspension_reason jsonb;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deletion_scheduled_for timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deletion_requested_by text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS deletion_reason text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS daily_token_ceiling integer;

CREATE TABLE IF NOT EXISTS tenant_recoveries (
  id               text PRIMARY KEY,
  tenant_id        text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  -- Where the link goes. For an owner on record, that owner's account (the link sets its password); for a new
  -- address, the owner account made when the link is sent.
  email            text NOT NULL,
  user_id          text REFERENCES console_users(id) ON DELETE SET NULL,
  new_address      boolean NOT NULL DEFAULT false,
  written_request  text,
  reason           text NOT NULL,
  ticket           text NOT NULL,
  requested_by_id  text,
  requested_by     text NOT NULL,
  requested_at     timestamptz NOT NULL DEFAULT now(),
  approved_by_id   text,
  approved_by      text,
  approved_at      timestamptz,
  -- null until approved; the job sends the link once it has passed.
  send_after       timestamptz,
  sent_at          timestamptz,
  cancelled_by     text,
  cancelled_at     timestamptz
);
-- One open recovery per organization at a time.
CREATE UNIQUE INDEX IF NOT EXISTS tenant_recoveries_open ON tenant_recoveries (tenant_id) WHERE sent_at IS NULL AND cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS tenant_recoveries_due ON tenant_recoveries (send_after) WHERE sent_at IS NULL AND cancelled_at IS NULL;
