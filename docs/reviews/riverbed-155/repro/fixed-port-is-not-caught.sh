#!/bin/sh
# Puts one gate back on a fixed port in a scratch checkout of HEAD, then runs the lane tests.
# Exit 1: the tests passed, so nothing caught it. Exit 0: a test failed, so the guard works.
set -eu
root=$(git rev-parse --show-toplevel)
dir=$(mktemp -d)
trap 'git -C "$root" worktree remove --force "$dir/wt"' EXIT
git -C "$root" worktree add -q --detach "$dir/wt" HEAD
ln -s "$root/node_modules" "$dir/wt/node_modules"
cd "$dir/wt"
perl -pi -e 's/laneFixturePort\(39281\)/39281/' scripts/gate-refresh.mjs
grep -q 'FIXTURE_PORT = 39281' scripts/gate-refresh.mjs
if pnpm exec vitest run scripts/lib/lane.test.mjs; then
  echo 'NOT CAUGHT: gate-refresh is on a fixed port and the lane tests pass'
  exit 1
fi
echo 'CAUGHT: the lane tests fail on a fixed port'
