#!/usr/bin/env bash
# Upgrade the server to a version, wait until it is ready and check that it reports that version.
#
#   sudo /opt/m-ai-a/upgrade.sh 1.0.32     # or "latest"
#
# The version is kept in .env (M_AI_A_VERSION), so a later `docker compose up` stays on it.
# When the new version does not become ready, or reports another version, the previous one is put back.
# When an executable ./after-upgrade.sh exists (your own checks, such as an evaluation run), it runs
# last and a failure there fails the upgrade (the new version stays: it is running and ready).
# From 1.0.45 to 1.0.58 it goes on only once that version counts no stored secret left to re-encrypt (check_secrets).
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
  echo "this install was made before 1.0.45: it goes through 1.0.58 first (the install.sh of 1.0.58, ./upgrade.sh 1.0.58, then rotate-secrets), then run this again. The commands: https://github.com/Kukutx/m-ai-a/blob/main/deploy/single-server/README.md#installed-before-1045. Nothing was changed" >&2
  exit 2
fi
# One upgrade at a time on this host, whoever starts it.
exec 9>.upgrade.lock
if ! flock -w 600 9; then
  echo "another upgrade is still running" >&2
  exit 1
fi

probe() {
  docker compose exec -T server node -e "fetch('http://127.0.0.1:8787/$1', { signal: AbortSignal.timeout(5000) }).then(async (r) => { process.stdout.write(await r.text()); process.exit(r.ok ? 0 : 1); }, () => process.exit(1))"
}

# A version of 1.0.45 to 1.0.58 still reads the secrets saved before 1.0.45, later ones do not. Before leaving such a
# version, its own count (which changes nothing) must find none left to re-encrypt.
refuse() {
  echo "$1: nothing was changed" >&2
  exit 2
}
check_secrets() {
  local id from out left rc=0
  local number='^[0-9]+\.[0-9]+\.[0-9]+$'
  local tool="docker compose exec server node dist/cli/rotateSecrets.js"
  local skip="(SKIP_SECRETS_CHECK=1 ./upgrade.sh $v goes on without counting: a secret left behind stays unreadable until the server is back on 1.0.58)"
  if [ "$v" != latest ] && older "$v" 1.0.59; then return 0; fi
  id=$(docker compose ps -q server 2>/dev/null | head -1 || true)
  if [ -n "$id" ]; then
    from=$(docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$id" 2>/dev/null || true)
    [[ $from =~ $number ]] || from=$(probe healthz 2>/dev/null </dev/null | sed -n 's/.*"version":"\([0-9.]*\)".*/\1/p' || true)
  else
    from=$(sed -nE 's/[[:space:]]+#.*//; s/^M_AI_A_VERSION=//p' .env | tail -1 | tr -d "\"' ")
  fi
  if [[ $from =~ $number ]]; then
    older "$from" 1.0.59 || return 0
    if older "$from" 1.0.45; then refuse "this server is still on $from: run ./upgrade.sh 1.0.58 first, then $tool, then this again"; fi
  fi
  [ -n "$id" ] || refuse "no server is running to count the stored secrets still to re-encrypt: start it (docker compose up -d server), then run this again $skip"
  out=$(docker compose exec -T server node dist/cli/rotateSecrets.js --dry-run 2>/dev/null </dev/null) || rc=$?
  left=$(sed -nE 's/^[a-z_]+\.[a-z_]+: [0-9]+ stored, ([0-9]+) to re-encrypt.*/\1/p' <<<"$out")
  # Exit 2 with its count: no key of .env reads some of them. That is so already, and an upgrade does not change it.
  if [ -z "$left" ] || { [ "$rc" != 0 ] && ! { [ "$rc" = 2 ] && grep -q 'UNREADABLE' <<<"$out"; }; }; then
    refuse "the stored secrets still to re-encrypt could not be counted: $tool --dry-run says why $skip"
  fi
  left=$(awk '{ n += $1 } END { print n + 0 }' <<<"$left")
  [ "$left" = 0 ] || refuse "$left stored secrets are still to re-encrypt, and a version after 1.0.58 may not read them: run $tool, then this again"
}
[ "${SKIP_SECRETS_CHECK:-}" = 1 ] || check_secrets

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
started=
# Why the new version did not make it, in its own words, before its container goes: on a terminal the last lines of its
# log; anywhere else (a workflow's log may be public) the name of the file that keeps them, which only root reads.
keep_log() {
  [ -n "$started" ] || return 0
  (umask 077 && rm -f .upgrade-failed.log && docker compose logs --no-color --no-log-prefix --tail 20 server >.upgrade-failed.log 2>&1) || true
  [ -s .upgrade-failed.log ] || return 0
  if [ -t 2 ]; then
    echo "the last lines of the server's log (kept in $PWD/.upgrade-failed.log):" >&2
    sed 's/^/  /' .upgrade-failed.log >&2
  else
    echo "the last lines of the server's log are in $PWD/.upgrade-failed.log" >&2
  fi
}
rollback() {
  state=rolling-back
  keep_log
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
started=1
ready || rollback "$v did not become ready"
health=$(probe healthz) || rollback "$v did not answer its health check"
echo "healthz $health"
if [ "$v" != latest ] && ! grep -q "\"version\":\"$v\"" <<<"$health"; then
  rollback "the server reports another version than $v"
fi
state=done
rm -f .upgrade-previous .upgrade-failed.log
# Earlier versions' images are no longer needed.
docker image prune -f >/dev/null
if [ -x ./after-upgrade.sh ]; then ./after-upgrade.sh; fi
