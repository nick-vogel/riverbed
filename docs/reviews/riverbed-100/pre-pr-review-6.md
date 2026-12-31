# Pre-PR review: riverbed#100 keep-alive child runner (adversarial)

**Branch:** `riverbed-100-icons` vs `c8e107e02c453d6903870bd200632d8e5775355a` (merge-base `c8e107e02c453d6903870bd200632d8e5775355a`, `riverbed#100 pre-PR review 2`)
**Reviewed at:** HEAD `f11a8a592a63abf909c439e46508538a70d21c57` (`riverbed#100 pre-PR review 3: put the summary line under the verdict`), 13 files total (8 code/test files under `scripts/`, 5 review docs/repros under `docs/reviews/riverbed-100/`), +901 / −26 (clean working tree at start)
**Reviewed against:** `nick-vogel/riverbed#100`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, global rules (`~/.claude/rules/`, `~/.claude/docs/review/rules/`)
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Unit tests under `scripts/` | `pnpm exec vitest run scripts/` | 26 files, 481 tests passed |
| Type-aware lint | `pnpm lint` | Passed (0 errors) |
| Attack 1: `requestsAfterBlockingChild` red-check against `$BASE` fixed gates and loop pattern | Ran `docs/reviews/riverbed-100/repro/review-6-finding-1-guard-misses-content-restore.mjs` and scratch script against `git show c8e107e0:scripts/gate-*.mjs` | **Broke** (Finding 1): returned `false` on unfixed `scripts/gate-content-restore.mjs` and on loop-ordered `fetch` + `spawnSync` |
| Attack 2: `gate-features.mjs` self-seed child env when run standalone / via `pnpm gate:site` | Ran `docs/reviews/riverbed-100/repro/review-6-finding-2-features-self-seed-part-set.mjs` | **Broke** (Finding 2, pre-existing): `seed-marketing-copy.mjs` exited 1 with `lane environment is part set` |
| Attack 3: `runToExit` signal handling (`SIGINT`/`SIGTERM` to parent PID) vs `$BASE` `spawnSync` | Executed parent/child signal probe in `mktemp -d` for both `spawnSync` and `runToExit` | **Held**: both modes exit on direct `SIGINT`/`SIGTERM` leaving the child alive; no regression vs `$BASE` |
| Attack 4: Keep-alive regression test red-check (`run-child.test.mjs:127`) | Executed `/hang-up` server probe comparing `spawnSync` vs `runToExit` | **Held**: `spawnSync` failed with `UND_ERR_SOCKET` (`other side closed`); `runToExit` returned HTTP 200 |
| Attack 5: `runToExit` concurrency (5 parallel children) | Ran `Promise.all` over 5 children writing interleaved stdout/stderr with distinct exit codes | **Held**: all 5 resolved with exact status, stdout, and stderr |
| Attack 6: `runToExit` edge inputs (>2 MB multibyte UTF-8, omitted `args`, missing `cwd`, stdin EOF) | Executed Node probe in `mktemp -d` | **Held**: >2 MB multibyte UTF-8 intact, omitted `args` returned status 0, bad `cwd` rejected `ENOENT`, ignored stdin exited rather than hanging |
| Attack 7: `repo-root.test.mjs` detector on all 4 migrated `runToExit` scripts and sibling `runChild` scripts | Executed `firstSpawnIndex` against `scripts/*.mjs` and synthetic aliases | **Held**: all 4 migrated scripts remain enforced after `runFromRepoRoot()`; `runChild` and namespace/aliased imports were already outside the detector at `$BASE` |
| Attack 8: Whole-surface scan of `scripts/*.mjs` and `scripts/lib/*.mjs` for remaining sync spawns with HTTP | Executed Node scan and inspected `gate-outbox-doc.mjs`, `gate-video-embed.mjs`, `gate-lane-mismatch.mjs`, `lib/lane.mjs`, `lib/gate-suites.mjs` | **Held**: no remaining script executes an HTTP request after a blocking sync spawn |
| Attack 9: Missing binary (`ENOENT`) behavior in `gate-analytics.mjs` and `gate-content-restore.mjs` | Compared `spawnSync` vs `runToExit` on missing command | **Held**: `runToExit` rejects `ENOENT` (non-zero gate failure), matching failure semantics when `node`/`npx` is absent |
| Attack 10: `requestsAfterBlockingChild` inline comment and string literal edge inputs | Executed regex against inline `// fetch()` and `'fetch()'` after `spawnSync` | **Cleared**: false-positives on inline comments/strings, but no file in `scripts/*.mjs` trips it and `source-scan.mjs` shares the same comment-stripper |
| Attack 11: `_fixture-cleanup.mjs` comment accuracy and `CLAUDE.md` diff rules (`void`, `eslint-disable`, em-dash) | Inspected `git diff c8e107e0 -- scripts/` filtered to changed lines and verified `gate-reader-suite.mjs` loop | **Cleared**: comment matches sequential `await runToExit`, zero new `void`/`eslint-disable`/em-dash lines |

**Overall:** `runToExit` itself holds up under keep-alive hang-up, concurrency, large multibyte output, and error paths, and all four migrated gates remain covered by `repo-root.test.mjs`. Two breaks were proved by execution: one introduced MEDIUM defect where the new blocking-child guard in `scripts/lib/run-child.test.mjs` fails to catch reverting `scripts/gate-content-restore.mjs` (the exact CI-52808966566 failure it exists to guard) back to `spawnSync`, and one pre-existing LOW defect in `scripts/gate-features.mjs` where its rewritten self-seed call still passes `BASE_URL` alone and crashes `seed-marketing-copy.mjs` with a part-set lane refusal. Fix Finding 1 before merge; Finding 2 can ship as a follow-up.

## Confirmed Issues

### 1. The blocking-child guard test stays green when `scripts/gate-content-restore.mjs` is reverted to `spawnSync` — MEDIUM
- **Location:** `scripts/lib/run-child.test.mjs:174-203`
- **Attribution:** introduced — `git log --oneline --reverse -S'requestsAfterBlockingChild' c8e107e02c453d6903870bd200632d8e5775355a..HEAD` shows commit `618ef6b` (`riverbed#100 pre-PR review 4 finding 2: three more gates blocked on a child between requests`) added `requestsAfterBlockingChild` and its test block; `git show c8e107e02c453d6903870bd200632d8e5775355a:scripts/lib/run-child.test.mjs` did not contain it.
- **Real-world trigger:** Reverting `scripts/gate-content-restore.mjs` back to `spawnSync` (the exact CI run 52808966566 bug cited on line 125 of `scripts/lib/run-child.test.mjs`), or adding any gate script that defines `api`/`fetch` helpers at the top of the file and invokes them after a blocking sync spawn or inside a loop. `pnpm test` stays green while the gate fails intermittently in CI with `UND_ERR_SOCKET: other side closed`.

**Evidence** — `scripts/lib/run-child.test.mjs:174-181`:
```js
const requestsAfterBlockingChild = (source) => {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
  return /(?<![.\w$])(spawnSync|execSync|execFileSync)\s*\([\s\S]*(?<![.\w$])(fetch|api|health|adminLogin)\s*\(/.test(code)
}
```

**Failure mode** — `scripts/gate-content-restore.mjs` defines `api` (calling `fetch`, line 77), `readPage` (calling `pageResponse(api, ...)`, line 101), `snapshot` (line 106), and `compareAgainstBefore` (line 193) above its child spawns, and after line 173 calls only `snapshot()`, `compareAgainstBefore()`, and `readPage()` — never the literal identifiers `fetch(`, `api(`, `health(`, or `adminLogin(`. Running `scripts/lib/run-child.test.mjs` (`-t "never blocks on that child"`) against a copy of `scripts/` with `scripts/gate-content-restore.mjs` reverted to `c8e107e02c453d6903870bd200632d8e5775355a` exits 0 (`1 passed`), failing `tests-can-go-red`. The same regex also returns `false` on any loop (`for (...) { await fetch(url); spawnSync(...); }`) where iteration 2's request follows iteration 1's blocking child.

**Recommended fix** — Check for the co-occurrence of any blocking sync spawn and any HTTP request call anywhere in the file (order-independent, using the shared `codeOf` helper from `scripts/lib/source-scan.mjs`), with an explicit one-entry exemption for `gate-outbox-doc.mjs` paired with a guard asserting `gate-outbox-doc.mjs` still needs the exemption and makes no HTTP call after its `execFileSync`:

```diff
--- a/scripts/lib/run-child.test.mjs
+++ b/scripts/lib/run-child.test.mjs
@@ -6,6 +6,7 @@ import { join } from 'node:path'
 import { afterEach, describe, expect, it } from 'vitest'
 
 import { runToExit } from './run-child.mjs'
+import { codeOf } from './source-scan.mjs'
 
 // eng-pipeline#53. Every launcher that runs one child (the env wrapper, the dev
 // launcher) hands its exit status back to pnpm, and passes Ctrl-C on. A launcher
@@ -171,33 +172,44 @@ describe('runToExit', () => {
   })
 })
 
-/** Does this source launch a blocking child and, further down, send the app a request? */
-const requestsAfterBlockingChild = (source) => {
-  const code = source
-    .replace(/\/\*[\s\S]*?\*\//g, '')
-    .split('\n')
-    .filter((line) => !line.trim().startsWith('//'))
-    .join('\n')
-  return /(?<![.\w$])(spawnSync|execSync|execFileSync)\s*\([\s\S]*(?<![.\w$])(fetch|api|health|adminLogin)\s*\(/.test(code)
+const BLOCKING_SPAWN = /(?<![.\w$])(spawnSync|execSync|execFileSync)\s*\(/
+const HTTP_REQUEST = /(?<![.\w$])(fetch|api|health|adminLogin|pageResponse)\s*\(/
+const SYNC_AFTER_LAST_REQUEST = new Set(['gate-outbox-doc.mjs'])
+
+const blocksInHttpScript = (source) => {
+  const code = codeOf(source)
+  return BLOCKING_SPAWN.test(code) && HTTP_REQUEST.test(code)
+}
+
+const requestsAfterBlockingChild = (source) => {
+  const code = codeOf(source)
+  return /(?<![.\w$])(spawnSync|execSync|execFileSync)\s*\([\s\S]*(?<![.\w$])(fetch|api|health|adminLogin|pageResponse)\s*\(/.test(
+    code,
+  )
 }
 
-// Reads source text in file order, so it does not see a request made through a helper
-// of another name, or a blocking child inside a function called later.
 describe('a script that sends requests after running a child', () => {
   const SCRIPTS_DIR = join(import.meta.dirname, '..')
 
   it.each([
     ["spawnSync('node', [])\nawait health(url)", true],
     ["execSync('node seed.mjs')\ndoc = await api('GET', '/pages')", true],
-    ["await fetch(url)\nspawnSync('node', [])", false],
+    ["const read = () => fetch(url)\nspawnSync('node', [])\nawait read()", true],
+    ["for (const g of gates) {\n  await fetch(url)\n  spawnSync('node', [g])\n}", true],
     ["await runToExit('node', [])\nawait fetch(url)", false],
-  ])('is recognised by the order of the two: %j', (source, expected) => {
-    expect(requestsAfterBlockingChild(source)).toBe(expected)
+    ["spawnSync('node', [])\nconsole.log('no http here')", false],
+  ])('flags a script that both spawns synchronously and makes HTTP requests: %j', (source, expected) => {
+    expect(blocksInHttpScript(source)).toBe(expected)
   })
 
   it('never blocks on that child', () => {
     const blocking = readdirSync(SCRIPTS_DIR)
       .filter((f) => f.endsWith('.mjs'))
-      .filter((f) => requestsAfterBlockingChild(readFileSync(join(SCRIPTS_DIR, f), 'utf8')))
+      .filter((f) => !SYNC_AFTER_LAST_REQUEST.has(f))
+      .filter((f) => blocksInHttpScript(readFileSync(join(SCRIPTS_DIR, f), 'utf8')))
     expect(blocking, 'use runToExit from lib/run-child.mjs').toEqual([])
   })
+
+  it('keeps the one exempted script free of HTTP calls after its sync spawn', () => {
+    for (const file of SYNC_AFTER_LAST_REQUEST) {
+      const source = readFileSync(join(SCRIPTS_DIR, file), 'utf8')
+      expect(blocksInHttpScript(source), `${file} no longer needs an exemption`).toBe(true)
+      expect(requestsAfterBlockingChild(source), `${file} now makes requests after a sync spawn`).toBe(false)
+    }
+  })
 })
```

**Remediation brief**
- **Design intent:** Every script under `scripts/*.mjs` that talks to the app over Node's global `fetch` (whose undici pool holds keep-alive sockets) must keep the event loop alive while a child process runs, using `runToExit` from `scripts/lib/run-child.mjs`. Across `scripts/*.mjs` today, only `gate-outbox-doc.mjs` combines HTTP calls and a sync spawn (`execFileSync('bash', ...)` at line 140 after its last HTTP call), so treating any co-occurrence of sync spawn and HTTP helper as disallowed (with `gate-outbox-doc.mjs` explicitly exempted and checked) catches both top-of-file helper wrappers (like `gate-content-restore.mjs`) and loops. Note the residual limit of the exemption itself: if `gate-outbox-doc.mjs` ever calls a pre-defined HTTP helper after line 140, the text-order check on the exempted file would miss it; migrating `gate-outbox-doc.mjs:140` to `runToExit` later would remove the exemption entirely.
- **Full surface:** `scripts/lib/run-child.test.mjs:1-10` (import `codeOf` from `./source-scan.mjs`) and `scripts/lib/run-child.test.mjs:173-203` (guard helpers and tests). No other file references `requestsAfterBlockingChild`.
- **Must preserve:** All existing `runChild` and `runToExit` unit tests in `scripts/lib/run-child.test.mjs`, the full `pnpm exec vitest run scripts/` suite, and `pnpm lint`. Explicitly dropped behaviour: the unit case `["await fetch(url)\nspawnSync('node', [])", false]` is intentionally removed because file-order matching cannot distinguish a top-level request from a helper definition (which is why it missed `scripts/gate-content-restore.mjs`) or a loop body; `gate-outbox-doc.mjs` is handled explicitly via `SYNC_AFTER_LAST_REQUEST` with its own anti-staleness and post-spawn check.
- **Do not touch:** `scripts/lib/run-child.mjs` (`runToExit` itself passed all attacks), `scripts/lib/lane.mjs` (`requireLane` runs `execFileSync('docker', ...)` before its first `fetch`, see Dismissed Attack 8), and `scripts/lib/repo-root.test.mjs` (see Dismissed Attack 7).
- **Proof:** `node docs/reviews/riverbed-100/repro/review-6-finding-1-guard-misses-content-restore.mjs` (exits 1 now, must exit 0 after the fix), followed by `pnpm exec vitest run scripts/lib/run-child.test.mjs`.

### 2. `scripts/gate-features.mjs` self-seed passes `BASE_URL` alone and crashes `seed-marketing-copy.mjs` with a part-set refusal — LOW
- **Location:** `scripts/gate-features.mjs:64-67`
- **Attribution:** pre-existing, untouched — `git show c8e107e02c453d6903870bd200632d8e5775355a:scripts/gate-features.mjs` line 64 was ``execSync(`BASE_URL=${BASE} node scripts/seed-marketing-copy.mjs`, { stdio: 'inherit' })``, which already set `BASE_URL` without `MAILPIT_URL` or `MONGODB_URL`. Commit `618ef6b` (`riverbed#100 pre-PR review 4 finding 2: three more gates blocked on a child between requests`) replaced `execSync` with `runToExit` while carrying forward `env: { ...process.env, BASE_URL: BASE }` unchanged.
- **Real-world trigger:** Running `node scripts/gate-features.mjs` standalone or via `pnpm gate:site` (where `CLAUDE.md` rule 4 requires `BASE_URL`, `MAILPIT_URL`, and `MONGODB_URL` to be unset) against a fresh lane/dev DB whose `features` marketing page does not exist yet — the exact fresh-DB scenario the `if (!doc)` self-seed block (lines 59-73) exists to handle.

**Evidence** — `scripts/gate-features.mjs:61-71`:
```js
let doc = await featuresDoc()
if (!doc) {
  console.log('gate-features: features entry missing, running seed-marketing-copy.mjs')
  const seed = await runToExit('node', ['scripts/seed-marketing-copy.mjs'], {
    env: { ...process.env, BASE_URL: BASE },
    stdio: 'inherit',
  })
  if (seed.status !== 0) {
    console.error(`gate-features: seed-marketing-copy.mjs failed (exit ${seed.status})`)
    process.exit(1)
  }
```

**Failure mode** — `scripts/seed-marketing-copy.mjs:15` calls `await requireLane({ server: true })`, which runs `assertLaneEnv()` (`scripts/lib/lane.mjs:207`). Because `gate-features.mjs` runs standalone or under `pnpm gate:site` with all three lane variables unset, passing `{ ...process.env, BASE_URL: BASE }` hands `seed-marketing-copy.mjs` a part-set environment (`BASE_URL` set, `MAILPIT_URL` and `MONGODB_URL` unset). `seed-marketing-copy.mjs` immediately throws `Error: lane environment is part set: BASE_URL is set but MAILPIT_URL and MONGODB_URL is not` and exits 1, failing `gate-features.mjs` before any assertion runs.

**Recommended fix** — Omit the `env` override so `runToExit` inherits `process.env` intact, matching `scripts/gate-content-restore.mjs:174`:

```diff
--- a/scripts/gate-features.mjs
+++ b/scripts/gate-features.mjs
@@ -62,7 +62,6 @@ let doc = await featuresDoc()
 if (!doc) {
   console.log('gate-features: features entry missing, running seed-marketing-copy.mjs')
   const seed = await runToExit('node', ['scripts/seed-marketing-copy.mjs'], {
-    env: { ...process.env, BASE_URL: BASE },
     stdio: 'inherit',
   })
   if (seed.status !== 0) {
```

**Remediation brief**
- **Design intent:** `scripts/lib/lane.mjs` enforces an all-or-none contract on `BASE_URL`, `MAILPIT_URL`, and `MONGODB_URL`: either all three are set by the caller, or none are set and every script derives the identical lane triplet from the worktree directory. `scripts/gate-features.mjs` already validated that invariant at line 33 (`requireLane({ server: true })`), so passing `process.env` unchanged to `seed-marketing-copy.mjs` (the default of `runToExit`, matching `scripts/gate-content-restore.mjs:174`) guarantees the child either inherits all three explicit vars or inherits none and derives the exact same `BASE`.
- **Full surface:** `scripts/gate-features.mjs:64-67`. Checked every other `seed-marketing-copy.mjs` caller (`scripts/gate-content-restore.mjs:174` already inherits `process.env` without overriding `BASE_URL`).
- **Must preserve:** `stdio: 'inherit'`, the non-zero exit status check (`seed.status !== 0`), and all assertions in `scripts/gate-features.mjs` as well as `pnpm exec vitest run scripts/lib/repo-root.test.mjs scripts/lib/run-child.test.mjs scripts/lib/lane.test.mjs`. Explicitly dropped behaviour: overriding `BASE_URL` alone in the child env (which can only create a part-set refusal when the parent ran with unset lane vars, and is a no-op when the parent ran with all three set).
- **Do not touch:** `scripts/seed-marketing-copy.mjs` (its `requireLane({ server: true })` contract is intentional per `CLAUDE.md` rule 4) and `scripts/gate-content-restore.mjs:174` (already correct).
- **Proof:** `node docs/reviews/riverbed-100/repro/review-6-finding-2-features-self-seed-part-set.mjs` (exits 1 now, must exit 0 after the fix).

## Reviewed and Dismissed

- held: Attack 3 (`runToExit` signal handling on direct `SIGINT`/`SIGTERM` to parent PID) — executed parent/child signal probe comparing `spawnSync` (`$BASE`) and `runToExit` (`HEAD`); both exit on direct `SIGINT`/`SIGTERM` leaving the child alive, so `runToExit` introduced no signal-forwarding regression relative to `$BASE`.
- held: Attack 4 (`run-child.test.mjs:127` keep-alive regression test red-check) — executed the `/hang-up` server probe with `spawnSync` vs `runToExit`; `spawnSync` failed with `UND_ERR_SOCKET` (`other side closed`) while `runToExit` returned HTTP 200, confirming the test genuinely goes red on the unfixed path.
- held: Attack 5 (`runToExit` concurrency) — executed 5 parallel `runToExit` calls with interleaved stdout/stderr and distinct exit codes; all 5 resolved with exact status and uncorrupted output buffers.
- held: Attack 6 (`runToExit` edge inputs) — executed >2 MB multibyte UTF-8 output (exceeding `spawnSync`'s 1 MB `maxBuffer`), omitted `args`, non-existent `cwd` (`ENOENT` rejection), and ignored stdin EOF (`readline` exited cleanly instead of hanging); `stdio: 'ignore'` silently pipes stdout because `runToExit` only supports `'pipe'` and `'inherit'`, and no caller passes `'ignore'`.
- held: Attack 7 (`repo-root.test.mjs` static detector after `runToExit` migration) — executed `firstSpawnIndex` over `scripts/*.mjs`; all 4 migrated scripts (`gate-analytics.mjs`, `gate-content-restore.mjs`, `gate-features.mjs`, `gate-reader-suite.mjs`) remain matched and enforced after `runFromRepoRoot()`. Omission of `runChild` (`dev.mjs`, `with-env.mjs`) and namespace/aliased imports was already present at `$BASE`, and both `dev.mjs` and `with-env.mjs` call `runFromRepoRoot()`.
- held: Attack 8 (whole-surface scan of `scripts/*.mjs` and `scripts/lib/*.mjs` for remaining blocking spawns between HTTP calls) — scanned all scripts and inspected `gate-outbox-doc.mjs`, `gate-video-embed.mjs`, `gate-lane-mismatch.mjs`, `lib/lane.mjs`, and `lib/gate-suites.mjs`; no remaining script executes an HTTP request after a blocking sync spawn (`gate-outbox-doc.mjs` spawns `bash` once after its last HTTP call, and `lib/lane.mjs` runs `execFileSync('docker', ...)` before `proveServerPairsWithDatabase`'s first `fetch`).
- held: Attack 9 (missing-binary `ENOENT` handling in `gate-analytics.mjs` and `gate-content-restore.mjs`) — verified `runToExit` rejects `ENOENT` instead of returning `{ status: null, error }` as `spawnSync` did; both exit non-zero and fail the gate when `node`/`npx` is unavailable, so no false pass occurs.
- cleared: Attack 10 (`requestsAfterBlockingChild` inline comment and string literal false positives) — `scripts/lib/run-child.test.mjs:174-180` strips only full-line `//` comments, matching the repo's shared `scripts/lib/source-scan.mjs:21` `codeOf` helper; no file in `scripts/*.mjs` triggers a false positive.
- cleared: Attack 11 (`scripts/_fixture-cleanup.mjs:36` comment accuracy and `CLAUDE.md` diff rules) — `scripts/gate-reader-suite.mjs:344` awaits each `runToExit` sequentially inside a `for` loop, matching the updated comment; changed lines introduce zero `void`, `eslint-disable`, or em-dash occurrences, and `pnpm lint` passed with 0 errors.

## Verdict

Not ready: **1 MEDIUM** break (merge blocker) and **1 LOW** pre-existing break (follow-up). Fix Finding 1 (introduced) before merge; Finding 2 (pre-existing, untouched) can be tracked as a follow-up.

## Remediation: 2026-12-30

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `672b983` riverbed#100 pre-PR review 6 finding 1: the blocking-child guard missed a reverted content gate | red: the helper and loop cases failed in `pnpm exec vitest run scripts/lib/run-child.test.mjs`, and `review-6-finding-1-guard-misses-content-restore.mjs` exited 1. Green after: 19 tests pass and the repro exits 0 | 0 | proved by execution, no agent |
| 2 (LOW) | not worked | none | none | deferred: below MEDIUM, outside this pass |

- **All four migrated gates are caught:** with the `c8e107e0` versions of `gate-analytics.mjs`, `gate-content-restore.mjs`, `gate-features.mjs` and `gate-reader-suite.mjs` copied into `scripts/`, the guard named all four.
- **The exemption can go red:** the exemption test failed when `gate-outbox-doc.mjs` got an `api()` call at its end, and again when its `execFileSync` call was replaced by `runToExit`.
- **Checks on the code in `672b983`:** `pnpm exec vitest run` (168 files, 2,381 tests), `pnpm typecheck` and `pnpm lint` pass.
- **Not run:** the browser gates, because the change is in one test file, and CI, because the branch is not pushed.

### Differences from the brief

- **One pattern list, not two:** the order check on the exempted script is built from the same two patterns as the main check. The recommended diff wrote them out a second time. The matching is the same.

### Approach decisions, added

- The guard flags a sync spawn and a request call in one script, whatever their order, and names its exemption in `SYNC_AFTER_LAST_REQUEST`. This replaces the text-order decision in review 4. It reads code through `codeOf` in `scripts/lib/source-scan.mjs`, as the other source scans do.
- It still matches request helpers by name (`fetch`, `api`, `health`, `adminLogin`, `pageResponse`). A script whose only requests go through an imported helper of another name is not seen.
