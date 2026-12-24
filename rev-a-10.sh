#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
MUT_MINUTES=12 node rev-a-mut3.mjs
