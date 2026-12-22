#!/usr/bin/env bash
# The nightly update (1.0.55), run by cron from install.sh every quarter of an hour. It does nothing unless the
# server's .env has NIGHT_UPDATE=true, «Aggiorna automaticamente di notte» is on in the console (Settings, Updates),
# the time is within its window and the daily check found a newer version not tried yet, published at least
# NIGHT_UPDATE_MIN_AGE_DAYS ago, whose notes ask nothing of a person. Then: ./backup.sh, ./upgrade.sh <version>
# (readiness, and the previous version back when the new one is not ready), each under a time limit
# (NIGHT_BACKUP_TIMEOUT, NIGHT_UPGRADE_TIMEOUT), and the server e-mails the owners and admins the outcome. A version
# that failed is not tried again by itself: the console's Overview shows the command to run. A run stopped half-way
# reports the step it was on; one that could not (the host restarted) counts as interrupted after two hours, and that
# version is tried again.
#
#   ./night-upgrade.sh --dry-run                               # says whether it would update now; changes nothing
#   ./night-upgrade.sh --dry-run --now 2026-12-22T02:30:00Z    # the same, as if it were that time
set -euo pipefail
cd "$(dirname "$0")"
usage() {
  echo "usage: night-upgrade.sh [--dry-run] [--now <ISO time>]" >&2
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
# One run at a time: a run that finds another still going leaves it alone.
exec 8>.night-upgrade.lock
flock -n 8 || exit 0
cli() { docker compose exec -T server node dist/cli/updates.js "$@"; }
stamp() { date -u +%Y-%m-%dT%H:%M:%SZ; }

set +e
if [ -n "$dry" ]; then out=$(cli due ${now[@]+"${now[@]}"}); else out=$(cli due --claim ${now[@]+"${now[@]}"}); fi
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
if [ -n "$dry" ]; then
  echo "dry run: would run ./backup.sh, then ./upgrade.sh $v, then report the outcome to the server"
  exit 0
fi

# From here the server waits for an outcome: whatever stops this script (an error, a time limit, a signal) reports the
# step it was on as failed.
step=backup
reported=
child=
# Each step under its time limit, waited for so that a signal stops this script at once (and the step with it).
run_step() {
  local limit=$1
  shift
  timeout --kill-after=1m "$limit" "$@" &
  child=$!
  wait "$child"
}
report_failed() {
  [ -z "$reported" ] || return 0
  reported=1
  cli report --outcome failed --step "$step" || echo "$(stamp) night update: the outcome could not be recorded (the server does not answer)" >&2
}
trap 'report_failed' EXIT
trap 'echo "$(stamp) night update to $v: stopped during $step" >&2; [ -z "$child" ] || kill -TERM "$child" 2>/dev/null; exit 1' TERM INT HUP

echo "$(stamp) night update to $v: backup"
if ! run_step "${NIGHT_BACKUP_TIMEOUT:-30m}" ./backup.sh; then
  echo "$(stamp) night update to $v: the backup failed or took longer than ${NIGHT_BACKUP_TIMEOUT:-30m}" >&2
  exit 1
fi
step=update
echo "$(stamp) night update to $v: update"
if ! run_step "${NIGHT_UPGRADE_TIMEOUT:-45m}" ./upgrade.sh "$v"; then
  echo "$(stamp) night update to $v: the update failed or took longer than ${NIGHT_UPGRADE_TIMEOUT:-45m}" >&2
  exit 1
fi
reported=1
cli report --outcome ok
echo "$(stamp) night update to $v: done"
