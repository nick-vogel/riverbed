#!/bin/sh
# From the repo root: sh docs/reviews/riverbed-50/repro/adversarial-drop-sigterm.sh
# Copies runChild and its test to a temporary folder, stops the copy listening for
# SIGTERM, and runs the test there. Exit 0 means the test missed the break.
set -eu
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ln -s "$root/node_modules" "$tmp/node_modules"
cp "$root/scripts/lib/run-child.test.mjs" "$tmp/"
sed "s/\['SIGINT', 'SIGTERM'\]/['SIGINT']/" "$root/scripts/lib/run-child.mjs" > "$tmp/run-child.mjs"
if cmp -s "$tmp/run-child.mjs" "$root/scripts/lib/run-child.mjs"; then echo 'the break did not apply' >&2; exit 2; fi
printf "export default { test: { include: ['*.test.mjs'] } }\n" > "$tmp/vitest.config.mjs"
cd "$tmp"
"$root/node_modules/.bin/vitest" run --root "$tmp"
