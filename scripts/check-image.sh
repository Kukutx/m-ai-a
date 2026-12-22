#!/usr/bin/env bash
# Runs a built image as an installation does, with only the settings it requires, on the database image the compose
# files pin (CI's docker job). The new console is in the image: with CONSOLE_PREVIEW=platform /console/ answers its
# page and the files that page names; with the preview off /console/ answers 404. Prints what the console adds.
#
#   scripts/check-image.sh <image>
#
# Needs Docker and curl. What it starts has names and a port of its own and is removed at the end.
set -euo pipefail
cd "$(dirname "$0")/.."

image="${1:?usage: scripts/check-image.sh <image>}"
name="m-ai-a-check-$$"
db_image=$(sed -n 's/^ *image: ${POSTGRES_IMAGE:-\(.*\)}$/\1/p' docker-compose.yml)
[ -n "$db_image" ] || { echo "::error::docker-compose.yml names no default database image"; exit 1; }
secret=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
base=""

cleanup() {
  docker rm -f -v "$name-server" "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "::error::$*"
  docker logs --tail 40 "$name-server" 2>&1 || true
  exit 1
}

# start [docker run options]: a new server container, waited for until it is ready; its address in $base.
start() {
  docker rm -f -v "$name-server" >/dev/null 2>&1 || true
  docker run -d --name "$name-server" --network "$name" -p 127.0.0.1::8787 -e SECRET_KEY="$secret" \
    -e DATABASE_URL="postgres://postgres:postgres@$name-db:5432/m_ai_a" "$@" "$image" >/dev/null
  for _ in $(seq 60); do
    [ "$(docker inspect -f '{{.State.Running}}' "$name-server")" = true ] || fail "the server stopped while starting"
    base="http://$(docker port "$name-server" 8787/tcp | head -n 1)"
    if curl -fsS -o /dev/null "$base/readyz" 2>/dev/null; then return; fi
    sleep 1
  done
  fail "the server is not ready after a minute"
}

# expect <status> <path> <what>: the answer to a GET.
expect() {
  local got
  got=$(curl -sS -o /dev/null -w '%{http_code}' "$base$2")
  [ "$got" = "$1" ] || fail "$3: $2 answers $got instead of $1"
  echo "ok: $3: $2 answers $1"
}

# Sizes: the image as this Docker counts it (compressed with the containerd image store, else unpacked), and the console
# apart from the rest of /app, so that anything else it brought along would show.
echo "$image: $(($(docker image inspect -f '{{.Size}}' "$image") / 1000000)) MB"
docker run --rm --entrypoint sh "$image" -c '
  total() { awk -v what="$1" "{ bytes += \$1 } END { printf \"  %s: %d files, %d bytes\n\", what, NR, bytes }"; }
  find /app -path /app/console -prune -o -type f -printf "%s\n" | total "/app without the new console"
  find /app -path "/app/console/*" -type f -printf "%s\n" | total "the new console (/app/console)"'

docker network create "$name" >/dev/null
docker run -d --name "$name-db" --network "$name" -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=m_ai_a "$db_image" >/dev/null
# Over TCP: while the image sets itself up, its temporary server answers on the socket only.
for _ in $(seq 60); do
  if docker exec "$name-db" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 1
done

start -e CONSOLE_PREVIEW=platform
expect 200 /console/ "CONSOLE_PREVIEW=platform"
page=$(curl -fsS "$base/console/")
grep -q '<div id="root">' <<<"$page" || fail "/console/ is not the new console's page"
files=$(grep -oE '(src|href)="/console/assets/[^"]+"' <<<"$page" | cut -d'"' -f2 || true)
grep -q '\.js$' <<<"$files" || fail "the new console's page names no script under /console/assets/"
for file in $files; do expect 200 "$file" "CONSOLE_PREVIEW=platform"; done

start
expect 200 /admin/ "preview off"
expect 404 /console/ "preview off"
