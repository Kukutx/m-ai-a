### Before you upgrade

- **Migration 072** adds `tenants.sign_in_policy` (no default: nothing is rewritten) and two triggers: a new console session never outlasts its organization's maximum, and the provider's own organization (`tenants.kind = 'platform'`, where that column exists) always has its fixed rules. Going back to an earlier version leaves the column unread, but the triggers stay: sessions keep the organization's maximum.

### New

- **A sign-in policy per organization.** Owners choose **Standard** (today's rules), **Strict** (two-step verification for everyone: 3 days to set it up, at once for someone made Owner or Admin; sessions of up to 8 hours; signed out after 30 minutes with no console open) or **Custom**, each rule no looser than the server's own (`CONSOLE_SESSION_HOURS`, `CONSOLE_IDLE_MINUTES`, 7 days). The classic console's card is under **Team and sign-in**; the new console's is on its Team page. Nobody is locked out: people without two-step verification set it up at their next sign-in, and may postpone it until the day the policy gives them. An Owner who signs in with a password must have two-step verification before changing the policy. Sessions older than a new, shorter maximum end when it is saved. The provider's own organization keeps fixed rules. API: `GET`/`PUT /v1/admin/settings/sign-in-policy`, with read routes under `/v1/platform` ([api.md](docs/api.md#sign-in-policy)).
- **Owners are told of security changes by e-mail.** With mail set up, every enabled Owner gets an e-mail when any of these changes: an admin API key is created or revoked, someone becomes an Owner or stops being one, single sign-on changes or is removed, or the sign-in policy changes. The e-mail names who made the change. It never contains a key or a secret.

### Changed

- **The set-up of two-step verification says the organization asks for it.** The sign-in step and **My account** no longer say it is only for Owners and Admins, since a sign-in policy may ask everyone.

## Per i clienti

### Novità

- **Regole di accesso per ogni organizzazione.** In **Utenti e accesso** un Proprietario sceglie **Standard** (le regole di sempre), **Rigoroso** (verifica in due passaggi per tutti, sessioni di al massimo 8 ore, disconnessione dopo 30 minuti senza la console aperta) o **Personalizzato**, sempre entro i limiti del server. Nessuno resta fuori: chi non ha ancora la verifica in due passaggi la attiva al prossimo accesso e può rimandarla fino al giorno indicato dalle regole.
- **I Proprietari ricevono un'e-mail per ogni cambiamento di sicurezza.** Quando viene creata o revocata una chiave API di amministrazione, quando qualcuno diventa Proprietario o smette di esserlo, quando cambia il single sign-on o cambiano le regole di accesso, ogni Proprietario riceve un'e-mail che dice chi ha fatto il cambiamento.
