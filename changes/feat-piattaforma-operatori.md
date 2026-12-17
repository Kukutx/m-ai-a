### Before you upgrade

- **Migration 069** adds the organization kind (`tenants.kind`, every existing one a `customer`), the platform role of operators (`console_users.platform_role`), the table `platform_keys` and two columns of the audit log (`support_grant_id`, `about_tenant_id`), with rules in the database: one platform organization at most, never suspended or deleted; a platform role only on its people; one address never both an operator's and a customer's person's; no admin keys and no accounts made by single sign-on in the platform organization. Nothing is rewritten; the lock is waited for at most 5 s. Going back to 1.0.54 leaves them unused, but the rules stay: there, inviting a customer's person with an operator's address, or suspending or deleting the platform organization (which 1.0.54 lists as one more tenant), fails with `500`, and operators cannot use the platform API (the shared token still works) ([operations](docs/operations.md#tenants)).
- **The audit log has two new actor types**, `operator` (the provider's operator or platform key) and `support` (support access, with `actor.grantId`), in the API and in `audit.recorded` webhooks. A consumer that accepts only `user`, `api_key` and `system` should show an unknown type as it comes ([API](docs/api.md#audit-log)).

### New

- **The provider's staff sign in as themselves, with a role.** Operators are the people of one reserved *platform organization*: they sign in to the console like anyone else, need a second factor (an authenticator app or a passkey) before using the platform API, and hold one platform role: `platform_owner`, `operations`, `support`, `billing` or `viewer`. Each `/v1/platform` route declares the permission it needs (`x-platform-permission` in OpenAPI); a role without it gets `403 platform_permission`. Operators are invited, changed and removed only through `/v1/platform/operators`, never through a console; a new role, disabling or removing ends their sessions at once, and the last enabled platform owner cannot be lost. The shared `PLATFORM_ADMIN_TOKEN` invites the first platform owner. An operator never reaches a customer's `/v1/admin`: their own organization's console answers only My account, Team (read), Audit and Settings (`403 platform_route` otherwise), and a customer's people never reach `/v1/platform` (`403 platform_operator`). Marked calls on an operator's session in `Authorization` carry a current authenticator code in `x-m-ai-a-code`. `GET /v1/platform/me` says who is calling ([API](docs/api.md#platform-api)).
- **Named platform keys for automation** (`ga_platform_…`): one role (`operations`, `billing` or `viewer`), 90 days by default (at most 365), revoked at once, each named in the logs. They open `/v1/platform` only, never a customer's `/v1/admin` or `/mcp`.
- **The platform log.** `GET /v1/platform/log` lists every action of operators, platform keys, the shared token and the platform's scheduled jobs, newest first, with the customer each was about, filtered by customer, actor, action (or its prefix) and time. An action about a customer is also in that customer's own audit log, named after the operator who took it.
- **`PLATFORM_API=on|off`** turns the platform API on or off by itself. Unset, it is on exactly when `PLATFORM_ADMIN_TOKEN` is set, as before; `on` serves operators and platform keys without the token; `off` answers `404` on every `/v1/platform` route ([configuration](docs/configuration.md)).

### Changed

- **The shared platform token is for scripts.** It keeps what it could do before, and gains none of the new powers: no support access, person search, exports, or managing of operators and keys. It alone still issues recovery admin keys.
- **An address that sends 30 wrong platform credentials in 15 minutes is refused** (`429`) before its next one is checked, and each caller makes at most 600 platform calls a minute.
- **Only customers count as the installation's organizations**: the sign-in page's brand, the single sign-on default, the shared vendor settings, seeding, the template gallery and the weekly digest leave the platform organization out, and `/v1/platform/tenants` never lists it.

## Per i clienti

### Novità

- **Il registro attività dice chi del fornitore ha agito.** Le azioni del fornitore sulla vostra organizzazione (sospensione, riattivazione, chiave di recupero, dati del fornitore, pagina di accesso, tema) compaiono nel registro attività con l'indirizzo della persona del fornitore che le ha fatte, come «operatore», distinte da quelle delle vostre persone.

### Modifiche

- **L'indirizzo di una persona del fornitore non si invita nella vostra organizzazione.** Il personale del fornitore ha un proprio accesso separato: un invito con il suo indirizzo e-mail viene rifiutato.
