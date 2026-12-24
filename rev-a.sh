#!/bin/bash
set -o pipefail
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
cd apps/server && timeout 20m npx vitest run test/revA.test.ts --reporter=default 2>&1 | grep -vE '^\s*$|^stdout' | cut -c1-1800
