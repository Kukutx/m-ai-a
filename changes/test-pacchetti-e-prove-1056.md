### Changed

- **Every script the widget ships is checked for the oldest supported browsers.** The build read a list of its files
  that left out the one with larger text and answers read aloud; it now reads every script in `packages/widget/dist`,
  and CI does the same as a step of its own (`pnpm --filter @m-ai-a/widget check:bundles`). A lookbehind (`(?<=…)`,
  `(?<!…)`) counts in any text a script holds too, since the text may become a regular expression when the script runs.

### Fixes

- **The nightly backup of a single server follows a database on a newer PostgreSQL.** With `DATABASE_URL` on
  PostgreSQL 17 or later, `backup.sh` failed every night: the bundled image's `pg_dump` (16) does not dump a newer
  server. It now pulls `postgres:<that version>-alpine` once and dumps with it; `BACKUP_CLIENT_IMAGE` in `.env` names
  the image to use instead, which an address with `sslmode=verify-full` needs (the bundled image has no certificate
  authorities). **On a server already installed, run `install.sh` again**: `upgrade.sh` and the nightly update do not
  replace `backup.sh`.
- **A backup that fails for the address in `DATABASE_URL` says why.** PostgreSQL's tools refuse a few parameters that the
  server reads (`ssl=false`, say), and the backup stopped with a message about versions; the last line of the log now
  names the parameter, or says that the database's certificate could not be checked and what to set
  (`deploy/single-server/README.md`, "Moving later").
- **Tests that failed now and then on a busy machine.** Two console tests met the Inbox count that the console reads
  on its own in the moment an organization had just ended, and two channel tests revoked a bot's token before the
  answer already on its way had gone out. In the tests of a session that ends elsewhere, the Inbox count answers as
  before; the one of a person whose role or sites were lowered still fails now and then, as it meets a fault of the
  console corrected on its own in this version. The passkey sign-out test compared the order of two answers; it now
  reads the order from the database. The tests of pausing a widget and of the channel's reveal took their starting
  time to the millisecond, so an audit entry the test before wrote in that same millisecond counted too; they now keep
  the database's whole time.
- **The widget's unit tests send nothing to the network.** A widget removed at the end of a test asked the server to stop
  its answer after the test's own replies were gone, and the machine looked up `api.example`; such a request is now
  answered on the spot as by a server that is down.

## Per i clienti

### Correzioni

- **La copia di sicurezza notturna funziona anche con un database più recente.** Sui server installati in proprio che
  tengono i dati in un PostgreSQL 17 o successivo separato, la copia di ogni notte non riusciva: ora usa da sola gli
  strumenti della versione giusta. Sui server già installati l'aggiornamento non basta: chi li gestisce deve eseguire di
  nuovo `install.sh`, che conserva impostazioni e dati. Se un'impostazione dell'indirizzo del database impedisce la copia,
  il registro dice quale.
