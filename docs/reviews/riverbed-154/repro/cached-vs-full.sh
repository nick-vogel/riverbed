#!/bin/sh
# Usage: sh global-scope-loss.sh [path to tsc]   (run from the repo root; default: the repo's own tsc)
# Runs in a temporary folder, never in the repo. It compares a cached check with a full one.
# Exit 0: both always find the same errors. Exit 1: at least one step differs.
TSC=$(cd "$(dirname "${1:-node_modules/typescript/bin/tsc}")" && pwd)/tsc
D=$(mktemp -d) && cd "$D" && mkdir src || exit 2
cat > tsconfig.json <<'J'
{"compilerOptions":{"strict":true,"target":"ES2022","module":"esnext","moduleResolution":"bundler","noEmit":true,"incremental":true,"isolatedModules":true,"skipLibCheck":true,"types":[],"tsBuildInfoFile":"./cache/t.tsbuildinfo"},"include":["src"]}
J
BAD=0
check() {
  node "$TSC" --noEmit > cached.txt; node "$TSC" --noEmit --incremental false --tsBuildInfoFile null > full.txt
  c=$(grep -c 'error TS' cached.txt); f=$(grep -c 'error TS' full.txt)
  [ "$c" = "$f" ] && r=same || { r=DIFFERS; BAD=1; }
  echo "$r  cached=$c full=$f  $1"
}
echo 'export const t: string = window.zed' > src/use.ts
echo 'declare global { interface Window { zed: string } } export {}' > src/env.d.ts
check 'start: a module with a declare global block'
echo 'export {}' > src/env.d.ts
check 'the declare global block is removed'
check 'the same tree, checked again'
echo 'export const other = 1' > src/other.ts
check 'an unrelated file is added'
echo 'interface Window { zed: string }' > src/env.d.ts
check 'a global script .d.ts'
echo 'import type { other } from "./other"; interface Window { zed: string }' > src/env.d.ts
check 'the global script .d.ts gains an import'
rm src/env.d.ts src/use.ts
echo "export const version = '1.0'" > src/library.ts
echo "import './library'; declare module './library' { const version: string }" > src/aug.ts
check 'a module augmentation clashes with a local export'
echo "import './library'" > src/aug.ts
check 'the clashing augmentation is removed'
rm src/aug.ts src/library.ts
echo 'export as namespace UmdApi; export interface Item { value: number }' > src/umd.d.ts
echo 'declare const item: UmdApi.Item; const checked: number = item.value' > src/client.ts
check 'a UMD global type'
echo 'export as namespace UmdApi; export interface Item { value: string }' > src/umd.d.ts
check 'the UMD global type changes'
echo "scratch: $D"
exit $BAD
