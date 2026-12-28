#!/usr/bin/env bash
# Puts the server-only converter into two files a browser bundle reaches, one at a
# time, and runs gate-capture-consumers.mjs. Each must turn the gate red.
# Runs in a scratch worktree with this checkout's own copy of the gate (or $GATE).
set -euo pipefail
repo=$(cd "$(dirname "$0")/../../../.." && pwd)
scratch=$(mktemp -d)
trap 'git -C "$repo" worktree remove --force "$scratch/wt"' EXIT
git -C "$repo" worktree add -q --detach "$scratch/wt" HEAD
ln -s "$repo/node_modules" "$scratch/wt/node_modules"
cp "${GATE:-$repo/scripts/gate-capture-consumers.mjs}" "$scratch/wt/scripts/gate-capture-consumers.mjs"
cd "$scratch/wt"
bad=0
check() {
  local got=0
  if [ -n "$3" ]; then cp "$3" "$scratch/orig"; printf '%s\n' "$4" | cat - "$scratch/orig" > "$3"; fi
  node scripts/gate-capture-consumers.mjs >"$scratch/log" 2>&1 || got=1
  if [ -n "$3" ]; then cp "$scratch/orig" "$3"; fi
  if [ "$got" = "$2" ]; then echo "ok: $1 (exit $got)"; else echo "WRONG: $1 (exit $got, wanted $2)"; bad=1; fi
}
check 'unmodified tree passes' 0 '' ''
check 'control: captureTemplate.ts imports turndown' 1 src/lib/captureTemplate.ts "import T from 'turndown'"
check 'captureTemplate.ts re-exports turndown' 1 src/lib/captureTemplate.ts "export { default as T } from 'turndown'"
check 'video/palette.ts imports the converter' 1 video/palette.ts "import '../src/lib/articleToMarkdown'"
exit $bad
