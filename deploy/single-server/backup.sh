#!/usr/bin/env bash
# Daily database backup (run by cron from install.sh). Keeps 14 local copies and,
# when BACKUP_UPLOAD_URL is set in .env, also uploads each one with an HTTP PUT
# (for example an Oracle Object Storage pre-authenticated request URL ending in "/o/",
# or any S3-compatible presigned prefix). On Oracle Cloud the URL can instead come from
# the instance metadata key m_ai_a_backup_url (set by oracle-cloud/offsite-backup.sh).
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
umask 077  # dumps hold all data, including encrypted secrets
mkdir -p backups && chmod 700 backups
name="m-ai-a-$(date -u +%Y%m%d-%H%M%S).dump"
# The database the compose file gave the db container (POSTGRES_DB).
docker compose exec -T db sh -c 'exec pg_dump -U postgres --format=custom --no-owner "$POSTGRES_DB"' > "backups/$name"
find backups -name 'm-ai-a-*.dump' -mtime +14 -delete
oci_url() {
  curl -fsS -m 2 -H "Authorization: Bearer Oracle" http://169.254.169.254/opc/v2/instance/ 2>/dev/null |
    python3 -c 'import json,sys; d=json.load(sys.stdin); m={**(d.get("metadata") or {}), **(d.get("extendedMetadata") or {})}; print(m.get("m_ai_a_backup_url") or "")' 2>/dev/null || true
}
url=${BACKUP_UPLOAD_URL:-}
[ -n "$url" ] || url=$(oci_url)
where=""
if [ -n "$url" ]; then
  curl -fsS --retry 3 -T "backups/$name" "${url}${name}" >/dev/null
  where=", uploaded"
fi
echo "backup ok: $name ($(du -h "backups/$name" | cut -f1)$where)"
