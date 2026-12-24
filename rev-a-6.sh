#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
( cd apps/server && timeout 5m npx vitest run test/revA5.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-900 )
echo "--- upgrade"; timeout 12m bash rev-a-upgrade.sh 2>&1 | grep "^UP\|^==\|log:" | cut -c1-400
MUT_FROM=13 MUT_MINUTES=35 node rev-a-mut2.mjs
