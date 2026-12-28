#!/bin/sh
# Moves ReaderHistoryView.tsx out of reader/ with its manifest row, in a temporary copy of the
# working tree's scripts/ and src/. Exits 0 when gate-module-boundary fails on that, 1 when it passes.
# Usage, from the repo root: sh docs/reviews/riverbed-30/repro/boundary-drops-a-module.sh [git-ref]
set -eu
ROOT=$(pwd)
COPY=$(mktemp -d)
trap 'rm -rf "$COPY"' EXIT
if [ $# -gt 0 ]; then
  git archive "$1" scripts src docs/plans/riverbed-demo-parity package.json tsconfig.json | tar -x -C "$COPY"
else
  tar -c scripts src docs/plans/riverbed-demo-parity package.json tsconfig.json | tar -x -C "$COPY"
fi
ln -s "$ROOT/node_modules" "$COPY/node_modules"
cd "$COPY"
node scripts/gate-module-boundary.mjs > clean.log 2>&1 || { echo "SETUP: the gate already fails unmutated"; cat clean.log; exit 2; }
F=src/app/_frontend
perl -pi -e "s#from '\./#from './reader/#; s#from '\.\./#from './#" "$F/reader/ReaderHistoryView.tsx"
mv "$F/reader/ReaderHistoryView.tsx" "$F/ReaderHistoryView.tsx"
perl -pi -e "s#'\./reader/ReaderHistoryView'#'./ReaderHistoryView'#" "$F/reader.tsx" "$F/demo.tsx"
perl -ni -e 'print unless m#reader/ReaderHistoryView\.tsx#' "$F/reader-modules.json"
if node scripts/gate-module-boundary.mjs > mutated.log 2>&1; then
  echo "NOT CAUGHT: the gate passes with ReaderHistoryView.tsx gone from reader/ and the manifest"
  exit 1
fi
grep FAIL mutated.log
echo "CAUGHT"
