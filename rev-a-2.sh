#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
( cd apps/server && timeout 10m npx vitest run test/revA2.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-1500 )
echo "--- upgrade"; timeout 15m bash rev-a-upgrade.sh 2>&1 | cut -c1-900
echo "--- install"; timeout 8m bash rev-a-install.sh 2>&1 | cut -c1-400
echo "--- cure"; timeout 10m bash rev-a-cure.sh
