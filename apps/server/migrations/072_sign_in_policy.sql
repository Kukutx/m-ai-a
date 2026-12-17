-- 1.0.54: the sign-in policy of each organization (src/auth/signInPolicy.ts). NULL: no owner chose one, and the
-- installation's rules apply as before. Additive: older versions do not read the column; the triggers below keep the
-- session maximum and the provider's own rules under any version.
-- The new column has no default (no rewrite); each lock is waited for at most 5 s (then nothing changes and the server
-- stops, to be started again).
SET LOCAL lock_timeout = '5s';
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS sign_in_policy jsonb;

-- No console session outlives its organization's maximum: every new row (a password or single sign-on sign-in, a
-- session in the browser's cookie, a key's session) is shortened to its start plus `sessionHours`. The organization is
-- the person's or the key's. Changing the policy shortens the rows already there (changeSignInPolicy).
CREATE OR REPLACE FUNCTION console_session_policy() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  max_hours int;
BEGIN
  SELECT (t.sign_in_policy ->> 'sessionHours')::int INTO max_hours
  FROM tenants t
  WHERE t.id = coalesce(
    (SELECT u.tenant_id FROM console_users u WHERE u.id = NEW.user_id),
    (SELECT k.tenant_id FROM admin_keys k WHERE k.id = NEW.key_id));
  IF max_hours IS NOT NULL AND max_hours > 0 THEN
    NEW.expires_at := least(NEW.expires_at, NEW.created_at + make_interval(hours => max_hours));
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS console_sessions_policy ON console_sessions;
CREATE TRIGGER console_sessions_policy BEFORE INSERT ON console_sessions
  FOR EACH ROW EXECUTE FUNCTION console_session_policy();

-- The provider's own organization (`kind = 'platform'`, where the column exists) always has these rules: a second
-- factor for everyone from the first sign-in, sessions of 8 hours at most, 30 minutes with no console open. Written
-- whatever writes the row, so no owner of it and no other version can loosen them. The values are PLATFORM in
-- src/auth/signInPolicy.ts.
CREATE OR REPLACE FUNCTION tenants_platform_sign_in() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF to_jsonb(NEW) ->> 'kind' = 'platform' THEN
    NEW.sign_in_policy := '{"preset": "platform", "secondFactor": "everyone", "graceDays": 0, "adminGraceDays": 0, "sessionHours": 8, "idleMinutes": 30}'::jsonb;
  ELSIF NEW.sign_in_policy ->> 'preset' = 'platform' THEN
    -- Only the provider's organization has these rules: another one goes back to the installation's.
    NEW.sign_in_policy := NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tenants_platform_sign_in ON tenants;
CREATE TRIGGER tenants_platform_sign_in BEFORE INSERT OR UPDATE ON tenants
  FOR EACH ROW EXECUTE FUNCTION tenants_platform_sign_in();

-- A provider's organization made before this migration gets its rules now (the trigger writes them).
UPDATE tenants SET sign_in_policy = sign_in_policy WHERE to_jsonb(tenants) ->> 'kind' = 'platform';
