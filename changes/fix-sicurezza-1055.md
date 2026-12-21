### Before you upgrade

- **`backup.sh` backs up the database in `DATABASE_URL`.** On a single-server install whose `.env` sets `DATABASE_URL` (a managed database, see the single-server README, «Moving later»), the daily backup now dumps that database instead of the bundled one, with the `pg_dump` of the bundled database image (PostgreSQL 16 by default). When it cannot (a newer PostgreSQL, or no connection from the server), it stops with `backup FAILED` and the reason: back that database up where it runs. Run `install.sh` again to get the new `backup.sh`, as for every deployment file.

### Fixes

- **The admin API and a visitor's attachments read request bodies only after sign-in.** The admin API and a visitor's attachments read nothing of a request's body before the caller is signed in: a body that declares a size over its route's limit is refused from that header (`413`), and one sent without a size is read, within the same limit, only once the admin key, console session or visitor session is accepted. Signed-in uploads keep their limits (100 MB per request of files to a source, 5 MB for a file of verified answers), with or without `Content-Length`.
- **robots.txt rules are matched in linear time.** `*` and `$` (RFC 9309) are matched without regular expressions, with the same results as before. Every Disallow rule applies, whatever its length and number. An Allow rule longer than 2,048 characters, and the Allow rules after the first 2,000 of the group that applies, are skipped, which can only forbid more, and the sync logs how many (`robots.txt has Allow rules past the limits read; those were skipped, every Disallow rule is kept`).
- **An assistant's settings that cannot be read whole are kept, not reset.** Guardrails stored by another version, an import or by hand that do not parse whole are read field by field: a field that does not parse takes its default and is logged (`a stored value could not be read; its default is used`, column `guardrails`), while the other fields and the valid entries of a list still apply. Before, every rule was off. A save that leaves out the guardrails, the answer style, the suggestion sources, the official websites or the law texts writes them back as stored instead of as their defaults.
- **Backups are checked, and carry a checksum.** A dump counts only once `pg_restore --list` reads it back with the server's tables in it; it then gets `<file>.dump.sha256` beside it, uploaded with it when off-site backups are on. A dump that failed or did not pass the check is not kept, and the script exits 1 with `backup FAILED: …` and the reason as its last line, which `status.sh` shows.

## Per i clienti

### Correzioni

- **Più robustezza nella lettura dei siti e nei backup.** Le copie giornaliere dei dati vengono verificate dopo ogni salvataggio e accompagnate da un codice di controllo.
