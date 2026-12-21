# Single server (Docker Compose + Caddy)

The cheapest production-shaped setup: one Linux VM (a free Oracle Cloud Arm instance, or any VPS with 1+ vCPU and 2+ GB RAM) running Postgres, the server and Caddy, which obtains and renews HTTPS certificates. The image is built for amd64 and arm64.

```bash
# On the server, as root (or with sudo):
curl -fsSL https://raw.githubusercontent.com/Kukutx/m-ai-a/main/deploy/single-server/install.sh -o install.sh
sudo DOMAIN=assistant.example.com KEYS_FILE=./keys.env bash install.sh
```

- `DOMAIN`: point its DNS A record at the server first. Without a domain, leave it out and the script uses `<public-ip>.sslip.io` (a free name that resolves to the IP), which also gets a certificate.
- `KEYS_FILE`: `KEY=value` lines merged into `.env`, for example `ANTHROPIC_API_KEY=…` and `OPENAI_API_KEY=…`. An OpenRouter key (`sk-or-…`) is pointed at OpenRouter automatically, as the failover provider.
- Open TCP 80 and 443 in the cloud's network rules (Oracle: the VCN security list). The script opens the VM's own firewall.

On Oracle Cloud, [`../oracle-cloud`](../oracle-cloud/) creates the VM, the network rules and runs this script for you from Cloud Shell.

The script prints the console URL and the first admin key (also saved in `/opt/m-ai-a/first-run.txt`, readable by root only). Running it again keeps the existing settings, data and certificates (installed before 1.0.45: see [below](#installed-before-1045)). Then check the server from your own computer, the way visitors reach it, with the [deployment check](../../docs/operations.md#checking-a-deployment) (also after every upgrade).

## Operations

| Task | Command (in `/opt/m-ai-a`) |
| --- | --- |
| Logs | `docker compose logs -f server` |
| Status | `./status.sh`: version and health, containers, memory, disk, the latest backups and how many AI models are near their *Available until* date (which ones: `./status.sh --names`) (exits 1 when the server does not answer). From GitHub: the Operations workflow, see [`../ssh-deploy`](../ssh-deploy/) |
| Upgrade | `./upgrade.sh 1.0.32` (or `latest`): pulls it, waits until it is ready and checks the version, then runs your `after-upgrade.sh` if there is one. To upgrade from GitHub Actions after each release, see [`../ssh-deploy`](../ssh-deploy/) |
| Change settings | edit `.env`, then `docker compose up -d` |
| Serve another site | add `sites/<name>.caddy` (for example `www.example.com { reverse_proxy app:8080 }`), then `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile` |
| Update the deployment files | run `install.sh` again: it replaces `docker-compose.yml`, `backup.sh`, `status.sh` and `upgrade.sh`, keeps `.env`, `Caddyfile`, `sites/`, data and certificates |
| Backup now | `./backup.sh` (daily at 03:30 by cron; 14 kept in `backups/`). It dumps the database the server uses: the bundled one, or the one in `DATABASE_URL` once `.env` sets it ([below](#moving-later)). A dump counts only once `pg_restore --list` reads it back with the server's tables in it; it then gets `<file>.dump.sha256` beside it. When a step fails, nothing of that dump is kept, the script exits 1, and its last line, `backup FAILED: …` with the reason, is the last line of `/var/log/m-ai-a-backup.log`, which `./status.sh` shows |
| Semantic search without an API | run `install.sh` again with `LOCAL_EMBEDDINGS=1`: a multilingual embedding model (bge-m3, about 1.3 GB of memory) runs next to the server, then *Sync* each source once to embed it |
| Off-site backups | set `BACKUP_UPLOAD_URL` in `.env` to a write URL prefix, e.g. an Oracle Object Storage pre-authenticated request ending in `/o/` (on Oracle Cloud, [`offsite-backup.sh`](../oracle-cloud/README.md#off-site-backups) sets it up without copying anything). Each dump is uploaded with its checksum, `<file>.dump.sha256`, beside it: `sha256sum -c <file>.dump.sha256` checks a downloaded copy |
| Restore | check the copy first (`sha256sum -c <file>.dump.sha256` in `backups/`), then `docker compose stop server`, then `docker compose exec -T db sh -c 'pg_restore -U postgres -d "$POSTGRES_DB" --clean --if-exists' < backups/<file>.dump`, then `docker compose start server` (a server that starts during a restore finds some tables not loaded yet). With `DATABASE_URL` set in `.env`, restore into that database instead, with the same address: between the stop and the start, `sh -c 'set -a; . ./.env; exec docker compose exec -T db pg_restore --no-owner --clean --if-exists --dbname "$DATABASE_URL"' < backups/<file>.dump` (the address comes from `.env`: it is never typed or echoed) |

## Moving later

Nothing here is tied to the host. To move to a managed database (Supabase, Neon, RDS, Cloud SQL, Azure), restore a backup there with `pg_restore`, set `DATABASE_URL` in `.env` and run `docker compose up -d server`. From then on `backup.sh` dumps that database, with the `pg_dump` of the bundled database image, which must be as new as that server's PostgreSQL (the default image has 16). When it cannot (a newer PostgreSQL, or no connection from this machine), it stops with `backup FAILED` and the reason instead of copying the bundled database: back the database up where it runs (most managed services have their own backups); to move the app, run the same image on any container platform or with the [Helm chart](../helm/m-ai-a). Keep `SECRET_KEY` with it: stored secrets are encrypted with it.

## Installed before 1.0.45

A server installed before 1.0.45 goes through 1.0.55 first: run the `install.sh` of 1.0.55 with `VERSION=1.0.55` (it moves the install to the names of today and keeps its data), keep it running for 10 minutes, so that it moves its stored secrets to the key of today, then upgrade it to this version. This version's `install.sh` and `upgrade.sh` refuse such an install before changing anything, and so does the server (it does not start on a database last used by 1.0.44 or older). With the deploy workflows: [operations](../../docs/operations.md#servers-set-up-before-1045).
