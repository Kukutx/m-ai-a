#!/usr/bin/env bash
# The nightly update (1.0.55), run by cron from install.sh every quarter of an hour. It does nothing unless the
# server's .env has NIGHT_UPDATE=true, «Aggiorna automaticamente di notte» is on in the console (Settings, Updates),
# the time is within its window and the daily check found a newer version not tried yet, published at least
# NIGHT_UPDATE_MIN_AGE_DAYS ago, whose notes ask nothing of a person. This host checks again on its own that it is
# allowed (.env) and that the version is newer than the one it runs (M_AI_A_VERSION in .env, or, where that is no
# version number such as "latest", the version label of the server's running image): never a downgrade. Then:
# ./backup.sh, ./upgrade.sh <version> (readiness, and the previous version back when the new one is not ready), each
# under a time limit (NIGHT_BACKUP_TIMEOUT, NIGHT_UPGRADE_TIMEOUT in .env, in minutes, or seconds with "s"; 30 and 45
# by default; together at most 80, so a run always ends within the server's two hours), and the server e-mails the
# owners and admins the outcome. A version that failed is not tried again by itself: the console's Overview shows the
# command to run. A run stopped half-way reports the step it was on, once the step has stopped (upgrade.sh puts the
# previous version back first); one that could not (the host restarted) counts as interrupted after two hours, and
# that version is tried again.
#
#   ./night-upgrade.sh --dry-run                               # says whether it would update now; changes nothing
#   ./night-upgrade.sh --dry-run --now 2026-12-22T02:30:00Z    # the same, as if it were that time (dry runs only)
set -euo pipefail
cd "$(dirname "$0")"
usage() {
  echo "usage: night-upgrade.sh [--dry-run [--now <ISO time>]]" >&2
  exit 2
}
dry=
now=()
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=1 ;;
    --now)
      [ $# -ge 2 ] || usage
      now=(--now "$2")
      shift
      ;;
    *) usage ;;
  esac
  shift
done
# A real run goes by the clock: another time is only for asking.
[ -n "$dry" ] || [ ${#now[@]} -eq 0 ] || usage
stamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# A value of .env, without quotes (the last line wins, as for Docker Compose); empty when unset.
envval() { sed -n "s/^$1=//p" .env 2>/dev/null | tail -1 | tr -d "\"'[:space:]"; }

# Allowed by whoever runs this host, read here and not only by the server.
case "$(envval NIGHT_UPDATE)" in
  true | 1 | yes) ;;
  *)
    [ -z "$dry" ] || echo "dry run: nothing to do now (NIGHT_UPDATE is not true in .env)"
    exit 0
    ;;
esac
# Time limits in seconds: minutes, or seconds with "s"; never 0 (no limit).
seconds() {
  if [[ $1 =~ ^([1-9][0-9]{0,3})s$ ]]; then
    echo "${BASH_REMATCH[1]}"
  elif [[ $1 =~ ^([1-9][0-9]{0,2})m?$ ]]; then
    echo $((BASH_REMATCH[1] * 60))
  else
    echo $(($2 * 60))
  fi
}
backup_limit=$(seconds "$(envval NIGHT_BACKUP_TIMEOUT)" 30)
upgrade_limit=$(seconds "$(envval NIGHT_UPGRADE_TIMEOUT)" 45)
if [ $((backup_limit + upgrade_limit)) -gt 4800 ]; then
  echo "$(stamp) night update: NIGHT_BACKUP_TIMEOUT and NIGHT_UPGRADE_TIMEOUT add up to more than 80 minutes: using 30 and 45" >&2
  backup_limit=1800
  upgrade_limit=2700
fi
# Past its limit a step is asked to stop, and has this long to put things back (upgrade.sh's rollback) before it is
# killed: the limits, and this twice, stay within the server's two hours.
GRACE=15m

# One run at a time: a run that finds another still going leaves it alone.
exec 8>.night-upgrade.lock
flock -n 8 || exit 0
cli() { docker compose exec -T server node dist/cli/updates.js "$@"; }

# The version this host runs: M_AI_A_VERSION in .env, else the version label of the running server's image (read on
# the host: the server cannot change it).
current=$(envval M_AI_A_VERSION)
[ -n "$current" ] || current=$(envval EMBED_ASSISTANT_VERSION) # alias until 1.0.48
if [[ ! $current =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  id=$(docker compose ps -q server 2>/dev/null | head -1 || true)
  current=$( [ -z "$id" ] || docker inspect --format '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$id" 2>/dev/null || true)
fi

# Asks the server; sets v to the version it names, newer than this host's, or ends the script.
ask() {
  local out rc
  set +e
  out=$(cli due "$@" ${now[@]+"${now[@]}"})
  rc=$?
  set -e
  if [ "$rc" = 3 ]; then
    # Not now: said only on a dry run, so the cron log keeps the runs that did something.
    [ -z "$dry" ] || echo "dry run: nothing to do now (${out#not due: })"
    exit 0
  fi
  if [ "$rc" != 0 ]; then
    echo "$(stamp) night update: the server did not say whether to update (exit $rc): is it running?" >&2
    exit 1
  fi
  v=$(sed -n 's/^version=//p' <<<"$out" | tail -1)
  if [[ ! $v =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    echo "$(stamp) night update: unexpected answer from the server" >&2
    exit 1
  fi
  # Only forward from the version this host runs.
  if [[ ! $current =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || [ "$v" = "$current" ] || [ "$(printf '%s\n%s\n' "$current" "$v" | sort -V | tail -1)" != "$v" ]; then
    echo "$(stamp) night update: the server names $v, which is not newer than the version this host runs (${current:-unknown: M_AI_A_VERSION in .env is no version number and the image has no version label}): nothing done" >&2
    exit 1
  fi
}

# Asked first without claiming, so that a version this host refuses is never recorded as started.
ask
if [ -n "$dry" ]; then
  echo "dry run: would run ./backup.sh, then ./upgrade.sh $v, then report the outcome to the server"
  exit 0
fi
ask --claim

# From here the server waits for an outcome: whatever stops this script (an error, a time limit, a signal) reports the
# step it was on as failed, once that step has stopped.
step=backup
reported=
child=
# Each step under its time limit, waited for so that a signal reaches this script at once.
run_step() {
  local limit=$1
  shift
  local rc=0
  timeout --kill-after="$GRACE" "$limit" "$@" &
  child=$!
  wait "$child" || rc=$?
  child=
  return "$rc"
}
report_failed() {
  [ -z "$reported" ] || return 0
  reported=1
  cli report --outcome failed --step "$step" || echo "$(stamp) night update: the outcome could not be recorded (the server does not answer)" >&2
}
stopped() {
  echo "$(stamp) night update to $v: stopped during $step" >&2
  # The step stops in its own way (upgrade.sh puts the previous version back), and is waited for before the report.
  if [ -n "$child" ]; then
    kill -TERM "$child" 2>/dev/null || true
    wait "$child" 2>/dev/null || true
  fi
  exit 1
}
trap 'report_failed' EXIT
trap 'stopped' TERM INT HUP

echo "$(stamp) night update to $v: backup"
if ! run_step "${backup_limit}s" ./backup.sh; then
  echo "$(stamp) night update to $v: the backup failed or took longer than ${backup_limit}s" >&2
  exit 1
fi
step=update
echo "$(stamp) night update to $v: update"
if ! run_step "${upgrade_limit}s" ./upgrade.sh "$v"; then
  echo "$(stamp) night update to $v: the update failed or took longer than ${upgrade_limit}s" >&2
  exit 1
fi
reported=1
cli report --outcome ok
echo "$(stamp) night update to $v: done"
