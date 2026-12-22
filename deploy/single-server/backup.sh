#!/usr/bin/env bash
# Daily database backup (run by cron from install.sh). Dumps the database the server uses: the bundled one, or the one
# DATABASE_URL in .env names (README, "Moving later"). A dump counts only once pg_restore reads it back and finds the
# server's tables in it; it then gets a SHA-256 checksum file beside it. Keeps 14 local copies and,
# when BACKUP_UPLOAD_URL is set in .env, also uploads each one and its checksum with an HTTP PUT
# (for example an Oracle Object Storage pre-authenticated request URL ending in "/o/",
# or any S3-compatible presigned prefix). On Oracle Cloud the URL can instead come from
# the instance metadata key m_ai_a_backup_url (set by oracle-cloud/offsite-backup.sh).
# When a step fails it says why on its last line ("backup FAILED: ...") and exits 1; a dump that failed or did not pass
# its check is not kept.
set -euo pipefail
cd "$(dirname "$0")"
set -a; . ./.env; set +a
umask 077  # dumps hold all data, including encrypted secrets
mkdir -p backups && chmod 700 backups
name="m-ai-a-$(date -u +%Y%m%d-%H%M%S).dump"
part="backups/$name.part"
trap 'rm -f "$part" "$part.sha256"' EXIT
fail() {
  echo "backup FAILED: $*" >&2
  exit 1
}
# Where pg_dump and pg_restore run: the db container, or a container of their own (tools_of).
client=(docker compose exec -T db)
# From now on the tools of another image, each in a container that lives for one command and reaches the database as the db
# container does. No log is kept of it: Docker would write down all it prints, and pg_dump prints the whole database.
tools_of() {
  docker image inspect "$1" >/dev/null 2>&1 || docker pull -q "$1" >/dev/null || return 1
  client=(docker run --rm -i --log-driver none --network "container:$(docker compose ps -q db)" "$1")
}
if [ -n "${DATABASE_URL:-}" ]; then
  # The database in DATABASE_URL (another server, or another database on the bundled one). The password goes in on
  # standard input, never on a command line, which other users of this machine can read.
  case "$DATABASE_URL" in postgres://* | postgresql://*) ;; *) fail "DATABASE_URL in .env is not a postgres:// address" ;; esac
  scheme=${DATABASE_URL%%://*}://
  rest=${DATABASE_URL#*://}
  password=""
  if [[ $rest == *@* ]]; then
    userinfo=${rest%@*}
    [[ $userinfo == *:* ]] && password=${userinfo#*:}
    rest="${userinfo%%:*}@${rest##*@}"
  fi
  # As libpq reads the address: percent-encoded characters decoded (a backslash kept as it is).
  password=${password//\\/\\\\}
  password=$(printf '%b' "${password//%/\\x}")
  with_password() { printf '%s\n' "$password" | "${client[@]}" sh -c "IFS= read -r PGPASSWORD; export PGPASSWORD; $1" sh "$scheme$rest"; }
  # The image BACKUP_CLIENT_IMAGE names in .env, if any, is used for all of it: a connection the bundled image cannot make
  # (sslmode=verify-full needs certificate authorities it does not have) starts with the first question.
  if [ -n "${BACKUP_CLIENT_IMAGE:-}" ]; then
    tools_of "$BACKUP_CLIENT_IMAGE" || fail "$BACKUP_CLIENT_IMAGE (BACKUP_CLIENT_IMAGE in .env) could not be pulled (docker's message is above)"
  fi
  # Its PostgreSQL's version, asked first (psql talks to a newer server, pg_dump does not dump one).
  said=$(with_password 'LC_ALL=C exec psql --no-psqlrc --no-password --tuples-only --no-align --command="SHOW server_version_num" --dbname="$1"' 2>&1) || {
    printf '%s\n' "$said" >&2
    # The server's own driver takes parameters in the address that PostgreSQL's tools refuse (ssl=false; ssl=true they read).
    unknown=$(sed -n 's/.*invalid URI query parameter: "\([^"]*\)".*/\1/p' <<<"$said" | head -n 1)
    [ -z "$unknown" ] || fail "DATABASE_URL in .env has the parameter \"$unknown\", which pg_dump does not know: take it out, or write it as PostgreSQL does (sslmode=... for ssl; README, \"Moving later\")"
    ! grep -Eq 'certificate verify failed|root certificate' <<<"$said" ||
      fail "the database in DATABASE_URL could not be dumped, its certificate could not be checked (psql's message is above): set BACKUP_CLIENT_IMAGE in .env to an image that has its certificate authority (README, \"Moving later\")"
    fail "the database in DATABASE_URL could not be dumped, this machine cannot open it (psql's message is above): check the address and the password, or back it up where it runs"
  }
  newest=$(grep -Ex '[0-9]{5,6}' <<<"$said" | tail -n 1) || newest=0
  newest=$((newest / 10000))
  have=$("${client[@]}" pg_dump --version | sed -nE '1s/^[^0-9]*([0-9]+).*/\1/p') || true
  if [ "$newest" -gt "${have:-$newest}" ]; then
    [ -z "${BACKUP_CLIENT_IMAGE:-}" ] || fail "the database in DATABASE_URL runs PostgreSQL $newest and the pg_dump of $BACKUP_CLIENT_IMAGE (BACKUP_CLIENT_IMAGE in .env) is $have: name an image with pg_dump $newest"
    # Newer than the bundled image: the tools of its own version.
    image=postgres:$newest-alpine
    tools_of "$image" || fail "the database in DATABASE_URL runs PostgreSQL $newest and the bundled pg_dump is $have; $image, which has a newer one, could not be pulled (docker's message is above): set BACKUP_CLIENT_IMAGE in .env to an image with pg_dump $newest"
  fi
  with_password 'exec pg_dump --format=custom --no-owner --dbname="$1"' > "$part" ||
    fail "the database in DATABASE_URL could not be dumped (pg_dump's message is above): back it up where it runs, or with a pg_dump as new as its PostgreSQL"
else
  # The database the compose file gave the db container (POSTGRES_DB).
  docker compose exec -T db sh -c 'exec pg_dump -U postgres --format=custom --no-owner "$POSTGRES_DB"' > "$part" ||
    fail "the bundled database could not be dumped (pg_dump's message is above)"
fi
contents=$("${client[@]}" pg_restore --list < "$part") || fail "the dump cannot be read back (pg_restore --list)"
grep -Eq ' TABLE public schema_migrations( |$)' <<<"$contents" || fail "the dump holds no m-ai-a database (no schema_migrations table): check DATABASE_URL in .env"
mv "$part" "backups/$name"
sum=$(sha256sum "backups/$name" | cut -d' ' -f1)
printf '%s  %s\n' "$sum" "$name" > "backups/$name.sha256"
# Copies made before 1.0.45 are named embed-assistant-*.dump (until 1.0.48).
find backups \( -name 'm-ai-a-*.dump' -o -name 'embed-assistant-*.dump' \) -mtime +14 -delete  # alias until 1.0.48
find backups -name 'm-ai-a-*.dump.sha256' -mtime +14 -delete
# "new <url>", or "old <url>" when only the key written before 1.0.45 is set (embed_assistant_backup_url, until 1.0.48):
# that bucket's lifecycle rule, made before 1.0.45, deletes objects named embed-assistant-* only.
oci_url() {
  curl -fsS -m 2 -H "Authorization: Bearer Oracle" http://169.254.169.254/opc/v2/instance/ 2>/dev/null |
    python3 -c 'import json,sys; d=json.load(sys.stdin); m={**(d.get("metadata") or {}), **(d.get("extendedMetadata") or {})}; n=m.get("m_ai_a_backup_url"); o=m.get("embed_assistant_backup_url"); print(f"new {n}" if n else f"old {o}" if o else "")' 2>/dev/null || true  # alias until 1.0.48
}
kind=new
url=${BACKUP_UPLOAD_URL:-}
[ -n "$url" ] || read -r kind url <<<"$(oci_url)" || true
object=$name
[ "$kind" != old ] || object="embed-assistant-${name#m-ai-a-}"  # alias until 1.0.48
where=""
if [ -n "$url" ]; then
  curl -fsS --retry 3 -T "backups/$name" "${url}${object}" >/dev/null || fail "$name was made and checked, but could not be uploaded"
  # The checksum names the object as uploaded, so that sha256sum -c checks it where it is downloaded.
  printf '%s  %s\n' "$sum" "$object" > "$part.sha256"
  curl -fsS --retry 3 -T "$part.sha256" "${url}${object}.sha256" >/dev/null || fail "$name was made, checked and uploaded, but its checksum could not be uploaded"
  where=", uploaded with its checksum"
fi
echo "backup ok: $name ($(du -h "backups/$name" | cut -f1), checked$where)"
