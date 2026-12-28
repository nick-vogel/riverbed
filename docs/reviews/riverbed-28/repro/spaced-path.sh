#!/bin/sh
# From the repo root: sh docs/reviews/riverbed-28/repro/spaced-path.sh
# Copies HEAD to a temp folder with a space in its name, with this checkout's copy of the
# test and of the shared file walk, and runs the sentinel scan there.
set -eu
root=$(git rev-parse --show-toplevel)
copy="$(cd "$(mktemp -d)" && pwd -P)/a space"
mkdir "$copy"
git -C "$root" archive HEAD | tar -x -C "$copy"
ln -s "$root/node_modules" "$copy/node_modules"
cp "$root/src/lib/unreadSummary.test.ts" "$copy/src/lib/"
cp "$root/scripts/lib/source-scan.mjs" "$copy/scripts/lib/"
cd "$copy"
exec node_modules/.bin/vitest run src/lib/unreadSummary.test.ts
