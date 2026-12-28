#!/usr/bin/env bash
# Shows whether a ref that supplies its own ignore file can copy the checkout token out of the
# build context. The token here is fake. Needs Docker with buildx, and no network.
# Usage: token-in-build-context.sh [path to staging.yml]
# Exits 0 when the workflow's checkout keeps the token out of the build.
set -euo pipefail
wf=${1:-.github/workflows/staging.yml}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
persist=$(ruby -ryaml -e 'c = YAML.load_file(ARGV[0])["jobs"]["deploy"]["steps"].find { |s| s["uses"].to_s.start_with?("actions/checkout@") }; v = (c["with"] || {})["persist-credentials"]; puts v.nil? ? "true" : v' "$wf")
echo "persist-credentials in effect: $persist"
mkdir "$tmp/ctx" "$tmp/out"; cd "$tmp/ctx"; git init -q .
if [ "$persist" = true ]; then
  git config --local http.https://github.com/.extraheader "AUTHORIZATION: basic FAKE-TOKEN"
fi
printf '.git\n' > .dockerignore
printf 'FROM scratch\nCOPY . /ctx/\n' > Dockerfile
docker buildx build -q --output "type=local,dest=$tmp/out/a" . >/dev/null
[ -e "$tmp/out/a/ctx/.git/config" ] && echo "with the repo's .dockerignore: .git copied" || echo "with the repo's .dockerignore: .git excluded"
printf 'nothing\n' > Dockerfile.dockerignore
docker buildx build -q --output "type=local,dest=$tmp/out/b" . >/dev/null
if grep -q FAKE-TOKEN "$tmp/out/b/ctx/.git/config"; then
  echo "with a ref-supplied Dockerfile.dockerignore: TOKEN READABLE IN THE BUILD"; exit 1
fi
echo "with a ref-supplied Dockerfile.dockerignore: no token in the build"
