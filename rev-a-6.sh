#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
( cd apps/server
  timeout 5m npx vitest run test/examples.test.ts 2>&1 | grep -E "Tests|FAIL|Error" | cut -c1-300
  for f in revA6 revA4; do timeout 12m npx vitest run test/$f.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-1200; done
  timeout 6m npx vitest run test/revA3.test.ts -t "41|42|45" 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-1200 )
echo "--- upgrade"; timeout 12m bash rev-a-upgrade.sh 2>&1 | grep "^UP\|^==\|log:" | cut -c1-400
MUT_FROM=11 MUT_MINUTES=40 node rev-a-mut2.mjs
