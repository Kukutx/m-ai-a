#!/usr/bin/env bash
# One-click self-host with Docker: creates .env (with a random SECRET_KEY), starts Postgres + server, seeds demo data (a getting-started assistant plus one example site per use case, shown at /demo).
# Options go to the seed: ./scripts/quickstart.sh --no-demo-gallery leaves the example sites out (or SEED_DEMO_GALLERY=false in .env).
set -euo pipefail
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "Docker is required: https://docs.docker.com/get-docker/"; exit 1; }

if [ ! -f .env ]; then
  cp .env.example .env
  secret=$(openssl rand -base64 48 2>/dev/null | tr -d '\n/+=' | cut -c1-48 || head -c 48 /dev/urandom | base64 | tr -d '\n/+=' | cut -c1-48)
  sed -i.bak "s|^SECRET_KEY=.*|SECRET_KEY=${secret}|" .env && rm -f .env.bak
  # A database left by an earlier install starts only on the PostgreSQL it was made with: not on a new install's image.
  project=$(docker compose config | sed -n 's/^name: //p')
  if docker volume inspect "${project}_db-data" >/dev/null 2>&1; then sed -i.bak '/^POSTGRES_IMAGE=/d' .env && rm -f .env.bak; fi
  echo "Created .env with a random SECRET_KEY. Add a model API key there any time (optional)."
fi

docker compose up -d --build
echo "Waiting for the server..."
for _ in $(seq 1 60); do
  if docker compose exec -T server node -e "fetch('http://127.0.0.1:8787/readyz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then break; fi
  sleep 2
done
docker compose exec -T server node dist/cli/seed.js ${1+"$@"}
