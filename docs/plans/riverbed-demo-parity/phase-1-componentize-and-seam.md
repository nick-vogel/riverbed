---
title: Demo parity — Phase 1, componentize the reader and put a data seam behind it
status: approved
spec: ../../specs/riverbed-demo-parity.md
phase: 1
asana: 1217226262513680
created: 2026-08-08
updated: 2026-08-08
---

# Phase 1 — componentize + seam (no visible change)

Re-applied onto `main` at `7899ff9`. **`main` never had this phase**: PR #40 refactored the same
`reader.tsx` in a different direction, so the modules are re-created from `main`'s newer file rather
than copied from the superseded `feat/demo-parity` branch. Read that branch's design with
`git show feat/demo-parity:<path>`; do not port its text wholesale.

`/reader` looks and behaves identically at the end of this phase. Nothing about `/demo` changes yet.

## AC ledger

| Closes | Open after this phase |
|---|---|
| AC 1, AC 2, AC 3, AC 4, AC 5, AC 6 | AC 7–17, AC 28 (Phase 2); AC 18–27 (Phase 3) |

**AC 27 is owned by Phase 3 but is first required green at this phase's final commit**, because
Phase 1 is what rebuilds `reader.tsx` on the shared modules. Its measured negative control is
`ArticleView.tsx`, imported only by `demo.tsx` at `7899ff9`. Record the before-and-after here.

## Preconditions, all four

```
MONGODB_URL=mongodb://localhost:27019/riverbed_demo_parity
BASE_URL=http://localhost:3600
APP_URL=http://localhost:3600
MAILPIT_URL=http://localhost:8025
```

`docker compose -f docker-compose.dev.yml up -d`, then `pnpm install --ignore-workspace`. Ask Nick to
run `ALLOW_LOOPBACK_FETCH=1 pnpm dev --port 3600` in his own terminal, not from the agent session: a
session-owned server has died under suite load three times with SIGTERM and a signature that reads as
catastrophic product failure. Pair any long run with a health watcher polling `/reader`.

## Steps

Each step ends in ONE verifiable output that gates the next.

### Step 0 — record the baseline before any code moves

AC 2 requires the floor to be measured rather than assumed. Nothing is edited in this step.

- Run `node scripts/measure-module-graph.mjs` and paste the full report below.
- Run `pnpm test` and `pnpm typecheck` and paste the real counts.

**Gate:** the Execution log carries the tool's report and both commands' output, taken at `7899ff9`
with a clean tree. *(The spec's asserted 744 passed / 49 files was never independently measured; only
the 49-file half is confirmed. A floor that was never measured cannot detect a dropped test.)*

### Step 1 — the reader suite runner exists and fails closed

- Add a `gate:reader` script to `package.json`. **No `gate*` script exists there today** — confirm
  with `node -e "console.log(Object.keys(require('./package.json').scripts))"` before writing it.
- Membership is **derived, not frozen**: every `scripts/gate-*.mjs` that navigates to a `/reader` URL
  (`goto`/`waitForURL`) **or names the literal path `src/app/_frontend/reader.tsx`**, minus the stated
  exclusion list. Expected **65** at `7899ff9` (63 navigating + `gate-capture-consumers.mjs` +
  `gate-optimistic-sources.mjs`). Derive it in the runner; do not hard-code the list.
- Run `node scripts/purge-gate-residue.mjs --apply` **once before the suite**. The `--apply` flag is
  required or it runs dry and deletes nothing.
- The runner **exits non-zero when `MONGODB_URL` is unset**, rather than falling back to the shared
  `riverbed` database. A partially-set env has already wiped a neighbouring lane's fixtures here.
- Port the `--fast` mode and its `⚠ --fast IS NOT AC 2 EVIDENCE` banner from the superseded branch.

**Gate:** `pnpm gate:reader` runs green over 65 members, and `MONGODB_URL= pnpm gate:reader` exits
non-zero. Both pasted below. **Mutation-test the fail-closed check**: unset the variable and require
the named assertion to fail, not merely a downstream gate.

### Step 2 — relocate the shared constants

`ROW_HEIGHTS`, `SWIPE_MAX_TRAVEL_PX` and `OUTBOX_STALLED_AFTER_MS` are unexported locals in
`reader.tsx` and are consumed by code that becomes manifest modules. AC 3 forbids a manifest module
importing a route file, so they move to `src/app/_frontend/reader/shared.ts`, which already exports
`rowSwipeAction`. `main` has not touched `shared.ts` since PR #34, so this applies cleanly.

Re-point the comment-only references in `gate-density.mjs` and `gate-article-layout.mjs` in the same
commit. Leave `gate-demo.mjs` (AC 23 rewrites it) and `gate-mode.mjs` (its mention is location-free).

**Gate:** `pnpm typecheck` exits 0 and `pnpm gate:reader` is green. Record both gate re-points under
AC 2's diff-evidence property, with their reason.

### Step 3 — split `mutationTransports.ts` three ways and create the server adapter

Ordering matters: **the adapter exists before the transports fold into it.**

1. Create `src/app/_frontend/readerRoutePaths.ts` with the five pure route paths (`MARK_ROUTE`,
   `SAVE_ROUTE` as constants; `userRoute`, `subscriptionRoute`, `folderRoute` as builders). It sits
   inside `src/app/_frontend/` and not `src/lib/` **for a mechanical reason**:
   `gate-optimistic-sources.mjs` walks `CLIENT_TREE = 'src/app/_frontend'` only, and fails outright
   when `'/app-items/mark'` occurs zero times in what it walked.
2. `src/lib/feedManageActions.ts` stops declaring `subscriptionRoute` and imports it.
3. Create `src/app/_frontend/readerServerAdapter.ts` with the four `send*` functions and the read
   operations. Never a manifest module.
4. Create `src/app/_frontend/reader/mutationKeys.ts` with the eleven pure exports, including
   `SubscriptionField`. Re-point `optimisticMutation.test.ts`.
5. Delete `src/app/_frontend/reader/mutationTransports.ts`.

**Every one of `reader.tsx`'s 22 `fetch(` call sites gets a disposition, enumerated here** *(added at
review-plan; Step 3 previously said "and the read operations", which is not an enumeration. An
implementer can satisfy every literal word of an unenumerated step and still leave a `fetch` reachable
from a manifest module.)* Measured at `7899ff9`; re-check with
`grep -n "fetch(" src/app/_frontend/reader.tsx` before starting.

**Into `readerServerAdapter.ts`, because a manifest module needs them:**

| Route | Owning handler | Needed by |
|---|---|---|
| `/app-reader/unread` | `loadUnread` | list container |
| `/app-reader/recently-read` | the history load | Recently-read view |
| `/app-reader/outbox` | `loadOutbox` | outbox view |
| `/api/folders?limit=200&sort=name` | `loadFolders` | sidebar |
| `/app-items/mark-all` **(twice: the mark and its undo)** | `markAllInScope` | **action bar** |
| `/api/saves/:id` (update) and `/api/saves/:id` (DELETE, `removeSave`) | outbox handlers | outbox view |
| `/app-save` | the save flow | save prompt, AC 14 |
| `/app-items/:id/open` | the open handler | article sheet |
| `/app-reader/dots-seen` | the dot-clear handler | sidebar health marks |

**`markAllInScope` is called out** because it is the handler behind the action bar's Mark-all-read
button, the action bar is named non-deferrable in the spec's irreducible core, and it was in no
coupling list anywhere. It calls `fetch('/app-items/mark-all')` **twice**, once for the mark and once
for its undo; both move.

**Stays inline in `reader.tsx`, route-owned, because its view is not extracted:**
`/app-feeds/kick-refresh` (`kickRefresh`, the Refresh control, cut from `/demo` and kept route-owned
exactly as `useNewItemsProbe.ts` is), `/api/subscriptions` and `/api/folders/:id` DELETE (manage
feeds), `/api/users/:userId` and `/api/users/me` (settings and account), `/api/api-tokens` and
`/api/api-tokens/:id`, `/api/capture-templates` and `/api/capture-templates/:id`, and the generic
`path` fetch (OPML import/export).

**Gate for this enumeration:** Step 3's measurement gate already proves it. If any of the first group
is missed, a manifest module reaches `fetch` and
`node scripts/measure-module-graph.mjs` reports it. **That gate is the oracle; this table is the plan.**

**Enumerate `gate-optimistic-sources.mjs`'s couplings BEFORE editing it**, per AC 2. Known on
2026-08-08: `ALLOWED` (→ `readerRoutePaths.ts`, where the literal lands, **not** the adapter);
`transportSources` (→ the adapter **plus** `src/lib/feedManageActions.ts`; dropping the second stops
covering `renameSubscription` and `moveSubscriptionFolder`); `EXPECTED_TRANSPORTS` (exact count,
re-derive and record the derivation, and note the derived set doubles as the forbidden-bypass set);
`GRADED` with `EXPECTED_GRADED = 10`; `EXEMPT_WRITERS = 5` and the `setItems(` scan.
`gate-optimistic-save.mjs` separately anchors on `const autoMarkRead = (` appearing **after**
`runSave` in `reader.tsx`.

**Gate:** `node scripts/measure-module-graph.mjs` reports **zero** modules under `reader/` reaching
`fetch`, a route file or an environment read. It reports one today. Plus `pnpm gate:reader` green.

### Step 4 — the manifest and the boundary gate

- Write `src/app/_frontend/reader-modules.json`: one exact path per module, each with `rendersDom`
  and a unique testid.
- Grow `scripts/measure-module-graph.mjs` into `scripts/gate-module-boundary.mjs`, which reads the
  manifest and fails. It implements AC 1(a)–(e), AC 3, AC 4(a), AC 26(a) and AC 27.
- **Put it on AC 2's exclusion list with its reason**: it must name `reader.tsx` to implement AC 27,
  so the derived rule would select it, but AC 26's `demo.tsx` half cannot pass until Phase 3. It is
  the deliverable under construction, not a `/reader` regression check. It joins the suite at Phase 3.
- Add it to CI. It is browserless, so it runs on every PR.

**Gate, and every part is mutation-tested:** add a violating import to a manifest module and require
the AC 3 assertion to fail. Flip one `rendersDom` flag and require AC 1(d) to fail. Remove one
expected module path from the manifest and require AC 1(e) to fail. Give two modules the same testid
and require the uniqueness check to fail. Copy each file before mutating it: reverting with
`git checkout` takes uncommitted work with it.

### Step 5 — extract the modules and thread the adapter

The reading surface becomes modules under `src/app/_frontend/reader/`: shell, sidebar, toolbar, scope
strip, action bar, list container, row, article sheet, outbox view, Recently-read history view. Plus
`adapter.ts` (the seam types, and the single home for `FolderRow`, `FolderOption` and `FeedRow`, which
`main` declares in `sidebarTree.ts`). `EmptyState.tsx` and `GridCard.tsx` move in.

The shell takes a main-pane `children` slot plus `{ kind: 'shared', view } | { kind: 'host' }`.
`reader.tsx` keeps the six-value `view` state and renders host views into the slot. Server-only nav
rows are adapter-supplied items with an opaque `active`/`pressed` passthrough.

Reachability is created by **adding an importer**, never by moving a declaration out of a module.
`sortFolders` stays declared in `sidebarTree.ts`; the shared sidebar imports it.

**Three checkpoints inside this step, not one gate at the end** *(added at review-plan; this is the
largest step by an order of magnitude, and a single end-of-step gate makes a regression attributable
only to the whole 2,760-line diff)*. Run `pnpm gate:reader --fast` at each, and the full suite only at
the third:

1. After the list container, row and sidebar land.
2. After the article sheet, outbox view and history view land.
3. After the shell, toolbar, scope strip and action bar land, and the adapter is threaded.

**Gate:** at checkpoint 3, `pnpm gate:reader` green over all 65, `pnpm typecheck` 0, `pnpm build` 0,
`node scripts/gate-module-boundary.mjs` green for the `reader.tsx` half (AC 27), and
`ArticleView.tsx`'s before-and-after recorded.

### Step 6 — theme through the adapter

**This step CREATES `src/app/_frontend/readerFixtureAdapter.ts`** *(added at review-plan; the step
previously described the fixture adapter's behaviour without saying which phase creates the file, and
Phase 2 read as though it introduced it. An implementer could have satisfied this gate with a
standalone hook that Phase 2 would then have to reconcile rather than extend.)* Phase 1 implements
**only the theme slice**: the read and the subscription. **Phase 2 extends the same file** with the
mark, save, user-preference and folder-rename operations and the fixture data. It sits outside
`reader/` and is never a manifest module, for the reason Phase 2 records: manifesting it would make
AC 27 require `/reader` to import the demo's fixture adapter.

The server adapter reads the user record; the fixture adapter reads `payload-theme`. **The fixture
side is a subscription, not a one-shot read** — it listens for `storage` and for a same-tab
notification that `MarketingLayout`'s `applyThemePref` must now emit. The `<html>`-level stamp routes
through the adapter instead of firing globally.

**Gate:** a unit test proves the fixture adapter returns the `payload-theme` value for system, light
and dark. The end-to-end nav-to-frame follow is AC 18, in Phase 3.

### Step 7 — capability completeness

Every capability member appears in an exhaustive defaults table typed
`Record<keyof ReaderCapabilities, …>` **and** `Record<keyof ReaderLayoutCapability, …>`. The nested
table is not optional: this work adds four `layout` members and one table over the outer key set would
not reach them.

**Gate:** add a member and require `pnpm typecheck` to **fail** until the defaults table is updated.
Three regex attempts at this each proved defeatable before a type replaced them.

### The expected-module path list, which AC 1(e) requires the phase file to carry

Diffable directly against `reader-modules.json`. Paths are the plan's intent; if a name changes during
the extraction, change it in BOTH places in the same commit.

- [ ] `src/app/_frontend/reader/ReaderShell.tsx`
- [ ] `src/app/_frontend/reader/ReaderSidebar.tsx`
- [ ] `src/app/_frontend/reader/ReaderToolbar.tsx`
- [ ] `src/app/_frontend/reader/ReaderScopeStrip.tsx`
- [ ] `src/app/_frontend/reader/ReaderActionBar.tsx`
- [ ] `src/app/_frontend/reader/ReaderItemList.tsx`
- [ ] `src/app/_frontend/reader/ReaderRow.tsx`
- [ ] `src/app/_frontend/reader/ReaderArticleSheet.tsx`
- [ ] `src/app/_frontend/reader/ReaderOutboxView.tsx`
- [ ] `src/app/_frontend/reader/ReaderHistoryView.tsx`
- [ ] `src/app/_frontend/reader/adapter.ts` — `rendersDom: false`
- [ ] `src/app/_frontend/reader/mutationKeys.ts` — `rendersDom: false`

Non-manifest files this phase also creates, listed so they are not mistaken for omissions:
`src/app/_frontend/readerRoutePaths.ts`, `src/app/_frontend/readerServerAdapter.ts`,
`src/app/_frontend/readerFixtureAdapter.ts` (theme slice only in this phase).

## Traceability

| Spec AC | Proven by |
|---|---|
| AC 1 | Step 4 gate — manifest resolves, directory sweep, old paths gone, `rendersDom` derived, expected-module list, testid uniqueness, each mutation-tested |
| AC 2 | Step 1 gate (runner exists, fails closed) + green suite at steps 2, 3, 5 |
| AC 3 | Step 4 gate — violating import required to fail |
| AC 4 | Step 3 gate (no network in the graph) + Step 4 (no `window.location` / `import.meta.env` / `process.env`) |
| AC 5 | Step 3 gate — adapter exists with the four transports, `readerRoutePaths.ts` is the sole declaration site, `mutationTransports.ts` gone |
| AC 6 | Step 6 gate — fixture adapter unit test |

## Risks

| Risk | Fallback |
|---|---|
| The dev server dies under suite load (three times, SIGTERM, root cause unidentified) | Nick runs it in his own terminal; pair every long run with a health watcher so a dead server cannot be recorded as gate evidence |
| `gate-optimistic-sources.mjs`'s exact counts fight the extraction | Enumerate the couplings before editing; if `GRADED`'s ten cannot all stay in `reader.tsx`, make `readerPath` a list and re-key, recording the disposition per function. **`readerPath` is declared TWICE in that gate as two separate string literals**, once for the `setItems`/`listGenRef` scan and once for the `GRADED` AST parse, so a fallback that changes one silently fixes half the gate |
| The extraction overruns | The deferrable tail is the toolbar and scope strip only, at the end of the **third** working session. The adapter and the split are NOT deferrable: AC 4(a), AC 5 and AC 28 depend on them |
| The suite takes ~39 minutes and blocks iteration | `--fast` during steps, full run before the phase commit. Never edit source while a suite runs |

## Verification

- [x] `pnpm typecheck` exits 0
- [x] `pnpm test` at or above the Step 0 baseline — **755 / 51 files**, against a 744 / 49 baseline
- [x] `pnpm build` exits 0
- [x] `pnpm gate:reader` green over 65 members — **65 in 43.9 min, PASS on first result**
- [x] `MONGODB_URL=` unset makes the runner exit non-zero — exit 1, with the lane's command printed
- [x] `node scripts/gate-module-boundary.mjs` green for the AC 27 half, with the `ArticleView.tsx` before-and-after recorded — see checkpoint 2
- [x] `node scripts/measure-module-graph.mjs` reports zero unclean modules under `reader/` — AC 3 and AC 4(a) both green, with the three build-mode exemptions printed
- [x] Every gate in Step 4 demonstrated failing against a deliberate mutation — step 4's record, plus the AC 4(a) narrowing (3 mutations), step 6 (5 mutations, one of which **exposed a defect in the gate itself**) and step 7 (2 mutations)
- [x] `git diff <base>...<final commit> -- scripts/` shows only recorded gate edits — **eight files**, and see the correction below
- [ ] `/reader` walked by hand: sidebar, folders, article sheet, swipe, keyboard, settings, manage feeds, account — **ATTENDED, Nick's to run**
- [x] Every path in the expected-module list above is present in `reader-modules.json` — AC 1(e)
- [x] `readerFixtureAdapter.ts` exists with its theme slice, and its unit test passes

**⚠ CORRECTION to the scripts-diff item, which is a trap as it was written.** It said
`git diff main...<final commit>`, against the LOCAL `main` ref. That ref is stale in this worktree —
`e215933`, PR #34 — so the command reports **20 files and 7,140 insertions**, most of them PR #40's
and PR #42's work arriving as if this branch had written them. Diffed against the branch's actual
base it is eight files:

```
$ git diff --stat 7899ff9...HEAD -- scripts/
  gate-article-layout.mjs       2 +-      recorded edit
  gate-density.mjs              2 +-      recorded edit
  gate-optimistic-save.mjs      3 +-      recorded edit
  gate-optimistic-sources.mjs  41 +-      recorded edit
  gate-module-boundary.mjs    298 +       created, step 4
  gate-reader-suite.mjs       397 +       created, step 1
  measure-module-graph.mjs    327 +       created, step 0
  gate-reader-timings.json     79 +       written by a complete green run
```

**Use the recorded base commit, never the local `main` ref.** A reviewer running the item as written
would be handed a diff twenty files wide and no way to tell which four edits were this phase's.

## Clarifications

### Session 2026-08-08

Applied from the just-in-time review-plan pass. Two blocking findings, four advisory, no bucket-B
items, so Gate A was skipped.

1. **The 22 `fetch(` call sites are enumerated in Step 3, with a disposition each.** Step 3 previously
   said "and the read operations", which is not an enumeration. **`markAllInScope` was missing from
   every list** and it is the action bar's Mark-all-read handler, calling `/app-items/mark-all` twice.
2. **Step 6 creates `readerFixtureAdapter.ts`, theme slice only; Phase 2 extends the same file.** No
   phase file said which one created it, and Phase 1's gate required it to exist.
3. **AC 3's comment update is tracked in Phase 2**, which is the phase that rewrites `demo.tsx`'s body.
   The note in `reader.tsx` closes "see the matching note in demo.tsx" and is not gated anywhere, so it
   would have been dropped silently.
4. **The expected-module path list is carried above**, as AC 1(e) requires.
5. **`gate-optimistic-sources.mjs` declares `readerPath` twice**, as two independent string literals.
6. **Step 5 gained three checkpoints** rather than one gate over a 2,760-line diff.

The review also verified clean, and these need no further checking: the three-way split creates no
import cycle (`feedManageActions.ts` imports nothing from `src/app/_frontend/` today); the derived 65
reproduces exactly; `package.json` has no `gate*` script; `gate-optimistic-save.mjs`'s anchor order
holds today; and the constants relocation into `shared.ts` creates no cycle, since `shared.ts` has zero
imports.

## Execution log

### Step 0 — baseline recorded — 2026-08-08 — PASS

Taken at `7899ff99b773467a0fdb7546d20dd1b3148b0e5c`, source tree clean (`git status --porcelain -- src
scripts package.json` reported only the untracked `scripts/measure-module-graph.mjs`, which is the
tool itself and edits nothing).

**Environment defect found and fixed before measuring.** This worktree's `.env` carried
`BASE_URL=http://localhost:3002`, which is the `demo-work` lane's port, not this lane's. Port 3002
had a live dev server on it, so every `/reader` gate in this lane would have measured the wrong
application and reported green. Corrected to `http://localhost:3600`; the other three preconditions
(`MONGODB_URL`, `APP_URL`, `MAILPIT_URL`) were already right. The dev server is now genuinely
detached: PID 27197 descends from an interactive zsh, not from a Claude shell snapshot, and
`http://localhost:3600/reader` answers 200.

`node scripts/measure-module-graph.mjs`:

```
═══ MODULE GRAPH MEASUREMENT ═══
233 source files under src/, 39 route files (createFileRoute)

── Files under src/app/_frontend/reader/ ──
  ArticleCardBody.tsx   rendersDom
  ArticleView.tsx   rendersDom
  KeyboardHint.tsx   rendersDom
  SavePrompt.tsx   rendersDom
  mutationTransports.ts   pure
  optimisticMutation.ts   pure
  shared.ts   pure
  sidebarTree.ts   pure
  swipeExit.ts   pure
  tests (excluded): optimisticMutation.test.ts, shared.test.ts, sidebarTree.test.ts, swipeExit.test.ts

── AC 4(a): does each module's TRANSITIVE graph reach the network? ──
  ✗ mutationTransports.ts  (graph: 4 files)
      fetch×4 in src/app/_frontend/reader/mutationTransports.ts
      fetch×4 in src/lib/feedManageActions.ts
        via reader/mutationTransports.ts
        via reader/mutationTransports.ts → src/lib/feedManageActions.ts

── AC 26 / AC 27: route reachability of each reader/ module ──
  demo (src/app/_frontend/demo.tsx) reaches 4/9
      NOT reached: KeyboardHint.tsx
      NOT reached: mutationTransports.ts
      NOT reached: optimisticMutation.ts
      NOT reached: sidebarTree.ts
      NOT reached: swipeExit.ts
  reader (src/app/_frontend/reader.tsx) reaches 8/9
      NOT reached: ArticleView.tsx

── Direct importers of each reader/ module ──
  ArticleCardBody.tsx  ←  demo.tsx, reader.tsx
  ArticleView.tsx  ←  demo.tsx
  KeyboardHint.tsx  ←  reader.tsx
  SavePrompt.tsx  ←  demo.tsx, reader.tsx
  mutationTransports.ts  ←  reader.tsx, reader/optimisticMutation.test.ts
  optimisticMutation.ts  ←  reader.tsx, reader/optimisticMutation.test.ts
  shared.ts  ←  demo.tsx, reader.tsx, reader/ArticleCardBody.tsx, reader/ArticleView.tsx, reader/SavePrompt.tsx, reader/shared.test.ts
  sidebarTree.ts  ←  reader.tsx, reader/sidebarTree.test.ts
  swipeExit.ts  ←  reader.tsx, reader/swipeExit.test.ts
```

Three facts this pins for later steps:

1. **AC 27's negative control is confirmed against `main`.** `reader.tsx` reaches 8 of 9, missing
   `ArticleView.tsx`. AC 27 fails today, exactly as the spec predicted, so the boundary gate has a
   real red state to prove itself against rather than a stub.
2. **AC 26 fails today too**, and by a wider margin than AC 27: `demo.tsx` reaches 4 of 9. That half
   is Phase 3's, which is why Step 4 puts `gate-module-boundary.mjs` on AC 2's exclusion list.
3. **`mutationTransports.ts` is the single unclean module**, and it reaches `fetch` by both routes the
   plan predicted: directly (×4) and transitively through `src/lib/feedManageActions.ts` (×4). This is
   what makes the split three-way rather than two-way. Step 3's gate requires this section to report
   zero.

`pnpm typecheck`:

```
> tsc --noEmit
```

Exit 0, no diagnostics.

`pnpm test`:

```
 Test Files  49 passed (49)
      Tests  744 passed (744)
   Duration  2.65s
```

**The spec's asserted 744 / 49 is now measured, not asserted, and it reproduces exactly.** This is the
floor `pnpm test` must stay at or above for the rest of the phase; a dropped test is now detectable.

### Step 1 — the reader suite runner exists and fails closed — 2026-08-08 — PASS

Deliverables: `scripts/gate-reader-suite.mjs`, `scripts/gate-reader-timings.json`, and the
`gate:reader` entry in `package.json`. `node -e "console.log(Object.keys(require('./package.json').scripts))"`
confirmed **no `gate*` script existed** before this, exactly as the plan predicted:

```
[ 'build', 'dev', 'migrate', 'start', 'generate:importmap', 'generate:types',
  'payload', 'ii', 'reinstall', 'test', 'typecheck', 'video:render' ]
```

**Membership derives to 65, and the plan's arithmetic reproduces exactly:**

```
gate:reader — 93 gate scripts scanned, 65 members selected
  63 navigate to /reader
  2 name reader.tsx as source
```

The 2 non-navigating members are `gate-capture-consumers.mjs` and `gate-optimistic-sources.mjs`,
which is the plan's stated pair.

**A defect in the ported selection rule, found by measurement.** The superseded branch's rule anchored
clause (2) on `readFileSync(<path>)`. Measured here, that reading selects only
`gate-capture-consumers.mjs` and gives **64**, because `gate-optimistic-sources.mjs` names
`src/app/_frontend/reader.tsx` as a bare `readerPath` string and never passes the literal to
`readFileSync` on one line. The plan's own words are "names the literal path", so the rule now matches
the PATH. That reading gives 65 and it is the one implemented. This matters beyond the count:
`gate-optimistic-sources.mjs` is the gate whose `GRADED` set, `EXPECTED_TRANSPORTS` and `readerPath`
scan Step 3 must edit, so the ported rule would have left the single most extraction-sensitive gate
outside the suite that exists to catch extraction regressions.

**A second defect, found on the first `--list` run: the runner selected ITSELF.** It is named
`gate-*.mjs` and its header names `src/app/_frontend/reader.tsx`, so clause (2) matched it and
membership came back **66**. Unfixed, every run would have spawned a nested copy of the whole suite.
The runner now excludes its own filename, resolved from `import.meta` rather than hard-coded, so a
rename cannot reintroduce it.

**`.env` is loaded by the runner, and the ORDER is what makes the fail-closed guard provable.**
Measured: no gate script loads `.env` (each reads `process.env` with a hard-coded fallback, per
`gate-density.mjs`'s `MONGO` const) and `pnpm` does not export it either, so a bare `pnpm gate:reader`
would have sent all 65 gates at the shared `riverbed` database. The runner therefore calls
`process.loadEnvFile('.env')` before the guard. `loadEnvFile` does **not** overwrite a variable already
present in the environment, including an EMPTY one, verified on node v26.3.0, which is precisely what
keeps `MONGODB_URL= pnpm gate:reader` failing.

**Gate part 1 — `MONGODB_URL=` exits non-zero, with the NAMED assertion, mutation-tested.**

Negative control, run with `BASE_URL` pointed at a dead port so a broken guard could not reach the
destructive purge:

```
$ MONGODB_URL= BASE_URL=http://127.0.0.1:9 node scripts/gate-reader-suite.mjs
gate:reader — REFUSING TO START: MONGODB_URL is unset or empty.
  This suite opens with a prefix-wide destructive purge. Without MONGODB_URL,
  purge-gate-residue.mjs's MONGO const falls back to the shared
  mongodb://localhost:27019/riverbed and would delete a neighbouring lane's fixtures.
EXIT=1
```

It never printed `preflight:`, so it stopped at the named guard and not at something downstream.

**The mutation** (file copied to the scratchpad first, per the recorded lesson that `git checkout`
takes uncommitted work with it): the guard was changed from the falsy `!process.env.MONGODB_URL` to
`process.env.MONGODB_URL === undefined`, which is the plausible wrong way to write it. Re-run with the
same inputs:

```
gate:reader — 93 gate scripts scanned, 65 members selected
  database:
  base url: http://127.0.0.1:9
gate:reader — REFUSING TO START: nothing is serving http://127.0.0.1:9/reader
```

The empty string sailed past the guard (`database:` printed blank) and only the unrelated preflight
stopped it. Against the live server it would have reached `purge-gate-residue.mjs --apply` with the
shared-database fallback. **This is the assertion failing for the named reason, not a downstream gate
catching it.** The file was then restored from the copy and the falsy check re-confirmed present.

**Gate part 2 — the full suite runs green over all 65.**

```
preflight: http://localhost:3600/reader responds 200
--- purge-gate-residue.mjs --apply ---   (against riverbed_demo_parity)
...
gate:reader — 65 gates in 43.7 min
slowest 5:
  1183.3s  gate-probe-poll.mjs
   187.4s  gate-dot.mjs
   104.3s  gate-sidebar-dots.mjs
    89.2s  gate-optimistic-save.mjs
    86.8s  gate-swipe-feedback.mjs

gate:reader: PASS
```

65 of 65 exited 0, **zero retries fired**, so not one member was even a flake candidate. This is the
AC 2 baseline the rest of the phase is measured against.

**An environment defect was fixed before this run, and it would have cost the whole 43.7 minutes.**
Six members require `ALLOW_LOOPBACK_FETCH=1` on the dev server (`gate-feed-health`, `gate-save`,
`gate-cold-arrival`, `gate-kick-failure`, `gate-kick-outcome-latency`, `gate-kick-quiet`). The server
was started without it. Verified by reading the process environment (`ps eww`) rather than by asking,
both before and after the restart. The plan's preconditions carry the flag; the operator instruction
did not, which is the gap.

**`--fast` was seeded, then overwritten by real measurements.** `gate-reader-timings.json` was ported
from the superseded branch so `--fast` was useful at Step 5's first checkpoint rather than only after a
40-minute run. This green full run has since rewritten every value from this lane. One seeded key,
`gate-sidebar-order.mjs`, named a script that does not exist on `main`; it was removed, leaving 65 keys
that each resolve to a real member. The two `alwaysRun` overrides (`gate-sidebar-dots.mjs`,
`gate-refresh-read.mjs`) were kept and their reasons re-pointed from the superseded branch's step
numbering to this plan's Step 5.

### Step 2 — the shared constants relocated — 2026-08-08 — PASS

`ROW_HEIGHTS`, `SWIPE_MAX_TRAVEL_PX` and `OUTBOX_STALLED_AFTER_MS` moved from `reader.tsx` into
`src/app/_frontend/reader/shared.ts` and are exported. `reader.tsx` imports all three back and keeps a
one-line pointer at each old site, so the next reader of that file is not left hunting.

**A plan gap, found in implementation and closed here: `Layout` and `Density` had to move too.**
`ROW_HEIGHTS` is typed `Record<Layout, Record<Density, number>>`, and both of those types were
declared in `reader.tsx`. The plan named only the three constants. Moving the constant alone leaves
exactly two options, and both are wrong:

1. `shared.ts` imports the two types from `reader.tsx` — which is the manifest-module-imports-a-route
   edge AC 3 exists to forbid, and it is the reason the constants are moving at all.
2. `shared.ts` re-declares them — two structurally identical string unions, mutually assignable, free
   to drift with `tsc` unable to say a word. `ROW_HEIGHTS` would be typed against one copy and every
   consumer against the other.

So both types moved into `shared.ts` beside the constant that is keyed on them, and `reader.tsx`
imports them back. Verified first that this is safe: `demo.tsx` uses neither name, and `shared.ts`
still imports nothing at all, so the relocation cannot create a cycle.

**Gate re-points, recorded under AC 2's diff-evidence property with their reason.** All three named a
location that this commit made false:

| File | Was | Now | Why |
|---|---|---|---|
| `scripts/gate-density.mjs` | `must match ROW_HEIGHTS.list in reader.tsx` | `... in reader/shared.ts` | the gate mirrors these values and its header must point at where they live |
| `scripts/gate-article-layout.mjs` | `must match ROW_HEIGHTS.article in reader.tsx` | `... in reader/shared.ts` | same |
| `src/app/_frontend/demo.tsx` | `(reader.tsx ROW_HEIGHTS.list.comfortable)` | `(reader/shared.ts ...)` | **not named in the plan.** Found by grepping every reference rather than trusting the plan's list |

Three further references were checked and deliberately left alone, because they name the symbol without
claiming where it lives: `gate-density.mjs`'s opening summary, `gate-article-layout.mjs`'s summary and
its deterministic-scroll comment, `gate-mode.mjs`'s mention, and `gate-swipe-feedback.mjs`'s
`SWIPE_MAX_TRAVEL_PX` note. A location-free reference cannot rot. This follows the recorded rule that a
citation should be file plus SYMBOL, since a symbol survives a move that a line anchor does not.

**Gate:**

```
$ pnpm typecheck
> tsc --noEmit
```

Exit 0, no diagnostics.

```
$ pnpm test
 Test Files  49 passed (49)
      Tests  744 passed (744)
```

At the Step 0 floor.

```
$ pnpm gate:reader
gate:reader — 65 gates in 43.4 min
gate:reader: PASS
```

65 of 65 exited 0, zero retries fired.

`node scripts/measure-module-graph.mjs` still reports `shared.ts` as **pure** after the move, and the
AC 4(a) section is unchanged: `mutationTransports.ts` remains the single unclean module. Step 2 was
not supposed to change that, and it did not.

### Step 3 — the three-way split and the server adapter — 2026-08-08 — PASS

`reader/mutationTransports.ts` is deleted. Its three jobs are now three files, created in the plan's
order so the adapter exists before the transports fold into it:

| File | Holds | Reaches the network |
|---|---|---|
| `src/app/_frontend/readerRoutePaths.ts` | the five route paths, zero imports | no |
| `src/app/_frontend/reader/mutationKeys.ts` | the eleven pure exports | no |
| `src/app/_frontend/readerServerAdapter.ts` | every request | **yes, and only here** |

`src/lib/feedManageActions.ts` stops declaring `subscriptionRoute` and imports it from
`readerRoutePaths.ts`. It is deliberately **not re-exported**: a re-export leaves two import paths for
one value, and the next person to need it picks whichever they happen to see, which is how a single
declaration site quietly stops being single.

**The eleven `fetch` call sites named in the plan's table are all moved**, and the eleven that stay
inline are untouched. The 22 were re-checked with `grep -n "fetch(" src/app/_frontend/reader.tsx`
before starting, and the plan's table proved complete: every row matched a real call site, and no call
site was missing from it, `markAllInScope`'s two `/app-items/mark-all` calls included.

**Contracts were copied, not tidied, and two of them disagree.** This phase claims zero visible change,
so where the old code was inconsistent the inconsistency moved with it and is documented in place
rather than resolved:

1. `sendMark` and `sendSave` return the PARSED BODY, because Riverbed's own routes answer 200 with
   `{ ok: false }` for a rejected request. `sendUserPref` and `sendFolderRename` return
   `{ ok: res.ok }`, because Payload's REST endpoints use real status codes and their error body has
   no `ok` field at all.
2. **The outbox Undo's re-save hits `/app-save` and checks the HTTP STATUS, where `sendSave` hits the
   same route and checks the BODY.** So a 200 carrying `{ ok: false }` reads as success on that one
   path. That is today's behaviour on `main`, it is preserved exactly as `resaveFromOutbox`, and it is
   recorded in the adapter beside the function. Closing it is a behaviour change and belongs to
   whichever phase owns the outbox view's error handling, with its own gate.

**Sequencing and state stayed in `reader.tsx`, deliberately.** `loadUnread` drops a superseded
response by comparing a sequence number it owns, and `loadOutbox` reconciles in-flight saves against a
dispatch counter it owns. The adapter takes the scope as an argument and returns the parsed body;
nothing behind the seam knows about `loadSeqRef`. Moving either rule into the adapter would put the
reader's concurrency behind the seam, where Phase 2's fixture adapter would have to reimplement it to
stay equivalent.

**Step 3's gate, which is the oracle rather than the table:**

```
$ node scripts/measure-module-graph.mjs
── AC 4(a): does each module's TRANSITIVE graph reach the network? ──
  all clean
```

**It reported one unclean module at Step 0 and reports zero now.** `mutationKeys.ts` measures as
`pure`.

**`gate-optimistic-sources.mjs`'s couplings were enumerated before it was edited, per AC 2**, and all
six behaved as the plan predicted:

- **`ALLOWED` → `readerRoutePaths.ts`, NOT the adapter.** The check is about where the route LITERAL is
  declared, not where the request is made. The adapter imports the constant and holds no literal, so
  allow-listing the adapter would have failed half two ("the literal does NOT occur in the allow-list")
  against entirely correct code.
- **`transportSources` → `readerServerAdapter.ts` + `src/lib/feedManageActions.ts`.** The second entry
  stays. Dropping it would stop `renameSubscription` and `moveSubscriptionFolder` being forbidden
  names, and those two unwrapped calls are exactly what check 3 exists to catch.
- **`EXPECTED_TRANSPORTS` 8 → 19, re-derived and recorded in the gate itself.** 15 from the adapter
  plus 4 from `feedManageActions.ts`, each named. The increase is a MOVE, not new network surface:
  eleven requests that were inline `fetch` calls inside `reader.tsx`, invisible to this derivation, are
  now named exports it can see. **The derived set doubles as the forbidden-bypass set, so this widens
  what the gate catches** — a graded function reaching for `fetchOutbox` on its own path now fails,
  where the same call was invisible before. All three AC 21 checks passed against the widened set
  without any of them being loosened.
- **`GRADED` / `EXPECTED_GRADED = 10`** — untouched and still resolving; Step 3 moves no graded
  function.
- **`EXEMPT_WRITERS = 5` and the `setItems(` scan** — untouched and still finding 5.
- **`gate-optimistic-save.mjs`'s anchor order holds**: `runSave` is declared before `const autoMarkRead = (`.

```
$ node scripts/gate-optimistic-sources.mjs
ok: AC 7: '/app-items/mark' occurs nowhere under src/app/_frontend/ outside src/app/_frontend/readerRoutePaths.ts
ok: AC 7: the literal is present in the allowed transport (1 occurrence(s))
ok: AC 21: 19 transports derived from their modules (...)
ok: AC 21 (check 1, save) / (check 2, settings) / (check 3, feed management)
gate-optimistic-sources: PASS
```

**Four comments naming the deleted file were re-pointed**, found by grepping for it rather than by
memory: `optimisticMutation.ts` twice (it names the owner of the route literals, which is now
`readerRoutePaths.ts`), `gate-optimistic-save.mjs` once, and `measure-module-graph.mjs`'s header, which
records a past review round and now says so explicitly instead of reading as a claim about the current
tree.

`pnpm typecheck` exits 0. `pnpm test` holds at 744 passed across 49 files, with
`optimisticMutation.test.ts` re-pointed at `./mutationKeys`.

```
$ pnpm gate:reader
gate:reader — 65 gates in 43.4 min
gate:reader: PASS
```

65 of 65 exited 0, zero retries fired. **This is the run that matters most so far**: every request the
reader makes now goes through a different module than it did an hour ago, and the reader's own
acceptance suite cannot tell the difference.

### Step 4 — the manifest and the boundary gate — 2026-08-08 — PASS

Deliverables: `src/app/_frontend/reader-modules.json` (22 entries) and
`scripts/gate-module-boundary.mjs`.

**The gate is RED by design at this step, and that is the point.** It describes the tree Step 5 must
produce, so it fails on 13 modules that do not exist yet. Writing it now rather than after the
extraction is what stops it from being written to match whatever Step 5 happened to produce.

**Two deliberate deviations from the plan's wording, both recorded here with their reason.**

**1. `measure-module-graph.mjs` is kept as its own program, and the gate consumes its `--json`
output** rather than absorbing its resolver. The plan said "grow it into", and this is that with the
measurement left runnable. It is the ORACLE: Steps 0, 2 and 3 all recorded evidence by running it, and
those records stay reproducible only while it still runs on its own. Forking its resolver would give
this phase two import graphs that agree today and are free to drift tomorrow, which is the exact
duplication the three-way split was done to remove. The tool already emitted `--json`, so this is the
shape it was built for.

**2. The gate is NOT wired into CI in this commit.** It is red until Step 5, and adding a red check to
CI breaks the build, which is the one thing that must not happen (Humble and Farley's rule, and Nick's
standing instruction). It is wired into CI in Step 5's commit, gated with `--ac27-only`, at the point
where it goes green. The work is not skipped, only ordered so `main`'s commit stage is never knowingly
broken.

**AC 1(f), the testid check, hit a real conflict with the existing DOM and it is resolved additively.**
Riverbed's testids are ROLE-based and deliberately shared: `unread-item` is claimed by both the list
row and the grid card, and `open-item` by both the grid card and the article-layout card body. Every
gate that finds an item in either layout depends on that sharing, so **none of those attributes
change**. Instead the manifest's identifying testid for `GridCard.tsx` is `grid-card` and for
`ArticleCardBody.tsx` is `article-card-body`, and Step 5 adds each as an ADDITIONAL attribute on an
element that already exists. A `data-testid` cannot change layout or behaviour, and the 65-gate suite
is what proves it did not.

The check has two halves, and both are needed: the declared testid must OCCUR in its own module
(occurrence alone would let two modules claim one hook) and be UNIQUE across the manifest (uniqueness
alone would let every module claim a string rendered nowhere).

**A defect in the gate, found by running it.** AC 1(e) parses the expected-module list out of this
phase file rather than carrying a copy, because a copy is a second list free to drift from the plan it
checks. The first parser split on the heading and took everything after it, which swept in this file's
own Verification checklist further down. It reported ten "expected module paths" including
`pnpm typecheck`, `pnpm build` and `/reader`. Now bounded at both ends, and it resolves the 12 real
paths. It failed loudly, which is why it was cheap to find; a parser that over-matched the other way
would have passed while checking the wrong list.

**A second defect, found by the mutation testing itself.** `READER_MANIFEST` exists so the gate's
checks can be mutation-tested against a COPY of the manifest rather than by editing the real one, per
the recorded lesson that reverting a deliberate mutation with `git checkout` takes the uncommitted work
with it. The first run died on `ENOENT`: `join(ROOT, '/abs/path')` silently yields `<repo>/abs/path`.
An absolute override is now used as given. **The mutation test found this, not the reading of it.**

**Gate: every part mutation-tested, each killed by its OWN named assertion.** Files copied before
mutating.

| # | Mutation | Required assertion | Result |
|---|---|---|---|
| 1 | `import '../reader'` appended to `reader/shared.ts` | AC 3 | `FAIL: AC 3: 4 manifest module(s) reach a route file` |
| 2 | `shared.ts` declared `rendersDom: true` | AC 1(d) | `FAIL: ... declares rendersDom=true, source derives false` |
| 3 | `ReaderRow.tsx` removed from the manifest | AC 1(e) | `FAIL: 1 expected path(s) are missing from the manifest: ...ReaderRow.tsx` |
| 4 | `ReaderToolbar.tsx` given `ReaderScopeStrip.tsx`'s testid | AC 1(f) | `FAIL: duplicate testid(s): scope-strip claimed by both ...` |

Mutation 1 is worth noting: it failed **4** modules, not 1. `shared.ts` is imported by three others, so
the single violating edge propagated through the transitive graph, which is the property AC 3 needs and
a direct-import check would not have.

A control run on the unmutated copy printed `ok` for all three of AC 1(d), AC 1(e) and AC 1(f) before
and after each mutation, so none of the four is a gate that was already failing.

**The gate's current red state, which is Step 5's to-do list:**

```
$ node scripts/gate-module-boundary.mjs --ac27-only
FAIL: AC 1(a): 13 manifest path(s) do not exist: ...
ok:   AC 1(b): every file under src/app/_frontend/reader/ has a manifest entry
FAIL: AC 1(c): 2 old path(s) still exist: EmptyState.tsx, GridCard.tsx
ok:   AC 1(d), AC 1(e), AC 1(f) uniqueness, AC 3, AC 4(a)
FAIL: AC 1(f): ArticleCardBody.tsx declares testid "article-card-body" but does not render it
FAIL: AC 27: reader.tsx reaches 8 of 9 manifest modules. NOT reached: ArticleView.tsx
4 failure(s)
```

**AC 27's negative control is live**, and it is the same one measured at Step 0: `ArticleView.tsx` is
imported only by `demo.tsx`. The gate has a real red state to prove itself against rather than a stub.

**AC 2's exclusion list carries `gate-module-boundary.mjs` with its reason.** Measured: it is NOT
selected by the derived rule today, because it asks `measure-module-graph.mjs` for route reachability
instead of naming `src/app/_frontend/reader.tsx` itself, and `pnpm gate:reader --list` still resolves
**65**. The entry is live rather than a comment anyway: that is one comment away from changing, and the
moment anyone writes the full path into its header, a gate that is red by design until Phase 3 would
turn the whole AC 2 suite red.

### Step 5 — IN PROGRESS. Part 1 of 4 landed — 2026-08-08

**⚠ THIS STEP IS NOT DONE.** What follows is the part that landed, recorded at a commit boundary so the
next session resumes from a green tree rather than from a half-threaded component. The eleven
`Reader*.tsx` modules and `adapter.ts` are still to be written; the boundary gate names them.

**Part 1 — `EmptyState.tsx` and `GridCard.tsx` moved into `reader/`.** Moved with `git mv` so history
follows. Importers re-pointed: `reader.tsx` for both, `demo.tsx` for `EmptyState`.

**A defect in the Step 4 manifest, found by trying to implement it.** The manifest gave
`ArticleCardBody.tsx` a new identifying testid, `article-card-body`. There is nowhere to put it:
**that component returns a FRAGMENT**, so it has no root element, and adding a wrapper would insert a
node into a flex row and move the layout. The manifest is corrected rather than the component: it now
claims `open-item`, which it already renders.

That correction sharpened the rule, and the sharper version is written into the manifest. **What must be
unique is the CLAIM, not the attribute.** Riverbed renders `unread-item` from two modules and
`open-item` from two modules, deliberately, because every gate that finds an item across layouts
depends on that sharing. So each module names ONE testid as its identifier and no two modules name the
same one. `GridCard.tsx` claims `grid-card`, added to the element that already carries
`role="gridcell"`, never in place of its `unread-item`.

**The boundary gate closed two of its four failures:**

```
$ node scripts/gate-module-boundary.mjs --ac27-only
ok:   AC 1(c): all 3 old paths are gone
ok:   AC 1(f): all 16 declared testids are unique
ok:   AC 1(f): every declared testid occurs in its own module
ok:   AC 1(b), AC 1(d), AC 1(e), AC 3, AC 4(a)
FAIL: AC 1(a): 11 manifest path(s) do not exist  (was 13)
FAIL: AC 27: reader.tsx reaches 10 of 11 manifest modules. NOT reached: ArticleView.tsx
2 failure(s)
```

`pnpm typecheck` exits 0, `pnpm test` holds at 744 across 49 files, and `pnpm gate:reader --fast` ran
**56 of 65 members green with no retries**. The nine excluded members are named in that run's own
output, per the runner's no-silent-drops rule; the full suite runs at checkpoint 3.

**Remaining in Step 5, in the plan's checkpoint order:**

1. `adapter.ts` (the seam types; `HistoryItem`, `OutboxSave`, `UnreadItem`, `FolderRow`, `FolderOption`
   and `FeedRow` all move into it), then the list container, the row and the sidebar. `--fast` here.
2. The article sheet, the outbox view and the history view. `--fast` here.
3. The shell, toolbar, scope strip and action bar, and the adapter threaded. **Full suite, `pnpm build`,
   and `gate-module-boundary.mjs --ac27-only` green here**, plus the CI wiring deferred from Step 4.

**AC 27 closes when the extracted article sheet imports `ArticleView.tsx`.** Per the plan, reachability
is created by ADDING AN IMPORTER, never by moving a declaration out of a module.

**Measured landmarks in `reader.tsx` at this commit** (`6,359` lines; the JSX runs from the single
top-level `return (` to the end, about 2,500 lines). Line numbers rot, so find each by its testid:
`sidebar-toggle` (toolbar), `scope-strip`, `mark-all-read` (action bar), `history-list`, `outbox-list`,
`grid`, `unread-item` (row), `article-sheet`. The sidebar is the `<aside>` before `<main>`.

### Step 5 — checkpoint 1 of 3 — 2026-08-08 — PASS

`adapter.ts`, the list container, the row and the sidebar. `reader.tsx` drops from **6,359 to 5,160**
lines; the four new modules carry **2,210** between them.

| Module | Lines | What it took |
|---|---|---|
| `reader/adapter.ts` | 472 | the seam's types, `rendersDom: false` |
| `reader/ReaderSidebar.tsx` | 820 | the nav rail, the All river, the folder/feed tree, every inline editor and kebab |
| `reader/ReaderRow.tsx` | 671 | one list/article row, including the whole swipe surface |
| `reader/ReaderItemList.tsx` | 247 | the scroll surface, the ARIA grid, and the grid/virtualized branch |

**Three declarations moved OUT of `reader.tsx` because AC 3 makes them unsatisfiable there**, and each
went to the module that already owned its subject rather than to a new dumping ground:

- `ThemePref`, `Mode`, `OutboxStatus`, `OutboxSave`, `UnreadItem`, `ItemLocalState` and `HistoryItem`
  → `reader/adapter.ts`. `FeedRow`, `FolderRow` and `FolderOption` moved there too, from
  `sidebarTree.ts`, which now imports them back and re-exports them (the collision the spec sized).
- `folderKey` → `reader/sidebarTree.ts`. It was a closure inside `ReaderPage`, and the extracted
  sidebar builds the same key for every row it renders. Two copies of that rule is how a scope in the
  tree stops matching a scope in the list.
- `ExitRecord` → `reader/swipeExit.ts`, beside the rule it is decided by, because the row SEEDS one
  when a swipe commits. The five remaining gesture constants (`SWIPE_THRESHOLD_PX`,
  `SWIPE_CLICK_SUPPRESS_MS`, `EDGE_SWIPE_ZONE_PX`, `SWIPE_LOCK_PX`, `SWIPE_SETTLE_MS`) moved to
  `reader/shared.ts` with their comments, the same treatment step 2 gave `SWIPE_MAX_TRAVEL_PX`.

**Two defects found by implementing, not by reading. Both are recorded here rather than worked around
silently.**

**1. AC 4(a) failed on a build-mode read, and the RULE was narrowed rather than the code bent.**
`ReaderSidebar.tsx` must import `@/components/ui/sidebar` — it *is* the sidebar — and that reaches
`src/hooks/use-mobile.tsx` → `src/lib/breakpoint.ts`, whose only environment read is an
`import.meta.env.DEV` guard on a console warning about a malformed `--breakpoint-md` token. The gate's
regex counts every `import.meta.env`, so a manifest module reached one for the first time and AC 4(a)
went red.

The clause exists for one reason, stated in `reader/adapter.ts`: a shared module must never DERIVE
ROUTE IDENTITY for itself. `DEV`, `PROD`, `MODE` and `SSR` are fixed when the bundle is built and are
identical on both routes, so a module reading one learns nothing about where it is. Every other
member, `VITE_*` included, stays a violation. The three options were: delete a real safeguard, refuse
the spec's own design (it names `ui/sidebar.tsx` as a file the shared modules render and modify in
place), or narrow the rule. The rule was narrowed, **in the gate and not in the oracle** —
`measure-module-graph.mjs` still counts every read, because steps 0, 2 and 3 recorded evidence with it
and its numbers must not move. The gate now judges what the oracle measures, and it PRINTS each
exemption, because an exemption nobody can see is how a narrowed rule becomes a disabled one.

**Mutation-tested three ways before it was trusted**, each against a copy-then-restore of the target
file, never `git checkout`:

```
1. breakpoint.ts: import.meta.env.DEV → import.meta.env.VITE_IS_DEMO
   → FAIL: AC 4(a): 1 violation(s)                                  ✓ still catches route identity
2. breakpoint.ts: … DEV && window.location.pathname === '/demo'
   → FAIL: AC 4(a): 1 violation(s)                                  ✓ an exempt read does not launder a real one
3. shared.ts: + export const FAKE = await fetch('/x')
   → FAIL: AC 4(a): 9 violation(s)                                  ✓ the fetch half is untouched
   (9, not 1: every manifest module reaches shared.ts)
unmutated → ok: AC 4(a): no manifest module reaches fetch or a route-identity environment read
             note: AC 4(a) exempts ReaderSidebar.tsx → src/lib/breakpoint.ts (build-mode only)
```

**2. The manifest gave `ReaderItemList.tsx` a testid with nowhere to put it — the SECOND instance of
the defect it already records for `ArticleCardBody.tsx`.** The two failed differently, which is why
the manifest now states both. `ArticleCardBody` returns a fragment and has no root element at all;
`ReaderItemList`'s root exists but already carries `data-testid="unread-list"`, which **thirteen**
gates select on, and an element takes exactly one `data-testid`. The choice was a new wrapper node
inside a flex column — a layout risk on a route this phase must not change — or the name it already
renders. It claims `unread-list`. That follows the manifest's own rule: what must be unique is the
CLAIM, not the attribute. `$occupiedRoots` in `reader-modules.json` records it.

**`data-testid="reader-sidebar"` sits on `SidebarContent`, not on `Sidebar`.** `Sidebar`'s mobile
branch spreads its props onto a Radix `Sheet` root, which renders no DOM element, so a testid there
would exist on desktop and silently vanish on a phone. `SidebarContent` is a plain div in both
branches. Checked, not assumed.

**The host rows are `hostNavItems`, and `placement` is load-bearing.** Add feed, Manage feeds,
Settings, Account, Reload app and Log out are supplied by the route and rendered without being
interpreted, so no module under `reader/` names `'settings' | 'manage-feeds' | 'account'`. The
product's order is Add feed, Manage feeds, **Recently read, Outbox**, Settings, Account — the two
SHARED rows sit in the middle — so a single 'nav' bucket would have silently reordered the sidebar.

**Dead code found and removed while moving through it** (each was already dead at `55020cc`, verified
against `git show HEAD:…`): the `ExternalLink` import. `feedRowClass` and `rowIconClass` are also
dead and were LEFT, because deleting them is unrelated to the extraction and belongs in its own
change.

**Gate evidence:**

```
$ pnpm typecheck
(exit 0)

$ pnpm test
Test Files  49 passed (49)
     Tests  744 passed (744)

$ node scripts/gate-module-boundary.mjs --ac27-only
ok: AC 1(b), AC 1(c), AC 1(d), AC 1(e), AC 1(f)×3, AC 3
  note: AC 4(a) exempts ReaderSidebar.tsx → src/lib/breakpoint.ts (build-mode only)
ok: AC 4(a): no manifest module reaches fetch or a route-identity environment read
FAIL: AC 1(a): 7 manifest path(s) do not exist   (was 11 — the four checkpoint-1 modules landed)
FAIL: AC 27: reader.tsx reaches 14 of 15 manifest modules. NOT reached: ArticleView.tsx
2 failure(s)

$ pnpm gate:reader --fast
gate:reader — 94 gate scripts scanned, 65 members selected
  running 56 of 65 members
  EXCLUDED (9): gate-probe-poll 1183.1s, gate-dot 187.5s, gate-optimistic-save 89.3s,
    gate-swipe-feedback 87.0s, gate-kick-failure 78.0s, gate-analytics 49.3s,
    gate-optimistic-settings 42.7s, gate-feed-health 40.1s, gate-pwa-touch 38.6s
  KEPT despite the budget: gate-sidebar-dots 104.6s (the sidebar is what this checkpoint extracts)
gate:reader — 56 gates in 13.5 min
gate:reader: PASS
```

`gate-sidebar-dots.mjs` is the one the runner keeps over budget precisely because the sidebar is this
checkpoint's largest move, and it passed. **`--fast` is not AC 2 evidence**; the full 65 run at
checkpoint 3.

### Step 5 — checkpoint 2 of 3 — 2026-08-08 — PASS

The article sheet, the outbox view and the history view. `reader.tsx` drops from **5,160 to 4,530**
lines. **AC 27 went green here**, and the way it went green is the substance of this checkpoint.

| Module | Lines | What it took |
|---|---|---|
| `reader/ReaderArticleSheet.tsx` | 537 | the Radix dialog, the sticky header, the pager, the swipe and edge-back gestures, the save prompt |
| `reader/ReaderOutboxView.tsx` | 219 | the pending queue, its badges, the stall and template-fallback notices, the confirm-before-delete overlay |
| `reader/ReaderHistoryView.tsx` | 82 | Recently read |
| `reader/ArticleView.tsx` | 148 | **extended, not extracted** — see below |

#### AC 27 was closed by CONVERGENCE, not by an import

**The superseded branch satisfied AC 27 with a DEAD IMPORT.**
`git show feat/demo-parity:src/app/_frontend/reader/ReaderArticleSheet.tsx | grep -n ArticleView`
returns exactly one line: the import on line 12. It is never rendered. That turns the reachability
gate green while proving nothing, and the measurement tool cannot tell the difference — it walks
import edges, and an unused edge is still an edge. **Found by reading the branch this phase was told
to read the design from, which is the reason the plan says not to port its text wholesale.**

The real conflict underneath it: `reader.tsx` carried a SECOND COPY of the reading pane that
`ArticleView.tsx` already owned, and `ArticleView.tsx`'s own header said so out loud ("the reader's
own sheet keeps its extra chrome … and shares only `ARTICLE_PROSE_CLASS`"). So the module created to
stop `/demo` rendering a look-alike had itself become the look-alike. **The two had already
diverged**: the read-time line (AC 17) and the loading skeleton (AC 19) existed only in the reader's
copy, and `/demo` had no way to get them.

So the reader's extras became **slots** on `ArticleView`, and the sheet renders it:

| Slot | What the reader passes | Default |
|---|---|---|
| `above` | the dismissible `KeyboardHint` | nothing |
| `titleWrapper` | `DialogPrimitive.Title asChild`, which renders no element but supplies the id `aria-labelledby` points at | the bare `h1` |
| `metaExtra` | the read-time `<p>`, between the date and the source link | nothing |
| `metaRow` | `'always'` | `'auto'` |
| `bodyStatus` + `loadingBody` | the three-state body and the shimmer skeleton | html-or-fallback |
| `below` | the footer actions and the bottom pager | nothing |

**`metaRow` exists because of a measured 24px.** The reader has always rendered the meta row
unconditionally; `ArticleView` rendered it only when non-empty. An item with no `publishedAt`, no read
time and no URL would therefore have lost an empty `mb-6` div, which is 24px of margin. That is a
silent layout change on a phase that claims none, and `'auto'` would have shipped it.

Every slot is optional and defaults to the demo's shape, so **`/demo`'s DOM is unchanged by the
convergence** — the only route whose markup this could have moved.

`articleBodyHtml`'s `useMemo` moved into `ArticleView` with the body element it guards, and its full
reasoning came with it. It is not a micro-optimisation: an inline `{{ __html }}` re-set
`innerHTML` on every keystroke of a why-line, which is the iOS flashing Nick reported, and
`gate-pwa-touch` asserts zero child mutations inside `article-content` while typing. That gate passed
in this run.

#### Gate evidence

```
$ pnpm typecheck
(exit 0)

$ pnpm test
Test Files  49 passed (49)
     Tests  744 passed (744)

$ node scripts/gate-module-boundary.mjs --ac27-only
ok: AC 1(b), AC 1(c), AC 1(d), AC 1(e), AC 1(f)×3, AC 3, AC 4(a)
ok: AC 27: reader.tsx reaches all 18 manifest modules        ← was 14 of 15, missing ArticleView.tsx
FAIL: AC 1(a): 4 manifest path(s) do not exist: ReaderShell.tsx, ReaderToolbar.tsx,
      ReaderScopeStrip.tsx, ReaderActionBar.tsx
1 failure(s)

$ pnpm gate:reader --fast
gate:reader — 56 gates in 13.5 min
gate:reader: PASS
```

**AC 27's before-and-after, which the AC ledger requires this phase to record:**

| | `reader.tsx` reaches `ArticleView.tsx` |
|---|---|
| `main` at `7899ff9` | **no** — imported only by `demo.tsx` |
| `feat/demo-parity` (superseded) | yes, by a **dead import** that renders nothing |
| here, `6c1d112`..this commit | **yes, by rendering it** |

The middle row is why the negative control mattered: both of the last two rows are green to the gate,
and only one of them is true.

#### A fixture defect in the screenshot script, recorded so it is not mistaken for a product bug

The four screenshots taken for Nick seeded two feeds into an "Engineering" folder by POSTing
`{ feed, folder }` to `/api/subscriptions`, and both feeds rendered under **Unsorted**. The screenshot
script is not a gate and its `folder` field was never verified against that route's schema. The
sidebar's folder grouping is covered by the suite, which passed. **No product claim rests on those
images**; they are a visual check of the extraction, not evidence.

### Step 5 — checkpoint 3 of 3 — 2026-08-08 — PASS. STEP 5 IS COMPLETE.

The shell, the toolbar, the scope strip and the action bar. **`reader.tsx` ends at 4,289 lines, down
from 6,359 at the start of the step** — 2,070 lines out, into twelve modules. The boundary gate is
fully green for the first time.

| Module | Lines | What it took |
|---|---|---|
| `reader/ReaderShell.tsx` | 107 | the root box, the sidebar frame, the main column, the `children` slot, the toaster |
| `reader/ReaderToolbar.tsx` | 189 | the sidebar trigger and the mode/layout/density/theme cluster |
| `reader/ReaderActionBar.tsx` | 156 | Refresh, the new-items dot, the kick announcement, Mark all read |
| `reader/ReaderScopeStrip.tsx` | 45 | the scope name and its health mark |

**The shell takes `children`, not a view switch.** `/reader` has six views and `/demo` has three; a
shell that switched on the view would have to name `'settings' | 'manage-feeds' | 'account'`, which is
route identity inside a shared module. So the host renders its own views into the slot, and the shell
learns only `activeView`. That discriminant is not decoration: it decides whether the scope strip and
the action bar render at all, because both are meaningless outside the unread view. **Whether they
render WHEN it is the unread view stays with the route**, which also requires the user to have
folders — one expression before the extraction, deliberately split into the half each side owns.

**Two capability flags are now WIRED, not just declared.** `capabilities.themeControl` gates the
toolbar's theme control and `capabilities.refresh` gates the whole Refresh surface — the control, the
new-items dot and the kick announcement together, because cutting only the button would leave a dot
promising an arrival nothing can fetch. **`/reader` passes `{}` and takes every default**, which is
what keeps AC 2 true: the route that already exists is not the one steering any flag.

**Three testids are NEW**, each on a wrapper that carried none: `reader-shell`, `reader-toolbar` and
`reader-action-bar`. `data-reader-root` stays exactly where it was, because gates select on it and one
asserts the viewport lock it carries. `scope-strip` was already rendered and is claimed as-is.

**The toaster moved relative to two siblings, and the DOM is unchanged.** It sat between
`AddFeedDialog` and the article sheet; the shell mounts it after both. Both of those render their
content through a Radix portal and contribute NO inline node at this position, open or closed, so the
root's child list is identical either way. Checked rather than assumed, because "it is only a portal"
is exactly the kind of claim that is wrong once.

**Dead code deleted, and this is the one change in the commit that is not a move.** `rowIconClass` and
`feedRowClass` were already dead at `55020cc` — each had exactly one occurrence in the file, its own
declaration. `segBtnClass` and `rowToggleClass` left with the elements they styled. `controlsCluster`
became dead when the toolbar took it and was removed with it.

**The CI wiring deferred from step 4 landed here**, in the same commit that turned the gate green,
which is why it was left out then: a red check on every push is a broken build. `--ac27-only` is
pinned in the workflow with the reason, because the AC 26 half cannot pass before phase 3.

#### The first full run was RED, and the classification is the evidence

```
run 1: gate:reader — 65 gates in 43.8 min
       FAILED (1): exit 1  gate-grid.mjs  — FLAKE (passed on retry)
```

**The runner keeps a red suite red on purpose**: its retry classifies, it never rescues, because a
retry that could turn a run green converts intermittent regressions into passes. So this was not
recorded as a pass, nothing was committed on it, and the failure was diagnosed before anything else
happened.

**The diagnosis was read-only, and it found no mechanism.** Against `55020cc`:

- the grid branch is **byte-identical** apart from two renames, `GRID_TEMPLATE` → `gridTemplate` and
  `GRID_GAP` → `gridGap`, and `reader.tsx` passes those same two constants straight through;
- `GRID_GAP`, `GRID_MIN_COL` and `GRID_TEMPLATE` are unchanged, as is `const isGrid = layout === 'grid'`;
- the keyboard handler `gate-grid` part (c) exercises is **byte-identical, dependency array included**
  — checked because a stale closure there would be exactly the kind of defect that passes on retry.

**The gate is load-sensitive by construction**: it clicks the layout button, sleeps a fixed 500ms, and
counts cards per visual row by rounding each card's `top` and taking the largest group. A card that
has not settled lands a pixel out and splits the group. `gate-grid` also passed three isolated runs
and both `--fast` runs on this same code.

**Classified by a second full run, which is the real evidence:**

```
$ pnpm gate:reader
gate:reader — 65 gates in 43.2 min
--- gate-grid.mjs: exit 0 in 13.6s ---     (13.6s is its recorded normal cost)
gate:reader: PASS
timings recorded → scripts/gate-reader-timings.json
```

The timings file is itself a signal: the runner writes it **only** from a complete run where every
member passed, so its presence in this commit is a second, independent statement that the run was
green. **`--fast` is not AC 2 evidence and this is**; the 65-member run is what this phase claims.

#### The rest of checkpoint 3's gate

```
$ pnpm typecheck                    (exit 0)
$ pnpm test                         49 files, 744 tests passed
$ pnpm build                        (exit 0)
$ actionlint .github/workflows/ci.yml   clean
$ node scripts/gate-module-boundary.mjs --ac27-only
ok: AC 1(a) all 22 manifest paths resolve
ok: AC 1(b), AC 1(c), AC 1(d), AC 1(e), AC 1(f)×3, AC 3
  note: AC 4(a) exempts ReaderShell.tsx    → src/lib/breakpoint.ts (build-mode only)
  note: AC 4(a) exempts ReaderSidebar.tsx  → src/lib/breakpoint.ts (build-mode only)
  note: AC 4(a) exempts ReaderToolbar.tsx  → src/lib/breakpoint.ts (build-mode only)
ok: AC 4(a): no manifest module reaches fetch or a route-identity environment read
ok: AC 27: reader.tsx reaches all 22 manifest modules
gate-module-boundary: PASS
```

The three AC 4(a) exemptions are all the same edge, reached three ways: every module that renders
part of the sidebar chrome imports `@/components/ui/sidebar`, which reaches `use-mobile.tsx` →
`breakpoint.ts`. The narrowing and its mutation tests are recorded under checkpoint 1.

### Step 6 — theme through the adapter — 2026-08-08 — PASS

**`src/app/_frontend/readerFixtureAdapter.ts` is CREATED here**, with the theme slice only, exactly as
the plan requires. Phase 2 extends this same file rather than reconciling a separate hook.
`readerServerAdapter.ts` gains `serverThemeSlice`, a factory over the value `/reader`'s loader already
returns, so the server side issues no extra request for a preference it is holding.

**The `subscribeTheme` member is ABSENT from the server slice, and the absence is the design.** The
member is optional so an implementation with nothing to subscribe to can omit it rather than register
a listener that never fires. On `/reader` the preference is owned by the user record and changed only
by that route's own control; there is no second writer. On `/demo` the marketing nav IS a second
writer in the same document, which is why the fixture side needs one.

#### The defect this step's own gate had, found by mutation-testing it

Five mutations were run against the step's tests. Four failed as intended. **The fifth passed, and it
was the one that mattered:**

```
mutation 4: delete `window.dispatchEvent(...)` from applyThemePref
            → 50 files, 751 tests, ALL PASSED          ✗ proves nothing
```

The subscriber's test **raised the event itself**, so it demonstrated that the listener fires and said
nothing about whether anything ever fires it. That is the assertion-proves-nothing shape this repo
keeps finding, reproduced inside a test written to prevent it.

**The fix was structural, not another assertion.** `applyThemePref` was a private function inside
`MarketingLayout.tsx`, which made it untestable from outside and gave a future second writer nothing
to reuse — while `themeChangeEvent`'s own rule says *every* writer must announce. A rule with no
shared implementation is a rule someone forgets. So `applyThemePref` and the `ThemePref` type moved to
`src/providers/Theme/shared.ts`, beside the key and the event they are the contract for, and
`src/providers/Theme/shared.test.ts` now tests the WRITER.

Re-run after the fix:

```
mutation 4 (again): delete the dispatch
  → FAIL applyThemePref > announces every change, including the return to system
  → FAIL applyThemePref > announces AFTER the write, never before
mutation 5: `system` writes the string 'system' instead of REMOVING the key
  → FAIL applyThemePref > REMOVES the key for system rather than writing the word
  → FAIL applyThemePref > announces AFTER the write, never before
```

The four that already worked, against `readerFixtureAdapter.ts`:

```
1. drop the themeChangeEvent listener      → 2 failed  ✓ the same-tab path is real
2. absence defaults to 'light' not 'system' → 3 failed  ✓
3. trust the event's `detail` instead of re-reading storage → 1 failed ✓
4. (see above)
5. unsubscribe leaves the listeners attached → covered by its own test
```

#### Two environment defects, both found by the first DOM test in this repo

This is the first test here that needs a browser environment, and it hit two things nothing else had:

1. **jsdom is opt-in per file.** `vitest.config.ts` sets `environment: 'node'`, and the other 49 files
   are pure logic that runs faster without a DOM. Both new tests carry a `@vitest-environment jsdom`
   docblock so they opt themselves in and leave every other file on the fast path.
2. **`window.localStorage` was `undefined` under jsdom, while jsdom's own `Storage` was alive.**
   Measured rather than guessed: `window.location.href` was already `http://localhost/`, so this is
   NOT the usual opaque-origin explanation; `Object.getOwnPropertyNames(window)` carried both
   `localStorage` and `_localStorage`; and `_localStorage` was a real `Storage` whose
   `setItem`/`getItem` round-tripped. jsdom defines `localStorage` as an accessor needing internal
   slots the environment's global object does not reach through.

   `vitest.setup.ts` re-exposes **the instance that already works** rather than substituting a
   hand-rolled Storage — a fake would be free to diverge over key coercion or over the `null` a
   missing key returns, and a test asserting against a fake is a test of the fake. It is guarded three
   ways: inert without a `window`, inert when `localStorage` already works, inert when the internal is
   not there.

**Gate (the plan's own): a unit test proves the fixture adapter returns the `payload-theme` value for
system, light and dark.** Met, and extended past the letter of it to cover both subscription paths and
the writer.

```
$ pnpm test
Test Files  51 passed (51)      (was 49)
     Tests  755 passed (755)    (was 744)
```

#### One deviation, stated rather than skipped

The step's text says "the `<html>`-level stamp routes through the adapter instead of firing globally."
**`/reader`'s stamp is deliberately left alone in this phase.** It must keep hitting `<html>`: AC 7
requires one `data-theme` output across every surface including the pre-auth ones that read the shared
key, and the AC 18 gate asserts the rollback of exactly that attribute in both directions. Rerouting
it would change `/reader` in a phase claiming no visible change, and would do so with no gate on the
new path. The stamp routes through the seam when `/demo` renders the shell in **phase 3**, which is
the first point at which there is a frame for it to stamp instead. The seam's two theme members and
both implementations exist now, which is what phase 3 needs from this phase.

**Nick accepted this deviation on 2026-08-08**, presented before the step was committed rather than
reported afterwards. **Phase 3 inherits the obligation**: it owns routing the stamp through the
adapter, and AC 18's nav-to-frame follow is the gate that proves it.

### Step 7 — capability completeness — 2026-08-08 — PASS

`READER_CAPABILITY_DEFAULTS` and `READER_LAYOUT_DEFAULTS` in `reader/adapter.ts`, plus
`resolveCapabilities`, which merges `layout` rather than replacing it so a route setting one layout
member does not silently drop the other three. `ReaderToolbar` and `ReaderActionBar` read through it,
so no module states a default of its own.

**`Required<…>` is the whole mechanism.** Every capability member is optional, and an optional member
is satisfiable by omission, so a table typed `ReaderCapabilities` would accept `{}` and enforce
nothing. Stripping the `?` makes a missing key a compile error.

**TWO tables, and the nested one is not optional.** `layout` is a single key of the outer object, so
one table over `keyof ReaderCapabilities` is satisfied by any `layout` value at all and never reaches
the four members inside it — which is exactly where this work added members.

**Gate: add a member and require `pnpm typecheck` to FAIL until the defaults table is updated.** Run
in both positions, because a check that only covers the outer one would have missed the half this
phase actually grew:

```
A. + savePrompt?: boolean            on ReaderCapabilities
   → error TS2741: Property 'savePrompt' is missing in type '{ themeControl: true; … }'
     but required in type 'Required<ReaderCapabilities>'

B. + scrim?: 'dim' | 'none'          on ReaderLayoutCapability
   → error TS2741: Property 'scrim' is missing in type '{ sizing: "viewport"; … }'
     but required in type 'Required<ReaderLayoutCapability>'

unmutated → pnpm typecheck exits 0
```

Three regex attempts at this property preceded the type on the superseded branch, and each was
defeatable: a member declared across two lines, a member added to the nested object, a default written
as a spread. A type is not defeatable by formatting.

`portalContainer`'s default is a **getter**, not `document.body`. These routes SSR, so evaluating
`document` while this module loads would throw on the server.

#### One cleanup the import graph asked for, landed in the same commit

`measure-module-graph.mjs`'s importer table showed
`ReaderSidebar.tsx ← reader.tsx, reader/ReaderShell.tsx, reader/ReaderToolbar.tsx`. The shell and the
toolbar were importing the SIDEBAR to borrow one type, `ActiveView`, so the shell depended on a module
it does not render. It was declared there because that is where its first consumer was.

`ActiveView` moved to `reader/adapter.ts`, beside `SharedView`, which it is built from. The table now
reads `ReaderSidebar.tsx ← reader.tsx`.

**The 65-gate run above still stands as this tree's evidence, and the reason is language-level rather
than a judgement call.** All four imports of `ActiveView` are type-only — three `import type` blocks
and one inline `type` specifier — and TypeScript erases those, so the emitted JavaScript is identical
either way. `pnpm typecheck` exits 0, `pnpm build` exits 0, 755 tests pass and the boundary gate is
green on the moved tree. A browser suite cannot observe a difference that does not reach the bundle.

### ⚠ `origin/main` HAS DRIFTED 60 COMMITS, AND IT TOUCHED `reader.tsx` — measured 2026-08-08

**Nick's call, 2026-08-08: `/eng:review-code` runs on the extraction FIRST, and the merge follows.**
Recorded as a decision, with its cost stated, so a later session reads it as chosen rather than
overlooked.

Measured, not estimated:

```
$ git merge-base origin/main HEAD          → 7899ff9   (this branch's base)
$ git log --oneline 7899ff9..origin/main   → 60 commits, head f86af53 (#42)
$ git diff --stat 7899ff9..origin/main -- src/app/_frontend/
    AddFeedDialog.tsx      54 +-
    FailingMark.tsx         4 +-
    ManageFeedsPanel.tsx   58 +-
    kickWarning.ts         22 +
    reader.tsx            213 +-          ← the collision
```

**This is the failure this project has already paid for**, and file memory records the price: two
refactors of `reader.tsx` in different directions cost a full re-do of two reviewed phases. Phase 1
moved **2,070 lines out** of that file into twelve modules while the Reddit-feeds work put **213 lines
in**, and main's changes land inside regions that are now `ReaderSidebar`, `ReaderScopeStrip` and
`ReaderActionBar`.

**Reviewing first is defensible and the reason is real**: the extraction's diff is only readable
against `7899ff9`, and a merge commit landing first would bury a 2,070-line move under a 12,000-line
integration. The cost is that every finding the review raises is then re-resolved against merged code.

**The merge is NOT the superseded branch's aborted one.** The warning under "Things a fresh session
will otherwise get wrong" is about `feat/demo-parity`, which was re-applied rather than merged. This
branch is `project/demo-parity`, cut from `7899ff9`, and merging `origin/main` into it is the expected
operation, not the forbidden one.

**Sequence agreed:** commit steps 6 and 7 → `/eng:review-code` on the phase's commits → resolve every
finding → merge `origin/main` → **re-run the full 65-gate suite on the merged tree**, because a green
branch plus a green main does not prove a green merge.

### What the clean review does and does not release (Nick, 2026-08-08)

The attended `/reader` walkthrough is the one Verification item still open, and it is Nick's to run.
Two things normally happen at a clean review, and they were decided separately rather than together:

| On a clean review | Decision |
|---|---|
| Complete the Asana subtask (`1217226262513680`) | **Yes.** The subtask tracks the review, and the review is what it waits on. |
| Open the PR | **HELD** until the walkthrough passes. The PR is the outward-facing artefact, and the attended gate is a real acceptance criterion, not a formality. |

**⚠ DEFERRED TO THE PROJECT CLOSE (Nick, 2026-08-11).** The walkthrough no longer gates phase by
phase; it runs ONCE at the end of the project, folded into phase 3's own attended walkthrough. It
still gates the PR, and the PR was always the project's single PR at the end, so nothing about the
outward-facing artefact changed. What changed is that phase 2 and phase 3 no longer wait on it, and
phase 2 closed with it outstanding.

So a clean review here leaves the branch pushed, reviewed and un-PR'd. That is the state PIPELINE.md
already describes as normal for a project branch between phases, and it is why the push rule and the
PR rule are separate.

### Round 1 fixes — 2026-08-08 — 1 blocking, 11 advisory, all applied

#### The blocking one: AC 1(d)'s derivation was the rule the spec names and REJECTS

AC 1(d) says a module renders DOM if it **RETURNS JSX**, and adds: *"That is stricter than 'the file
contains a `<`', which `scripts/measure-module-graph.mjs` currently approximates and which also
matches a generic annotation such as `Array<Foo>`."* The tool still carried that approximation:

```
jsx: /<[A-Za-z][A-Za-z0-9]*[\s/>]/.test(stripped) && /\.tsx$/.test(f)
```

Run against four probes, it is wrong in BOTH directions — and the false negatives are the dangerous
half, because both are ordinary idiom in this repo:

| probe | old regex | correct |
|---|---|---|
| `(xs: Array<Foo>) => xs[0]` | true | **false** |
| `const s = "<div class=x>"` | true | **false** |
| `return <Sheet.Root><Sheet.Trigger/></Sheet.Root>` | **false** | true |
| `return <>{x}</>` | **false** | true |

A module wrongly derived `false` is skipped by AC 1(f)'s testid check and never reached by AC 26(b)'s
runtime drift assertion — an escape hatch inside the drift guard, reachable by writing an ordinary
Radix component.

**Now PARSED, not matched.** `rendersJsx` asks the TypeScript parser whether the file constructs a
`JsxElement`, `JsxSelfClosingElement` or `JsxFragment`. `typescript` was already a dependency and
`gate-optimistic-sources.mjs` already parses with it. A string literal is a `StringLiteral`,
`Array<Foo>` is a `TypeReference`, and both the dotted tag and the fragment are JSX nodes, so all four
probes answer correctly with no heuristic left to tune.

**One deliberate widening from the word "RETURNS", stated rather than smuggled:** this reports whether
the module CONSTRUCTS JSX anywhere. "Returns" is too narrow for this codebase and would reintroduce a
false negative — `ReaderItemList` builds `gridSavePrompt` as JSX and passes it to `GridCard` as a
prop, and `ReaderArticleSheet` passes five JSX slots to `ArticleView`. That JSX renders; it is simply
not returned by the module that wrote it. Both readings agree on all 22 modules today, and where they
could differ this one is the safe direction: it marks MORE modules as rendering DOM, subjecting them
to more checks rather than fewer.

**Verified by probe, on disk, then deleted:** a temporary `reader/zzProbe.tsx` derived `pure` for the
generic-plus-string case and `rendersDom` for the dotted-tag and fragment cases. AC 1(d)'s *Verify*
requires **both** halves — the recorded derivation AND the flag flip — and says why: *"The flip test
alone passes against any derivation, correct or not."* The flip is step 4's mutation 2; this section
is the other half, which was missing. `reader-modules.json`'s `$rendersDom` note carried the loose
rule too and now states the parse.

#### The eleven advisories

| # | Finding | Fix |
|---|---|---|
| A1 | AC 6's server theme slice had NO production importer, so it was dead code its own test exercised | `reader.tsx` seeds `pref` through `serverThemeSlice(themeOverride)`. Behaviour-identical (the function is exactly that coalesce), and the member can no longer rot before phase 3 |
| A2 | `ReaderShell` REQUIRED `capabilities` and never read it | It reads `layout.landmark` and renders `<main>` or a named `<section>`. An ignored capability is worse than an absent one |
| A3 | A manifest entry outside `reader/` silently escaped AC 1(d), AC 3, AC 4(a) and AC 27 at once | `measureOf` records every unmeasured entry and one failure names all four checks it skipped |
| A4 | A `rendersDom: true` entry with NO `testid` key passed silently | AC 1(f) now fails on it. Declaring nothing must not be easier than declaring something wrong |
| A5 | AC 4(a) counted type-only edges, which the spec says it must not | `reachValue` walks value edges only; AC 3 keeps the full graph. The two ACs ask different questions |
| A6 | `gate-reader-suite.mjs` printed `PASS` over an EMPTY membership | A floor of 60, failing before anything else runs. This is the one line the phase evidence quotes |
| A7 | `{ refresh: undefined }` defeated a default and silently cut Refresh | `defined()` drops undefined-valued keys before the spread |
| A8 | The completeness property stopped at depth 2 | `FrameSizing` is named so its members are checkable, and `ResolvedCapabilities` makes `layout` fully required |
| A9 | Two docblocks placed `applyThemePref` in `MarketingLayout.tsx` and said it "fires no event" — step 6 made both false | Both re-pointed at `src/providers/Theme/shared.ts`. A stale citation whose path still resolves is invisible to anything mechanical |
| A10 | `vitest.config.ts` would not collect a `.test.tsx`, while AC 1's exclusion rule already covered one | Pattern added. The trap was a healthy file count over a test that never ran |
| A11 | The CI gate reads a docs path that `paths-ignore` hid | `docs/plans/**` is no longer ignorable, and the comment's "no markdown file is a build or test input" claim is corrected — this phase is what made it false |

**A1's acceptance is real, and it is in this file's step 6 section**: the `<html>`-stamp deviation was
put to Nick before the step was committed and accepted on 2026-08-08. The reviewer flagged it as
unverifiable from the diff, which is correct — it is a conversation, so it lives here.

#### Mutation evidence for the new checks

Every check added in this round was required to fail before it was trusted, and each was run against a
copy or an env-overridden manifest rather than by editing the real one:

```
A3  manifest gains src/app/_frontend/readerServerAdapter.ts (real file, outside reader/)
    → FAIL: AC 1: 1 manifest entr(ies) were NOT measured … AC 1(d), AC 3, AC 4(a) and AC 27 all skipped them
A4  ReaderShell.tsx entry loses its testid key
    → FAIL: AC 1(f): 1 rendersDom module(s) declare NO testid
A5a shared.ts gains `import type { SaveResponse } from '../readerServerAdapter'`
    → ok:   AC 4(a) …                                   (erased at build; must NOT fail)
A5b the same edge as a VALUE import
    → FAIL: AC 4(a): 10 violation(s)                    (every module reaching shared.ts)
A6  MEMBER_FLOOR=99
    → FAIL: derived membership collapsed to 65, under the floor of 99
A7  `defined()` removed, bare spread restored
    → FAIL ×2: treats an explicit undefined as absent … / … inside layout as absent too
```

`pnpm test` moves to **762 across 52 files**, from 755 across 51. The new file is
`reader/adapter.test.ts`, which asserts what the compiler cannot: how a partial capability object
resolves.

### Round 2 fixes — 2026-08-08 — 2 blocking, 7 advisory, all applied

**Classified before starting round 3, per the re-review rule: SLOW PROGRESS, not a stall.** Every
finding was new, none was a returning root cause, and round 2 independently confirmed several round-1
fixes sound (the `<main>` DOM identity, `serverThemeSlice`'s behaviour identity, `defined()`'s getter
safety, the whole `paths-ignore` rewrite). **The thing to watch is named here so round 3 can be judged
against it**: five of round 2's nine findings were defects INSIDE round 1's fixes, and two loci —
`measure-module-graph`'s type-only tag and the capability completeness property — are now on their
second fix. If round 3 finds a third defect in either, that is a stall by the letter and the loop
stops.

#### B1 — AC 1(f)'s occurrence check was satisfied by a COMMENT, and four modules were using it

`if (!src.includes(\`data-testid="${m.testid}"\`))` ran against raw text. `ReaderShell.tsx`'s own
header reads ``⚠ `data-testid="reader-shell"` is NEW, on the root that had none``, and
`ReaderSidebar`, `ReaderToolbar` and `ReaderActionBar` each document their new testid the same way. So
for all four, the string was present whether or not the attribute was.

That is the worst possible four to miss: those testids are the ones THIS phase introduced, no gate in
`scripts/` selects on them yet, and AC 26(b)'s runtime assertion is not wired until a later phase. AC
1(f) was their only check, and it was checking the documentation. Round 1's A4 fix edited this exact
block and added an anti-vacuity line beside a check that was itself vacuous.

Now comment-stripped, using the `stripComments` this file already had. **Moving that helper exposed a
second defect immediately**: it is a `const`, so using it above its declaration threw
`Cannot access 'stripComments' before initialization` — a gate that crashes rather than asserts. It is
declared above its first use now.

```
mutation: delete data-testid="reader-shell" from the root <div>, keep the header comment
  → FAIL: AC 1(f): 1 testid(s) declared but not rendered: … ReaderShell.tsx declares "reader-shell" but does not render it
```

#### B2 — the type-only tag became load-bearing, and it could mis-tag a VALUE import

Round 1's A5 fix made `reachValue` skip type-only edges for AC 4(a). That turned a latent bug into an
exploitable one: `SPEC_RE`'s `[^'"]*?` crosses newlines, so one match can begin at an
`export type …` and end at the NEXT statement's `from '…'`, and `TYPE_ONLY_RE` then reads the leading
`export type` and returns true. Reproduced exactly:

```
export type Foo = {\n  a: number\n}\n\nimport { doFetch } from './transport'
  → spec ./transport, typeOnly TRUE            (it is a value import)
```

AC 4(a) would then walk straight past that edge and miss a `fetch` behind it. The `reachValue`
docblock promised the opposite — "can only ever be too large, never too small" — and a false promise
in the unsafe direction is worse than none.

`typeOnlySpecifiers` parses instead, using the TypeScript API this file already loads for `rendersJsx`.
Two sets are collected, type-only and value, and **a specifier that is EITHER is treated as a value
edge**, which is the safe direction and covers a file importing one module both ways.

```
mutation: `export type` above a VALUE import of the fetching adapter → FAIL: AC 4(a): 10 violation(s)
mutation: `export type` above a genuinely TYPE-ONLY import           → ok:   AC 4(a) …
```

`TYPE_ONLY_RE` is deleted rather than left beside its replacement.

#### The seven advisories

| # | Finding | Fix |
|---|---|---|
| A1 | The `FrameSizing` docblock claimed a compiler property that did not hold, and closed nothing | **Two attempts failed before one worked** — see below |
| A2 | `MEMBER_FLOOR=0` or `=abc` disabled the anti-vacuity guard silently | Rejected below 50 or non-finite, and the effective floor is echoed on the summary line |
| A3 | `ReaderShell` hard-coded `aria-label="Riverbed demo"`, putting route identity in a shared module | `landmark` is now `'main' \| { kind: 'region'; label: string }`, so the label travels with the route that owns it |
| A4 | `rendersJsx`'s docblock overstated its guarantee | Names what still escapes: `React.createElement`, a bare `jsx()` call, and silent parse recovery |
| A5 | `valueGraphSize` was written and read by nothing | Removed |
| A6 | The tool's "Blind spots" footer still said AC 4(a) "must state its own rule before this becomes a gate" | It is a gate and the rule is `reachValue`; footer corrected |
| A7 | The `resolveCapabilities` docblock sat above `defined`, so JSDoc bound it to the helper and the exported function had none | `defined` moved above its own note |

**A1 is worth its own paragraph, because the first two fixes for it were wrong and I caught the second
myself.** The reviewer's point was that naming `FrameSizing` closed nothing. Correct. My first fix
derived the key type as `` `${number}/${number}` `` and asserted the property was now enforced — and
the mutation test refused it: a template literal over two numbers is satisfied by any two numbers, so
adding `heightPxAtLg` still compiled and still emitted a two-value key. Two frames would collide on
one class, silently. The fix that holds is a rest-and-assert inside `frameHeightKey`:

```ts
const { heightPx, heightPxAtMd, ...rest } = sizing
const everyMemberUsed: Record<string, never> = rest
```

```
mutation: FrameSizing gains heightPxAtLg
  → error TS2322: Type '{ heightPxAtLg: number; }' is not assignable to type 'Record<string, never>'
```

Both failed attempts are recorded in that function's docblock rather than deleted, because the
question "why is this not just a named type" has now been asked twice.

**A3's type change broke my own tests, which is the point.** `resolveCapabilities`'s tests passed
`landmark: 'region'` and stopped compiling; they now pass the labelled form.

### Round 3 — 2026-08-08 — 1 blocking, 2 advisory — ⚠ THE BLOCKING ONE WAS A STALL

**The loop STOPPED here rather than firing a fourth patch, and that is the rule working.** The
re-review discipline names two stall shapes; this is the second, "a fix carrying the next defect in
the same function twice running", and it had gone one round further than that.

#### Locus 1 — three rounds, one function, one direction

| round | the defect, in `measure-module-graph.mjs`'s type-only tag |
|---|---|
| 1 (A5) | made the tag load-bearing for AC 4(a), where nothing had read it before |
| 2 (B2) | the regex tagged a VALUE import type-only, because its match could span two statements |
| 3 (B1) | the AST replacement was blind to `await import('x')`, so a module imported BOTH as a type and dynamically was tagged type-only |

**Round 3's was not latent.** It was already dropping `src/lib/unreadSummary.ts` out of `reader.tsx`'s
measured graph: `readerBootstrap.functions.ts` carries `import type { … } from '@/lib/unreadSummary'`
at the top and `await import('@/lib/unreadSummary')` in its body. No verdict flipped only because that
module makes no network call. The idiom appears three times in this tree, so the next occurrence
inside a manifest module would have printed `ok: AC 4(a)` over a module that reaches `fetch` eight
times.

**Every one of the three failed in the SAME direction**: an unrecognised syntactic form silently
became "type-only", which makes AC 4(a) BLIND rather than noisy. The design enumerated forms, and each
round found one more form to enumerate. That is a design defect, not three coding mistakes, which is
exactly what a stall is supposed to surface.

#### The decision — Nick, 2026-08-09: DROP THE DISTINCTION

Two options were put up. The rejected one was to invert the default so an unrecognised form counts as
a value edge, and to give the tagger real unit tests — which needed the pure helpers exported and
`vitest.config.ts` widened, because nothing under `scripts/` can currently be collected as a test at
all. Nick chose the other:

**AC 4(a) walks every edge, exactly as AC 3 does.** The distinction is gone from the tool, and the
spec is amended and back to `status: in-review` with `/eng:review-spec` owed.

**This is deliberately over-strict.** A manifest module that `import type`s a shape out of a fetching
file will now fail a check about reaching the network. That has never happened here, and when it does
the failure is loud and **the remedy is to move that shape into `reader/adapter.ts`** *(corrected
2026-08-10; this sentence used to read "one allowlist line settles it", and the spec's scoped review
found no allowlist in the spec, the manifest or the gate, then deleted the concept outright)*.
**A check that is too strict says so; a check that is blind does not.** The whole class of defect is
removed rather than patched a fourth time.

```
mutation: a manifest module gains BOTH `import type { SaveResponse }` and
          `await import('../readerServerAdapter')`   (the exact round-3 blind spot)
  → FAIL: AC 4(a): 15 violation(s)
```

Three earlier versions of this tag were blind to that input. This one is not, because there is no
longer anything to be blind with.

#### The two advisories

| # | Finding | Fix |
|---|---|---|
| A1 | `FrameSizing`'s docblock pointed at `FrameHeightKey` as "what actually closes it" — the very type `frameHeightKey`'s docblock lists as failed attempt 2 | Points at the rest-and-assert in the lowercase FUNCTION, and says why the casing matters: a reader could otherwise delete the assert as redundant |
| A2 | `Record<FrameHeightKey, string>` is index-signature-like, so an undeclared pair typed as `string` and was `undefined` at runtime — a 0px frame, the exact silent failure the table exists to prevent | `satisfies` plus `frameHeightClass`, which returns `string \| null`, with tests for both branches |

#### Locus 2 was independently cleared

Round 3 verified the capability completeness property by mutation rather than by reading the claim:
adding `heightPxAtLg` fails on `frameHeightKey`'s `everyMemberUsed` line, optional members fail the
same way, and `ResolvedCapabilities` deepens `Required<>` at both levels. **Stated plainly so the
record is not ambiguous: locus 2 is not a stall.**

#### What round 3 checked that no earlier round had

Worth recording because it is the strongest evidence the phase has for its central claim. Every string
literal of 25 or more characters, every template chunk and every JSX text node in all ten extracted
modules was matched, whitespace-normalised, against `reader.tsx` at `55020cc`. **One miss, and it is
the import path `../../../lib/ungroupedFolder`.** Round 3 also found no stale, unused or shadowing
prop in any module, and read the swipe and exit state machine, the sheet's focus return and pager, and
the sidebar's editors and kebabs without a finding.

### ⚠ RESOLVED 2026-08-10 — the suite is GREEN, 65 of 65, and neither red gate was phase 1's

**Read this box before the write-up below it.** The section that follows is the 2026-08-09 state and
is kept as the record of what was tried; its conclusions are superseded here, not deleted.

```
gate:reader — 94 gate scripts scanned, 65 members selected (floor 60)
gate:reader — 65 gates in 43.8 min
gate:reader: PASS
```

65 of 65 on the FIRST result, with no retry fired: `grep -cE "exit 0 " over the run log returns 65 and
there is no non-zero exit in it. That distinction matters here, because the runner's retry fires
immediately and a state-dependent failure fails twice, which is how run 3 below produced a
`CONFIRMED` label for a defect that was not confirmed at all.

**Both red gates had ONE root cause, and it lives in the gates, not in the product.** Signing in
redirects to `/reader`, so the sign-in IS a reader load. Both gates then treat a LATER load as the
first one. The dots baseline advances on the sign-in load, and whether that write lands before or
after the gate's next step depends only on how warm the dev server is.

The evidence is a single measurement and it is the one that ends the argument. **`gate-sidebar-dots`
fails identically at `8e2292f`** — the commit whose own message records `gate:reader 65 of 65 green` —
run 1 PASS, run 2 FAIL, nine assertions, on an unchanged tree. A defect that reproduces at a commit
recorded green is not a regression. **`ReaderShell` was never involved**, and the withdrawal below
was correct.

The shape is the same in both gates and it is not randomness:

| | cold server | warm server |
|---|---|---|
| `gate-dots-baseline` | run 1 passes | every later run fails, 10 assertions |
| `gate-sidebar-dots` | run 1 passes | every later run fails, 9 assertions |

Purging the database before each run changes nothing, which rules residue out. Each gate creates its
own fixture user, so nothing carries across runs but the server's warmth.

**The fixes, both mutation-tested.** Each gate now intercepts the reader's DOCUMENT request for the
duration of the sign-in and fulfils it with an empty page, so the redirect still completes and
`waitForURL` still resolves while the app never mounts and writes nothing. Only the gate's own
explicit `page.goto` is a reader load after that.

- `gate-dots-baseline` — the sign-in load was an uncounted extra advance, so "a user who has never
  opened the reader has NO stored baseline" was asserted about a user whose baseline the gate itself
  had just written. Now 5 of 5 passes on a warm server. Negative control: adding a second
  `page.goto('/reader')` before the count makes it fail with `exactly ONE advance after one document
  load (2)`, so the assertion still detects a real extra advance.
- `gate-sidebar-dots` — worse, because the ORDER was wrong rather than the count. The subscriptions
  were created AFTER the sign-in load, and a subscription is what puts an item into a user's unread
  set, so the fixtures "arrived" after the baseline and CASE 2's feeds dotted. The first load is now
  explicit and happens after every subscription exists, so the fixtures strictly predate the baseline
  on a warm server and a cold one alike. Now 3 of 3 passes. The old ordering is its own negative
  control: it failed at HEAD three times and at `8e2292f` on the second run.

**What this costs the reader of the old section: nothing is retracted except the diagnosis.** Run 1's
finding stands (a human driving the same server breaks `networkidle`), run 2's stands (the preflight
works), and run 3's assertion failures were real. Only "the gate is non-deterministic in this
environment" was wrong, and it was wrong in an expensive direction: the failure is deterministic given
server warmth, which is exactly why five repeats of one gate found it and three full-suite runs did
not.

### When to run the full suite, and when a targeted gate is the better instrument

*(Nick's rule, 2026-08-10, written down after he asked why an atomic change was costing a
45-minute suite run. It is a rule about which instrument answers which question, not a budget.)*

**Targeted gates during the work. The full suite only at a MERGE or a PHASE CLOSE.**

The full suite is not the more thorough version of a targeted gate. It is a different instrument, and
for a known change it is the weaker one:

- **It is slower per answer and it dilutes the signal.** One gate, five times, took minutes and
  produced the exact ordering defect above. Three full suite runs took over two hours and produced
  "non-deterministic" plus a bisect that blamed an innocent module. The suite told us WHICH gate was
  red, which we already knew; it could not tell us why, because it runs each gate once.
- **Repetition is what a state-dependent defect needs**, and a suite gives you exactly one sample of
  each gate. Both defects above were invisible in a single sample and obvious in five.
- **The runner's retry makes a single sample actively misleading.** It fires immediately, so a
  warm-server failure fails twice and earns a `CONFIRMED` label that means only "it failed twice in a
  row", not "this is a real, reproducible defect".

**A merge is the case where targeting fails, and it is not a matter of degree.** After a merge there
is no such thing as a known blast radius. A rename on one side and a new call site on the other both
merge cleanly and break the build together, and neither diff mentions the other. That is why "a green
branch plus a green main does not prove a green merge" is in PIPELINE.md as a rule rather than as
advice, and why the 70-gate run on the merged tree is not optional even though every targeted check
passed first.

**A phase close is the second case**, for a different reason: AC 2 claims the suite is green at every
phase commit, so the suite IS the evidence for that claim. Nothing else can stand in for it.

Practical order, which is what this phase actually did:

1. Targeted gate, repeated, while diagnosing. Five runs minimum before calling anything flaky.
2. `pnpm typecheck`, `pnpm test`, `pnpm build` and the boundary gate on every change. Seconds, not
   minutes.
3. The full suite once, at the merge or the phase close, on a freshly restarted dev server.

### ⚠ THE FULL SUITE HAS NOT GONE GREEN AGAINST `4017fb3`, AND THE CAUSE IS UNRESOLVED — 2026-08-09

**Superseded by the box above, 2026-08-10.** Kept as the record of what was tried.

**This section is the honest state, not a conclusion.** Three full runs were spent and none of them
closed the question. Written up in full because the next session will otherwise repeat every step of
it.

#### Run 1 — RED, and the cause was mine

```
gate:reader — 65 gates in 45.7 min
FAILED (3): gate-sheet-swipe CONFIRMED, gate-sheet CONFIRMED, gate-sidebar-dots FLAKE
```

Every failure was `page.goto` timing out after exactly 30s on `waitUntil: 'networkidle'`, not an
assertion. `gate-sheet-swipe` passed all of its swipe and pager assertions first and then timed out on
a later navigation.

**Cause: Nick was driving the same dev server during the run.** His sign-in code was issued at 09:14
local; the failures are gates 57 and 58 of 65 in a run that ended 09:35. A live browser session
against a Vite dev server keeps requests in flight, so `networkidle` never settles.

**This was my error.** I told him the walkthrough was safe to run in parallel "because it only reads
the same server". It is not. **The suite and the attended walkthrough must not share a server**, and
nothing in the runner or the handoff said so before this.

#### Run 2 — REFUSED TO START

The dev server was gone by the time it ran, and the runner's preflight failed closed rather than
producing 65 failures that would all have read as product defects. The guard worked exactly as
designed.

#### Run 3 — RED, on two different gates

```
gate:reader — 65 gates in 45.3 min
FAILED (2): gate-dots-baseline CONFIRMED, gate-sidebar-dots CONFIRMED
```

These are real assertion failures, not timeouts. `gate-dots-baseline` reports ten, and the shape is
consistent: a brand-new fixture user already has a stored dots-seen baseline before the reader is
loaded, and the advance count is 2 where the gate requires exactly 1 per mount.

#### The investigation, and why its conclusion is WITHDRAWN

Both gates passed in the two previous full runs (at `3aabe86` and at `8e2292f`), so `4017fb3` looked
implicated. A bisect appeared to confirm it:

| tree | result |
|---|---|
| `8e2292f` (full checkout) | PASS |
| `4017fb3` (HEAD) | FAIL, repeatedly |
| HEAD with only the `<Landmark>` element reverted | PASS |

That pointed at `ReaderShell`'s dynamic element type, and the reasoning was plausible: a hydration
mismatch discards the server tree, remounts `ReaderPage`, resets the `useRef` one-shot guard, and
advances the baseline a second time.

**It did not hold.** Restoring `ReaderShell.tsx` wholesale from `8e2292f` still failed, twice. Then,
with `reader.tsx` ALSO reverted, the same unchanged tree **passed once and failed once in
consecutive runs**.

**So the gate is non-deterministic in this environment and the bisect was noise.** No claim about
`ReaderShell`, the `<Landmark>` element, or `serverThemeSlice` is supported by this evidence, and the
"CONFIRMED (failed twice)" classification from run 3 is not trustworthy either — the runner's retry
runs immediately, so a state-dependent failure fails both times and is labelled a regression.

The tree is back at `4017fb3` exactly, `git status` clean, `pnpm typecheck` 0.

#### What the next session should do, in order

1. **Restart the dev server before anything else.** It had run for many hours through heavy HMR churn
   from the review-fix edits plus a live human session, and that is the leading untested explanation.
   A `useRef`-guarded one-shot advance is exactly what a double mount breaks, and HMR causes double
   mounts.
2. **Re-run `gate-dots-baseline` five times on the restarted server without touching code.** If it is
   stable, the earlier runs were environmental and the suite can be re-run whole. If it still
   alternates, the gate has a race and that is its own finding, in a gate this phase did not write.
3. Only then bisect, and **only with the dev server restarted between variants**. Every bisect step
   above is void because HMR state carried across them.

**Do not commit a fix for this on the strength of the bisect table above.** It is recorded to be
disbelieved.

## Review log

- 2026-08-08 — **approved** — 2 blocking / 4 advisory (just-in-time review-plan, sonnet), all six
  applied. No bucket-B items, so Gate A was skipped. Both blocking were code-discoverable: Step 3's
  "and the read operations" was not an enumeration, and **`markAllInScope` appeared in no list at all**
  despite being the action bar's Mark-all-read handler and calling `/app-items/mark-all` twice; and no
  phase file said which phase creates `readerFixtureAdapter.ts`, while this phase's Step 6 gate
  required it to exist. All 22 `fetch(` call sites in `reader.tsx` now carry a disposition.

  The reviewer independently verified, against the tree at `7899ff9`, that the three-way split creates
  no import cycle, that the derived 65 reproduces exactly, that `package.json` carries no `gate*`
  script, that `gate-optimistic-save.mjs`'s anchor order holds, and that relocating the three constants
  into `shared.ts` creates no cycle. It also caught that `gate-optimistic-sources.mjs` declares
  `readerPath` **twice** as independent literals, so the risk table's fallback would otherwise have
  fixed half that gate.

## Gate changes landed 2026-08-10, from the spec's scoped review

**Written outside `/eng:review-code`, and it implies no review verdict.** The spec's scoped review of
the AC 4(a) type-only reversal found two defects in gates this phase owns. Both are fixed here, with
their mutation controls, per standing rule 5 (mutation-test every gate assertion, including inherited
ones) and the overview's requirement that each gate mutation-test is recorded.

**⚠ The three `ok: AC 4(a): no manifest module reaches fetch or a route-identity environment read`
lines pasted earlier in this file are PRE-2026-08-10 output.** The gate's success message changed with
the first fix below. They are left as written, because this file is a dated record of what each step
produced, not a live reference.

### 1. `gate-module-boundary.mjs` checked one network marker where AC 4(a) names three

AC 4(a) forbids a manifest module's graph reaching `fetch`, `useQuery` or `axios`. The gate implemented
`fetch(` alone, and its own header comment claimed all three. `measure-module-graph.mjs` had counted
`useQuery` and `axios` per file since it was written and never surfaced them, so the report the gate
reads carried no key for either.

Fixed by surfacing them: `reachesUseQuery` and `reachesAxios` are new report keys, deliberately
SEPARATE from `reachesFetch` rather than folded into it, because steps 0, 2 and 3 recorded evidence
against `reachesFetch`'s numbers and those must not move. Verified they did not: the HEAD oracle and
the fixed oracle produce byte-identical JSON once the two new keys are stripped.

```
mutation: `useQuery({ queryKey: ["x"] })` added to a file 15 manifest modules reach
  before → ok: AC 4(a): no manifest module reaches fetch or a route-identity environment read
  after  → FAIL: AC 4(a): 15 violation(s)
             … reaches useQuery in src/app/_frontend/reader/shared.ts (via …)

mutation: `axios.get("/x")` added to the same file
  after  → FAIL: AC 4(a): 15 violation(s)
             … reaches axios in src/app/_frontend/reader/shared.ts (via …)
```

Neither library is in `src/` or in `package.json`, so the hole was latent rather than live. That is
why it survived three phase-1 review rounds and a spec review round: nothing in the tree exercised it.

`--from`'s diagnostic flag list had the same gap and printed a clean line for a module the gate was
failing. It now prints all three markers.

### 2. The environment exemption was a net subtraction, so it could apply invisibly

`routeIdentityEnvHits` returned `all - invariant`. A file carrying an exempt member AND a non-exempt
one therefore went straight into the offender list and printed no exemption note, while still applying
the exemption. AC 4(a) requires every applied exemption to be printed on every run, precisely so a
narrowed rule cannot become a disabled one.

Fixed by returning both halves. The gate prints one note per exempt member, names the member rather
than saying "build-mode only", and prints it whatever the file's own verdict is.

```
positive: `import.meta.env.VITE_IS_DEMO` added beside the existing `.DEV` in src/lib/breakpoint.ts
  → 3 × note: AC 4(a) exempts … (import.meta.env.DEV, build-mode invariant)
  → FAIL: AC 4(a): 3 violation(s)          ← note and violation in the SAME run

negative: `import.meta.env.DEV` replaced with a plain identifier
  → 0 notes, ok: AC 4(a)                   ← the note is evidence, not decoration

restored → 3 notes, ok: AC 4(a)
```

The negative control is the half that matters. A print that cannot be turned off proves nothing.

### 3. Two prose corrections in this file

`measure-module-graph.mjs`'s comment above `edgesOf` told an implementer to settle an over-strict
AC 4(a) failure with "one line of allowlist", and this file repeated it. No allowlist exists in the
spec, the manifest or the gate, and the spec has now deleted the concept outright. Both are reworded
to the real remedy, which is moving the shape into `reader/adapter.ts`, and the script comment carries
an explicit instruction not to add one back. The same script's `envRead` comment said `AC 4(b)` after
the spec moved the environment check into clause (a).

## The `origin/main` merge — 2026-08-10, and the suite is green on the merged tree

**Written outside `/eng:review-code`, and it implies no review verdict.**

```
gate:reader — 100 gate scripts scanned, 70 members selected (floor 60)
gate:reader — 70 gates in 45.0 min
gate:reader: PASS
```

70 of 70 on the first result, no retry fired. Before the merge the same suite ran 65 of 65 in
43.8 min, so **both halves of PIPELINE.md's rule were exercised for real**: a green branch, a green
`main`, and a separately proven green merge.

**AC 2's membership is now 70, and the RULE did not change.** `main` brought five more gates that
navigate to a `/reader` URL. AC 2 states the derived rule rather than a number, which is exactly why
the number moving is a recomputation and not an amendment. The 65 recorded across this phase's earlier
steps is pre-merge and stays as written; it was correct when it was measured.

### The merge itself was one conflict region, not ten

56 commits behind, 13 ahead. `git merge-tree` named exactly one conflicted file,
`src/app/_frontend/reader.tsx`, with one conflict region. `src/lib/feedManageActions.ts` auto-merged.

**The "ten conflicts, two of them several hundred lines" figure in the old handoff was about the
SUPERSEDED `feat/demo-parity` branch**, which was re-applied rather than merged. It was never
measured against `project/demo-parity`, and re-measuring before acting on it is the only reason this
was a short job.

Of main's eleven hunks in `reader.tsx`, ten sit in the state and hooks region this phase kept, and
they auto-merged. The eleventh sits inside the span this phase extracted, so git aligned the whole
780-line extracted block as a single conflict against six unrelated lines of ours. **That alignment
was arbitrary**: it cut through the token dialog at one end and the action bar at the other, which is
what a large move does to a three-way merge.

### How it was resolved, and why not by picking a side

`--ours` wholesale would have dropped main's ten clean hunks. The resolution instead:

1. Reset `reader.tsx` to our post-extraction version (stage 2 from the index).
2. Re-apply main's own `7899ff9..origin/main` diff with `git apply --3way`.
3. Ten hunks land. Exactly one rejects, which is the one with no home in `reader.tsx` any more.

That rejected hunk is eight lines: AC 16a's `reddit-schedule-notice` live region. It ports to
`ReaderActionBar.tsx`, **inside the Refresh capability, beside `kick-outcome`**. Both of its call
sites in `reader.tsx` fire off `kickRefresh`, so a route without Refresh can never raise it, and
`/demo` has no Refresh. It stays a second channel rather than a value on `kickStatus`, because that
region's contract is failure-only and `gate-mark-all` selects on it.

The folder and feed tree inside the conflicted span is untouched by main, so nothing else needed
porting. That was checked, not assumed: no hunk falls between the base's line 1602 and 4930.

### Two things done because the pipeline says so, and both paid

**`payload-types.ts` was REGENERATED, not merged.** The regenerated output is byte-identical to the
merged content. That is the check; the point of running it is that a silent disagreement here merges
cleanly and fails at runtime.

**`rerere` and `zdiff3` were enabled globally** before the merge started. `rerere` recorded the
resolution, so a repeat of this conflict replays it. `zdiff3` is what made the diagnosis possible at
all: the base side of the marker showed that our six-line side and main's 780-line side were not
describing the same code, which a two-way marker would have hidden.

Local evidence at the merge commit: typecheck 0, test **1036/1036 across 67 files** (up from 765/52,
because main brought its own tests), build 0, boundary gate PASS.
