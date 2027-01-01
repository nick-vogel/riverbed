#!/usr/bin/env bash
# Runs the real commands of the typecheck and lint CI jobs on one file that holds a
# floating promise from a browser API TypeScript 5.7.3 does not know.
# Exit 1: every command accepted it (the gap). Exit 0: at least one refused it.
# From the repo root: bash docs/reviews/riverbed-158/repro/finding-1-lint-gap.sh
set -uo pipefail
ROOT=$(git rev-parse --show-toplevel)
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
cp "$ROOT"/{package.json,tsconfig.json,eslint.config.js} "$T"/
ln -s "$ROOT/node_modules" "$T/node_modules"
mkdir -p "$T/src"
printf "export function viaNewApi() {\n  cookieStore.set('a', 'b')\n}\n" > "$T/src/gap.ts"
cd "$T"
caught=1
while IFS= read -r cmd; do
  echo "== $cmd"
  if ! bash -c "$cmd"; then caught=0; fi
done < <(sed -n '/^  typecheck:/,/^  unit:/p' "$ROOT/.github/workflows/ci.yml" | sed -nE 's/^ +run: (.*)$/\1/p')
[ "$caught" = 0 ] && echo "CAUGHT" || echo "GAP: no command refused the floating promise"
exit "$caught"
