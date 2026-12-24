-- 1.0.59: the invitation of a new customer's first owner (POST /v1/platform/tenants with `owner`), one row for each
-- organization made that way. The link itself stays in console_password_links, where an expired one is deleted; this row
-- is what lets the provider's console say, after that too, that nobody took the invitation up, that it expired or that
-- its e-mail did not leave, send it again in the same language, and answer a repeated request with the customer it made.
-- No address here: the person's is in console_users, and the row goes with the person or the organization.
-- Additive: older versions ignore the table. Rollback: customers and invitations already made stay as they are and their
-- links work; the older provider console does not show the invitation.
-- Locks waited for at most 5 s, then nothing changes and the server stops, to be started again.
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS tenant_owner_invitations (
  tenant_id       text PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  user_id         text NOT NULL,
  language        text NOT NULL CHECK (language IN ('en', 'it', 'zh')),
  -- As its latest link's.
  expires_at      timestamptz NOT NULL,
  -- The latest link's e-mail: due since (saved with the link, so a sending cut short is seen), when it left, or when it
  -- failed. All null: the server sends no e-mail, the link was handed over.
  mail_due_at     timestamptz,
  mail_sent_at    timestamptz,
  mail_failed_at  timestamptz,
  -- Who asked and their key for this creation, and a hash of what they asked for.
  request_key     text UNIQUE,
  request_hash    text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, user_id) REFERENCES console_users (tenant_id, id) ON DELETE CASCADE
);
