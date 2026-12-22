-- 1.0.55: the platform organization and its operators (the provider's staff), named platform keys, and the grant id of
-- an audit entry made through support access.
-- - tenants.kind: 'customer' (every existing row) or 'platform', at most one platform row. The platform organization
--   cannot be suspended, deleted or turned into a customer, nor a customer into it.
-- - tenants.management: whether the provider manages a customer for it ('managed') or sees its state only.
-- - console_users.platform_role: set exactly on the people of the platform organization; a customer's people never
--   hold one. One address is never both an operator's and a customer's person.
-- - The platform organization holds no admin or MCP keys and creates no accounts at a first single sign-on.
-- - platform_keys: keys for automation of the platform API, with a role and an expiry; only their hash is stored.
-- audit_log gains the support grant of an entry and, in the platform log, the customer it was about.
-- Rolling back: an older server ignores the columns and the table; the triggers keep holding for it, so its customer
-- invitations to an operator's address and its writes to the platform organization are refused (as 500s). The
-- platform organization's people cannot use /v1/platform there (only the shared token works).
-- tenants and console_users are small: the checks scan them once; the lock is waited for at most 5 s.
-- audit_log comes first: its index is built before any lock on tenants is taken, so the organizations stay readable
-- while it builds (every pending migration runs in one transaction, and each lock is held until it ends).
SET LOCAL lock_timeout = '5s';

ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS support_grant_id text;
-- An entry of the platform log names the customer it was about; no foreign key, so it outlives the customer.
ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS about_tenant_id text;
-- Migrations run in a transaction, so CONCURRENTLY is not available here; on a large audit_log, create the index by
-- hand first with CREATE INDEX CONCURRENTLY under this name (IF NOT EXISTS then skips it). Only platform-log entries
-- have about_tenant_id, so the index starts empty, but building it still reads the whole table.
CREATE INDEX IF NOT EXISTS audit_log_about_tenant ON audit_log (tenant_id, about_tenant_id, id DESC) WHERE about_tenant_id IS NOT NULL;

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'customer';
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_kind_check;
ALTER TABLE tenants ADD CONSTRAINT tenants_kind_check CHECK (kind IN ('customer', 'platform'));
CREATE UNIQUE INDEX IF NOT EXISTS tenants_one_platform ON tenants (kind) WHERE kind = 'platform';
-- How the provider looks after a customer: 'status_only' (every existing row and the default: its state and health
-- only) or 'managed' (the customer entrusted its management to the provider: operators may enter its console through
-- support access, each entry and action in both logs). Set by an operator; nothing changes until someone sets it.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS management text NOT NULL DEFAULT 'status_only';
ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_management_check;
ALTER TABLE tenants ADD CONSTRAINT tenants_management_check CHECK (management IN ('status_only', 'managed'));
-- Who set the mode last (an operator's name, or the key or token that did) and when: the customer's support access
-- page and its owners' e-mail say it, and each grant the management approves keeps it.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS management_set_by text;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS management_set_at timestamptz;
-- An owner or admin of a managed customer revoked an entry: no new entry is approved by the management until an owner
-- allows it again, or the provider sets the mode again (its owners are told by e-mail). Null: not stopped.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS management_paused_at timestamptz;
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS management_paused_by text;

ALTER TABLE console_users ADD COLUMN IF NOT EXISTS platform_role text;
ALTER TABLE console_users DROP CONSTRAINT IF EXISTS console_users_platform_role_check;
ALTER TABLE console_users ADD CONSTRAINT console_users_platform_role_check
  CHECK (platform_role IS NULL OR platform_role IN ('platform_owner', 'operations', 'support', 'billing', 'viewer'));
CREATE INDEX IF NOT EXISTS console_users_lower_email ON console_users (lower(email));

CREATE TABLE IF NOT EXISTS platform_keys (
  id           text PRIMARY KEY,
  name         text NOT NULL,
  role         text NOT NULL CHECK (role IN ('operations', 'billing', 'viewer')),
  key_hash     bytea NOT NULL UNIQUE,
  prefix       text NOT NULL,
  created_by   text REFERENCES console_users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at   timestamptz
);

-- The platform organization stays what it is: active, present, of its kind; no tenant changes kind.
CREATE OR REPLACE FUNCTION tenants_platform_rule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.kind = 'platform' THEN
      RAISE EXCEPTION 'the platform organization cannot be deleted' USING ERRCODE = 'P0001', DETAIL = 'platform_organization';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.kind IS DISTINCT FROM OLD.kind THEN
    RAISE EXCEPTION 'an organization keeps its kind' USING ERRCODE = 'P0001', DETAIL = 'platform_organization';
  END IF;
  IF NEW.kind = 'platform' AND NEW.status <> 'active' THEN
    RAISE EXCEPTION 'the platform organization cannot be suspended' USING ERRCODE = 'P0001', DETAIL = 'platform_organization';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS tenants_platform_rule ON tenants;
CREATE TRIGGER tenants_platform_rule BEFORE INSERT OR UPDATE OR DELETE ON tenants
  FOR EACH ROW EXECUTE FUNCTION tenants_platform_rule();

-- A platform role exactly on the platform organization's people; an address is an operator's or a customer's person's.
CREATE OR REPLACE FUNCTION console_users_platform_rule() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  k text;
BEGIN
  -- Writes of one address wait for each other (whatever the organization), so two at once cannot both pass the check.
  PERFORM pg_advisory_xact_lock(hashtext('console_users.email'), hashtext(lower(NEW.email)));
  SELECT kind INTO k FROM tenants WHERE id = NEW.tenant_id;
  IF k = 'platform' THEN
    IF NEW.platform_role IS NULL THEN
      RAISE EXCEPTION 'a person of the platform organization holds a platform role' USING ERRCODE = 'P0001', DETAIL = 'platform_role_required';
    END IF;
    IF EXISTS (SELECT 1 FROM console_users u JOIN tenants t ON t.id = u.tenant_id
               WHERE t.kind <> 'platform' AND lower(u.email) = lower(NEW.email)) THEN
      RAISE EXCEPTION 'a customer organization has this address' USING ERRCODE = 'P0001', DETAIL = 'address_in_customer';
    END IF;
  ELSE
    IF NEW.platform_role IS NOT NULL THEN
      RAISE EXCEPTION 'only the platform organization''s people hold a platform role' USING ERRCODE = 'P0001', DETAIL = 'platform_role_outside';
    END IF;
    IF EXISTS (SELECT 1 FROM console_users u JOIN tenants t ON t.id = u.tenant_id
               WHERE t.kind = 'platform' AND lower(u.email) = lower(NEW.email)) THEN
      RAISE EXCEPTION 'this address is an operator''s' USING ERRCODE = 'P0001', DETAIL = 'address_is_operator';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS console_users_platform_rule ON console_users;
CREATE TRIGGER console_users_platform_rule BEFORE INSERT OR UPDATE OF tenant_id, email, platform_role ON console_users
  FOR EACH ROW EXECUTE FUNCTION console_users_platform_rule();

-- No admin or MCP keys in the platform organization (an admin key acts as an owner and opens /mcp).
CREATE OR REPLACE FUNCTION admin_keys_platform_rule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tenants WHERE id = NEW.tenant_id AND kind = 'platform') THEN
    RAISE EXCEPTION 'the platform organization holds no admin keys' USING ERRCODE = 'P0001', DETAIL = 'platform_organization';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS admin_keys_platform_rule ON admin_keys;
CREATE TRIGGER admin_keys_platform_rule BEFORE INSERT OR UPDATE OF tenant_id ON admin_keys
  FOR EACH ROW EXECUTE FUNCTION admin_keys_platform_rule();

-- The platform organization's single sign-on creates no accounts by itself.
CREATE OR REPLACE FUNCTION sso_configs_platform_rule() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.auto_provision_role IS NOT NULL AND EXISTS (SELECT 1 FROM tenants WHERE id = NEW.tenant_id AND kind = 'platform') THEN
    RAISE EXCEPTION 'the platform organization''s single sign-on creates no accounts' USING ERRCODE = 'P0001', DETAIL = 'platform_auto_provision';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sso_configs_platform_rule ON sso_configs;
CREATE TRIGGER sso_configs_platform_rule BEFORE INSERT OR UPDATE ON sso_configs
  FOR EACH ROW EXECUTE FUNCTION sso_configs_platform_rule();
