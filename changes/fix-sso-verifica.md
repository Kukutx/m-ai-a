### Before you upgrade

- **Migration 078** adds `sso_configs.provider_omits_email_verified` (a constant default: no row is rewritten; the lock is waited for at most 5 s).
- **Single sign-on with a provider that does not say whether an e-mail address is verified** (Microsoft Entra ID without its optional `xms_edov` claim, for example): a person invited who has not signed in yet is linked only once the provider says their address is verified. Ask your IT to send the claim, or have an owner tick **The provider never marks e-mail addresses as verified** for a provider that never says it. People who already signed in with single sign-on are not affected.

### Fixes

- **Single sign-on: a provider's missing verification flag no longer counts as verified.** A first sign-in links an invitation, or creates an account, only through an e-mail address the provider says is verified (`email_verified`, or Microsoft Entra ID's optional `xms_edov`). For a provider that never says it, an owner ticks **The provider never marks e-mail addresses as verified** in the single sign-on settings (`providerOmitsEmailVerified` in `PUT /v1/admin/sso`, off by default; an address the provider says is not verified still never counts).
- **Single sign-on: a sign-in finishes with the provider and the settings it started with.** When an owner saves the single sign-on settings while someone is signing in, that sign-in says *the single sign-on settings changed while you were signing in; try again* instead of finishing with the new ones. The provider's answer is taken only from the provider the sign-in was sent to: its `iss` (RFC 9207) must name it, and a provider that says it always sends one must have sent it.
