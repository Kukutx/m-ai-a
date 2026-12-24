#!/bin/bash
# Each cure taken out once; the tests that must notice.
S=apps/server/static/admin; BASE=6a9294fdc6a7f04a56e2acfa7dfe8bc047078a9d
unit() { (cd apps/server && timeout 5m pnpm exec vitest run "$@" 2>&1 | grep -E "✓|×|FAIL|Tests |AssertionError|Expected|expected" | head -25); }
e2e() { timeout 10m pnpm exec playwright test "$@" 2>&1 | grep -E "^ *(ok|x|✓|✘|-) |passed|failed|flaky|Error:|NAMES|FINGER|TOOLS|READAGAIN|Expected|Received" | head -60; }
build() { pnpm --filter @m-ai-a/server build >/dev/null 2>&1 || echo "BUILD FAILED"; }
back() { git checkout -q -- $S; git diff --stat; }
edit() { node -e 'const fs=require("fs");const [f,a,b]=process.argv.slice(1);const s=fs.readFileSync(f,"utf8");if(s.split(a).length!==2){console.log("NOT APPLIED "+f+" x"+(s.split(a).length-1));process.exit(1)}fs.writeFileSync(f,s.replace(a,()=>b))' "$@" && git diff --stat | tail -1; }
echo "== A: the number removed and made again (as before)"
git show $BASE:$S/lib/waiting.js > $S/lib/waiting.js; git diff --stat | tail -1
unit consoleMenuNumber; build
e2e --project=desktop e2e/inbox-live.spec.js e2e/rv-probe.spec.js -g "menu's number|mouse,"
back
echo "== A2: taken away when nobody waits"
edit $S/lib/waiting.js 'count.hidden = !n;' 'if (!n) return count.remove();'
unit consoleMenuNumber; build
e2e --project=desktop e2e/inbox-live.spec.js -g "menu's number"
back
echo "== B: the tools not shown by comeIn"
edit $S/views/conversations.js $'    showTools();\n    filter();' '    filter();'
unit consoleLivePages; build
e2e --project=phone e2e/inbox-live-phone.spec.js
back
echo "== B2: the export button made again at each reading"
edit $S/views/conversations.js '!toolbar.classList.contains("none") || ' ''
unit consoleLivePages
back
echo "== C: a finger for ever"
edit $S/lib/live.js 'FINGER_MS = 10_000' 'FINGER_MS = Infinity'
unit consoleLive.test
back
echo "== C2: a finger for three seconds"
edit $S/lib/live.js 'FINGER_MS = 10_000' 'FINGER_MS = 3000'
unit consoleLive.test
back
