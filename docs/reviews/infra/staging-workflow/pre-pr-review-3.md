# Pre-PR review: riverbed PR 25, manual staging deploy workflow (adversarial)

**Branch:** `infra/staging-workflow` vs `origin/main` (merge-base `4ca487d2917f07077b018342b74208333abf3fd3`, "Merge pull request #14 from nick-vogel/ci-unit-test-workers")
**Reviewed at:** HEAD `8ed2d64b7a0570b0c2ef5896bf9d607a04880aa6` ("infra/staging-workflow pre-PR review 2") + 0 files with uncommitted changes, 0 untracked, 5 files total, +408 / −0. One of them is code: `.github/workflows/staging.yml` (+119). The rest are review docs and their repros.
**Reviewed against:** the brief for PR 25 (`~/.claude/state/review-pass/riverbed-infra-staging-workflow-brief.md`) and `CLAUDE.md`. No issue is linked to this branch.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort not shown to the session), adversarial pass

## What was verified and how

The step scripts were extracted from `staging.yml` at HEAD and run as they stand, with `${{ github.repository }}` filled in. They ran on macOS (bash 3.2, jq 1.7.1, gh 2.97.0, buildx 0.25.0 with the `docker` driver), not on an Ubuntu runner with the `docker-container` driver.

| Check | Method | Result |
| --- | --- | --- |
| 1. Every kind of ref resolves to its own commit | Resolve step against the live GitHub API: `main`, `infra/staging-workflow`, tag `v1.9.0`, a 7-character SHA, a full SHA. This repo has no annotated tag, so that case used `git/git` `v2.45.0` | Held |
| 2. Injection through `ref` | Resolve step with `$(...)`, backticks, `";...;"`, a newline followed by `sha=deadbeef`, `?`, `#`, unicode, 9000 characters | Held |
| 3. A ref that yields an empty SHA, so checkout falls back to the default ref | Resolve step with `..`, `.` and `...` | Held |
| 4. Hostile ref text in the webhook step and the summary | Webhook step against a local server with `$(...)`, a backtick and a quote in `REF` | Held |
| 5. Webhook answers that are not a clean success | Webhook step against 204, a body cut off after a 200 status, and no answer (with `--max-time` shortened from 60 to 2) | Held |
| 6. A missing or malformed webhook value | Webhook step with an empty value, a space, a trailing newline, a trailing space, a `file://` URL | Held |
| 7. Redirects and error statuses | `bash docs/reviews/infra/staging-workflow/repro/webhook-non-2xx.sh` | Held (exit 0) |
| 8. The ref reads the job token from the build context | `bash docs/reviews/infra/staging-workflow/repro/token-in-build-context.sh` | Held (exit 0) |
| 9. The ref reads the GHCR login file through a symlink | Four real `docker buildx build` runs with a fake token file outside the context | Held |
| 10. A failed push passes as success | `docker buildx build --push` with two tags to a dead registry | Held |
| 11. Analytics posts with empty build args | `@openpanel/web` 1.4.1 (the locked version) with the options from `src/lib/op.ts`, `fetch` counted | Held |
| Setup: workflow lint | `actionlint .github/workflows/staging.yml` | Pass |
| Setup: CI on the branch head | `gh run list`, run 52357689828 on `8ed2d64` | Success |
| Setup: GitHub environment | `gh api` and `gh secret list`, names only | `staging` allows the branch `main` only and holds `DOKPLOY_WEBHOOK_URL`. No repository secret of that name exists to fall back to |
| A real dispatch | Not run | It would change GHCR and staging, and the workflow is not on `main` yet |

**Overall:** 11 attacks were executed and none produced a wrong result. The parts only a real dispatch can show (the runner, the GHCR push and the Dokploy deploy) remain unproven.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: every kind of ref resolves to its own commit. The resolve step returned the right SHA for a branch, a branch with `/`, a lightweight tag, an annotated tag, a short SHA and a full SHA.
- held: injection through `ref`. Every hostile string exited 1 with nothing written to `$GITHUB_OUTPUT`, and no injected command ran. `staging.yml:45` passes the input by environment and `:48` encodes it.
- held: a ref that yields an empty SHA. `..` got a 404, `.` and `...` got a 422, and the step exited 1 each time, so checkout never sees an empty ref.
- held: hostile ref text in the webhook step. The text was printed literally in the summary and nothing ran. A backtick in a branch name only spoils that line's formatting.
- held: webhook answers that are not a clean success. 204 passed. The cut-off body (curl exit 18) and the timeout (curl exit 28) exited 1 with no summary.
- held: a missing or malformed webhook value. Each exited 1 with no summary, the empty value printed its own clear message, and no value was printed.
- held: redirects and error statuses. The preserved repro passed all seven cases: 200 passes, and 301, 302, 400, 404, 500 and a failed connection fail.
- held: the job token in the build context. The preserved repro found no token in the build, with a `Dockerfile.dockerignore` supplied by the ref.
- held: the GHCR login file through a symlink. `Dockerfile`, a copied file, a parent folder and `.dockerignore` were each linked to a fake token file outside the context. All four builds failed and the token was in no log or output. Run with the `docker` driver, not the runner's `docker-container` driver.
- held: a failed push. The build exited 1, and `docker/build-push-action` at the pinned SHA (`src/main.ts:109`) turns a non-zero exit with error output into a failed step.
- held: analytics with empty build args. The SDK sent 0 requests with an empty client id and 2 in the control run with an id set.
- cleared: a 2xx from Dokploy without a deploy. Dokploy's `apps/dokploy/server/routes/deploy/refresh-token.ts` at `f6c718a` answers 200 without deploying only for a GitHub `ping` header or a registry payload with an untagged image, and `staging.yml:108` sends neither. Disabled auto-deploy answers 400. The version installed on the server was not checked.
- cleared: production's webhook reached from staging. `staging.yml:39,96` reads the secret from the `staging` environment, and there is no repository secret of that name to fall back to. That the stored value is staging's own URL cannot be read from outside.
- cleared: `:latest`, a `v*` tag or an analytics variable leaking in. `staging.yml:77-79` lists only the two staging tags, and the file has no `build-args` and no `vars` reference.
- cleared: a clash with `release.yml`. The groups are `staging-deploy` and `release-deploy`, and `cancel-in-progress` is false at `staging.yml:24`.
- cleared: a second waiting dispatch replaces the first. GitHub's default keeps one pending run per group, so a third dispatch drops the second before it starts. The brief protects a deploy in progress, which is not touched, and the last request is the one that lands. `queue: max` would keep them all if that is ever wanted.
- cleared: `main` moves while a dispatch with an empty `ref` waits. `staging.yml:45` resolves the branch name when the job starts, so the newest commit is built. The brief says "the dispatched ref", not the commit at dispatch time, and the log and summary name the SHA that was built.
- cleared: the ref moves between the resolve step and the build. `staging.yml:59,79` use the resolved SHA from there on.
- cleared: the job token handed to the build as a secret. `docker/build-push-action` (`src/context.ts:185`) does that only for a git URL context, and `staging.yml:74` uses `.`.
- cleared: callers of the new file. No script or test in the repo reads `staging.yml`, and its action pins are the same SHAs as `release.yml`.
- not run: a full `linux/amd64` image build of the app. The branch does not change `Dockerfile` or any app file, and `release.yml` builds with the same action and platform.
- not run: a real dispatch, GHCR push and Dokploy deploy. It would change shared systems, and the workflow can be dispatched only once it is on `main`.

## Verdict

No proven break. Nothing here blocks the PR.
