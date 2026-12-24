#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
python3 rev-a-cure2.py || exit 1
( cd apps/server; npx tsc --noEmit -p . 2>&1 | grep "src/" | head -5
  timeout 6m npx vitest run test/examples.test.ts 2>&1 | grep -E "Tests|FAIL|Error|expected" | cut -c1-300
  timeout 8m npx vitest run test/revA6.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-900
  timeout 4m npx vitest run test/revA4.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-900 )
git checkout -q apps/server/src
MUT_FROM=30 MUT_MINUTES=14 node rev-a-mut2.mjs
