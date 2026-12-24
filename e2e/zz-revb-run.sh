#!/bin/bash
# Reviewer B: builds, then each script with a time limit; pictures and films come back in the output.
export REVB_OUT=$TMPDIR/revb; mkdir -p $REVB_OUT
if [ ! -f apps/server/dist/main.js ]; then pnpm -r build > $TMPDIR/build.log 2>&1; echo "BUILD=$?"; fi
if [ -n "$M2_FROM_DIR" ]; then (cd "$M2_FROM_DIR" && pnpm -r build > $TMPDIR/build-from.log 2>&1; echo "BUILD-FROM=$?"); fi
for x in "$@"; do
  IFS=: read -r name arg <<< "$x"
  timeout 9m node e2e/$name.js $arg > $TMPDIR/$name$arg.log 2>&1; echo "$x=$?"
  grep -av "^$" $TMPDIR/$name$arg.log | tail -400
done
tar czf $TMPDIR/shots.tgz -C $TMPDIR revb; ls -la $TMPDIR/shots.tgz
echo ===SHOTS-BEGIN===; base64 -w 76 $TMPDIR/shots.tgz; echo ===SHOTS-END===
