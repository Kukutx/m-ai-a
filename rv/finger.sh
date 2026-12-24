#!/bin/bash
S=apps/server/static/admin; BASE=6a9294fdc6a7f04a56e2acfa7dfe8bc047078a9d
run() { pnpm --filter @m-ai-a/server build >/dev/null 2>&1 || echo "BUILD FAILED"; timeout 10m pnpm exec playwright test --project=phone e2e/rv-probe-phone.spec.js -g "a finger on a row" 2>&1 | grep -E "FINGER|✓|✘|passed|failed"; }
echo "== head"; run
echo "== before this work (a finger for ever)"; git show $BASE:$S/lib/live.js > $S/lib/live.js; git diff --stat | tail -1; run; git checkout -q -- $S
echo "== with the small cure"
node rv/cure.mjs && git diff $S && run
(cd apps/server && timeout 5m pnpm exec vitest run consoleLive consoleWaiting 2>&1 | grep -E "Tests |FAIL")
git checkout -q -- $S
