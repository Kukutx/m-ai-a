#!/bin/bash
# A customer that worked with v1.0.57, then this version, back and forward again.
set -uo pipefail; BAD=0
FROM=$M2_FROM_DIR; TO=$PWD; DB=${M2_DB_PREFIX}up; DAYS=0; PORT=$((M2_PORT_BASE + 2)); BASE=http://localhost:$PORT; W=$TMPDIR/up; mkdir -p $W; umask 077
PGPW=${M2_PG_URL#*://*:}; PGPW=${PGPW%@*}
pq() { local db=$1; shift; PGPASSWORD=$PGPW psql -X "postgres://postgres@${M2_PG_URL##*@}/$db" -qAt -v ON_ERROR_STOP=1 "$@"; }
for d in "$FROM" "$TO"; do ( cd "$d" && pnpm -r build ) >$W/build.log 2>&1 || { tail -30 $W/build.log; exit 1; }; done
SPID=""
stop() { [ -n "$SPID" ] && { kill $SPID; wait $SPID 2>/dev/null; }; SPID=""; }
serve() { env -u CI DEFAULT_RETENTION_DAYS=$DAYS NODE_ENV=production DEFAULT_LANGUAGE=it DATABASE_URL="$M2_PG_URL/$DB" HOST=127.0.0.1 PORT=$PORT PUBLIC_BASE_URL=$PUB LOG_LEVEL=info SECRET_KEY=prova-only-secret-key-not-for-real-use-0123456789 node "$1/apps/server/dist/main.js" >"$2" 2>&1 & SPID=$!
  for _ in $(seq 1 90); do [ "$(curl -s -o /dev/null -w '%{http_code}' $BASE/readyz)" = 200 ] && return 0; sleep 1; done; tail -20 "$2"; return 1; }
run() { # name, public address
  PUB=$2; echo "== $1 ($PUB)"
  pq postgres -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
  env NODE_ENV=production DEFAULT_LANGUAGE=it DATABASE_URL="$M2_PG_URL/$DB" PUBLIC_BASE_URL=$PUB LOG_LEVEL=warn SECRET_KEY=prova-only-secret-key-not-for-real-use-0123456789 node "$FROM/apps/server/dist/cli/seed.js" >$W/seed.txt 2>&1 || { echo seed failed; return 1; }
  serve "$FROM" $W/from.log || return 1; node zz-upgrade.mjs before "$1" $BASE $W $PUB; stop
  # Months pass: on the organization's own page visitors wrote on several days, elsewhere everything was on one.
  if [ "$1" = days ]; then
    # Installed 150 days ago, all of it; from now on (this version's start) conversations are kept 30 days.
    for t in tenants assistants assistant_versions documents knowledge_sources widgets eval_suites eval_cases conversations; do pq $DB -c "UPDATE $t SET created_at = created_at - interval '150 days'"; done
    for t in knowledge_sources widgets documents eval_suites eval_cases conversations; do pq $DB -c "UPDATE $t SET updated_at = updated_at - interval '150 days'"; done
    pq $DB -c "UPDATE usage_ledger SET day = day - 150"; DAYS=30
  elif [ "$1" = path ]; then pq $DB -c "UPDATE conversations SET created_at = created_at - random() * interval '150 days'"
  else pq $DB -c "UPDATE conversations SET created_at = created_at - interval '150 days', updated_at = updated_at - interval '150 days'" -c "UPDATE usage_ledger SET day = day - 150"; fi
  serve "$TO" $W/to.log || return 1; node zz-upgrade.mjs after "$1" $BASE $W $PUB || BAD=1; stop
  serve "$FROM" $W/back.log || return 1; node zz-upgrade.mjs back "$1" $BASE $W $PUB; stop
  serve "$TO" $W/again.log || return 1; node zz-upgrade.mjs again "$1" $BASE $W $PUB || BAD=1; stop
  grep -ah '"level":[4-6]0' $W/to.log $W/again.log | sed -n 's/.*"msg":"\([^"]*\)".*/   log: \1/p' | sort | uniq -c
}
HERE=http://localhost:$PORT
run live "$HERE"
run path "https://www.example.org/assistente"
run small "$HERE"
run days "$HERE"
echo UPGRADE-BAD=$BAD
exit $BAD
