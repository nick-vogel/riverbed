# Pre-PR review: riverbed#100 Keep the content gate reading while its child runs

**Branch:** `riverbed-100-icons` vs `256172b4bad720372f3b27391b11e1ee1e58d5c8` (merge-base `256172b4bad720372f3b27391b11e1ee1e58d5c8`, `riverbed#100 pre-PR review 1 remediation record`)
**Reviewed at:** HEAD `271e6cdcb65e4d28fcdab6540b8cf575a3623730` (`riverbed#100 Keep the content gate reading while its child runs, so an idle connection cannot fail it`), clean working tree (0 uncommitted files, 0 untracked files at review start), 3 files total, +133 / -5
**Reviewed against:** issue `nick-vogel/riverbed#100` ("The home page downloads the whole icon library"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, `docs/reviews/riverbed-100/pre-pr-review-1.md`, `docs/reviews/riverbed-100/pre-pr-review-2.md`, `docs/reviews/riverbed-100/pre-pr-review-3.md`, and the global review rules (`tests-state-a-rule`, `whole-surface-of-a-change`, `comments-must-be-load-bearing`, `nearest-in-repo-precedent`, `leave-the-code-better`, `tests-can-go-red`, `test-every-fallback-path`, `measured-claims`)
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Live CI history across the failure and fix | `gh run view 52806136915` (`256172b`), `52806719453` (`c8e107e`), `52808966566` (`f9571ae`), and `52810958629` (`271e6cd`) on `nick-vogel/riverbed` | Verified mechanism & timing: `gate-content-restore.mjs` passed with `spawnSync` when leg 1 took 4.36s (`52806136915`) and 4.16s (`52806719453`), failed with `TypeError: fetch failed` / `UND_ERR_SOCKET: other side closed` when leg 1 took 6.31s (`52808966566`, past Node's 5s `keepAliveTimeout` + 1s `keepAliveTimeoutBuffer`), and passed on `271e6cd` (`52810958629`, all 10 jobs green), though leg 1 finished in 4.47s so CI did not exercise the >6s close path after the fix |
| Local reproduction of idle keep-alive failure vs `runToExit` | Executed `node docs/reviews/riverbed-100/repro/finding-1-keepalive-regression-test.mjs` against a local `node:http` server closing idle keep-alive sockets while a child runs | Confirmed mechanism & Finding 1: `spawnSync` deterministically failed with `UND_ERR_SOCKET: other side closed`, async `spawn` (`runToExit`) succeeded with HTTP 200, and 0 unit tests under `scripts/lib/*.test.mjs` cover this regression |
| Whole-surface scan & execution repro of sibling scripts | Grepped every non-test script in `scripts/` importing `child_process` for `fetch`, `requireLane`, `gateSetup`, and `api`; executed `node docs/reviews/riverbed-100/repro/finding-2-sibling-sync-spawn.mjs` | Confirmed Finding 2: 3 of 4 scripts that run synchronous child processes between `fetch()` calls (`scripts/gate-reader-suite.mjs`, `scripts/gate-analytics.mjs`, `scripts/gate-features.mjs`) remain unfixed; repro proved `gate-reader-suite.mjs`'s `health()` returns `0` (`SERVER UNHEALTHY AT FAILURE`) against a healthy `200` server and `gate-analytics.mjs`'s post-`fixture.listen` `fetch()` still fails with `UND_ERR_SOCKET: other side closed` |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0; note `eslint.config.js` excludes untyped `scripts/*.mjs`) |
| Script unit suite | `pnpm exec vitest run scripts/` | Pass (26 files, 470 tests, including `scripts/lib/repo-root.test.mjs`, `scripts/lib/lane.test.mjs`, `scripts/lib/gate-suites.test.mjs`, `scripts/lib/run-child.test.mjs`) |
| Prior review docs in diff (`pre-pr-review-2.md`, `pre-pr-review-3.md`) | Verified all cited commit SHAs with `git cat-file -t` and checked diff hygiene (`void`, `eslint-disable`, em-dashes) | Pass (all cited SHAs resolve to valid commits; 0 added `void`, `eslint-disable`, or em-dash violations) |
| Local live `gate-content-restore.mjs` run | Not run locally | Per Phase 3, do not start local dev server or MongoDB infrastructure; live CI run `52810958629` ran `node scripts/gate-content-restore.mjs` in the `app` job and passed |
| Phase 4.5 Tautology audit | Skipped | Branch delta `256172b..HEAD` adds or modifies no test files |

**Overall:** Commit `271e6cd` diagnoses the CI failure in `scripts/gate-content-restore.mjs` accurately and its async `runToExit` replacement provably keeps Node's event loop reading so undici observes a server-closed idle keep-alive socket instead of failing the next `fetch()` with `UND_ERR_SOCKET: other side closed`. However, the fix landed with no regression test (`tests-state-a-rule`) even though CI's own green run (`52810958629`) finished leg 1 in 4.47s and never crossed the 6s keep-alive threshold, and three sibling scripts (`scripts/gate-reader-suite.mjs`, `scripts/gate-analytics.mjs`, `scripts/gate-features.mjs`) still block the event loop with synchronous child execution between HTTP `fetch()` calls (`whole-surface-of-a-change`). Extract `runToExit` into `scripts/lib/run-child.mjs` with a deterministic keep-alive unit test and move all three sibling scripts onto it before merging.

## Approach decisions

- `src/lib/lucideIcon.ts` indexes `dynamicIconImports` once at module load into a `Map<string, keyof typeof dynamicIconImports>` keyed by `pascalCase(candidate)` while keeping the first matching key per display name, so `resolveLucideIcon` resolves in O(1) without scanning 1,914 regexes per call and preserves Lucide's canonical kebab key for digit-alias pairs (`ArrowDown01` -> `arrow-down-0-1`). (Carried forward from `pre-pr-review-1.md` and `pre-pr-review-2.md`.)
- Gate scripts that run child processes between HTTP `fetch()` calls share one async `runToExit(command, args, options)` helper exported from `scripts/lib/run-child.mjs` (nearest in-repo precedent for child-spawning helpers, alongside `runChild`), verified by a deterministic keep-alive socket-close unit test in `scripts/lib/run-child.test.mjs`, and recognized by `scripts/lib/repo-root.test.mjs` so `runFromRepoRoot()` enforcement still covers every caller.

## Confirmed Issues

### 1. Live CI keep-alive failure fixed in `271e6cd` with no regression test (`tests-state-a-rule`) — MEDIUM

- **Location:** `scripts/gate-content-restore.mjs:77-88` (no test added under `scripts/lib/*.test.mjs`)
- **Attribution:** Introduced (`git show --stat 271e6cdcb65e4d28fcdab6540b8cf575a3623730` modifies only `scripts/gate-content-restore.mjs`; `git grep -nE '(gate-content-restore|runToExit|UND_ERR_SOCKET|other side closed|keepAlive)' scripts/ src/` confirms 0 tests cover this failure mode).
- **Real-world trigger:** Live CI run `52808966566` on `f9571ae` failed `node scripts/gate-content-restore.mjs` with `TypeError: fetch failed` (`UND_ERR_SOCKET: other side closed`) when leg 1 took 6.31s. On every faster run (<6s) — including passing CI runs `52806136915` (4.36s) and `52806719453` (4.16s) before the fix, and `52810958629` (4.47s) after the fix — `spawnSync` passes silently. Without a unit test, reverting `runToExit` to `spawnSync` passes local tests and fast CI runs and only breaks intermittently when a runner is slow. Violates `tests-state-a-rule` ("a fix for a failure seen in a live environment that lands without a test case for that failure").

**Evidence** — `scripts/gate-content-restore.mjs:77-88`:
```js
// Not `spawnSync`. That stops this process, so it does not see the server close its idle
// connection after about six seconds, and the next read then fails with "other side closed".
const runToExit = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn('node', args, { cwd: REPO_ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout.on('data', (d) => (output += d))
    child.stderr.on('data', (d) => (output += d))
    child.on('error', reject)
    child.on('close', (status) => resolve({ status, output }))
  })
```

**Failure mode** — `runToExit` is file-local to `scripts/gate-content-restore.mjs` and untested. Executing `node docs/reviews/riverbed-100/repro/finding-1-keepalive-regression-test.mjs` against a local `node:http` server that closes idle keep-alive sockets after 350ms proves the failure reproduces deterministically in ~1s without MongoDB or a dev server (`spawnSync -> UND_ERR_SOCKET: other side closed`, `runToExit -> HTTP 200`), and exits 1 because no unit test in `scripts/lib/*.test.mjs` exercises `runToExit` against a server-closed idle keep-alive socket.

**Recommended fix** — Export `runToExit` from `scripts/lib/run-child.mjs`, use it in `scripts/gate-content-restore.mjs`, and add a deterministic unit test in `scripts/lib/run-child.test.mjs` proving that `runToExit` keeps the event loop open so a subsequent `fetch()` survives an idle keep-alive close (plus exit code, captured `stdout`/`stderr`/`output`, and spawn-error rejection).

```diff
--- a/scripts/lib/run-child.mjs
+++ b/scripts/lib/run-child.mjs
@@ -40,3 +40,33 @@ export function runChild({ command, args, cwd, env, name, hint = '' }) {
   })
   return child
 }
+
+export function runToExit(command, args, { cwd, env = process.env, stdio = 'pipe' } = {}) {
+  return new Promise((resolve, reject) => {
+    let child
+    try {
+      child = spawn(command, args, {
+        cwd,
+        env,
+        stdio: stdio === 'inherit' ? 'inherit' : ['ignore', 'pipe', 'pipe'],
+      })
+    } catch (error) {
+      reject(error)
+      return
+    }
+    let stdout = ''
+    let stderr = ''
+    let output = ''
+    if (child.stdout) {
+      child.stdout.setEncoding('utf8')
+      child.stdout.on('data', (chunk) => {
+        stdout += chunk
+        output += chunk
+      })
+    }
+    if (child.stderr) {
+      child.stderr.setEncoding('utf8')
+      child.stderr.on('data', (chunk) => {
+        stderr += chunk
+        output += chunk
+      })
+    }
+    child.on('error', reject)
+    child.on('close', (status) => resolve({ status, stdout, stderr, output }))
+  })
+}
```

```diff
--- a/scripts/gate-content-restore.mjs
+++ b/scripts/gate-content-restore.mjs
@@ -44,6 +44,7 @@ import { join } from 'node:path'
 
 import { requireLane } from './lib/lane.mjs'
 import { MARKETING_SLUGS, holdsPlaceholder, pageResponse } from './lib/marketing-copy.mjs'
 import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'
+import { runToExit } from './lib/run-child.mjs'
 
 runFromRepoRoot()
@@ -74,17 +75,6 @@ const refuse = (...lines) => {
   process.exit(1)
 }
 
-// Not `spawnSync`. That stops this process, so it does not see the server close its idle
-// connection after about six seconds, and the next read then fails with "other side closed".
-const runToExit = (args) =>
-  new Promise((resolve, reject) => {
-    const child = spawn('node', args, { cwd: REPO_ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
-    let output = ''
-    child.stdout.on('data', (d) => (output += d))
-    child.stderr.on('data', (d) => (output += d))
-    child.on('error', reject)
-    child.on('close', (status) => resolve({ status, output }))
-  })
-
 const api = async (method, path, { token, body } = {}) => {
@@ -182,7 +172,7 @@ console.log(`before: ${describe(before)}`)
 const missing = MARKETING_SLUGS.filter((s) => !before.get(s))
 if (missing.length) {
   console.log(`bootstrapping the approved copy, absent: ${missing.join(', ')}`)
-  const seed = await runToExit([SEED, ...MARKETING_SLUGS])
+  const seed = await runToExit('node', [SEED, ...MARKETING_SLUGS], { cwd: REPO_ROOT })
   if (seed.status !== 0) {
     refuse(`seeding the approved copy failed (exit ${seed.status})`, seed.output)
   }
@@ -229,7 +219,7 @@ const compareAgainstBefore = async (leg) => {
 }
 
 console.log('\nleg 1: gate-content.mjs, normal run')
-const normal = await runToExit([TARGET])
+const normal = await runToExit('node', [TARGET], { cwd: REPO_ROOT })
 assert(normal.status === 0, `leg 1: the child exits 0 (got ${normal.status})`)
 await compareAgainstBefore('leg 1')
```

**Remediation brief**
- **Design intent:** Node's `http.Server` closes idle keep-alive sockets after `keepAliveTimeout + keepAliveTimeoutBuffer` (5s + 1s = 6s by default). Any gate process that runs `fetch()` before and after a child process must keep its event loop spinning while the child runs so undici processes the server's TCP FIN instead of reusing the closed socket and throwing `UND_ERR_SOCKET: other side closed`. `scripts/lib/run-child.mjs` is the repo's shared child-spawning library (`runChild` for exit-propagating launchers, `runToExit` for awaiting a child's status and output without blocking the event loop).
- **Full surface:**
  - `scripts/lib/run-child.mjs` — export `runToExit` (handling both async `'error'` events such as `ENOENT` and synchronous `spawn` throws such as `ENOTDIR`, mirroring `runChild` at lines 23-30).
  - `scripts/lib/run-child.test.mjs` — add unit tests for `runToExit`: (a) survives a server-closed idle keep-alive socket across a child run (against a separate-process `node:http` server closing idle connections while the child sleeps, verifying the next `fetch()` returns 200), (b) returns exit code and captured `stdout`/`stderr`/`output`, and (c) rejects on `ENOENT` and `ENOTDIR` spawn failures.
  - `scripts/gate-content-restore.mjs:47,77-88,185,232` — import `runToExit` from `./lib/run-child.mjs` and drop the private copy.
  - `scripts/lib/repo-root.test.mjs:39,65-73` — include `runToExit` in the spawn detector (matching `runToExit(` even when a script imports `./lib/run-child.mjs` instead of `node:child_process`) so `runFromRepoRoot()` ordering enforcement continues covering every caller.
- **Must preserve:**
  - `scripts/gate-content-restore.mjs:185,232` preserves `cwd: REPO_ROOT`, `env: process.env`, `stdio: ['ignore', 'pipe', 'pipe']`, combined `output` in arrival order for `refuse(..., seed.output)`, `status` as exit code or `null` on signal, and rejection on spawn error.
  - `scripts/gate-content-restore.mjs:240` (leg 2) keeps its direct `spawn('node', [TARGET], ...)` because it pipes `stdin` and closes `child.stdin` once the placeholder is observed live.
  - All existing tests in `scripts/lib/run-child.test.mjs` (5 tests) and `scripts/lib/repo-root.test.mjs` (6 tests) remain green.
- **Do not touch:** `scripts/lib/run-child.mjs:12-43` (`runChild` itself) and `scripts/gate-content-restore.mjs:236-267` (leg 2 live observation loop — see Reviewed and Dismissed).
- **Proof:**
  - Red now, green after: `node docs/reviews/riverbed-100/repro/finding-1-keepalive-regression-test.mjs`
  - Unit verification after: `pnpm exec vitest run scripts/lib/run-child.test.mjs scripts/lib/repo-root.test.mjs`

### 2. Three sibling gate scripts still run synchronous child processes between `fetch()` calls (`whole-surface-of-a-change`) — MEDIUM

- **Location:** `scripts/gate-reader-suite.mjs:322,326,345,357,384`, `scripts/gate-analytics.mjs:48,332,377`, `scripts/gate-features.mjs:33,61,64,65`
- **Attribution:** Pre-existing, untouched (`git show 256172b4bad720372f3b27391b11e1ee1e58d5c8:scripts/gate-reader-suite.mjs`, `scripts/gate-analytics.mjs`, and `scripts/gate-features.mjs` confirm all three already used `spawnSync`/`execSync` at `$BASE`; `git log 256172b..HEAD` did not touch them). Flagged as a review-blocking violation of `whole-surface-of-a-change` because `271e6cd` fixed only 1 of 4 scripts in `scripts/` that share this exact defect class.
- **Real-world trigger:**
  - `scripts/gate-reader-suite.mjs` runs `health()` (line 306) and `requireLane({ server: true, mail: true })` (line 322, three `fetch()` calls to `${LANE_BASE}`), then blocks in `spawnSync` for `purge-gate-residue.mjs` (line 326) and every browser gate in the suite (line 345, routinely 10s-120s+, far past Node's 6s keep-alive close) with zero `await`s in between. On the first gate failure past 6s, `await health(`${LANE_BASE}/reader`)` at line 357 hits `UND_ERR_SOCKET: other side closed`, swallows it in `catch`, returns `0`, and prints the false diagnosis `⚠ SERVER UNHEALTHY AT FAILURE: .../reader → 0` against a healthy server.
  - `scripts/gate-analytics.mjs` runs `requireLane({ server: true, mail: true })` (line 48), synchronously walks and TypeScript-parses `src/`, and blocks in `spawnSync('npx', ['vitest', 'run', 'src/lib/op.test.ts'])` (line 332). Even though `fixture.listen` is awaited at line 365, the `'listening'` callback resolves before undici drains the closed socket, so `adminLogin(ADMIN)` at line 377 throws `UND_ERR_SOCKET: other side closed` whenever the AST walk + vitest exceeds 6s.
  - `scripts/gate-features.mjs` calls `requireLane`, `adminLogin`, and `featuresDoc` (lines 33, 44, 61), then blocks in `execSync` to run `scripts/seed-marketing-copy.mjs` when `features` is absent (line 64), and immediately calls `await featuresDoc()` at line 65 — the exact same bootstrap-seed pattern `271e6cd` converted in `scripts/gate-content-restore.mjs:185`.

**Evidence** — `scripts/gate-reader-suite.mjs:322-357`:
```js
await requireLane({ server: true, mail: true })

console.log('--- purge-gate-residue.mjs --apply ---')
const purge = spawnSync('node', [join(SCRIPTS_DIR, 'purge-gate-residue.mjs'), '--apply'], {
  stdio: 'inherit',
  env: process.env,
  cwd: REPO_ROOT,
})
...
  const run = spawnSync('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', env: process.env, cwd: REPO_ROOT })
  const ms = Date.now() - t0
  const serverAfter = run.status === 0 ? null : await health(`${LANE_BASE}/reader`)
```

**Failure mode** — Executing `node docs/reviews/riverbed-100/repro/finding-2-sibling-sync-spawn.mjs` against a local `node:http` server closing idle sockets after 350ms proves:
- `gate-reader-suite` pattern: `health()` immediately after `spawnSync` returns `0` (`UND_ERR_SOCKET: other side closed`), while an immediate second `health()` returns `200` (proving the server was healthy the entire time).
- `gate-analytics` pattern: `fetch()` after `spawnSync` + `await fixture.listen(...)` throws `UND_ERR_SOCKET: other side closed`.
- Static check confirms `scripts/gate-reader-suite.mjs`, `scripts/gate-analytics.mjs`, and `scripts/gate-features.mjs` still call `spawnSync`/`execSync`.

**Recommended fix** — Replace synchronous child calls in all three sibling scripts with the shared `runToExit` helper from `scripts/lib/run-child.mjs` (added in Finding 1), preserving each caller's stdio, environment, and exit-status handling.

```diff
--- a/scripts/gate-reader-suite.mjs
+++ b/scripts/gate-reader-suite.mjs
@@ -110,11 +110,11 @@
 // `gate-b-flag.mjs` and `gate-registration-closed.mjs` are also excluded because
 // they require restarting the server with REGISTRATION_OPEN=false.
-import { spawnSync } from 'node:child_process'
 import { existsSync, readFileSync, writeFileSync } from 'node:fs'
 import { join } from 'node:path'
 import { assertLaneEnv, baseUrl, listVars, mailpitUrl, mongoUrl, requireLane } from './lib/lane.mjs'
 import { REPO_ROOT, runFromRepoRoot } from './lib/repo-root.mjs'
 import { readerMembers } from './lib/gate-suites.mjs'
+import { runToExit } from './lib/run-child.mjs'
@@ -323,11 +323,7 @@ await requireLane({ server: true, mail: true })
 
 // The purge, once, before the suite.
 console.log('--- purge-gate-residue.mjs --apply ---')
-const purge = spawnSync('node', [join(SCRIPTS_DIR, 'purge-gate-residue.mjs'), '--apply'], {
-  stdio: 'inherit',
-  env: process.env,
-  // See SCRIPTS_DIR: a child inherits the PARENT's directory, and these scripts
-  // read `src/**` relatively, so the path alone is not enough.
-  cwd: REPO_ROOT,
-})
+const purge = await runToExit('node', [join(SCRIPTS_DIR, 'purge-gate-residue.mjs'), '--apply'], { stdio: 'inherit', cwd: REPO_ROOT })
 if (purge.status !== 0) {
   console.error(`\ngate:reader — purge failed (exit ${purge.status}); refusing to run the suite.`)
   process.exit(1)
@@ -342,7 +338,7 @@ for (const [i, m] of selected.entries()) {
   const label = `[${i + 1}/${selected.length}] ${m.file}`
   console.log(`\n=== ${label} ===`)
   const t0 = Date.now()
-  const run = spawnSync('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', env: process.env, cwd: REPO_ROOT })
+  const run = await runToExit('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', cwd: REPO_ROOT })
   const ms = Date.now() - t0
@@ -381,7 +377,7 @@ for (const [i, m] of selected.entries()) {
     )
   } else if (run.status !== 0) {
     console.log(`    retrying once to classify (this cannot make the run green)…`)
-    const again = spawnSync('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', env: process.env, cwd: REPO_ROOT })
+    const again = await runToExit('node', [join(SCRIPTS_DIR, m.file)], { stdio: 'inherit', cwd: REPO_ROOT })
     retry = again.status
```

```diff
--- a/scripts/gate-analytics.mjs
+++ b/scripts/gate-analytics.mjs
@@ -29,7 +29,6 @@
 // JavaScript-disabled page load cannot distinguish a guarded accessor from an
 // unguarded one, because with JS off no client code runs either way.
-import { spawnSync } from 'node:child_process'
 import { createServer } from 'node:http'
 import { readdirSync, readFileSync, statSync } from 'node:fs'
 import { join } from 'node:path'
@@ -39,6 +38,7 @@ import ts from 'typescript'
 import { emptyCrossRunState } from './_fixture-cleanup.mjs'
 import { mongoUrl, requireLane } from './lib/lane.mjs'
 import { runFromRepoRoot } from './lib/repo-root.mjs'
+import { runToExit } from './lib/run-child.mjs'
@@ -329,7 +329,7 @@ assert(
 // empty or fully-skipped file exits 0 and would otherwise report green for a
 // guard nothing exercised.
 {
-  const vitest = spawnSync('npx', ['vitest', 'run', 'src/lib/op.test.ts'], { stdio: 'pipe', encoding: 'utf8' })
+  const vitest = await runToExit('npx', ['vitest', 'run', 'src/lib/op.test.ts'])
   const output = (vitest.stdout || '') + (vitest.stderr || '')
```

```diff
--- a/scripts/gate-features.mjs
+++ b/scripts/gate-features.mjs
@@ -20,10 +20,10 @@
 // Content/testid presence is checked on the raw SSR response with JS
 // `.includes()` (NOT shell grep — the RSC flight payload trips grep's binary
 // detection); interaction (nav active state, mobile drawer) uses Playwright.
-import { execSync } from 'node:child_process'
 import { chromium } from 'playwright'
 import { assert, failures, gateSetup } from './lib/gate-setup.mjs'
 import { runFromRepoRoot } from './lib/repo-root.mjs'
 import { requireLane } from './lib/lane.mjs'
+import { runToExit } from './lib/run-child.mjs'
@@ -61,7 +61,14 @@ let doc = await featuresDoc()
 if (!doc) {
   console.log('gate-features: features entry missing, running seed-marketing-copy.mjs')
-  execSync(`BASE_URL=${BASE} node scripts/seed-marketing-copy.mjs`, { stdio: 'inherit' })
+  const seed = await runToExit('node', ['scripts/seed-marketing-copy.mjs'], {
+    env: { ...process.env, BASE_URL: BASE },
+    stdio: 'inherit',
+  })
+  if (seed.status !== 0) {
+    console.error(`gate-features: seed-marketing-copy.mjs failed (exit ${seed.status})`)
+    process.exit(1)
+  }
   doc = await featuresDoc()
 }
```

**Remediation brief**
- **Design intent:** Every gate script that performs HTTP `fetch()` calls (directly or via `requireLane({ server: true })`) before and after launching a child process shares `runToExit` from `scripts/lib/run-child.mjs` so no blocking `spawnSync`/`execSync` starves Node's event loop while undici holds idle keep-alive sockets.
- **Full surface:**
  - `scripts/gate-reader-suite.mjs:113,326,345,384` (all three `spawnSync` calls)
  - `scripts/gate-analytics.mjs:32,332` (`spawnSync('npx', ['vitest', ...])`)
  - `scripts/gate-features.mjs:23,64` (`execSync('BASE_URL=${BASE} node scripts/seed-marketing-copy.mjs', ...)`)
  - `scripts/lib/repo-root.test.mjs:39,65-73` (must also treat `runToExit(` as a child launch so removing `node:child_process` from these three scripts does not remove them from `runFromRepoRoot()` enforcement)
  - Audited and cleared all other scripts importing `child_process`: `scripts/gate-outbox-doc.mjs`, `scripts/gate-video-embed.mjs`, `scripts/gate-lane-mismatch.mjs` make no `fetch()` after their sync spawn; `scripts/gate-version-orphans.mjs`, `scripts/gate-fixture-widening.mjs`, `scripts/gate-emdash-oracle.mjs`, `scripts/gate-capture-consumers.mjs`, `scripts/gate-demo-fixture.mjs`, `scripts/gate-module-boundary.mjs`, `scripts/gate-templates.mjs`, `scripts/measure-gate-residue.mjs`, `scripts/check-local-env.mjs`, `scripts/lane-mailpit.mjs`, `scripts/lib/gate-suites.mjs` make no `fetch()` calls at all.
- **Must preserve:**
  - `scripts/gate-reader-suite.mjs`: `stdio: 'inherit'`, `cwd: REPO_ROOT`, `env: process.env`, `ms` timing, `purge.status !== 0` refusal, and `run.status` / `again.status` classification.
  - `scripts/gate-analytics.mjs`: combined `vitest.stdout` + `vitest.stderr` parsing and `vitest.status === 0` assertion. Note: rejecting on a missing `npx` binary (`ENOENT`) now fails loudly instead of returning `status: null` (intended).
  - `scripts/gate-features.mjs`: `stdio: 'inherit'`, `BASE_URL: BASE` in child env, and failing immediately on non-zero exit from `seed-marketing-copy.mjs` (preserving `execSync`'s throw-on-non-zero behaviour, which `runToExit` would otherwise return as `{ status: 1 }`).
  - `scripts/lib/repo-root.test.mjs` (6 tests), `scripts/lib/lane.test.mjs` (59 tests), and `scripts/lib/gate-suites.test.mjs` (29 tests) must all stay green (`spawners.length` stays >= 10).
- **Do not touch:**
  - `scripts/gate-outbox-doc.mjs`, `scripts/gate-video-embed.mjs`, `scripts/gate-lane-mismatch.mjs`, `scripts/gate-version-orphans.mjs`, `scripts/gate-fixture-widening.mjs`, `scripts/gate-emdash-oracle.mjs`, `scripts/measure-gate-residue.mjs`, `scripts/lib/gate-suites.mjs` — none of them call `fetch()` after a sync child process (see Reviewed and Dismissed).
  - `scripts/gate-features.mjs:64`'s `BASE_URL=${BASE}` env-var wiring — keep the exact child env here; any change to lane all-or-none wiring in `gate-features.mjs` is separate and out of scope (see Minor / nits).
- **Proof:**
  - Red now, green after: `node docs/reviews/riverbed-100/repro/finding-2-sibling-sync-spawn.mjs`
  - Suite verification after: `pnpm exec vitest run scripts/`

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `scripts/gate-content-restore.mjs:77-88` (`runToExit` correctness against `UND_ERR_SOCKET: other side closed`) — cleared by execution: `node docs/reviews/riverbed-100/repro/finding-1-keepalive-regression-test.mjs` confirmed `spawnSync` reproduces `UND_ERR_SOCKET: other side closed` while async `spawn` (`runToExit`) returns HTTP 200; `'close'` waits for stdio streams to end before resolving, and signal termination produces `status: null` matching `spawnSync`.
- `scripts/gate-content-restore.mjs:77-78` and `236-237` (comment load-bearing check) — cleared: Node's `http.Server` defaults measured on this machine are `keepAliveTimeout: 5000` + `keepAliveTimeoutBuffer: 1000` (= 6s), matching "after about six seconds" and CI run `52808966566` (6.31s); the comment documents a rejected simplification (`spawnSync`) that a future reader would otherwise re-introduce, and line 236 was updated from `spawnSync` to `runToExit`.
- `scripts/gate-content-restore.mjs:236-267` (leg 2 direct `spawn`) — cleared: leg 2 already uses async `spawn` with piped `stdin` so it can poll `readPage('home')` and call `child.stdin.end()` while the child is alive.
- `scripts/gate-outbox-doc.mjs:140`, `scripts/gate-video-embed.mjs:45`, `scripts/gate-lane-mismatch.mjs:70,176` — cleared: all three call `requireLane({ server: true })` before `execFileSync`/`spawnSync`, but none of them makes any `fetch()` call after the synchronous child runs.
- `scripts/gate-version-orphans.mjs`, `scripts/gate-fixture-widening.mjs`, `scripts/gate-emdash-oracle.mjs`, `scripts/gate-capture-consumers.mjs`, `scripts/gate-demo-fixture.mjs`, `scripts/gate-module-boundary.mjs`, `scripts/gate-templates.mjs`, `scripts/measure-gate-residue.mjs`, `scripts/check-local-env.mjs`, `scripts/lane-mailpit.mjs`, `scripts/lib/gate-suites.mjs` — cleared: none of these scripts calls `fetch()`.
- `scripts/gate-content-restore.mjs:83-84` (`output += d` without `setEncoding('utf8')`) — cleared as non-defect: both `seed-marketing-copy.mjs` and `gate-content.mjs` emit short ASCII status lines and `output` is only printed on seed refusal; the shared `runToExit` in Finding 1 calls `setEncoding('utf8')` cleanly anyway.
- `docs/reviews/riverbed-100/pre-pr-review-2.md` and `docs/reviews/riverbed-100/pre-pr-review-3.md` — cleared: all cited SHAs verified via `git cat-file -t`.

## Minor / nits

- `scripts/gate-features.mjs:64` (pre-existing, untouched): sets only `BASE_URL=${BASE}` when self-seeding `scripts/seed-marketing-copy.mjs`, which triggers `requireLane`'s all-or-none refusal if `gate-features.mjs` is invoked as a single gate with no lane env vars set and the `features` page is absent. Out of scope for `#100`; track separately if needed.
- `scripts/gate-content-restore.mjs:81` and `240`: spawns `'node'` via `PATH` rather than `process.execPath` (matches existing line 240 and all CI environments).

## Test quality

Branch delta `256172b..HEAD` adds or modifies no test files (Phase 4.5 skipped; missing regression test for the live CI fix in `271e6cd` is tracked as Confirmed Issue 1).

## Before opening the PR

- **CI readiness:** Live CI run `52810958629` on HEAD `271e6cd` is green across all 10 jobs (`typecheck`, `lint`, `unit (1)`, `unit (2)`, `build`, `app`, `request (1..3)`, `checks`), and local `pnpm typecheck`, `pnpm lint`, and `pnpm exec vitest run scripts/` (26 files, 470 tests) all pass.
- **Commit hygiene:** Working tree was clean at review start; after remediating Findings 1 and 2, commit the review doc (`docs/reviews/riverbed-100/pre-pr-review-4.md`) and its repros (or drop the repros once the real unit tests in `scripts/lib/run-child.test.mjs` replace them, per remediation workflow).
- **Likely reviewer asks:** Regression test for the `UND_ERR_SOCKET: other side closed` CI fix and consistent async spawning across the sibling gate scripts that fetch before and after spawning.

## Verdict

**Not ready to merge.** Two Confirmed MEDIUM findings block the merge gate (0 CRITICAL, 0 HIGH, 2 MEDIUM, 0 LOW):

1. **Finding 1 (MEDIUM, Introduced)** must be fixed before merge: extract `runToExit` into `scripts/lib/run-child.mjs` and add the regression test in `scripts/lib/run-child.test.mjs` (plus `scripts/lib/repo-root.test.mjs` coverage) so the live CI keep-alive failure fixed in `271e6cd` is permanently guarded.
2. **Finding 2 (MEDIUM, Pre-existing, untouched; `whole-surface-of-a-change`)** must be fixed before merge (or explicitly deferred to a follow-up ticket by Nick): move the three sibling gate scripts (`scripts/gate-reader-suite.mjs`, `scripts/gate-analytics.mjs`, `scripts/gate-features.mjs`) onto the same `runToExit` helper so the other three occurrences of the identical `fetch` -> sync spawn -> `fetch` defect are closed together.

## Remediation: 2026-12-30

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `bb0c519` riverbed#100 pre-PR review 4 finding 1: the keep-alive fix for the content gate had no test | red: with `runToExit` written on `spawnSync`, the keep-alive test in `scripts/lib/run-child.test.mjs` failed with `UND_ERR_SOCKET: other side closed`. Green after, and in 8 of 8 repeat runs. `finding-1-keepalive-regression-test.mjs` exits 0 | 0 new in `scripts/lib/run-child.mjs` (the "Not `spawnSync`" comment moved there with its code, and the file header now names `runChild`). 4 new in the test file | proved by execution, no agent |
| 2 (MEDIUM) | `618ef6b` riverbed#100 pre-PR review 4 finding 2: three more gates blocked on a child between requests | red: the script scan in `scripts/lib/run-child.test.mjs` named exactly `gate-analytics.mjs`, `gate-features.mjs` and `gate-reader-suite.mjs`. Green after. `finding-2-sibling-sync-spawn.mjs` exits 0 | 0 new in the gates. 2 new in the test file | proved by execution, no agent |

- **Seen on a real server:** with a member made to fail after 8 seconds, the reader suite from `bb0c519` reported `SERVER UNHEALTHY AT FAILURE: /reader → 0`. The one from `618ef6b` reported `→ 200` against the same server.
- **Gates run on this lane's server:** `gate-content-restore.mjs`, `gate-features.mjs` (with the page present, on an empty database, and with its seed made to fail, which exits 1), and `gate-analytics.mjs` through `gate-reader-suite.mjs`. All as expected.
- **Checks on `618ef6b`:** `pnpm exec vitest run` (168 files, 2,378 tests), `pnpm typecheck` and `pnpm lint` pass.
- **Not run:** the other members of the reader suite, and CI on the new head, because the branch is not pushed.

### Differences from the briefs

- **One site the brief missed:** the comment at `scripts/_fixture-cleanup.mjs:36` said the reader suite uses `spawnSync`. Corrected in `618ef6b`.
- **Two comments kept that the recommended diffs drop:** why the helper is not `spawnSync`, and why the purge call names its `cwd`. Both state a constraint the code does not show.
- **No `try`/`catch` around `spawn` in `runToExit`:** a throw inside the promise already rejects it. The `ENOTDIR` test covers that.
- **A child that cannot start:** the reader suite now stops with the spawn error, where `spawnSync` gave a null status and the suite recorded a failed member and went on. Brief 2 calls this intended for `gate-analytics.mjs` and does not mention the suite. Both ways the run is red.

### Approach decisions, added

- The script scan sits beside the `runToExit` tests and reads source text, as `scripts/lib/repo-root.test.mjs` does. It does not see a request made through a helper with another name, or a blocking child in a function called later.
