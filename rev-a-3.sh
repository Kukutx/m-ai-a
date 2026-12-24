#!/bin/bash
pnpm -r build >"$TMPDIR/build.log" 2>&1 || { tail -40 "$TMPDIR/build.log"; exit 1; }
echo "--- cure"; timeout 10m bash rev-a-cure.sh
echo "--- rules broken"; timeout 80m node rev-a-mut.mjs
