#!/bin/bash
# install.sh as it is, as root of a private namespace only: docker, systemctl, iptables and curl are stand-ins; the seed is the real one.
set -uo pipefail
export REPO=$PWD W=$TMPDIR/inst; rm -rf $W; mkdir -p $W/bin
PGPW=${M2_PG_URL#*://*:}; PGPW=${PGPW%@*}; export REALPATH_NODE=$(command -v node)
pq() { local db=$1; shift; PGPASSWORD=$PGPW psql -X "postgres://postgres@${M2_PG_URL##*@}/$db" -qAt "$@"; }
export DBN=${M2_DB_PREFIX}inst
[ -d apps/server/dist ] || pnpm -r build >$W/build.log 2>&1 || { tail -20 $W/build.log; exit 1; }
cat > $W/bin/docker <<'D'
#!/bin/bash
echo "docker $*" | sed 's/POSTGRES[^ ]*//' >> $W/calls
case "$*" in
  *"config --images"*) echo ghcr.io/kukutx/m-ai-a:latest;;
  *"ps -q"*) echo abc;;
  "inspect "*) echo 1.0.59;;
  "volume inspect"*) exit 1;;
  *seed.js*)
    while IFS= read -r l; do case $l in ''|\#*) ;; SEED_*) export "$l";; esac; done < .env
    a=("$@"); for ((i=0;i<${#a[@]};i++)); do [ "${a[i]}" = -e ] && export "${a[i+1]}"; [ "${a[i]}" = dist/cli/seed.js ] && rest=("${a[@]:i+1}"); done
    cd $REPO/apps/server && NODE_ENV=production DATABASE_URL=$M2_PG_URL/$DBN SECRET_KEY=prova-only-secret-key-not-for-real-use-0123456789 PUBLIC_BASE_URL=https://assistant.example.org LOG_LEVEL=warn node dist/cli/seed.js ${rest+"${rest[@]}"};;
esac
D
for c in systemctl iptables curl netfilter-persistent; do printf '#!/bin/sh\nexit 0\n' > $W/bin/$c; done; chmod +x $W/bin/*
one() { # name, database kept?, NAME=value...
  local n=$1 keep=$2; shift 2
  [ $keep = new ] && { rm -rf $W/dir; pq postgres -c "DROP DATABASE IF EXISTS $DBN WITH (FORCE)" -c "CREATE DATABASE $DBN" >/dev/null; }
  : > $W/calls
  env "$@" PATH=$W/bin:$PATH DOMAIN=assistant.example.org DIR=$W/dir unshare -rm bash -c 'mount -t tmpfs none /etc/cron.d && bash deploy/single-server/install.sh' > $W/$n.out 2>&1
  echo "INST $n: exit $?; seed called as: $(grep seed.js $W/calls)"
  echo "INST $n: widgets $(pq $DBN -c 'SELECT count(*) FROM widgets'), marked $(pq $DBN -c "SELECT count(*) FROM jsonb_object_keys((SELECT value->'items' FROM instance_settings WHERE key='examples'))"); says: $(grep -c 'Example sites (optional' $W/$n.out) offer line, $(grep -c 'Demo gallery (' $W/$n.out) gallery"
  tail -3 $W/$n.out | sed -E 's/ga_[a-z]+_[^ ]+/<key>/g' | sed 's/^/   /'
}
one plain new
one again kept
one asked new SEED_DEMO_GALLERY=true
one refused new SEED_DEMO_GALLERY=false
printf 'SEED_DEMO_GALLERY=true\n' > $W/keys.env
one keysfile new KEYS_FILE=$W/keys.env
one wrong new SEED_DEMO_GALLERY=si
one wrongagain kept
# After it the setup is there: again, and with the file emptied by who put the key away.
one rightagain kept
: > $W/dir/first-run.txt
one emptied kept
sed -E 's/ga_[a-z]+_[^ ]+/<key>/g' $W/dir/first-run.txt | sed 's/^/   file: /'
