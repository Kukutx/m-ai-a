#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
( cd apps/server && timeout 5m npx vitest run test/revA4.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-900 )
node rev-a-mut2.mjs
