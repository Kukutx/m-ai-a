#!/usr/bin/env bash
# Runs a built image as an installation does, with only the settings it requires, on the database image the compose
# files pin (CI's docker job). The new console is in the image, whole: with CONSOLE_PREVIEW=platform /console/ answers
# its page and every file the page and its scripts name; with the preview off it answers 404. The classic console at
# /admin/ is the one the build packs, with every file it names. Prints what the new console adds.
#
#   scripts/check-image.sh <image>
#
# Needs Docker, curl and Node.js. What it starts has names and a port of its own and is removed at the end.
set -euo pipefail
cd "$(dirname "$0")/.."

image="${1:?usage: scripts/check-image.sh <image>}"
name="m-ai-a-check-$$"
db_image=$(sed -n 's/^ *image: ${POSTGRES_IMAGE:-\(.*\)}$/\1/p' docker-compose.yml)
[ -n "$db_image" ] || { echo "::error::docker-compose.yml names no default database image"; exit 1; }
secret=$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')
base=""
body=$(mktemp)

cleanup() {
  rm -f "$body"
  docker rm -f -v "$name-server" "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

fail() {
  echo "::error::$*"
  docker logs --tail 40 "$name-server" 2>&1 || true
  exit 1
}

# get <curl arguments>: every request has a limit, for a server that takes the connection and never answers.
get() { curl -sS -m 5 "$@"; }

# start [docker run options]: a new server container, waited for until it is ready (a minute); its address in $base.
start() {
  docker rm -f -v "$name-server" >/dev/null 2>&1 || true
  docker run -d --name "$name-server" --network "$name" -p 127.0.0.1::8787 -e SECRET_KEY="$secret" \
    -e DATABASE_URL="postgres://postgres:postgres@$name-db:5432/m_ai_a" "$@" "$image" >/dev/null
  local end=$((SECONDS + 60))
  while [ "$SECONDS" -lt "$end" ]; do
    [ "$(docker inspect -f '{{.State.Running}}' "$name-server")" = true ] || fail "the server stopped while starting"
    base="http://$(docker port "$name-server" 8787/tcp | head -n 1)"
    if get -f -o /dev/null "$base/readyz" 2>/dev/null; then return; fi
    sleep 1
  done
  fail "the server is not ready after a minute"
}

# expect <status> <path> <what>: the answer to a GET.
expect() {
  local got
  got=$(get -o "$body" -w '%{http_code}' "$base$2") || true # 000 without an answer
  [ "$got" = "$1" ] || fail "$3: $2 answers $got instead of $1"
}

# Names of the console's built files (Vite: name-hash.type) in what comes in.
names() { grep -oE '[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(js|css|woff2)' | sort -u || true; }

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
grep -q '<div id="root">' "$body" || fail "/console/ is not the new console's page"
grep -qE 'src="/console/assets/[^"]+\.js"' "$body" || fail "the new console's page names no script under /console/assets/"
# From the page on, every file a script or stylesheet names: a page's code is asked for only when the page opens, so a
# file that is missing would show only then. And every file in the image's folder, named or not.
files=$(names <"$body")
files+=" $(docker exec "$name-server" sh -c 'ls "$CONSOLE_NEXT_DIST_DIR/assets"')"
seen=" "
while [ -n "${files//[[:space:]]/}" ]; do
  named=""
  for file in $files; do
    case "$seen" in *" $file "*) continue ;; esac
    seen+="$file "
    expect 200 "/console/assets/$file" "CONSOLE_PREVIEW=platform"
    case "$file" in *.js | *.css) named+=" $(names <"$body")" ;; esac
  done
  files=$named
done
echo "ok: CONSOLE_PREVIEW=platform: /console/ and its $(wc -w <<<"$seen") files answer 200"

start
expect 404 /console/ "preview off"
expect 200 /admin/ "preview off"
# The classic console's built files (name.hash.type) in the answer. A server that misses one gives the source files
# instead, about 80 requests for a first visit, and its page names none.
built() { grep -oE '[A-Za-z0-9_-]+\.[0-9a-f]{10}\.(js|css|json)' "$body" | sort -u || true; }
files=$(built)
grep -qE '^console\.[0-9a-f]{10}\.js$' <<<"$files" || fail "/admin/ names no console.<hash>.js: the image is without the console's bundle (dist/admin/)"
translations=""
for file in $files; do
  expect 200 "/admin/$file" "the classic console"
  case "$file" in *.js) translations=$(built) ;; esac
done
for file in $translations; do expect 200 "/admin/$file" "the classic console's translations"; done
echo "ok: preview off: /admin/ and its $(wc -w <<<"$files $translations") files answer 200, /console/ 404"
