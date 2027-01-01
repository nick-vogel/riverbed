#!/usr/bin/env bash
# A mailbox started from the compose file before riverbed#153, then `mail:up` and
# `mail:down` from this branch. Exit 1 while the old network is still there.
# Uses only this worktree's own mailbox name and ports, and cleans up after itself.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
base=e05ebb23eba7882ce9411c5c30f566d947754099
lane=$(node --input-type=module -e "import { laneName } from './scripts/lib/lane.mjs'; console.log(laneName())")
smtp=$(node --input-type=module -e "import { laneSmtpPort } from './scripts/lib/lane.mjs'; console.log(laneSmtpPort())")
web=$(node --input-type=module -e "import { laneMailpitPort } from './scripts/lib/lane.mjs'; console.log(laneMailpitPort())")
network="${lane}_default"
if [ "$lane" = riverbed ]; then echo "run this in a worktree, not the main checkout" >&2; exit 2; fi
if [ -n "$(docker ps -aq --filter "name=^${lane}-mailpit-1$")" ] || docker network inspect "$network" >/dev/null 2>&1; then
  echo "$lane already has a mailbox or a network, so this would touch real state" >&2; exit 2
fi
tmp=$(mktemp -d)
cleanup() {
  docker rm -f -v "${lane}-mailpit-1" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  rm -r "$tmp"
}
trap cleanup EXIT
git show "$base:docker-compose.dev.yml" > "$tmp/docker-compose.dev.yml"
MAILPIT_SMTP_PORT=$smtp MAILPIT_WEB_PORT=$web docker compose -p "$lane" -f "$tmp/docker-compose.dev.yml" up -d mailpit
node scripts/lane-mailpit.mjs up
node scripts/lane-mailpit.mjs down
if docker network inspect "$network" --format 'LEFT BEHIND: {{.Name}}, {{len .Containers}} containers' 2>/dev/null; then exit 1; fi
echo "no network left"
