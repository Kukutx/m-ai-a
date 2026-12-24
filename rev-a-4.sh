#!/bin/bash
# The cures: every probe again, the real upgrade, the installer.
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
cd apps/server
for f in revA revA2 revA3; do timeout 14m npx vitest run test/$f.test.ts 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-1500; done
timeout 3m npx vitest run test/revASupport.test.ts -t "revA support" 2>&1 | grep -E "REVA|Tests|FAIL|Error" | cut -c1-600
cd ../..
echo "--- upgrade"; timeout 15m bash rev-a-upgrade.sh 2>&1 | cut -c1-1100
echo "--- install"; timeout 8m bash rev-a-install.sh 2>&1 | cut -c1-400
