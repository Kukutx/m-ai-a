#!/usr/bin/env bash
# One-click local development: Postgres in Docker, server + widget from source with auto-reload.
set -euo pipefail
cd "$(dirname "$0")/.."

command -v pnpm >/dev/null || corepack enable 2>/dev/null || npm install -g pnpm@12
if [ ! -f .env ]; then
  cp .env.example .env
  secret=$(head -c 48 /dev/urandom | base64 | tr -d '\n/+=' | cut -c1-48)
  sed -i.bak "s|^SECRET_KEY=.*|SECRET_KEY=${secret}|" .env && rm -f .env.bak
  # As scripts/quickstart.sh: a database that is already there keeps its PostgreSQL.
  project=$(docker compose config 2>/dev/null | sed -n 's/^name: //p' || true)
  if docker volume inspect "${project}_db-data" >/dev/null 2>&1; then sed -i.bak '/^POSTGRES_IMAGE=/d' .env && rm -f .env.bak; fi
fi
set -a; . ./.env; set +a
# The database as Docker Compose names it: a .env from before 1.0.45 has no POSTGRES_DB and keeps embed_assistant.
db_name="${POSTGRES_DB:-embed_assistant}" # the name of installs before 1.0.45
export DATABASE_URL="${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/${db_name}}"
export INGEST_ALLOW_PRIVATE_NETWORKS="${INGEST_ALLOW_PRIVATE_NETWORKS:-true}"

if [ -z "${SKIP_DB:-}" ]; then
  docker compose up -d db
  until docker compose exec -T db pg_isready -U postgres -d "$db_name" >/dev/null 2>&1; do sleep 1; done
  docker compose port db 5432 >/dev/null 2>&1 || true
fi

pnpm install
pnpm -r build
pnpm seed
pnpm --filter @m-ai-a/server dev
