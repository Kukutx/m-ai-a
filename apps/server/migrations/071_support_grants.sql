-- 1.0.55: support access (SUPPORT_ACCESS, off by default). A named operator of the platform organization asks to enter
-- a customer's console; an owner of the customer approves or denies; an approved grant lets that operator open support
-- sessions until it ends. The customer's rule is in support_policies (no row: owner_approves).
-- A grant keeps the operator's id and name as they were: the record outlives the operator's account, so no foreign key
-- to console_users. A support session belongs to the operator's own console session (bearer): signing out, or the
-- session ending, removes it (ON DELETE CASCADE). Everything goes with the customer's organization.
-- New tables only, plus foreign keys to tenants and console_sessions: the lock is waited for at most 5 s (see 057).
-- Rolling back: an older server never reads these tables; support sessions are refused there (unknown prefix).
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS support_policies (
  tenant_id      text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  mode           text NOT NULL DEFAULT 'owner_approves' CHECK (mode IN ('owner_approves', 'standing_configuration', 'off')),
  standing_until timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text,
  CHECK ((mode = 'standing_configuration') = (standing_until IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS support_grants (
  id                     text PRIMARY KEY,
  tenant_id              text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  operator_id            text NOT NULL,
  operator_name          text NOT NULL,
  scope                  text NOT NULL CHECK (scope IN ('configuration', 'conversations', 'write')),
  sites                  text[],
  hours                  integer NOT NULL CHECK (hours BETWEEN 1 AND 8760),
  requested_scope        text NOT NULL CHECK (requested_scope IN ('configuration', 'conversations', 'write')),
  requested_sites        text[],
  requested_hours        integer NOT NULL CHECK (requested_hours BETWEEN 1 AND 8760),
  reason                 text NOT NULL,
  ticket                 text,
  -- requested, approved (active until expires_at), denied, cancelled, revoked, ended; "expired" is read from the times.
  status                 text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'denied', 'cancelled', 'revoked', 'ended')),
  requested_at           timestamptz NOT NULL DEFAULT now(),
  request_expires_at     timestamptz NOT NULL,
  decided_at             timestamptz,
  decided_by_id          text,
  decided_by_name        text,
  standing               boolean NOT NULL DEFAULT false,
  -- What the owner approved, as the page showed it: the controller's documented instruction (GDPR art. 28(3)(a)).
  instruction            jsonb,
  starts_at              timestamptz,
  expires_at             timestamptz,
  extension_hours        integer,
  extension_reason       text,
  extension_requested_at timestamptz,
  ended_at               timestamptz,
  ended_by_kind          text CHECK (ended_by_kind IN ('owner', 'operator', 'system')),
  ended_by_id            text,
  ended_by_name          text,
  end_reason             text,
  CHECK (status <> 'approved' OR (starts_at IS NOT NULL AND expires_at IS NOT NULL)),
  CHECK (scope <> 'write' OR sites IS NULL),
  CHECK ((extension_hours IS NULL) = (extension_requested_at IS NULL))
);
CREATE INDEX IF NOT EXISTS support_grants_tenant ON support_grants (tenant_id, id);
CREATE INDEX IF NOT EXISTS support_grants_operator ON support_grants (operator_id) WHERE status IN ('requested', 'approved');

CREATE TABLE IF NOT EXISTS support_sessions (
  id               text PRIMARY KEY,
  token_hash       bytea NOT NULL UNIQUE,
  grant_id         text NOT NULL REFERENCES support_grants(id) ON DELETE CASCADE,
  tenant_id        text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  operator_id      text NOT NULL,
  operator_session bytea NOT NULL REFERENCES console_sessions(token_hash) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  -- Unused this long (SUPPORT_IDLE_MINUTES when it opened), it ends: a tab closed without leaving does not stay open.
  idle_minutes     integer NOT NULL DEFAULT 30 CHECK (idle_minutes BETWEEN 1 AND 1440),
  ip               text,
  user_agent       text
);
CREATE INDEX IF NOT EXISTS support_sessions_grant ON support_sessions (grant_id);
CREATE INDEX IF NOT EXISTS support_sessions_operator_session ON support_sessions (operator_session);
