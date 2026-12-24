#!/usr/bin/env bash
# What stands in front of the server, with the files of this repository, when the server answers, is replaced and is off:
# Caddy with deploy/single-server/Caddyfile, Apache with deploy/unavailable/apache.htaccess (CI's docker job). A person
# gets the page, a program JSON, and the server's own errors pass as they are. A small program stands in for the server.
#
#   scripts/check-fronts.sh <image with Node.js>
#
# PASSENGER=<image with Apache, Passenger and Node.js, on Debian>: Apache is checked there too, running that program with
# Passenger, which CI has not. Needs Docker, curl and awk. What it starts has names of its own and is removed at the end.
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1 # Git Bash on Windows leaves the paths inside the containers alone

node_image="${1:?usage: scripts/check-fronts.sh <image with Node.js>}"
name="m-ai-a-fronts-$$"
caddy_image=$(sed -n 's/^ *image: \(caddy:.*\)$/\1/p' deploy/single-server/docker-compose.yml)
[ -n "$caddy_image" ] || { echo "::error::deploy/single-server/docker-compose.yml names no Caddy image"; exit 1; }
work=$(mktemp -d)
[ -z "${MSYSTEM:-}" ] || work=$(cygpath -m "$work")
failed=0
cleanup() {
  rm -rf "$work"
  docker rm -f -v "$name-app1" "$name-app2" "$name-caddy" "$name-apache" "$name-passenger" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

# The stand-in: /own<status> is an error of its own, in the kind asked for; /drop is taken and never answered; everything
# else 200, with how many POSTs it took and how many times it was asked for /drop.
cat > "$work/app.cjs" <<'APP'
let posts = 0, drops = 0;
require("node:http").createServer((q, r) => {
  const own = Number(/^\/own(\d{3})$/.exec(q.url)?.[1] ?? 0);
  const page = /html/.test(q.headers.accept ?? "");
  if (q.method === "POST") posts++;
  if (q.url === "/drop") return drops++, q.socket.destroy();
  r.writeHead(own || 200, { "content-type": page ? "text/html" : "application/json", "retry-after": "77" });
  r.end(page ? "<h1>stand-in</h1>" : JSON.stringify({ "stand-in": true, posts, drops }));
}).listen(8787);
APP

PERSON='text/html,application/xhtml+xml,*/*;q=0.8'
# ask <base> <path> <Accept> [curl options]: "<status> <page|json|application|other> <Retry-After>".
ask() {
  local base=$1 path=$2 accept=$3
  shift 3
  curl -sS -m 60 -D - -H "Accept: $accept" "$@" "$base$path" 2>/dev/null | tr -d '\r' | awk '
    !body && /^HTTP/ { status = $2; type = ""; retry = "-" }
    !body && tolower($1) == "content-type:" { type = $2 }
    !body && tolower($1) == "retry-after:" { retry = $2 }
    !body && /^$/ { body = 1; next }
    body { text = text $0 }
    END {
      kind = text ~ /stand-in/ ? "application" : text ~ /Torniamo subito/ && type ~ /^text\/html/ ? "page" : text ~ /"no_answer"/ && type ~ /^application\/json/ ? "json" : "other"
      print status, kind, retry
    }'
}
# expect <what> <wanted> <ask arguments>
expect() {
  local what=$1 wanted=$2 got
  shift 2
  got=$(ask "$@") || got="no answer"
  if [ "$got" = "$wanted" ]; then echo "ok: $what: $got"; else echo "::error::$what: $got instead of $wanted"; echo 1 >> "$work/failed"; fi
}
# What goes with it: kept nowhere, in no search engine, and the JSON readable by the chat on another site.
headers() {
  local where=$1 base=$2 status=$3 accept answer header
  for accept in "$PERSON" application/json; do
    answer=$(curl -sS -m 60 -i -H "Accept: $accept" "$base/x" | tr -d '\r') || true
    for header in "HTTP/1.1 $status" 'Cache-Control: no-store' 'X-Robots-Tag: noindex' 'Access-Control-Allow-Origin: *' 'Access-Control-Expose-Headers: Retry-After'; do
      [ "$accept" = "$PERSON" ] && [ "${header#Access-Control-}" != "$header" ] && continue
      if grep -qiF "$header" <<<"$answer"; then echo "ok: $where off, ${accept%%,*}: $header"; else echo "::error::$where off, ${accept%%,*}: no $header"; echo 1 >> "$work/failed"; fi
    done
  done
}
address() { echo "http://$(docker port "$1" 80/tcp | head -n 1)"; }
copy() { docker cp -q "$1" "$2"; }

# The server's own answers, through any front.
passes() {
  local where=$1 base=$2
  expect "$where, the application's page" "200 application 77" "$base" / "$PERSON"
  for status in 404 500 502 503 504; do
    expect "$where, its own $status for a person" "$status application 77" "$base" "/own$status" "$PERSON"
    expect "$where, its own $status for a program" "$status application 77" "$base" "/own$status" application/json
  done
}

echo "== Caddy ($caddy_image)"
docker network create "$name" >/dev/null
for n in 1 2; do
  docker create --name "$name-app$n" --network "$name" --network-alias server "$node_image" node /tmp/app.cjs >/dev/null
  copy "$work/app.cjs" "$name-app$n:/tmp/app.cjs"
done
docker start "$name-app1" >/dev/null
docker create --name "$name-caddy" --network "$name" -p 127.0.0.1::80 -e DOMAIN=:80 "$caddy_image" >/dev/null
mkdir "$work/sites"
cp deploy/unavailable/unavailable.html deploy/unavailable/unavailable.json "$work/sites/"
# Another site of the same Caddy, whose file has a part of its own with a name one might give it: a name taken twice keeps
# Caddy from starting.
printf '(server) {\n\trespond "another site"\n}\nhttp://other.test {\n\timport server\n}\n' > "$work/sites/other.caddy"
copy deploy/single-server/Caddyfile "$name-caddy:/etc/caddy/Caddyfile"
copy "$work/sites" "$name-caddy:/etc/caddy/"
docker start "$name-caddy" >/dev/null
base=$(address "$name-caddy")
for _ in $(seq 1 30); do [ "$(ask "$base" / "$PERSON")" = "200 application 77" ] && break; sleep 1; done
passes Caddy "$base"
expect "Caddy, another site of this server" "200 other -" "$base" / "$PERSON" -H "Host: other.test"
# A request that the server drops may be what stops it: not sent again for as long as the front waits. (Twice: Caddy asks
# once more by itself when the connection was one kept open, which the server may have closed at that moment.)
expect "Caddy, a page the server takes and drops" "503 page 5" "$base" /drop "$PERSON"
drops=$(curl -sS -m 5 "$base/" | sed 's/.*"drops":\([0-9]*\).*/\1/') || true
if [ "$drops" = 1 ] || [ "$drops" = 2 ]; then echo "ok: Caddy, that page was asked for $drops times"; else echo "::error::Caddy, that page was asked for $drops times instead of once or twice"; echo 1 >> "$work/failed"; fi

# As in an upgrade: the container goes away and another takes its place. What is asked meanwhile waits, and is done once.
docker rm -f "$name-app1" >/dev/null
expect "Caddy, a page asked while the server is replaced" "200 application 77" "$base" / "$PERSON" &
expect "Caddy, a POST sent while the server is replaced" "200 application 77" "$base" /v1/x application/json -X POST -d '{}' &
sleep 3
docker start "$name-app2" >/dev/null
wait
posts=$(curl -sS -m 5 "$base/" | sed 's/.*"posts":\([0-9]*\).*/\1/') || true
if [ "$posts" = 1 ]; then echo "ok: Caddy, that POST came once"; else echo "::error::Caddy, that POST came $posts times"; echo 1 >> "$work/failed"; fi

docker rm -f "$name-app2" >/dev/null
start=$SECONDS
# Each waits its time: all together.
expect "Caddy off, a person" "503 page 5" "$base" /admin/ "$PERSON" &
expect "Caddy off, a person with a form" "503 page 5" "$base" /x "$PERSON" -X POST -d a=1 &
expect "Caddy off, a person coming back with a sign-in" "503 page 5" "$base" "/auth/callback?code=1" "$PERSON" &
expect "Caddy off, a person at an address of the API" "503 json 5" "$base" /v1/x "$PERSON" &
expect "Caddy off, a program" "503 json 5" "$base" /auth/methods application/json &
expect "Caddy off, a script of a page" "503 json 5" "$base" /widget/x.js '*/*' &
{ expect "Caddy off, the script that brings the chat" "503 json 5" "$base" /widget/loader.js '*/*'; echo $((SECONDS - start)) > "$work/loader"; } &
expect "Caddy off, an event stream" "503 json 5" "$base" /v1/x/events text/event-stream &
expect "Caddy off, a POST" "503 json 5" "$base" /v1/x application/json -X POST -d '{}' &
expect "Caddy off, a page the browser has kept" "503 page 5" "$base" /admin/ "$PERSON" -H "If-Modified-Since: $(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S GMT')" -H 'Range: bytes=0-9' &
wait
took=$((SECONDS - start))
if [ "$took" -ge 18 ] && [ "$took" -le 35 ]; then echo "ok: Caddy waited $took s before it"; else echo "::error::Caddy waited $took s before it instead of about 20"; echo 1 >> "$work/failed"; fi
took=$(cat "$work/loader")
if [ "$took" -ge 4 ] && [ "$took" -le 12 ]; then echo "ok: Caddy waited $took s for the script that brings the chat"; else echo "::error::Caddy waited $took s for the script that brings the chat instead of about 5"; echo 1 >> "$work/failed"; fi
headers Caddy "$base" 503

# Apache whose application is switched off: it looks for files, and finds none.
off() {
  local where=$1 base=$2
  expect "$where off, a person at the site's address" "503 page 5" "$base" / "$PERSON"
  expect "$where off, a program at the site's address" "503 json 5" "$base" / application/json
  expect "$where off, a person" "404 page 5" "$base" /admin/ "$PERSON"
  expect "$where off, a person with a form" "404 page 5" "$base" /x "$PERSON" -X POST -d a=1
  expect "$where off, a person coming back with a sign-in" "404 page 5" "$base" "/auth/callback?code=1" "$PERSON"
  expect "$where off, a person at an address of the API" "404 json 5" "$base" /v1/x "$PERSON"
  expect "$where off, a program" "404 json 5" "$base" /auth/methods application/json
  expect "$where off, a script of a page" "404 json 5" "$base" /widget/loader.js '*/*'
  expect "$where off, a file of the site" "200 other -" "$base" /pictures/logo.txt '*/*'
  headers "$where" "$base" 404
}
# What the host itself refuses, with the application on or off (its limit of requests at once is a 508): asked for by address here.
refused() {
  local where=$1 base=$2
  for status in 500 502 503 504 508; do
    expect "$where, the host's $status for a person" "$status page 5" "$base" "/host$status" "$PERSON"
    expect "$where, the host's $status for a program" "$status json 5" "$base" "/host$status" application/json
  done
  expect "$where, the page's own address leads to the site" "302 other 5" "$base" /unavailable.html "$PERSON"
  expect "$where, a folder with an index of its own" "200 other -" "$base" /blog/ "$PERSON"
  expect "$where, a 404 of that folder's own" "404 other -" "$base" /blog/none "$PERSON"
}
mkdir -p "$work/site/pictures" "$work/site/blog"
cp deploy/unavailable/unavailable.html deploy/unavailable/unavailable.json "$work/site/"
echo logo > "$work/site/pictures/logo.txt"
echo blog > "$work/site/blog/index.php"
printf '<IfModule mod_passenger.c>\nPassengerEnabled off\n</IfModule>\nErrorDocument 404 default\n' > "$work/site/blog/.htaccess"
{ cat deploy/unavailable/apache.htaccess; for s in 500 502 503 504 508; do echo "RewriteRule ^host$s\$ - [R=$s,L]"; done; } > "$work/site/.htaccess"
chmod -R a+rX "$work/site"

echo "== Apache (httpd:2.4), its application off"
docker create --name "$name-apache" -p 127.0.0.1::80 httpd:2.4 sh -c '
  sed -i -E "s/^#(LoadModule (rewrite|actions)_module)/\1/; s/AllowOverride None/AllowOverride All/I; s/(DirectoryIndex index.html)/\1 index.php/" conf/httpd.conf && rm -f htdocs/index.html && exec httpd-foreground' >/dev/null
# First an application under a path, its lines changed as they say, in a site that has none of its own.
mkdir -p "$work/under/assistant"
cp deploy/unavailable/unavailable.html deploy/unavailable/unavailable.json "$work/under/assistant/"
sed -E "s# /(unavailable\.|m-ai-a-off )# /assistant/\1#; s#== '/'#== '/assistant/'#; s#\\$ / \[R=302#$ /assistant/ [R=302#; s# /\(\?:v1# /assistant/(?:v1#" deploy/unavailable/apache.htaccess > "$work/under/assistant/.htaccess"
chmod -R a+rX "$work/under"
copy "$work/under/." "$name-apache:/usr/local/apache2/htdocs/"
docker start "$name-apache" >/dev/null
base=$(address "$name-apache")
for _ in $(seq 1 20); do curl -sS -m 5 "$base/" >/dev/null 2>&1 && break; sleep 1; done
expect "Apache, an application under a path, off" "503 page 5" "$base" /assistant/ "$PERSON"
expect "Apache, a page of it" "404 page 5" "$base" /assistant/admin/ "$PERSON"
expect "Apache, an address of its API" "404 json 5" "$base" /assistant/v1/x "$PERSON"
expect "Apache, its page's own address leads to it" "302 other 5" "$base" /assistant/unavailable.html "$PERSON"
copy "$work/site/." "$name-apache:/usr/local/apache2/htdocs/"
off Apache "$base"
refused Apache "$base"

if [ -n "${PASSENGER:-}" ]; then
  echo "== Apache with Passenger ($PASSENGER)"
  cat > "$work/site.conf" <<'CONF'
<VirtualHost *:80>
  DocumentRoot /srv/site
  IncludeOptional /srv/app/passenger.conf
  <Directory /srv/site>
    AllowOverride All
    Require all granted
  </Directory>
</VirtualHost>
CONF
  printf 'PassengerAppRoot /srv/app\nPassengerBaseURI /\nPassengerNodejs %s\nPassengerAppType node\nPassengerStartupFile app.cjs\n' /usr/local/bin/node > "$work/passenger.conf"
  docker run -d --name "$name-passenger" -p 127.0.0.1::80 "$PASSENGER" sleep infinity >/dev/null
  docker exec "$name-passenger" mkdir -p /srv/app/tmp /srv/site /var/run/passenger-instreg
  copy "$work/app.cjs" "$name-passenger:/srv/app/app.cjs"
  copy "$work/passenger.conf" "$name-passenger:/srv/app/passenger.conf"
  copy "$work/site/." "$name-passenger:/srv/site/"
  copy "$work/site.conf" "$name-passenger:/etc/apache2/sites-available/000-default.conf"
  docker exec "$name-passenger" sh -c 'chown -R www-data: /srv/app && chmod -R a+rX /srv && a2enmod -q passenger rewrite actions headers >/dev/null && apachectl restart >/dev/null 2>&1; passenger-config --version'
  base=$(address "$name-passenger")
  for _ in $(seq 1 30); do [ "$(ask "$base" / "$PERSON")" = "200 application 77" ] && break; sleep 1; done
  passes Passenger "$base"
  expect "Passenger, a folder's address is the application's" "200 application 77" "$base" /pictures/ "$PERSON"
  refused Passenger "$base"
  docker exec "$name-passenger" sh -c 'rm /srv/app/passenger.conf && apachectl graceful >/dev/null 2>&1'
  sleep 3
  off Passenger "$base"
fi

[ ! -s "$work/failed" ] || failed=$(wc -l < "$work/failed")
[ "$failed" -eq 0 ] || { echo "::error::$failed checks failed"; docker logs --tail 20 "$name-caddy" 2>&1 || true; exit 1; }
echo "Every front gives the page and the JSON when it should, and only then."
