#!/bin/sh
# Puts the server-only converter where Remotion bundles it and the gate never
# looks, one place at a time in a scratch copy, and prints the gate's exit code.
# Run from the repo root: sh docs/reviews/riverbed-34/repro/video-entry-unscanned.sh
# Correct behaviour is exit 0 for the first line and exit 1 for every other line.
set -eu
root=$(pwd)
for target in none video/Walkthrough.tsx video/Root.tsx video/index.ts nested; do
  copy=$(mktemp -d)
  cp -R src video scripts "$copy"
  ln -s "$root/node_modules" "$copy/node_modules"
  case $target in
    none) ;;
    nested)
      mkdir "$copy/video/scenes"
      echo "import '../../src/lib/hop'" > "$copy/video/scenes/Intro.tsx"
      echo "import 'turndown'" > "$copy/src/lib/hop.ts"
      { echo "import './scenes/Intro'"; cat "$root/video/Walkthrough.tsx"; } > "$copy/video/Walkthrough.tsx" ;;
    *) { echo "import '../src/lib/articleToMarkdown'"; cat "$root/$target"; } > "$copy/$target" ;;
  esac
  code=0
  node "$copy/scripts/gate-capture-consumers.mjs" > /dev/null 2>&1 || code=$?
  echo "$target: gate exit $code"
  rm -rf "$copy"
done
