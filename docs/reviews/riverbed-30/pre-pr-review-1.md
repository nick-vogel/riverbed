# Pre-PR review: riverbed#30 Remove finished migrations and unused script code

**Branch:** `riverbed-30-finished-scripts` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`, "Merge pull request #24 from nick-vogel/riverbed-22-derived-state-effects")
**Reviewed at:** HEAD `fa0615b2f8aaa96630b69b787222a4ee092ec2ef` ("riverbed#30 Drop the fast subset override and a timing key nothing reads") + 0 files with uncommitted changes, 0 untracked files, 63 files total, +136 / −1375
**Reviewed against:** `nick-vogel/riverbed#30` (body, no comments), `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules in `~/.claude/rules/` and `~/.claude/docs/review/rules/`. No plan or spec names this issue, and no earlier review doc exists for it.
**Date:** 2026-12-28
**Reviewer:** 2 code-review agents + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass |
| Typed lint | `pnpm lint` | Pass. It does not cover `scripts/**/*.mjs` (see `eslint.config`), so it says nothing about most of this diff |
| Unit suite | `pnpm exec vitest run` | Pass, 122 files, 1738 tests |
| Syntax of every script | `node --check` over `scripts/*.mjs` and `scripts/lib/*.mjs` | Pass |
| Unused names in `scripts/**/*.mjs` | One-off ESLint run with `no-unused-vars`, in a temporary copy, at HEAD and at base | 7 at HEAD, 9 at base. One is new on this branch (Finding 3) |
| Unused exports in `scripts/` | One-off scan of every export against `scripts`, `src`, `video`, `.github` | 3 in `scripts/lib/lane.mjs` with no user at all (Finding 3) |
| `pnpm gate:reader` membership | The runner's two selection rules applied to every `gate-*.mjs` at HEAD and at base | 75 members at both, identical lists. The deleted gate was never a member |
| Dangling names | `git grep` for each deleted script, option, export and JSON key | None in live code or live docs. Remaining mentions are in `docs/plans`, `docs/specs`, `docs/reviews`, `docs/review-findings.md`, which are records |
| `src/payload-types.ts` | `payload generate:types` in a temporary copy, after damaging the changed line so an unwritten file would show | Identical to the committed file |
| Brand assets | `tile` and `mark` from HEAD and base run over all 9 calls the script makes | SVG strings identical |
| CI static gates | `gate-module-boundary.mjs`, `gate-emdash-oracle.mjs`, plus `gate-optimistic-sources.mjs` | All pass |
| Module boundary gate, mutated | `repro/boundary-drops-a-module.sh` at HEAD and at base | Base catches it, HEAD does not (Finding 2) |
| Test audit | No `*.test.*` file is added or changed. The one new gate assertion was read | See Test quality |
| Browser and database gates, `pnpm gate:reader`, `pnpm gate:demo`, `scripts/access-matrix.mjs` | Not run: they need this lane's app server and Mailpit, and a review starts no infrastructure | Not run. About 40 of the changed files are these gates, so their equivalence here rests on reading |
| `pnpm build`, `gate-analytics-inlined.mjs` | Not run: a build writes into the live worktree. The `src/` changes are comments, one admin description and two manifest keys | Not run |

**Overall:** The deletions are clean: nothing calls or names the removed scripts, suite membership is unchanged, and app behaviour does not move. Two removals went further than the issue allows and took a live check with them, one in `gate-read-model.mjs` and one in `gate-module-boundary.mjs`. Restore both before the PR. The rest is leftover unused code and stale comments. Run the changed gates against a live lane before the PR, because this review could not.

## Approach decisions
- **Removing a gate section that tests a migration:** each assertion in it that also holds without the migration stays, rewritten to reach its state through the app's own route. Precedent: `gate-read-model.mjs` (c), which reaches its state through `/app-items/mark-all`.
- **A check whose expected list lived in a finished plan file:** move the list into the gate as a constant, and keep the check. Precedent: the `MEMBER_FLOOR` constant in `scripts/gate-demo-suite.mjs:95`, which this branch mirrored in `gate-reader-suite.mjs`.
- **A check that a moved file is still gone:** delete it (`tests-can-go-red`, "An absence only"). AC 1(c) stays deleted.

## Confirmed Issues

### 1. No gate now checks that an unread item stays out of Recently Read — MEDIUM
- **Location:** `scripts/gate-read-model.mjs:115-122` (where the check belongs)
- **Attribution:** introduced, by `25f14fd` ("riverbed#30 Remove the finished read-model migration and its gate section"). `git show 2679983:scripts/gate-read-model.mjs | grep -n 'NOT yet in Recently Read'` finds the assertion, and the same grep at HEAD finds nothing.
- **Real-world trigger:** someone changes the Recently Read query (a new filter, a paging change) and loses the `readAt` clause. Every item a reader has marked unread, or un-done, then shows up in their history. The state is ordinary: "Mark unread" and Undo both store `readAt: null`. The product is correct today, so this is lost coverage and not a live defect. It is MEDIUM because the issue requires that no remaining gate's check gets weaker.

**Evidence**

The removed assertion ran before the migration did, so it tested the route and not the migration:
```js
await states.insertOne({ user: new ObjectId(userId), item: new ObjectId(itemMigrate), readAt: null, dismissedAt, ... })
const beforeRR = await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())
assert(!beforeRR.items.some((i) => i.id === itemMigrate), 'pre-migration: dismissed item NOT yet in Recently Read')
```
The rule it held, `src/app/app-reader.recently-read.ts`:
```ts
where: { and: [{ user: { equals: user.id } }, { readAt: { exists: true } }] },
```
The writer that makes the state normal, `src/app/app-items.mark.ts:19-20`: `undo` and `unread` both return `{ readAt: null }`.

**Failure mode:** remove the `readAt` clause and no remaining gate or unit test fails. Proved by reading every caller, not by running the mutation, which needs a live lane:
- Only `gate-read-model.mjs` and `gate-recently-read.mjs` read the route's response. The first asserts presence only. The second seeds only rows that have a `readAt`.
- `gate-toggle.mjs:162` asserts the row leaves the list after "Mark unread", but the client removes that row itself (`markUnreadFromRecentlyRead` in `reader.tsx` calls `setHistory((prev) => prev.filter(...))`), and the gate does not open the view again.
- `gate-keyboard.mjs`, `gate-mode.mjs`, `gate-fetch-status.mjs`, `gate-sheet-hint.mjs`, `gate-sheet-swipe.mjs` create no unread-again row before they read the history list. The `gate-demo-*` checks run on the fixture adapter.
- No unit test imports the route.

**Recommended fix:** in `scripts/gate-read-model.mjs`, directly after the `stateKeys` assertion of (b) and before the bulk section:
```diff
+const recentlyReadIds = async () =>
+  (await ctx.request.get(`${BASE}/app-reader/recently-read`).then((r) => r.json())).items.map((i) => i.id)
+assert((await recentlyReadIds()).includes(itemShape), 'an item marked read is in Recently Read')
+const unreadRes = await ctx.request.post(`${BASE}/app-items/mark`, { data: { itemId: itemShape, action: 'unread' } })
+assert(unreadRes.status() === 200, `mark unread succeeds (${unreadRes.status()})`)
+assert(!(await recentlyReadIds()).includes(itemShape), 'an item marked unread again is not in Recently Read')
```

**Remediation brief**
- **Design intent:** "Read" means one thing, a non-null `readAt` on the user's `item-states` row. Un-reading keeps the row and sets `readAt` to null. Recently Read lists a user's rows with a `readAt`, newest first, capped at 100. So a null row must be filtered by the query, because it is never deleted.
- **Full surface:** `scripts/gate-read-model.mjs` only: the new block after (b), and the header list at lines 1-7, where the new check becomes (c) and the bulk check becomes (d), with the matching label on the bulk section's own comment at line 123.
- **Must preserve:** the (a), (b) and bulk assertions as they stand. The bulk section marks everything unread as read, `itemShape` now included, and asserts only on `bulkItem`, so it still holds. The presence assertion comes before the unread, so the absence check cannot pass on an empty answer.
- **Do not touch:** the deleted migration and its idempotency checks (dismissed below).
- **Proof:** needs this lane's server and Mailpit (`pnpm mail:up`, `pnpm dev`). Run `node scripts/gate-read-model.mjs` and see it pass. Then, in a scratch copy of the route or a temporary local edit that is reverted by hand, remove `{ readAt: { exists: true } }` from `src/app/app-reader.recently-read.ts` and see the new assertion fail. Record both runs in the commit message.

### 2. The module boundary gate no longer notices a reader module leaving the shared folder — MEDIUM
- **Location:** `scripts/gate-module-boundary.mjs:113-121` (between AC 1(b) and AC 1(d))
- **Attribution:** introduced, by `2c542d0` ("riverbed#30 Stop the module boundary gate reading a finished plan file"), which deleted AC 1(e) outright. The commit message does not say a check was dropped.
- **Real-world trigger:** a PR moves a reader module out of `reader/`, or folds it into a route file, and deletes its manifest row to make the gate pass. This gate is a CI step, so the PR goes green. The moved module then escapes the checks that keep the reader and the demo on shared code: no route import, no fetch, no environment read, reached by both routes. This is lost coverage, not a live defect, and MEDIUM for the same reason as Finding 1.

**Evidence**

Every remaining check loops over the manifest, or over files still inside `reader/`:
```js
const undeclared = report.readerDirModules.filter((f) => !declaredPaths.includes(f))
```
The removed check compared the manifest with a list kept outside it, 12 required paths:
```js
const absent = expected.filter((p) => !declaredPaths.includes(p))
```

**Failure mode:** executed. `repro/boundary-drops-a-module.sh` moves `ReaderHistoryView.tsx` one level up, fixes its imports and both importers, and deletes its manifest row. The moved tree also typechecks.

| Tree | Gate result on the mutation |
| --- | --- |
| Base `2679983` | `FAIL: AC 1(e): 1 expected path(s) are missing from the manifest: src/app/_frontend/reader/ReaderHistoryView.tsx` |
| HEAD `fa0615b` | `gate-module-boundary: PASS` |

**Recommended fix:** stop reading the plan file, as the commit intended, but keep the list as a constant. Tested in a temporary copy: the unmutated tree passes and the repro reports `CAUGHT`.
```diff
 const READER_DIR = 'src/app/_frontend/reader/'
+const REQUIRED_MODULES = [
+  'ReaderShell.tsx',
+  'ReaderSidebar.tsx',
+  'ReaderToolbar.tsx',
+  'ReaderScopeStrip.tsx',
+  'ReaderActionBar.tsx',
+  'ReaderItemList.tsx',
+  'ReaderRow.tsx',
+  'ReaderArticleSheet.tsx',
+  'ReaderOutboxView.tsx',
+  'ReaderHistoryView.tsx',
+  'adapter.ts',
+  'mutationKeys.ts',
+].map((file) => `${READER_DIR}${file}`)
```
and, after the AC 1(b) block:
```diff
+{
+  const absent = REQUIRED_MODULES.filter((p) => !declaredPaths.includes(p))
+  if (absent.length === 0) ok(`AC 1(e): the manifest carries all ${REQUIRED_MODULES.length} required modules`)
+  else fail(`AC 1(e): ${absent.length} required module(s) are missing from the manifest: ${absent.join(', ')}`)
+}
```

**Remediation brief**
- **Design intent:** `reader-modules.json` is the contract for the code `/reader` and `/demo` share. The gate checks the tree against the manifest. A list outside the manifest is the only thing that can notice the manifest itself shrinking, so the list must not move into the manifest. Retiring a required module on purpose then means editing the gate, which a reviewer sees.
- **Full surface:** `scripts/gate-module-boundary.mjs`: the constant after line 41, the check after AC 1(b), and one line for AC 1(e) in the header list at lines 20-30. `scripts/gate-retirement.mjs:200` names AC 1(e) as an example of an anti-vacuity rule. The restored check has no parse and no such rule, so that line changes to AC 1(f) as in Finding 5.
- **Must preserve:** every other AC in the file, and the `READER_MANIFEST` override. The base version also failed when its plan-file parse found nothing. That guard is dropped on purpose, because a constant cannot parse to an empty list.
- **Do not touch:** AC 1(c), the old-paths check. It stays deleted (dismissed below).
- **Proof:** `sh docs/reviews/riverbed-30/repro/boundary-drops-a-module.sh` from the repo root. Today it prints `NOT CAUGHT` and exits 1. After the fix it prints `CAUGHT` and exits 0. With the argument `2679983` it shows the base result. Then `node scripts/gate-module-boundary.mjs` passes on the real tree.

### 3. Unused names are left in the scripts, one of them created by this branch — LOW
- **Location:** `scripts/gate-waitlist.mjs:5,8` and the sites in Full surface
- **Attribution:** `gate-waitlist.mjs` is introduced, by `034a614` ("riverbed#30 Drop two fixture cleanup options no caller needs"), which removed the only use of `MONGO`. The other sites are pre-existing and untouched, but the issue's second criterion covers them ("Unused options, exports, branches and counters in the remaining scripts are gone").
- **Real-world trigger:** none at run time. A reader of the script takes the name for something that matters. LOW, no behaviour changes.

**Evidence**
```js
import { mongoUrl, requireLane } from './lib/lane.mjs'
const MONGO = mongoUrl()
```
**Failure mode:** `pnpm lint` excludes `scripts/**/*.mjs`, so CI does not report these. A one-off `no-unused-vars` run found them.

**Recommended fix:** delete each one, as listed.

**Remediation brief**
- **Design intent:** dead code only. No assertion, request or write changes.
- **Full surface:**
  - `scripts/gate-waitlist.mjs:8`: delete `MONGO`. Line 5: import `requireLane` only.
  - `scripts/gate-post-limit.mjs:36`: drop `ObjectId` from the import.
  - `scripts/gate-demo-reading.mjs:29`: drop `readdirSync`.
  - `scripts/gate-demo-suite.mjs:29`: drop `existsSync`.
  - `scripts/gate-templates.mjs:22-28`: delete the `assert` helper.
  - `scripts/gate-dot.mjs:626`: drop the `const datedIns =` binding, keep the `await ...insertOne(...)`.
  - `scripts/seed-blog-posts.mjs:67`: delete `italic`.
  - `scripts/lib/lane.mjs:417,559,614`: drop `export` from `processCwd`, `assertMailpitBelongsToLane`, `proveServerPairsWithDatabase`. All three are used inside the file only.
  - `scripts/gen-brand-assets.mjs:19`: `{ frac, radius = 0 }`, because all eight callers pass `frac`.
  - `scripts/gate-emdash-oracle.mjs:113-114`: drop the `options` parameter of `grade` and its spread. No call passes a third argument.
- **Must preserve:** in `gate-dot.mjs` the insert itself, which is the positive control's fixture. In `gate-templates.mjs` the `failures` counter, which two `catch` blocks still raise. In `lane.mjs` every export `scripts/lib/lane.test.mjs` imports.
- **Do not touch:** exports that only a test uses (dismissed below).
- **Proof:** `node --check` on each file, `pnpm exec vitest run scripts/lib/lane.test.mjs`, `node scripts/gate-emdash-oracle.mjs`, and `git grep -nw MONGO scripts/gate-waitlist.mjs` finding nothing.

### 4. Two cleanups stop short of their last occurrences — LOW
- **Location:** `scripts/access-matrix.mjs:155,156,660` and `scripts/gate-swipe-feedback.mjs:1011-1014,1019,1034,1038,1128-1130`
- **Attribution:** pre-existing, untouched. The branch fixed the same pattern elsewhere in `c498996` ("Stop fixtures sending a subscription mode the collection no longer has") and `9bd1e06` ("Drop toast removals that sit next to a full page reload"), and these are what the same searches still find.
- **Real-world trigger:** none at run time. The next reader sees two answers to one question. LOW.

**Evidence**
```js
body: { feed: feed1.id, mode: 'river' }
```
```js
await clearToasts()
fail = false
await p10.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
```
**Failure mode:** the subscriptions collection has no `mode` field, so the value is dropped on write. In the toast case a full `page.goto` already gives an empty toast list on both sides of each removal.

**Recommended fix:** drop `mode` from the three bodies. Remove the three `clearToasts()` calls, the helper, and the `evaluate` inside `freshList`.

**Remediation brief**
- **Design intent:** a subscription has no reading mode of its own. The mode is `users.defaultMode`. Toasts live in the page, so a document navigation clears them.
- **Full surface:** the lines in Location. `git grep -nE "mode: '(triage|river)'" -- scripts` finds only the three `access-matrix.mjs` lines.
- **Must preserve:** in `access-matrix.mjs`, the `user: r1Id` spoof on line 156, which is the point of that request. In `gate-swipe-feedback.mjs`, every `goto` and `waitForSelector`, and the exact toast counts asserted after them (AC 10).
- **Do not touch:** `defaultMode: 'triage'` PATCH calls in other gates. They set the real field.
- **Proof:** the grep above finds nothing, and `git grep -n clearToasts -- scripts` finds nothing. Both files need a live lane to run: `node scripts/access-matrix.mjs` and `node scripts/gate-swipe-feedback.mjs`.

### 5. Comment hygiene (aggregated) — LOW
- `src/collections/CaptureTemplates.ts:35-47`: describes a migration that sets the flag and gets re-run against production → say that `true` marks a row flagged before riverbed#23 removed the backfill (`5e07389`), `false` means the user dismissed it, unset means never flagged, nothing sets `true` now, and there is no `defaultValue` so that unset and dismissed stay different.
- `src/app/_frontend/reader.tsx:1320-1322`: "True for a customized template that predates {{content}}" → "True on a customized template flagged before riverbed#23 removed the backfill. Nothing sets it now." The current text reads as if the app works it out.
- `src/app/_frontend/reader.tsx:6010-6013`: "Shown only for a template the migration could not update on the user's behalf" → "Shown only for a customized template that was flagged as predating {{content}}", keeping the rest of the sentence.
- `scripts/gate-retirement.mjs:200`: "the same rule AC 1(e)/1(f) use" → "the same rule AC 1(f) uses".
- `.github/workflows/ci.yml:168-183`: the second paragraph explains why the `--ac27-only` flag was dropped, and this branch deleted the flag → delete that paragraph, add AC 26(a) to the list on line 168, and keep one sentence: the step fails when `demo.tsx` or `reader.tsx` stops reaching a manifest module.
- `scripts/gate-keyboard.mjs:5` and `:100`: "in BOTH river and triage modes" and "a small triage feed" → the two feeds differ only in length, and both legs run in the default River mode. The gate never changes `defaultMode`.

## Needs Further Investigation
### A. Whether `scripts/migrate-layout-article.mjs` is a finished migration too
It is a one-time repair of `users.layout: 'article'`, the branch edits its header, and the header still tells people to run it. If production is already repaired, the issue's first criterion says to delete it. The repo does not record a production run, and this review did not read production. To settle it, run the script's own report, which writes nothing: `MONGODB_URL="$(cat ~/.config/riverbed/prod-mongo-url)" node scripts/migrate-layout-article.mjs --dry-run`. Zero candidates means it can go.

`scripts/stagger-next-due.ts` calls itself a "ONE-TIME RESET TOOL" and `scripts/backfill-favicons.ts` is a backfill. An earlier plan kept the first on purpose (`docs/plans/riverbed-poll-cycle-jitter/phase-4-prose-gates-and-green.md:54`). Nick decides whether either is finished.

### B. The changed browser gates still pass
Every hunk was read and traced, but none of these gates was run. One full `pnpm gate:reader` on this lane, plus the changed gates outside that suite, would confirm it.

## Reviewed and Dismissed
- AC 1(c) removed from `gate-module-boundary.mjs`, with `oldPaths` in the manifest: it asserted only that moved files are gone, which `tests-can-go-red` says to delete. AC 1(b) still covers the one old path inside `reader/`.
- `alwaysRun` removed from the timings file: its one entry, `gate-refresh-read.mjs`, is recorded at 29,292 ms, under the 30,000 ms budget, so `--fast` still selects it. Its stated reason was a finished extraction step. A slower recording would drop it from `--fast`, which prints what it leaves out and is not accepted as evidence. The full suite is unaffected.
- `MEMBER_FLOOR` can no longer be set from the environment: the floor stays 60, which was the default, and a constant cannot be disabled.
- `probe-auth.mjs` deleted: the issue names it. It needs an empty database, and `requireLane({ server: true })` signs in as an admin that an empty database does not have. `assignRoleOnCreate.test.ts` holds the first-user rule.
- Toast removals dropped from `gate-optimistic-save.mjs` and `gate-optimistic-mark.mjs`: each is followed by a full `page.goto` before any toast is read.
- `openReader()` dropped from `gate-feed-health.mjs`: the same call runs just before, with only a count between them. `new ObjectId(deadId)` equals the id the lookup returned.
- Early exit dropped from `gate-ribbon.mjs`: `precondition` throws, and each operand has its own `precondition` above.
- `feedFetchClaims.deleteMany({})` dropped from `gate-kick-outcome-latency.mjs`: the gate clears its own feed's claim before the kick, and adding a feed does not read claims.
- Retry dropped from `gate-post-limit.mjs`: both fixtures are on loopback, so there is no live publisher to retry.
- "Not implemented" branch dropped from the two account gates: every case has a `run` function.
- `sidebar-add-feed` selector dropped from `gate-reddit-add-notice.mjs`: no source renders it.
- `emptyCrossRunState()` without an argument: its module constant is the same `mongoUrl()` each caller passed.
- `?? []` dropped in `gate-module-boundary.mjs`: `measure-module-graph.mjs` always emits both keys, and a renamed key now throws, which is stricter.
- Exports that only a test imports (`laneRoot`, `portListenerPid`, `codeOf` and others): the test is a real user.
- The migrations' own assertions in `gate-folders.mjs` and `gate-read-model.mjs` (repointing, backfill, idempotency): they tested only the deleted scripts.

## Minor / nits
- `scripts/gate-kick-failure.mjs:157`: the new `fixtureHits > 0` assertion can fail only if an add stops fetching its feed. Three sibling gates carry the same check, so it is consistent.

## Test quality
Tests added: 0 unit tests, 1 gate assertion (`gate-kick-failure.mjs:157`, not a tautology, see Minor). Green against `$BASE`: not run, because the gate needs a live lane. Tautology shapes found: 0. Removal tests found: 0. Coverage lost: Findings 1 and 2.

## Before opening the PR
- **CI readiness:** typecheck, lint, the unit suite and the static gates pass. The browser gates need one live run (item B).
- **Commit hygiene:** the 25 commits are one removal each and read well. Commit this doc and `repro/`.
- **Likely reviewer asks:** the log of a live `pnpm gate:reader` run, and a line in the PR body for each check that was dropped on purpose (AC 1(c), `alwaysRun`).

## Verdict
**Not ready to open a PR yet.** The gate is Findings 1 and 2, because the issue requires that no remaining gate's check is weaker. Findings 3 to 5 are LOW and small. Finding 3 is also an acceptance criterion of the issue, so fix it in the same pass or narrow the criterion. Then run the changed gates on a live lane. There are no CRITICAL or HIGH findings, and no app behaviour changes.

## Remediation — 2026-12-28
| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `40f74e0` riverbed#30 pre-PR review 1 finding 1: no gate checked that an unread item stays out of Recently Read | `node scripts/gate-read-model.mjs` on a live lane: passes as committed. With the `readAt` clause removed from the route, only the new absence assertion fails. Passes again with the clause restored | 1 section label with its constraint, 2 header lines | proved by execution |
| 2 (MEDIUM) | `e72b699` riverbed#30 pre-PR review 1 finding 2: the module boundary gate did not notice a reader module leaving the shared folder | red to green: `sh docs/reviews/riverbed-30/repro/boundary-drops-a-module.sh` (NOT CAUGHT, exit 1, then CAUGHT, exit 0). Dropping each of the 12 required rows in turn also fails AC 1(e) | 1 header line, 1 existing line corrected | proved by execution |
| 3, 4, 5 (LOW) | not worked | | | deferred: outside this pass. The `gate-retirement.mjs:200` entry of Finding 5 is done, in `e72b699` |

After both fixes: unit suite (122 files, 1738 tests), typecheck, lint, `gate-module-boundary.mjs` and `gate-emdash-oracle.mjs` pass. No other browser gate was run, so item B under Needs Further Investigation stays open.

Both fixes follow the Approach decisions above. No new decision was made.
