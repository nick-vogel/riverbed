#!/usr/bin/env bash
# Run from the repo root: bash docs/reviews/riverbed-158/repro/adversarial-1-lint-blind.sh
# Exit 1 = the break is present: unawaited promises pass both `pnpm typecheck` and `pnpm lint`.
# Exit 0 = one of the two rejects them.
# Works in a temporary copy of HEAD with the working tree's package.json (or $PACKAGE_JSON),
# and writes nothing to the repo.
set -u
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive HEAD | tar -x -C "$tmp"
cp "${PACKAGE_JSON:-$root/package.json}" "$tmp/package.json"
ln -s "$root/node_modules" "$tmp/node_modules"
mkdir "$tmp/src/lintgap"
cat > "$tmp/src/lintgap/new-dom-api.ts" <<'TS'
export function rememberTheme(theme: string) {
  cookieStore.set('theme', theme)
}
TS
cat > "$tmp/src/lintgap/method-inference.ts" <<'TS'
declare function step<T>(o: { use: (y: T) => void; make: (x: number) => T }): void

step({
  use(y) {
    y.run()
  },
  make(x: number) {
    return { run: async () => x }
  },
})
TS
cd "$tmp"
( pnpm typecheck > types.log 2>&1; echo $? > types.code ) &
( pnpm lint > lint.log 2>&1; echo $? > lint.code ) &
wait
echo "pnpm typecheck: exit $(cat types.code)"; grep 'error TS' types.log
echo "pnpm lint: exit $(cat lint.code)"; grep -E ' error |error TS' lint.log
if [ "$(cat types.code)" = 0 ] && [ "$(cat lint.code)" = 0 ]; then
  echo "BROKE: two unawaited promises, no finding"; exit 1
fi
echo "HELD: a check rejects them"
