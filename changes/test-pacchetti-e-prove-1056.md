### Changed

- **Every script the widget ships is checked for the oldest supported browsers.** The build read a list of its files
  that left out the one with larger text and answers read aloud; it now reads every script in `packages/widget/dist`,
  and CI does the same as a step of its own (`pnpm --filter @m-ai-a/widget check:bundles`). A regular expression put
  together from pieces is read too, so a lookbehind in one of them no longer passes unseen.

### Fixes

- **The nightly backup of a single server follows a database on a newer PostgreSQL.** With `DATABASE_URL` on
  PostgreSQL 17 or later, `backup.sh` failed every night: the bundled image's `pg_dump` (16) does not dump a newer
  server. It now pulls `postgres:<that version>-alpine` once and dumps with it; `BACKUP_CLIENT_IMAGE` in `.env` names
  another image. Servers already installed get the new script by running `install.sh` again.
- **A backup that fails for a parameter in `DATABASE_URL` names it.** `ssl=true`, which only the server's own driver
  reads, stopped every backup with a message about versions; the last line of the log now says which parameter to
  change (`sslmode=…` in its place, `deploy/single-server/README.md`, "Moving later").
- **Tests that failed now and then on a busy machine.** Two console tests met the Inbox count that the console reads on
  its own in the moment a session or an organization had just ended, and two channel tests revoked a bot's token before
  the answer already on its way had gone out. The passkey sign-out test compared the order of two answers; it now reads
  the order from the database.
- **The widget's unit tests send nothing to the network.** A widget removed at the end of a test asked the server to stop
  its answer after the test's own replies were gone, and the machine looked up `api.example`; such a request is now
  answered on the spot as by a server that is down.

## Per i clienti

### Correzioni

- **La copia di sicurezza notturna funziona anche con un database più recente.** Sui server installati in proprio che
  tengono i dati in un PostgreSQL 17 o successivo separato, la copia di ogni notte non riusciva: ora usa da sola gli
  strumenti della versione giusta. Se un'impostazione dell'indirizzo del database la impedisce, il registro dice quale.
