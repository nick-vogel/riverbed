#!/bin/sh
# From the repo root: sh docs/reviews/riverbed-28/repro/run-mutant.sh <name>.patch <test file>...
# Breaks one source rule in a throwaway worktree of HEAD, using this checkout's copies of
# the named test files, and runs them. Exit 0 means the tests missed the break.
set -eu
root=$(git rev-parse --show-toplevel)
patch="$root/docs/reviews/riverbed-28/repro/$1"
shift
tmp=$(mktemp -d)
trap 'cd /; git -C "$root" worktree remove --force "$tmp/wt"; rm -rf "$tmp"' EXIT
git -C "$root" worktree add --quiet --detach "$tmp/wt" HEAD
ln -s "$root/node_modules" "$tmp/wt/node_modules"
for f in "$@"; do cp "$root/$f" "$tmp/wt/$f"; done
cd "$tmp/wt"
git apply "$patch"
pnpm exec vitest run "$@"
