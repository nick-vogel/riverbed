#!/usr/bin/env bash
# Run from the repo root: bash docs/reviews/riverbed-158/repro/adversarial-2-unchecked-files.sh
# Exit 1 = the break is present: two unawaited promises pass all three checks CI runs.
# Exit 0 = one of the three rejects them.
# Works in a temporary copy of HEAD, prints its path, and writes nothing to the repo.
set -u
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
echo "copy: $tmp"
git -C "$root" archive HEAD | tar -x -C "$tmp"
ln -s "$root/node_modules" "$tmp/node_modules"
mkdir "$tmp/src/lintgap"
cat > "$tmp/src/lintgap/plain.js" <<'JS'
export function rememberTheme(theme) {
  cookieStore.set('theme', theme)
}
JS
cat > "$tmp/src/lintgap/dep.d.ts" <<'TS'
declare module 'seven-only-dep' {
  export const store: CookieStore
}
TS
cat > "$tmp/src/lintgap/uses-dep.ts" <<'TS'
import { store } from 'seven-only-dep'

export function rememberTheme(theme: string) {
  store.set('theme', theme)
}
TS
cd "$tmp"
step=$(awk '/Typecheck with the version/{f=1} f&&/run:/{sub(/.*run: /,"");print;exit}' .github/workflows/ci.yml)
( eval "$step" > old.log 2>&1; echo $? > old.code ) &
( pnpm typecheck > new.log 2>&1; echo $? > new.code ) &
( pnpm lint > lint.log 2>&1; echo $? > lint.code ) &
wait
echo "lint job, $step: exit $(cat old.code)"; grep 'error TS' old.log
echo "pnpm typecheck: exit $(cat new.code)"; grep 'error TS' new.log
echo "pnpm lint: exit $(cat lint.code)"; grep -E ' error ' lint.log
if [ "$(cat old.code)$(cat new.code)$(cat lint.code)" = 000 ]; then
  echo "BROKE: two unawaited promises, no finding"; exit 1
fi
echo "HELD: a check rejects them"
