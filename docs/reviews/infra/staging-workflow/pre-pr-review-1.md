# Pre-PR review: riverbed PR 25, manual staging deploy workflow

**Branch:** `infra/staging-workflow` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, "Merge pull request #14 from nick-vogel/ci-unit-test-workers")
**Reviewed at:** HEAD `5bcd68ceb99e68ed6ae74a457fb9cc50d165c4b8` ("Add manual workflow_dispatch staging deploy workflow") + 0 files with uncommitted changes, 0 untracked, 1 file total, +112 / −0
**Reviewed against:** the brief for PR 25 (`~/.claude/state/review-pass/riverbed-infra-staging-workflow-brief.md`, 7 requirements), `CLAUDE.md`, and the global review rules. No issue is linked to this branch.
**Date:** 2026-12-28
**Reviewer:** 1 code-review agent + verify pass (Claude Opus 5.6)

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Workflow lint | `actionlint .github/workflows/staging.yml` | Pass (exit 0) |
| Action pins | Resolved each version comment to its SHA through the GitHub API | Pass, 4 of 4 match |
| Ref resolution | Ran the step's own `jq @uri` + `gh api` pair against the live repo | Pass. `main`, `perf/reader-10x-and-river-scroll`, `v1.9.0`, a short SHA, a full SHA and `pull/25/head` resolve. An unknown name, `.`, `..`, a trailing space, a newline and `a?b#c` all exit 1 before anything is written to `GITHUB_OUTPUT` |
| Webhook step, by status code | `repro/webhook-non-2xx.sh` runs the step's real script against a local server | **Fail** on 301 and 302 (finding 1). 200, 400, 404 and 500 behave correctly |
| Empty webhook secret | Ran the step's real script with `WEBHOOK` empty | Pass: clear error, exit 1 |
| Checkout token in the build | `repro/token-in-build-context.sh`, a local buildx build with a fake token | **Fail** (finding 2) |
| `staging` environment | GitHub API, names only | Pass: `main` is the only allowed branch, and it holds its own `DOKPLOY_WEBHOOK_URL`. There is no repository-level secret to fall back to |
| Dokploy's webhook answers | Read the handler source at tag `v0.26.0` and on the default branch | Both answer 301 for some "not deployed" cases |
| Production's use of the same call | Log of release run 50843854054 (v1.9.0, 2026-12-21) | `webhook HTTP 200` |
| Analytics off | `Dockerfile` defaults both args to `""`; `src/lib/op.ts` is disabled with no client id; no `.env` file is tracked | Pass |
| Drift on `main` | `git diff 4ca487d origin/main -- .github Dockerfile .dockerignore` at `24f0dd5` | No conflict. See Minor |
| CI on the PR head | `gh pr view 25` | `checks` succeeded on `5bcd68c` |
| Typecheck, lint, unit tests | Not run | The branch changes no file they read |
| A real dispatch, image push and deploy | Not run | It would change GHCR and staging, and the workflow is not on `main` yet |
| Dokploy version on main-box | Not run | Not read. See finding 1 |

**Overall:** The ref handling, tags, environment isolation, pins, concurrency group and analytics handling all hold. Two requirements do not: a redirect answer from the webhook is reported as a deploy (requirement 4), and the ref being built can read a token that can push packages (requirement 7). Both are small edits to one file, and the fixes below have been run.

## Approach decisions
- **Webhook success is a 2xx status, checked explicitly.** `curl -f` rejects only 400 and above. This departs from `release.yml` on purpose, and `release.yml` should follow in its own ticket.
- **A checkout of an operator-chosen ref keeps no credentials.** No later step uses git.

## Confirmed Issues

### 1. A redirect answer from the webhook is reported as "Staging deployed" — MEDIUM
- **Location:** `.github/workflows/staging.yml:106-108`
- **Attribution:** Introduced. The file is new. The `curl` line is copied from `release.yml`, which has the same gap (pre-existing, untouched).
- **Real-world trigger:** The operator dispatches a staging deploy, and Dokploy answers 301 because it declined. Its handler does this when a Docker app has no image configured, and when a Git-sourced app's branch does not match. At `v0.26.0` it also does it for any Docker app called with no image details, which is how this step calls it. An `http://` webhook URL that redirects to `https://` gives the same result. MEDIUM, capped: production's identical call got a 200 on 2026-12-21, so a correctly configured app on that same server should too. Upgrade to HIGH if staging runs on a Dokploy that answers 301 to a call with no image details. Check: the version shown in the Dokploy dashboard, and the status printed by the first dispatch.

**Evidence**
```sh
curl -fsS -X POST "${WEBHOOK}" -o /dev/null -w 'webhook HTTP %{http_code}\n'
{
  echo "### Staging deployed"
```

**Failure mode:** Executed. With the step's real script, 301 and 302 exit 0 and write the "Staging deployed" summary. The run is green, staging still serves the old image, and the tester judges the wrong build.

Two smaller faults sit on the same lines, and the fix covers both:
- A 200 means Dokploy accepted the request, not that staging is running the new image. "Deployed" claims more than the job knows.
- With `-S`, a failed connection prints `Could not resolve host: <host>` (executed). The repo is public, so its logs are too. The token in the URL path is not printed.

**Recommended fix**
```diff
-          curl -fsS -X POST "${WEBHOOK}" -o /dev/null -w 'webhook HTTP %{http_code}\n'
+          rc=0
+          code=$(curl -s --max-time 60 -X POST "${WEBHOOK}" -o /dev/null -w '%{http_code}') || rc=$?
+          echo "webhook HTTP ${code}, curl exit ${rc}"
+          if [ "${rc}" -ne 0 ] || [[ "${code}" != 2?? ]]; then
+            echo "::error::The staging webhook did not confirm a deploy (HTTP ${code}, curl exit ${rc}). Check Dokploy before re-dispatching."
+            exit 1
+          fi
           {
-            echo "### Staging deployed"
+            echo "### Staging deploy triggered"
```

**Remediation brief**
- **Design intent:** This is the last step, after the image is pushed and inspected. A green run must mean that Dokploy accepted a deploy. Anything else must be red, with no summary and with nothing from the webhook URL in the log.
- **Full surface:** `.github/workflows/staging.yml:106` (the call) and `:108` (the heading). `release.yml` has the same call in its "Trigger the Dokploy deploy" step. It is production's workflow and outside this branch, so it gets a follow-up ticket.
- **Must preserve:** `set -euo pipefail`; the empty-secret check at lines 101-105; `-o /dev/null`, which keeps the response body out of the public log; the printed status; failure on 4xx, 5xx and connection errors; the summary written only on success.
- **The fix's own failure:** `--max-time` is new. If Dokploy accepts the request but answers after 60 seconds, the run fails although a deploy may have started. That is why the message says to check Dokploy first. Do not add a retry or `-L`: following a redirect can turn the POST into a GET.
- **Do not touch:** the order of the empty-secret check and the build (see Dismissed).
- **Proof:** `bash docs/reviews/infra/staging-workflow/repro/webhook-non-2xx.sh` exits 1 now and must exit 0 after. It needs `node` and `ruby`, and nothing leaves the machine. It exited 0 against a scratch copy carrying this diff, and `actionlint` passed on that copy.

### 2. The ref being built can read a token that can push any image tag — MEDIUM
- **Location:** `.github/workflows/staging.yml:57-59`, with `:73` and `:28`
- **Attribution:** Introduced. `release.yml` has the same checkout default but builds release tags. This file accepts any ref.
- **Real-world trigger:** The operator puts an outside contributor's PR on staging by entering its commit SHA or `pull/<n>/head`. The resolver accepts that form (`pull/25/head` resolved). MEDIUM, capped: the repo has 0 forks and one collaborator today, and the operator must choose the ref. Upgrade to HIGH if outside PRs are routinely deployed to staging.

**Evidence**
```yaml
- uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
  with:
    ref: ${{ steps.resolve.outputs.sha }}
```

**Failure mode:** At this pin `persist-credentials` defaults to `true`, so checkout writes the job token into `.git/config`. The build context is the checkout folder. The repo's `.dockerignore` excludes `.git`, but the ref being built supplies that file, and it can also add a `Dockerfile.dockerignore` that wins over it. Its `COPY . .` then takes `.git/config` into the build, where its own `RUN` lines can send the token out. The token has `packages: write`, so while the job runs it can overwrite `:latest`, the tag the production app tracks.

Executed locally with a fake token: excluded under the repo's `.dockerignore`, readable with a ref-supplied `Dockerfile.dockerignore`. Not executed: a real run on GitHub, or a PR head from a fork.

**Recommended fix**
```diff
         with:
           ref: ${{ steps.resolve.outputs.sha }}
+          persist-credentials: false
```

**Remediation brief**
- **Design intent:** The ref is untrusted, and so is every file in it, including its `Dockerfile` and `.dockerignore`. The token is for resolving the ref, fetching the code and pushing the image. None of those needs it on disk in the build context.
- **Full surface:** `.github/workflows/staging.yml:57-59` only. The login step stores its credentials in the runner's home folder, outside the context. `docker/build-push-action` at this pin passes its `github-token` into a build only when the context is a Git URL (`src/context.ts:185`), and this one is `.`.
- **Must preserve:** checkout of `steps.resolve.outputs.sha`, `context: .`, and `packages: write`, which the push needs. No step after checkout runs git, so nothing loses access.
- **The fix's own failure:** none added. If checkout fails, the job still stops before the build.
- **Do not touch:** the resolve step's use of `GH_TOKEN`. It runs before any code from the ref is on disk.
- **Proof:** `bash docs/reviews/infra/staging-workflow/repro/token-in-build-context.sh` exits 1 now and must exit 0 after. It needs Docker with buildx, and `ruby`. It reads the checkout setting from the workflow, writes a fake token only when that setting would, and builds locally. It exited 0 against a scratch copy carrying this diff.

### 3. Comment hygiene — LOW (aggregated)
- `.github/workflows/staging.yml:83-84` — "No provenance/sbom attestations, matching release.yml so each tag is one manifest with no orphan untagged package versions in GHCR." → "No provenance/sbom attestations, matching release.yml, so a push adds no separate attestation manifest." Deploying the same commit twice moves both tags, so a rebuild with a new digest leaves the earlier version untagged.

## Needs Further Investigation
None.

## Reviewed and Dismissed
- **Shell injection through `ref`** — the value reaches the shell only through quoted environment variables, and the API call gets it percent-encoded. A newline cannot reach `GITHUB_OUTPUT`, because the API call fails first.
- **An empty `ref` builds the branch tip when the job runs, not the commit at dispatch** — the brief says empty means the dispatched ref, which is the branch. The commit is resolved once, then used for the checkout, the tag and the summary, so the run says what it built.
- **A third dispatch replaces a waiting one** — GitHub keeps one pending run per concurrency group. The brief protects a deploy in progress, and `cancel-in-progress: false` does that. `release.yml` behaves the same way.
- **The empty-secret check runs after the build and push** — it fails clearly, as the brief asks, and the order mirrors `release.yml`. The secret exists today.
- **Staging could reach production's webhook** — the two values live in separate environments, and no repository-level secret exists.
- **No CI gate before the build, unlike `release.yml`** — staging is where unproven refs are tried, and the brief asks for no gate.

## Minor / nits
- `main` now exports release images with zstd layers and sets `cleanup: false` on buildx (at `24f0dd5`, after this branch was cut). Staging still uses gzip, so it does not exercise the host's zstd support.
- A ref name that contains a backtick would break the summary's formatting. Only the operator can cause it.

## Test quality
The branch adds no tests, so the audit was not run.

## Before opening the PR
- **CI readiness:** `checks` is green on `5bcd68c`. CI does not run this workflow, so the first dispatch after the merge is its first real test.
- **Commit hygiene:** the branch's one commit is clean. This review adds only `docs/reviews/infra/staging-workflow/`.
- **Likely reviewer asks:** a ticket to give `release.yml` the same status check and `persist-credentials: false`.

## Verdict
**Not ready.** Findings 1 and 2 must be fixed before PR 25 merges. Finding 3 can go in the same commit. The matching gaps in `release.yml` are follow-up work and do not block this branch.

## Remediation — 2026-12-28
Nick approved Claude for this fix on 2026-12-28, because the implementer's model (Gemini 4 Neon) was out of usage. The re-check runs on Claude too, in a fresh session.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `1edaa6b` a redirect from the webhook was reported as a staging deploy | red→green: `bash docs/reviews/infra/staging-workflow/repro/webhook-non-2xx.sh` | 0 | proved by execution |
| 2 (MEDIUM) | `127931d` the ref being built could read the job token | red→green: `bash docs/reviews/infra/staging-workflow/repro/token-in-build-context.sh` | 0 | proved by execution |
| 3 (LOW) | — deferred | — | — | below the MEDIUM floor, in the end report |

### Known regressions, deferred
None.
