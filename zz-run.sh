#!/bin/bash
# Job of the line: everything told in one run. $PARTS chooses.
strip() { sed "s/\x1b\[[0-9;]*m//g" "$1"; }
T=$TMPDIR
if [[ $PARTS == *build* ]]; then
pnpm -r build > $T/build.log 2>&1; echo BUILD=$?; grep -aE "error|TS[0-9]{4}" $T/build.log | head -30
pnpm -r typecheck > $T/types.log 2>&1; echo TYPES=$?; grep -a "error TS" $T/types.log | head -60
mkdir -p $T/hold; mv e2e/zz-revb-* $T/hold/ 2>/dev/null; pnpm lint > $T/lint.log 2>&1; echo LINT=$?; grep -aE -B8 "error" $T/lint.log | tail -40; mv $T/hold/* e2e/ 2>/dev/null
fi
if [[ $PARTS == *examples* ]]; then
(cd apps/server; pnpm exec vitest run test/examples.test.ts --reporter=verbose > $T/ex.log 2>&1; echo EXAMPLES=$?); strip $T/ex.log | grep -aE "✓|×|FAIL|Error:|AssertionError|Expected|Received|^\s+[-+] |❯ test|Test Files|  Tests" | cut -c1-260 | head -260
fi
if [[ $PARTS == *server* ]]; then
(cd apps/server; ls ${SERVER_TESTS:-test/console*.test.ts test/*i18n*.test.ts test/changeNotes.test.ts test/roles.test.ts test/installation*.test.ts test/firstRun*.test.ts test/seed*.test.ts test/gallery*.test.ts test/retention*.test.ts test/capacity.test.ts test/overview*.test.ts test/readiness*.test.ts test/platform*.test.ts test/suggestions.test.ts test/languageLists.test.ts test/usedAnswers*.test.ts test/topics.test.ts test/openapi*.test.ts test/docs*.test.ts test/left*.test.ts test/migration*.test.ts} 2>/dev/null | xargs pnpm exec vitest run --reporter=dot > $T/srv.log 2>&1; echo SERVER=$?); strip $T/srv.log | grep -aE "FAIL|Error:|Expected|Received|^\s+[-+] |❯ test|Test Files|  Tests" | cut -c1-240 | head -150
fi
if [[ $PARTS == *console* ]]; then
pnpm --filter @m-ai-a/console test > $T/con.log 2>&1; echo CONSOLE=$?; strip $T/con.log | grep -aE "FAIL|Error:|Expected|Received|^\s+[-+] |Test Files|  Tests" | cut -c1-240 | head -120
fi
if [[ $PARTS == *upgrade* ]]; then bash zz-upgrade.sh 2>&1 | cut -c1-900; echo UPGRADE=$?; fi
if [[ $PARTS == *probe* ]]; then (cd apps/server; pnpm exec vitest run test/zz-questions.test.ts > $T/p.log 2>&1; echo PROBE=$?); strip $T/p.log | grep -aE "PROBE|ANSWER|Error|Tests |FAIL" | cut -c1-900; fi
if [[ $PARTS == *firstday* ]]; then pnpm exec playwright test --project=desktop ${DESKTOP_TESTS:-e2e/first-day.spec.js} --reporter=line 2>&1 | tail -120; echo DESKTOP=${PIPESTATUS[0]}; fi
if [[ $PARTS == *preview* ]]; then pnpm exec playwright test --project=preview ${PREVIEW_TESTS:-e2e/console-next-greeting.spec.js e2e/console-next-c1.spec.js e2e/console-next-fit.spec.js} --reporter=line 2>&1 | tail -120; echo PREVIEW=${PIPESTATUS[0]}; fi
if [[ $PARTS == *mutants* ]]; then PYTHONIOENCODING=utf8 python3 zz-mutants.py $MUTANTS; echo MUTANTS=$?; fi
if [[ $PARTS == *revb* ]]; then mkdir -p $T/shots/revb; REVB_OUT=$T/shots/revb timeout 9m node e2e/zz-revb-j.js > $T/revb.log 2>&1; echo REVB=$?; grep -av "^$" $T/revb.log | cut -c1-1200 | tail -200; fi
if [[ $PARTS == *shots* ]]; then
SHOTS_DIR=$T/shots SHOTS_TAG=dopo pnpm exec playwright test --project=desktop e2e/zz-first-day-shots.spec.js --reporter=line 2>&1 | tail -40; echo SHOTS=${PIPESTATUS[0]}
tar czf $T/shots.tgz -C $T shots; echo ===SHOTS-BEGIN===; base64 -w 76 $T/shots.tgz; echo ===SHOTS-END===
fi
echo ALL-DONE
