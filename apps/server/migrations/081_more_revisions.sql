-- 1.0.55: the revision check of 064 for the other forms people save: model connections and model orders, webhooks,
-- console users, the organization's settings, its operator hours, its take-over greeting and its single sign-on, and
-- the installation's settings (vendor, sign-in page, console theme). Each save of what the form's edit route writes adds
-- 1, under the lock the save takes; an edit sent with an older one is refused (409 `changed`) instead of writing over
-- the newer save. The organization's four forms each have their own counter on its row, so that saving the hours does
-- not refuse a settings form open meanwhile. A single sign-on removal raises its counter too: the configuration's own
-- row is deleted then.
-- Additive: rows there now start at 0; older versions ignore the columns. After a rollback their saves leave them as
-- they are, so a form opened before such a save and saved after the next update is not warned about it.
-- A constant default is stored once in the catalogue: nothing is rewritten or scanned, and no index is built. Each table
-- is locked for a moment; the wait for each lock stops after 5 s (then nothing changes and the server stops, to be
-- started again).
SET LOCAL lock_timeout = '5s';
ALTER TABLE model_connections ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE model_orders ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE webhooks ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE console_users ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
-- Last: every request reads its organization's row, so its lock is held for the shortest time, until the commit.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS settings_revision integer NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS operator_hours_revision integer NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS greeting_revision integer NOT NULL DEFAULT 0;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sso_revision integer NOT NULL DEFAULT 0;
