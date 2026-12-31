# Pre-PR review: riverbed#131 The first open of an article waits for the page, then for the parser

**Branch:** `riverbed-131-warm-parser` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `44d43026f297ba9e902733f71f1202be34f21572` (`riverbed#131 Load the article parser while the page downloads`), clean working tree (0 uncommitted files, 0 untracked files), 8 files total, +282 / -11
**Reviewed against:** issue `nick-vogel/riverbed#131` ("The first open of an article waits for the page, then for the parser"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`comments-must-be-load-bearing`, `tests-can-go-red`, `tests-state-a-rule`, `test-every-fallback-path`, `whole-surface-of-a-change`, `nearest-in-repo-precedent`, `leave-the-code-better`, `measured-claims`). No prior `pre-pr-review-*.md` docs exist for `#131` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0; zero new `void` expressions or `eslint-disable` directives on added lines) |
| Targeted & related Vitest suites | `pnpm exec vitest run src/app/app-items.$id.open.test.ts src/lib/articleWorker.test.ts src/lib/articleWorkerCrash.test.ts src/lib/extraction.test.ts` and `pnpm exec vitest run scripts/lib/worker-source-plugin.test.mjs src/app/app-save.test.ts src/app/app-outbox.test.ts src/lib/boundedExtraction.test.ts src/lib/conversionCache.test.ts` | Pass (56/56 tests in modified test files; 92/92 tests in related worker/save/outbox suites) |
| Full local Vitest suite | `pnpm exec vitest run` | Pass (167/167 test files, 2369/2369 tests passed in 31.65s) |
| Live CI run on HEAD `44d4302` | `gh run view 52851363969 --repo nick-vogel/riverbed` | Pass (all 10 jobs green: `typecheck`, `lint`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`) |
| Em-dash & ASCII hygiene | `node scripts/gate-emdash-oracle.mjs` + filtered added-lines scan | Pass (10/10 gate legs passed, including leg 10 on this checkout with 9 added string literals; zero em-dashes in added lines) |
| Differential harness (`$BASE` vs `HEAD` worker bundle) | Bundled `$BASE` (`git archive fbb8c4c src/lib`) and `HEAD` `src/lib/articleWorker.entry.ts` via Vite in a `mktemp -d` folder, ran 6 cold/warmed extract and convert cases in real `Worker` threads | Pass (6/6 byte-identical outputs across `extract` ordinary article, `extract` empty HTML, and `convert` HTML to markdown, both cold and after `{ kind: 'warm' }`) |
| Worker `error` -> `exit` ordering check | Executed standalone Node v26 `worker_threads` probe for uncaught error -> `nextTick`/`microtask`/`exit`/`setImmediate` ordering | Pass (`exit` fires immediately after `error` in the same I/O phase, before `setImmediate` and timers) |
| Base-checkout check on `articleWorker.test.ts:112-117` | Executed `send(NO_JSDOM + baseCode, [{ kind: 'warm' }, page], 1)` 10 times against `$BASE`'s bundled `articleWorker.entry.ts` in `mktemp -d` | Pass (failed red 10/10 times against `$BASE`, because `$BASE` sent two replies) |
| Whole-surface caller audit | `git grep -n '\bextractArticle\b\|extractArticleBounded\|warmArticleWorker\|/open\b' src/ scripts/` | Pass (`POST /app-items/:id/open` is the only route calling `warmArticleWorker`; `app-save.ts` calls `extractArticleBounded`, `app-outbox.ts` calls `extractArticle`, neither warms; flagged 2 comment/test-title lines misstating that saves call `extractArticle`) |
| Phase 4.5 full `$BASE` worktree test run | Not run in a scratch worktree | Non-Claude review runs do not create `git worktree add` checkouts per skill rules; all 19 new tests were audited by inspection and the worker-script test was executed against `$BASE`'s bundled entry via `git archive` into `mktemp -d` |
| Live Mongo / Mailpit / staging latency gates | Not run locally | Do not start local infrastructure per Phase 3; CI run `52851363969` already passed `request (1..3)` and `app` on HEAD `44d4302`, and the staging 10-article timing check belongs to staging verification per issue `#131` |

**Overall:** Every behavioural requirement in issue `nick-vogel/riverbed#131` holds. `POST /app-items/:id/open` warms the article worker right before calling `extractArticle` and leaves stored items, URL-less items, unauthorized/missing items, saves, and outbox polls untouched; `warmArticleWorker()` starts one worker with a 30-second idle timer when none is running, renews an idle worker's timer, leaves a busy worker alone, caps total slots (including ending ones) at 2, and never throws; the worker script loads `jsdom` on `{ kind: 'warm' }` without sending a reply and swallows load errors so the following extraction receives its normal result. Typecheck, typed lint, all 2369 unit tests, a 6-case `$BASE`-vs-`HEAD` differential harness, and all 10 CI jobs on `44d4302` are green. One LOW Comment hygiene finding (two places misstating that a save calls `extractArticle`, when saves call `extractArticleBounded`) is confirmed; nothing blocks opening the PR.

## Confirmed Issues

### 1. Comment hygiene — LOW (aggregated)
- `src/app/app-items.$id.open.ts:31-32` — `// Here and not in \`extractArticle\`: a save and an outbox poll call that too, and` / `// no reader waits there.` -> `// Here and not in \`extractArticle\`: an outbox poll calls that too, and` / `// no reader waits there.` *(Introduced in `44d4302`; `git grep -n '\bextractArticle\b' src/` confirms only `src/app/app-items.$id.open.ts` and `src/app/app-outbox.ts` call `extractArticle`, while `src/app/app-save.ts:75` calls `extractArticleBounded`, as already documented in `src/lib/boundedExtraction.ts:46`.)*
- `src/lib/extraction.test.ts:100` — `it('does not warm the worker, because a save and an outbox poll come through here too', async () => {` -> `it('does not warm the worker, because an outbox poll comes through here too', async () => {` *(Introduced in `44d4302`; same factual misstatement as above.)*

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Calling `warmArticleWorker()` when an idle worker exists that only ran `convert` (and has not loaded `jsdom` yet) renews its timer without sending `{ kind: 'warm' }` (`src/lib/articleWorker.ts:149-154`) - matches issue `nick-vogel/riverbed#131` verbatim ("An idle worker only gets its timer renewed. A busy one is left alone, and there are never more than two"), so this is an intentional design choice rather than a defect.
- `worker.on('error')` does not set `slot.ending = true` when `slot.task` is undefined during a warm-up crash (`src/lib/articleWorker.ts:95-97`) - `warm()` in `src/lib/articleWorker.entry.ts:31-37` wraps `loadJsdom()` in `try/catch`, so a real warm-up cannot throw an uncaught error; even on a synthetic worker crash, Node v26 emits `exit` immediately after `error` in the same I/O phase (verified by probe), where `exit` clears `slot.idle`, removes the slot, and settles any microtask-queued task with `retryable: true`.
- Negative boundary tests (`src/app/app-items.$id.open.test.ts:62-75`, `src/lib/extraction.test.ts:100-104`, `src/lib/articleWorkerCrash.test.ts:226-233,257-266`) pass when `warmArticleWorker` is a no-op stub against `$BASE` - these are not removal tests or tautologies; they guard issue `#131`'s explicit non-warming and 2-worker-cap invariants against moving `warmArticleWorker()` above early returns in `app-items.$id.open.ts`, moving it into `extractArticle()`, or breaking pool limits.
- Importing `../lib/articleWorker` from `src/app/app-items.$id.open.ts:30` and the Vite-only `?worker-source` boundary (`src/lib/articleWorker.ts:11-14`) - `app-items.$id.open.ts` is a TanStack Start route (not reachable from `payload.config.ts`) and already dynamically imported `../lib/extraction` (which statically imports `./articleWorker`); CI `build` and `app` jobs pass on `44d4302`.
- `warmArticleWorker()` renewing only the first idle slot when two idle workers exist (`src/lib/articleWorker.ts:150-152`) - `Set` iteration order matches `startWaiting()`'s `[...slots].find(...)`, so the renewed slot is the exact worker the next job claims, while the second idle worker is allowed to expire after 30s.
- Deterministic ordering in `src/lib/articleWorkerCrash.test.ts:299-305` (`still answers a job that arrives before the worker crashes`) - `convert('x')` runs synchronously immediately after `warm()`, so the worker thread cannot deliver `error`/`exit` to the main event loop before `slot.task` is assigned.
- `no-test-database.md` compliance in `src/app/app-items.$id.open.test.ts` - lines 8-9 already carry the required `WHAT THIS CANNOT OBSERVE.` statement naming `scripts/gate-extraction.mjs`; the other three modified test files do not touch Payload.

## Minor / nits

- `src/lib/articleWorker.test.ts:112-117` (`stays up when jsdom cannot load, and gives the page its normal answer`): the assertion `send(NO_JSDOM + workerScript, [{ kind: 'warm' }, page], 1)` passes red 10/10 times against `$BASE` only because `got` is mutated by the second message while `await worker.terminate()` runs; a broken `warm` that replied with `failed` and exited before `page` ran would still pass. Appending `+ REPORT` (already defined in the same `describe` block) and asserting `[{ after: 'warm', jsdom: false }, failed, { after: 'extract', jsdom: false }]` would pin the sequence directly without relying on post-resolve mutation.
- `src/lib/articleWorker.ts:154` (`slots.size >= MAX_WORKERS` when two workers are simultaneously ending): the guard is correct, and `articleWorkerCrash.test.ts` tests the one-ending-worker case (`:268`) and the 2-worker cap under load (`:226`), but does not add a test where both existing slots have `ending === true` when `warm()` is called.

## Test quality

Tests added: 19 (4 in `src/app/app-items.$id.open.test.ts`, 2 in `src/lib/articleWorker.test.ts`, 12 in `src/lib/articleWorkerCrash.test.ts`, 1 in `src/lib/extraction.test.ts`) · full `$BASE` worktree oracle: not run (non-Claude review runs do not create `git worktree add` checkouts; `articleWorker.test.ts:112-117` was verified red 10/10 times against `$BASE`'s bundled entry via `git archive` in `mktemp -d`) · removal tests found: 0 · tautology shapes found: 0. Every positive test asserts real observable outcomes (call ordering, worker counts, real `Worker` `require.cache` state, fake-timer 30s idle expiration/renewal, crash and startup-error recovery), both new `try/catch` fallbacks have failure tests per `test-every-fallback-path`, and the negative boundary tests guard real placement and pool-cap rules from issue `#131`.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (167 files, 2369 tests), `node scripts/gate-emdash-oracle.mjs`, and GitHub Actions CI run `52851363969` on HEAD `44d4302` (all 10 jobs) all pass.
- **Commit hygiene:** Working tree had zero uncommitted edits before this review; only `docs/reviews/riverbed-131/pre-pr-review-1.md` was added. Commit the review doc with `riverbed#131 pre-PR review 1` if keeping review docs on the branch, and optionally fix the 2-line Comment hygiene finding in a small commit.
- **Likely reviewer asks:** Staging verification from issue `#131` (ten unopened articles, at least 35 seconds apart, before and after) and merge coordination with `#95` around `src/app/app-items.$id.open.ts`.

## Verdict

**Ready to open a PR (ready with follow-ups).** Zero blocking defects (0 CRITICAL, 0 HIGH, 0 MEDIUM, 1 LOW Comment hygiene finding) and all acceptance criteria of `nick-vogel/riverbed#131` are verified.
