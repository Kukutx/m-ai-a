#!/usr/bin/env bash
# The nightly update (1.0.55), run by cron from install.sh every quarter of an hour. It does nothing unless
# «Aggiorna automaticamente di notte» is on in the console (Settings, Updates), the time is within its window and the
# daily check found a newer version not tried yet. Then: ./backup.sh, ./upgrade.sh <version> (readiness, and the
# previous version back when the new one is not ready), and the server e-mails the owners and admins the outcome.
# A version that failed is not tried again by itself: the console's Overview shows the command to run.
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

echo "$(stamp) night update to $v: backup"
if ! ./backup.sh; then
  cli report --outcome failed --step backup || echo "$(stamp) night update: the outcome could not be recorded" >&2
  exit 1
fi
echo "$(stamp) night update to $v: update"
if ! ./upgrade.sh "$v"; then
  cli report --outcome failed --step update || echo "$(stamp) night update: the outcome could not be recorded (the server does not answer)" >&2
  exit 1
fi
cli report --outcome ok
echo "$(stamp) night update to $v: done"
