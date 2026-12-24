#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
( cd apps/server
  timeout 6m npx vitest run test/examples.test.ts 2>&1 | grep -E "Tests|FAIL|Error" | cut -c1-300
  for f in revA4 revA6; do timeout 8m npx vitest run test/$f.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-900; done
  timeout 6m npx vitest run test/revA3.test.ts -t "40 |41|42|44" 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-1200
  timeout 6m npx vitest run test/revA.test.ts -t "text rewritten|question added soon|same names|two owners" 2>&1 | grep -E "REVA|Tests" | cut -c1-500 )
echo "--- upgrade"; timeout 12m bash rev-a-upgrade.sh 2>&1 | grep "^UP\|^==\|log:" | cut -c1-400
MUT_MINUTES=14 node rev-a-mut3.mjs
