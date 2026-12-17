-- 1.0.55: a single sign-on provider that never says whether an e-mail address is verified (it sends no
-- `email_verified`). When on, such a provider's addresses count as verified when it says nothing about them, to link
-- an invitation or create an account on first sign-in; one it says is not verified never counts. Off by default: an
-- address the provider says nothing about is not a verified one. Only an owner turns it on (`sso.settings`).
-- Additive: older versions ignore it. A constant default is stored in the catalogue, so no row is rewritten; the lock
-- is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE sso_configs ADD COLUMN IF NOT EXISTS provider_omits_email_verified boolean NOT NULL DEFAULT false;
