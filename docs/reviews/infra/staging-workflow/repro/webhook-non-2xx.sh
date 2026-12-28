#!/usr/bin/env bash
# Runs the workflow's own webhook step against a local server, once per status code.
# Usage: webhook-non-2xx.sh [path to staging.yml]
# Exits 0 only when 200 passes, every other status fails without a summary, and a failed
# connection fails without printing the webhook host.
set -uo pipefail
wf=${1:-.github/workflows/staging.yml}
tmp=$(mktemp -d); trap 'kill "$srv"; wait "$srv" 2>/dev/null; rm -rf "$tmp"' EXIT
ruby -ryaml -e 'puts YAML.load_file(ARGV[0])["jobs"]["deploy"]["steps"].find { |s| s["name"] == "Trigger the Dokploy staging deploy" }["run"]' "$wf" > "$tmp/step.sh"
[ -s "$tmp/step.sh" ] || { echo "step not found"; exit 2; }
cat > "$tmp/server.mjs" <<'JS'
import { createServer } from 'node:http'
const s = createServer((q, r) => {
  const code = Number(q.url.slice(1))
  const headers = code === 302 ? { location: '/200' } : {}
  r.writeHead(code, headers).end('{"message":"answer"}')
})
s.listen(0, '127.0.0.1', () => console.log(s.address().port))
JS
node "$tmp/server.mjs" > "$tmp/port" & srv=$!
until [ -s "$tmp/port" ]; do sleep 0.1; done
port=$(cat "$tmp/port"); bad=0
for code in 200 301 302 400 404 500; do
  : > "$tmp/summary"
  WEBHOOK="http://127.0.0.1:$port/$code" REF=main SHA=abc SHORT=abc IMAGE=img \
    GITHUB_STEP_SUMMARY="$tmp/summary" bash "$tmp/step.sh" > "$tmp/log" 2>&1
  rc=$?; summary=no; [ -s "$tmp/summary" ] && summary=yes
  want=fail; [ "$code" = 200 ] && want=pass
  got=fail; [ "$rc" = 0 ] && got=pass
  verdict=ok
  if [ "$got" != "$want" ] || { [ "$want" = fail ] && [ "$summary" = yes ]; }; then verdict=WRONG; bad=1; fi
  echo "HTTP $code: step exit $rc, summary written: $summary -> $verdict"
done
: > "$tmp/summary"
WEBHOOK="http://no-such-host.invalid/token" REF=main SHA=abc SHORT=abc IMAGE=img \
  GITHUB_STEP_SUMMARY="$tmp/summary" bash "$tmp/step.sh" > "$tmp/log" 2>&1
rc=$?; host=no; grep -q no-such-host "$tmp/log" && host=yes
verdict=ok
if [ "$rc" = 0 ] || [ -s "$tmp/summary" ] || [ "$host" = yes ]; then verdict=WRONG; bad=1; fi
echo "no connection: step exit $rc, host printed: $host -> $verdict"
exit "$bad"
