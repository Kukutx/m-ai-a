#!/bin/bash
pnpm --filter @m-ai-a/protocol build > /dev/null 2>&1
cd apps/server; pnpm exec vitest run test/zz-questions.test.ts > $TMPDIR/p.log 2>&1; echo PROBE=$?
sed "s/\x1b\[[0-9;]*m//g" $TMPDIR/p.log | grep -aE "PROBE|ANSWER|Error|Tests |FAIL" | cut -c1-900
