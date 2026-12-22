### Before you upgrade

- **Migration 099** adds `sso_configs.provider_omits_email_verified` (a constant default: no row is rewritten; the lock is waited for at most 5 s). Going back to 1.0.55 keeps the column, which 1.0.55 ignores, and loses the sign-in checks below: a provider's missing verification flag counts as verified again and the issuer of its answer is not checked. The owner's setting stays saved and applies again after the next upgrade.
- **Single sign-on with a provider that does not say whether an e-mail address is verified** (Microsoft Entra ID without its optional `xms_edov` claim, for example): a person invited who has not signed in yet is linked only once the provider says their address is verified. Ask your IT to send the claim, or have an owner tick **The provider never marks e-mail addresses as verified** for a provider that never says it. People who already signed in with single sign-on are not affected.
- **Each instance keeps one more database connection** (`DATABASE_POOL_MAX + 4` in all), for `/readyz`. The statement limit is sent as `statement_timeout` when a connection opens: behind PgBouncer, which refuses a parameter it does not know, the server stops at start and says so. Set `DATABASE_STATEMENT_TIMEOUT_MS=0` there, or list the parameter in PgBouncer's `ignore_startup_parameters` (either leaves statements without the limit). Going back to 1.0.55 loses nothing: it ignores the new settings.

### Changed

- **The server limits how long a database statement may run and how long a request waits for a database connection, and `/readyz` asks the database on a connection of its own.** A statement of a request or a background job that runs longer than `DATABASE_STATEMENT_TIMEOUT_MS` (60 s, the time a reverse proxy commonly waits for an answer) is stopped by PostgreSQL, and a request that finds every connection of the pool in use waits at most `DATABASE_POOL_WAIT_MS` (10 s) for one before it starts; either way it gets the server's usual 503 `busy` with `Retry-After: 5` and is counted in `ga_rejected_total` (`database_statement`, `database_wait`). Work already started (a request past that point, a job, an alert, an e-mail) waits for its connection and is never refused halfway, so a full pool neither loses an alert or an e-mail nor sends one twice. Migrations, vector index builds, maintenance tasks (retention, clean-ups, scheduled crawls), the conversations export and what takes longer the more there is (deleting a knowledge source, an assistant, a channel or an organization, erasing a person, changing who may see a source, removing the pages a sync no longer finds) run without the statement limit; maintenance tasks now run their statements on the connection that holds their lock, so they never wait for the pool. `/readyz` answers within `READYZ_TIMEOUT_MS` (2 s) whatever the pool is doing, and says not ready when the database does not answer in that time. `0` turns the statement or the wait limit off. During a rolling update, instances of both versions still run each maintenance task one at a time. The API's codes are unchanged.

### Fixes

- **Single sign-on: a provider's missing verification flag no longer counts as verified.** A first sign-in links an invitation, or creates an account, only through an e-mail address the provider says is verified (`email_verified`, or Microsoft Entra ID's optional `xms_edov`). For a provider that never says it, an owner ticks **The provider never marks e-mail addresses as verified** in the single sign-on settings (`providerOmitsEmailVerified` in `PUT /v1/admin/sso`, off by default; an address the provider says is not verified still never counts).
- **Single sign-on: a sign-in finishes with the provider and the settings it started with.** When an owner saves the single sign-on settings while someone is signing in, that sign-in says *the single sign-on settings changed while you were signing in; try again* instead of finishing with the new ones. The provider's answer is taken only from the provider the sign-in was sent to: its `iss` (RFC 9207) must name it, and a provider that says it always sends one must have sent it.

## Per i clienti

### Prima di aggiornare

- **Single sign-on (SSO) con un provider che non dice se l'indirizzo e-mail è verificato** (per esempio Microsoft Entra ID senza l'attestazione facoltativa `xms_edov`): una persona invitata che non ha ancora fatto l'accesso viene collegata solo quando il provider dice che il suo indirizzo è verificato. Chiedete al vostro reparto IT di inviare l'attestazione, oppure un proprietario spunta **Il provider non indica mai se gli indirizzi e-mail sono verificati**. Chi ha già fatto l'accesso con SSO non è toccato.

### Modifiche

- **Il server resta pronto anche quando il database è lento.** Un'operazione sul database che dura troppo viene fermata e la richiesta riceve un «riprova tra poco», invece di restare in attesa; il controllo di salute risponde comunque entro 2 secondi.

### Correzioni

- **Single sign-on (SSO) più sicuro.** Il primo accesso collega un invito o crea un account solo con un indirizzo e-mail che il provider dice verificato, e la risposta viene accettata solo dal provider a cui è stata chiesta. Se un proprietario cambia le impostazioni SSO mentre qualcuno sta accedendo, quella persona riceve l'invito a riprovare.
