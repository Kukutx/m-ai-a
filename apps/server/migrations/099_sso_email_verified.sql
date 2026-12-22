-- 1.0.56: a single sign-on provider that never says whether an e-mail address is verified (it sends no
-- `email_verified`): the issuer an owner said it of. While it is the saved issuer, its addresses count as verified when
-- it says nothing about them, to link an invitation or create an account on first sign-in; one it says is not verified
-- never counts. NULL by default: an address the provider says nothing about is not a verified one. Only an owner sets it
-- (`sso.settings`). The issuer and not a yes or no: another provider saved by an older version, which does not know the
-- column, does not take over what was said of the one before.
-- Additive: older versions ignore it. Without a default no row is rewritten; the lock is waited for at most 5 s (see 057).
SET LOCAL lock_timeout = '5s';
ALTER TABLE sso_configs ADD COLUMN IF NOT EXISTS omits_email_verified_issuer text;
