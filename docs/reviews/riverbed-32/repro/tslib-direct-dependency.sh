#!/usr/bin/env bash
# Run from the repo root: bash docs/reviews/riverbed-32/repro/tslib-direct-dependency.sh
# Removes only the direct tslib dependency in a scratch worktree at HEAD, then builds.
# It needs no database and leaves nothing behind.
set -uo pipefail
root=$(git rev-parse --show-toplevel)
scratch=$(mktemp -d)
trap 'git -C "$root" worktree remove --force "$scratch/tslib-repro" >/dev/null 2>&1; rm -rf "$scratch"' EXIT
git -C "$root" worktree add --detach "$scratch/tslib-repro" HEAD >/dev/null 2>&1 || exit 2
cd "$scratch/tslib-repro" || exit 2
node -e "const f=require('fs');const p=JSON.parse(f.readFileSync('package.json','utf8'));delete p.dependencies.tslib;f.writeFileSync('package.json',JSON.stringify(p,null,2)+'\n')"
pnpm install --ignore-workspace --no-frozen-lockfile >install.log 2>&1 || { tail -20 install.log; exit 2; }
pnpm build >build.log 2>&1
echo "pnpm build exited $?"
grep -E "UNLOADABLE_DEPENDENCY|Build failed" build.log
