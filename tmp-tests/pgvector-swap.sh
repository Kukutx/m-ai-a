#!/usr/bin/env bash
# pgvector 0.8.7 -> 1.0.0 under existing data on PostgreSQL 18: the extension's library changes under the same data
# directory, as when a database image or package is upgraded. Run inside an m2 job (M2_PORT_FREE, TMPDIR).
set -euo pipefail
PGBIN=/usr/lib/postgresql/18/bin
OLD=/opt/m2/pgvector-0.8.7-pg18
PGPORT=$M2_PORT_FREE; EMB=$((M2_PORT_FREE + 1)); SRV=$((M2_PORT_FREE + 2))
D=$TMPDIR/pgv; rm -rf "$D"; mkdir -p "$D"
say() { printf '\n== %s\n' "$*"; }
"$PGBIN/initdb" -q -D "$D/data" -U postgres --auth=trust >/dev/null
cat >> "$D/data/postgresql.conf" <<EOF
listen_addresses = '127.0.0.1'
port = $PGPORT
unix_socket_directories = '$D'
fsync = off
include_if_exists = 'old-vector.conf'
EOF
printf "extension_control_path = '%s/share:\$system'\ndynamic_library_path = '%s/lib:\$libdir'\n" "$OLD" "$OLD" > "$D/data/old-vector.conf"
pg() { "$PGBIN/pg_ctl" -D "$D/data" -l "$D/pg.log" -w "$@" >/dev/null; }
q() { "$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PGPORT" -U postgres -d "${DB:-m_ai_a}" -tA -c "$1"; }
pids=()
cleanup() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; "$PGBIN/pg_ctl" -D "$D/data" -w stop -m immediate >/dev/null 2>&1 || true; }
trap cleanup EXIT
pg start
DB=postgres q "CREATE DATABASE m_ai_a"
PORT=$EMB DIM=64 node scripts/loadtest/mock-embeddings.mjs & pids+=($!)
export DATABASE_URL="postgres://postgres@127.0.0.1:$PGPORT/m_ai_a" SECRET_KEY="$(head -c 64 /dev/urandom | base64 | tr -dc A-Za-z0-9 | head -c 48)"
export PUBLIC_BASE_URL="http://127.0.0.1:$SRV" HOST=127.0.0.1 PORT=$SRV EMBEDDINGS_BASE_URL="http://127.0.0.1:$EMB/v1" EMBEDDINGS_MODEL=mock
export EMBEDDINGS_PRIVATE=true OUTBOUND_ALLOW_PRIVATE_NETWORKS=true LOG_LEVEL=warn NODE_ENV=production
sleep 1
node apps/server/dist/cli/seed.js --no-demo-gallery > "$D/seed.txt"
W=$(grep -o 'wgt_[A-Za-z0-9_]*' "$D/seed.txt" | head -1)
echo "widget $W"
server() { node apps/server/dist/main.js > "$D/server-$1.log" 2>&1 & spid=$!; pids+=($spid)
  for _ in $(seq 1 60); do curl -fsS "http://127.0.0.1:$SRV/readyz" >/dev/null 2>&1 && return 0; sleep 1; done; echo "server $1 not ready"; tail -20 "$D/server-$1.log"; exit 1; }
stop_server() { kill "$spid"; wait "$spid" 2>/dev/null || true; }
state() {
  say "$2"
  q "SELECT 'extension in this database: ' || extversion FROM pg_extension WHERE extname = 'vector'"
  q "SELECT 'library installed: ' || default_version FROM pg_available_extensions WHERE name = 'vector'"
  q "SELECT 'chunks with vectors: ' || count(*) FROM chunks WHERE embedding IS NOT NULL"
  q "SELECT 'vector indexes: ' || coalesce(string_agg(i.indexrelid::regclass::text || CASE WHEN i.indisvalid THEN ' (valid)' ELSE ' (INVALID)' END, ', '), 'none') FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname LIKE 'chunks_embedding_%'"
  # The search as retrieve.ts runs it: iterative scan, a distance filter, ORDER BY distance LIMIT.
  "$PGBIN/psql" -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$PGPORT" -U postgres -d m_ai_a -tA > "$D/nearest-$1.txt" <<'SQL'
BEGIN;
SELECT set_config('hnsw.ef_search', '100', true) \g /dev/null
SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true) \g /dev/null
SET LOCAL enable_seqscan = off;
WITH probe AS (SELECT embedding::vector(64) AS v FROM chunks WHERE embedding_dim = 64 ORDER BY id LIMIT 1 OFFSET 3),
nearest AS MATERIALIZED (
  SELECT c.id, c.embedding::vector(64) <=> (SELECT v FROM probe) AS distance FROM chunks c
  WHERE c.embedding_dim = 64 AND (c.embedding::vector(64) <=> (SELECT v FROM probe)) <= 0.9
  ORDER BY c.embedding::vector(64) <=> (SELECT v FROM probe) LIMIT 8)
SELECT id || ' ' || round(distance::numeric, 6) FROM nearest ORDER BY distance, id;
COMMIT;
SQL
  echo "nearest passages: $(wc -l < "$D/nearest-$1.txt") rows"
  "$PGBIN/psql" -X -q -h 127.0.0.1 -p "$PGPORT" -U postgres -d m_ai_a -tA -c "SET enable_seqscan = off; EXPLAIN (COSTS OFF) SELECT id FROM chunks WHERE embedding_dim = 64 ORDER BY embedding::vector(64) <=> (SELECT embedding::vector(64) FROM chunks WHERE embedding_dim = 64 LIMIT 1) LIMIT 5" | grep -o 'Index Scan using [a-z_0-9]*' | head -1 || echo "no index scan in the plan"
}
ask() {
  node scripts/smoke.mjs "http://127.0.0.1:$SRV" --widget "$W" --origin "http://127.0.0.1:$SRV" --ask "How do I embed the assistant on my site?" --json --lang en > "$D/smoke-$1.json" || true
  node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); const c=r.checks??r; const list=Array.isArray(c)?c:Object.values(c); const bad=list.filter(x=>x.status==="FAIL"); const a=list.find(x=>x.id==="answer"); console.log(`smoke: ${list.length} checks, ${bad.length} failed${bad.length?": "+bad.map(x=>x.id+" "+x.message).join("; "):""}; answer ${a?.status} citations=${a?.data?.citations} mode=${a?.data?.mode}`); console.log("answer starts: "+String(a?.data?.preview??"").slice(0,120).replace(/\s+/g," "))' "$D/smoke-$1.json"
}
server before; sleep 3; state 1 "1. pgvector 0.8.7, data written by the server"; ask before; stop_server
pg stop
rm "$D/data/old-vector.conf"
pg start
server swapped; sleep 2; state 2 "2. the 1.0.0 library under the 0.8.7 extension (no ALTER EXTENSION yet)"; ask swapped
say "more documents written with the 1.0.0 library (HNSW inserts)"
node apps/server/dist/cli/seed.js --demo-gallery > "$D/seed2.txt" 2>&1 && echo "demo gallery added" || { echo "seed --demo-gallery failed"; tail -5 "$D/seed2.txt"; }
sleep 3; q "SELECT 'chunks with vectors now: ' || count(*) FROM chunks WHERE embedding IS NOT NULL"
stop_server
say "ALTER EXTENSION vector UPDATE"
q "ALTER EXTENSION vector UPDATE"
server updated; sleep 2; state 3 "3. after ALTER EXTENSION vector UPDATE"; ask updated
say "same nearest passages before and after (first 8 of the probe)"
for f in "$D"/nearest-*.txt; do echo "$(md5sum < "$f" | cut -c1-8)  $(basename "$f")"; done
say "dump of the upgraded database restored into a new one (pgvector 1.0.0)"
"$PGBIN/pg_dump" -h 127.0.0.1 -p "$PGPORT" -U postgres --format=custom --no-owner m_ai_a > "$D/x.dump"
DB=postgres q "CREATE DATABASE m_ai_a_copy"
"$PGBIN/pg_restore" -h 127.0.0.1 -p "$PGPORT" -U postgres --no-owner --exit-on-error -d m_ai_a_copy "$D/x.dump" && echo "restore ok"
DB=m_ai_a_copy q "SELECT 'copy: extension ' || extversion || ', chunks with vectors ' || (SELECT count(*) FROM chunks WHERE embedding IS NOT NULL) FROM pg_extension WHERE extname = 'vector'"
say "server warnings and errors"
for f in "$D"/server-*.log; do echo "$(basename "$f"): $(grep -c '"level":[45]0' "$f" || true) warnings or errors"; grep '"level":[45]0' "$f" | head -5 | cut -c1-300; done
grep -iE 'error|could not' "$D/pg.log" | grep -v 'canceling statement' | head -10 || true
echo DONE
