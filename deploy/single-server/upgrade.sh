#!/usr/bin/env bash
# Upgrade the server to a version, wait until it is ready and check that it reports that version.
#
#   sudo /opt/m-ai-a/upgrade.sh 1.0.32     # or "latest"
#
# The version is kept in .env (M_AI_A_VERSION), so a later `docker compose up` stays on it.
# When the new version does not become ready, or reports another version, the previous one is put back.
# When an executable ./after-upgrade.sh exists (your own checks, such as an evaluation run), it runs
# last and a failure there fails the upgrade (the new version stays: it is running and ready).
set -euo pipefail
cd "$(dirname "$0")"
v=${1:-latest}
if [[ $v != latest && ! $v =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "usage: upgrade.sh [x.y.z|latest]" >&2
  exit 2
fi
# Versions before 1.0.45 cannot read the stored secrets of later ones (another key): not a way back.
older() { [ "$1" != "$2" ] && [ "$(printf '%s\n' "$1" "$2" | sort -V | head -1)" = "$1" ]; }
if [ "$v" != latest ] && older "$v" 1.0.45; then
  echo "versions before 1.0.45 cannot read this server's stored secrets: nothing was changed" >&2
  exit 2
fi
# An install that no script of 1.0.45 or later has prepared (its .env names no database, its compose file reads no
# M_AI_A_VERSION) was made before 1.0.45: its stored secrets are under a key this version no longer reads.
if ! grep -q '^POSTGRES_DB=' .env 2>/dev/null || ! grep -q 'M_AI_A_VERSION' docker-compose.yml 2>/dev/null; then
  echo "this install was made before 1.0.45: upgrade it to 1.0.58 first with the install.sh of 1.0.58 (VERSION=1.0.58), keep it running for 10 minutes, then upgrade to this version: nothing was changed" >&2
  exit 2
fi
# One upgrade at a time on this host, whoever starts it.
exec 9>.upgrade.lock
if ! flock -w 600 9; then
  echo "another upgrade is still running" >&2
  exit 1
fi

# Appends KEY=VALUE to .env, on a line of its own.
addenv() {
  [ ! -s .env ] || [ -z "$(tail -c1 .env)" ] || echo >> .env
  printf '%s=%s\n' "$1" "$2" >> .env
}
# The command the console shows with a newer version (1.0.55), {version} replaced by it: written only for a folder path
# with no character a shell or .env would read otherwise. Quoted: backup.sh reads .env as shell, and Docker Compose
# takes the quotes off.
if [[ $PWD =~ ^/[A-Za-z0-9._/-]+$ ]] && ! grep -q '^UPDATE_COMMAND=' .env; then addenv UPDATE_COMMAND "'sudo $PWD/upgrade.sh {version}'"; fi

# The version line, M_AI_A_VERSION.
setversion() {
  if grep -q '^M_AI_A_VERSION=' .env; then
    sed -i "s/^M_AI_A_VERSION=.*/M_AI_A_VERSION=$1/" .env
  else
    addenv M_AI_A_VERSION "$1"
  fi
}
# Put the version line back exactly as it was (quotes and comments included), or remove it if there was none.
restoreversion() {
  # The copy holds the secrets in .env: only the owner may read it (umask in a subshell, so after-upgrade.sh keeps yours).
  (umask 077 && awk -v line="$1" '/^M_AI_A_VERSION=/ { if (line != "" && !done) print line; done = 1; next } { print } END { if (line != "" && !done) print line }' .env >.env.restore)
  # A rename replaces .env in one step: an interruption leaves the old file or the new one, never half of it.
  mv -f .env.restore .env
}
probe() {
  docker compose exec -T server node -e "fetch('http://127.0.0.1:8787/$1', { signal: AbortSignal.timeout(5000) }).then(async (r) => { process.stdout.write(await r.text()); process.exit(r.ok ? 0 : 1); }, () => process.exit(1))"
}
ready() {
  for _ in $(seq 1 90); do
    if probe readyz >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

# What to go back to: the version line in .env and the image running now, by id and by its resolved
# reference (a moving tag such as "latest" may point elsewhere after the pull). It is also written to
# .upgrade-previous until the upgrade ends, so a run that was killed outright is rolled back from it
# by the next run instead of becoming the new baseline.
# A record counts only when each field appears exactly once and the image fields are both set or
# both empty (empty: no server was running, so only the version line is restored). Anything else is
# ignored (the else branch sets all three again) before .env changes.
record_fields_ok() {
  [ -f .upgrade-previous ] || return 1
  local f
  for f in line image ref; do
    [ "$(grep -c "^previous_$f=" .upgrade-previous)" = 1 ] || return 1
  done
}
# shellcheck disable=SC1091
if record_fields_ok && . ./.upgrade-previous && { [ -n "$previous_image" ] && [ -n "$previous_ref" ] || [ -z "$previous_image$previous_ref" ]; }; then
  echo "an earlier upgrade did not finish: its starting point is kept to go back to" >&2
else
  previous_line=$(grep -m1 '^M_AI_A_VERSION=' .env || true)
  previous_image=
  previous_ref=
  running=$(docker compose ps -q server 2>/dev/null | head -1)
  if [ -n "$running" ]; then
    previous_image=$(docker inspect -f '{{.Image}}' "$running")
    previous_ref=$(docker inspect -f '{{.Config.Image}}' "$running")
  fi
  # Written whole and then renamed, so a reader finds the full record or none.
  printf 'previous_line=%q\nprevious_image=%q\nprevious_ref=%q\n' "$previous_line" "$previous_image" "$previous_ref" >.upgrade-previous.tmp
  mv -f .upgrade-previous.tmp .upgrade-previous
fi
state=upgrading
rollback() {
  state=rolling-back
  echo "$1: going back to ${previous_ref:-${previous_line:-the previous version}}" >&2
  restoreversion "$previous_line"
  # Point the reference the compose file now resolves (with the restored .env) at the image that was running, so a
  # moved tag cannot bring the new one back; it may name the image otherwise than the container did.
  if [ -n "$previous_image" ] && [ -n "$previous_ref" ]; then
    ref=$(docker compose config --images server 2>/dev/null | head -1 || true)
    docker tag "$previous_image" "${ref:-$previous_ref}"
  fi
  docker compose up -d --pull never server || true
  if ! ready; then
    echo "the previous version did not become ready either: see docker compose logs server" >&2
  elif [ -n "$previous_image" ] && [ "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q server | head -1)")" != "$previous_image" ]; then
    echo "a server is running, but not the image that ran before: see docker compose ps" >&2
  else
    rm -f .upgrade-previous
  fi
  exit 1
}
# An upgrade stopped half-way (an error, Ctrl-C, a lost SSH session) also goes back.
trap '[ "$state" = upgrading ] && rollback "the upgrade stopped before it finished"' EXIT
trap 'exit 1' INT TERM HUP

setversion "$v"
docker compose pull -q server || rollback "the image for $v could not be pulled"
docker compose up -d server || rollback "$v could not be started"
ready || rollback "$v did not become ready"
health=$(probe healthz) || rollback "$v did not answer its health check"
echo "healthz $health"
if [ "$v" != latest ] && ! grep -q "\"version\":\"$v\"" <<<"$health"; then
  rollback "the server reports another version than $v"
fi
state=done
rm -f .upgrade-previous
# Earlier versions' images are no longer needed.
docker image prune -f >/dev/null
if [ -x ./after-upgrade.sh ]; then ./after-upgrade.sh; fi
