### Fixes

- **A first installation whose server does not start says so.** `deploy/single-server/install.sh` and `scripts/quickstart.sh` stop with the server's last log lines when it is not ready after 2 minutes. Before, they went on to the first setup, which failed; `install.sh` run again then took the server for already set up and gave no admin key.
- **`install.sh` keeps the settings private while it merges `KEYS_FILE`.** The temporary copy of `.env` could be read by other users of the server for a moment.
- **`scripts/dev.sh` opens the database that Docker Compose publishes** when `.env` sets `DB_PORT` or `POSTGRES_PASSWORD`, instead of whatever answers on port 5432.

## Per i clienti
