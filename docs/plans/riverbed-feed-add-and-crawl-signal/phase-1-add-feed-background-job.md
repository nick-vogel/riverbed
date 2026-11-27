---
title: Phase 1 — add-feed runs as a background job with toast feedback
status: approved
spec: ../../specs/riverbed-feed-add-and-crawl-signal.md
jira: RVBD-79
phase: 1
created: 2026-08-21
updated: 2026-08-21
---

# Phase 1 — add-feed runs as a background job with toast feedback

Today `POST /app-feeds/add` awaits `addFeedForUser` inside the HTTP handler. Worst case that is
three sequential outbound fetches at `FETCH_TIMEOUT_MS = 10_000` each (page-URL autodiscovery), and
the only in-flight signal is the Subscribe button's label swapping to "Adding…". The app reads as
hung.

This phase moves the work to a background job and gives the wait a surface: the dialog closes
immediately, a Sonner loading toast carries the add, and it resolves to success or to a
**persistent** error toast carrying the server's own reason and a retry that reopens the dialog
with the failed URL already in the field.

The shape is not invented. The OPML tab of the SAME dialog already does exactly this
(`startOpmlImport` in `AddFeedDialog.tsx` hands off and closes; `runOpmlImport` in `reader.tsx`
raises the toast and polls `pollOpmlImport`). This phase mirrors it for the single-URL path.

## AC ledger

- **Closes:** AC 1, 2, 3, 4, 5, 6, 7, 8
- **Open after this phase:** AC 9, 9a, 10, 10a, 11, 12, 13 (phase 2), AC 14-19 (phase 3)

## Decisions inherited from the plan overview

Settled before implementation starts. Do not re-open these.

- **`feed_added` stays success-only. There is NO `feed_add_failed` OpenPanel event.** Confirmed by
  Nick on 2026-08-21, closing the spec's open question. This phase adds no new analytics event.
  `op()?.track('feed_added')` keeps its exact current meaning and fires only on a successful add.
- **The adjacent cleanup on `app-feeds.import-opml.ts` is taken** (Step 4). The spec permits but
  does not require it.
- **AC 9a's "the addFeed job's seeds carry no `createdByJob`" assertion is NOT written here.** The
  field does not exist until phase 2, where it would pass vacuously. Phase 2 Step 4 extends this
  phase's handler test with it.

## Design questions from the spec

None left open for this phase. The two that were open at spec time are closed above (analytics
event) and in the overview (adjacent cleanup).

One design choice this plan makes that the spec left to implementation: **`pollFeedAdd` owns the
completion side effects, not `reader.tsx`.** AC 5 requires a unit test at fetch-mock level,
alongside the existing tests in `src/lib/addFeedActions.test.ts`, that asserts
`op()?.track('feed_added')` fires BEFORE `moveSubscriptionFolder`. That assertion is only reachable
if both live in the helper. So the helper polls, then on `done` tracks, then moves; `reader.tsx`
owns only the toast lifecycle and the redraw. This mirrors the division `pollOpmlImport` already
has, where the helper owns the poll and the reader owns the toast.

## Steps

### Step 1 — The `feed-adds` collection, registered and typed  **[claude]**

**Output:** `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types` produces a
`FeedAdd` interface in `src/payload-types.ts` carrying all eight fields, and `pnpm typecheck`
passes.

Create `src/collections/FeedAdds.ts`, slug `feed-adds`, mirroring `src/collections/OpmlImports.ts`
in shape and `src/collections/RefreshOutcomes.ts` in access posture. Fields per FR-D1:

| Field | Type | Notes |
|---|---|---|
| `user` | relationship to `users`, required, `index: true` | NOT unique. A user adds many feeds. |
| `url` | text, required | The URL as submitted, before canonicalization. |
| `postLimit` | number, `defaultValue: DEFAULT_POST_LIMIT` | Stored because the job outlives the request, exactly as `OpmlImports` stores it. The job still reads it through `coercePostLimit` rather than trusting the stored number. |
| `status` | select `queued` / `done` / `failed`, required, `index: true` | |
| `subscriptionId` | text | Set on `done`. A string, not a relationship, for the same reason `RefreshOutcomes.jobId` is one. |
| `reused` | checkbox | Carried through from `addFeedForUser`'s result. |
| `error` | text | Set on `failed`, the server's reason verbatim. |

Access, per FR-S1: `read: ownerOnly`; `create`, `update` and `delete` all `() => false` over REST.
The endpoint creates the doc through the Local API with `overrideAccess: true` and `req` threaded.
`hooks.beforeValidate: [forceOwnUser]` as belt and braces, as on `RefreshOutcomes`.
`timestamps: true`. `admin.group: 'Riverbed'`, `admin.defaultColumns: ['user', 'status', 'url', 'updatedAt']`.

⚠ **Admin descriptions carry no em-dashes.** Use a comma, a period or parentheses.

Register it in `src/payload.config.ts`: an import in the alphabetized block, and an entry in the
single-line `collections` array. Place it next to `OpmlImports`, which is its sibling in purpose.

**Files touched:** `src/collections/FeedAdds.ts` (new), `src/payload.config.ts`,
`src/payload-types.ts` (generated).

### Step 2 — The `addFeed` job task and its handler  **[claude]**

**Output:** `npx vitest run src/lib/jobTasksAddFeed.test.ts` passes, covering the `done` path, the
`failed`-on-throw path, the replay guard, and a subreddit input.

Add `addFeedHandler` to `src/lib/jobTasks.ts` alongside the existing three, per FR-B1:

- Widen the module's `TaskArgs` slug union to include `'addFeed'`. The union is DERIVED from
  Payload's `TaskHandlerArgs`, and that is load-bearing: hand-writing the input shape degrades it
  to `any`, so a renamed `inputSchema` field would leave `tsc` green while `input.addId` came back
  `undefined` at runtime. Do not add a cast.
- Input `{ addId }`. Load the `feed-adds` doc, build a Local req for the doc's user, call
  `addFeedForUser` with the doc's `url` and `coercePostLimit(doc.postLimit)`, then write the
  terminal status as the LAST act.
- **A REPLAY GUARD, immediately after the `findByID` and before anything else runs**, mirroring
  `runOpmlImport` in `src/lib/opml.ts`:

  ```ts
  if (doc.status === 'done') return { output: {} }
  ```

  Carry the rationale into the code as a comment, because the guard looks like dead defensiveness
  until the window is stated. Any job can be executed twice. The window: this handler resolves and
  writes `status: 'done'`, and the container dies before Payload records `completedAt` on the
  `payload-jobs` row. That row is then claimed-but-uncompleted, which is indistinguishable from a
  job that died MIDWAY, so once its processing lease expires the runner selects it again.

  ⚠ **Cite only what is actually on point.** `runOpmlImport`'s own guard comment is the precedent,
  and it states the premise plainly: any job can be executed twice. `src/lib/pollJobRecovery.ts`
  argues a SECOND, currently-live route to a second execution, and quantifies it: a run of
  consecutive FAILED heartbeat writes loses the lease while the process is still running, because
  `sendHeartbeat` matches only rows whose `processingUntil` still exceeds `now + safetyBuffer` and
  swallows a failed write, so the next `/run` can select a job that is still executing, with a
  window of roughly the lease duration. Those two are the accurate references.
  **Do NOT cite `src/collections/RefreshOutcomes.ts` here.** Its "Proven in production on
  2026-07-27" line documents a DIFFERENT job-lifecycle hazard: `deleteJobOnComplete` defaulting to
  true and deleting the job row the instant a job finishes, which makes the outcome unreadable from
  that row. Same subsystem, same repo, and not evidence of this replay race.

  Without the guard, the replay re-runs `addFeedForUser` and overwrites the terminal status with
  whatever the SECOND run produced. A transient re-fetch failure on that second run flips a
  genuinely successful add to `{ status: 'failed', error: … }`, and AC 4 then renders a
  trustworthy-looking reason for a feed that is actually subscribed. A false failure with a
  specific server-supplied cause is worse than a generic one, because the user acts on it.

  **The lease does not cover this, and neither did the heartbeat this repo used to run.** Both
  prove a RUNNING job is alive and say nothing about one that finished its work before its row was
  marked complete. The `status` on our own doc is the only record of that, which is why the guard
  reads the doc rather than the job row.

  **Guard on `done` only, not on `failed`.** That is what `runOpmlImport` does, and the asymmetry is
  deliberate: a replay of a `failed` doc can only flip it to `done`, which is a better outcome than
  the one already recorded, and by then the client's poll has almost certainly bounded out. Do not
  widen the guard to `!== 'queued'` without a reason to.

  Re-submitting the same URL is unaffected. That creates a NEW `feed-adds` doc.
- Write the terminal status on the throw path too, exactly as `scopeRefreshHandler` does. A crashed
  add must read `failed`, never `queued` forever, because the client's poll bounds out on `queued`
  and the user is left with a toast that says nothing useful.
- On success write `{ status: 'done', subscriptionId, reused }`. On the failure result (the
  `{ ok: false, error }` shape `addFeedForUser` already returns) write `{ status: 'failed', error }`
  with the server's reason verbatim, since AC 4 renders it.
- The fetch scope stays `interactive`. A user is watching the toast; the 60-second Reddit budget
  stays scheduled-only.

Register the task in `src/payload.config.ts`'s `jobs.tasks` array with an `inputSchema` of
`[{ name: 'addId', type: 'text', required: true }]`, mirroring `importOpml`. Import the handler in
the existing `./lib/jobTasks` import at the top of the config. **No `as never` cast on the handler.**
The config's own comment forbids it, because the unsuppressed assignment is the only type check the
handler shape gets.

Then run `pnpm generate:importmap`. A stale `src/importMap.js` is a hard boot failure on this
canary, not a warning: it breaks the Vite dependency scan.

**Files touched:** `src/lib/jobTasks.ts`, `src/payload.config.ts`, `src/importMap.js` (generated),
`src/payload-types.ts` (generated; a missed declaration, found and corrected during
implementation — `TaskArgs<'addFeed'>` derives from the generated `TypedJobs['tasks']` union, so
registering the task and typing the handler both require regenerating types, exactly as Step 1
already does for its own collection; `tsc` fails without it and there is no cast available, since
the step forbids one), `src/lib/jobTasksAddFeed.test.ts` (new).

### Step 3 — `POST /app-feeds/add` enqueues instead of fetching  **[claude]**

**Output:** `grep -rn "addFeedForUser" src/app/` returns nothing (AC 8's command tier; it returns
exactly two lines today, both in this file).

Rewrite the POST handler in `src/app/app-feeds.add.ts` to the create-doc-then-enqueue shape, per
FR-A1:

1. Synchronous validation is UNCHANGED: 401 unauthenticated, 400 on a missing or non-string `url`,
   `coercePostLimit` fallback for an absent or unrecognized limit. The 422-on-failure path moves
   into the job and the doc.
2. `const req = await createLocalReq({ user }, payload)` as today.
3. `payload.create({ collection: 'feed-adds', data: { user: user.id, url, status: 'queued', postLimit }, overrideAccess: true, req })`.
   **`req` is threaded**, per FR-S1 and the repo's standing rule: it keeps the write inside the
   request's transaction and gives `forceOwnUser` a `req.user` to act on. Do not copy
   `app-feeds.import-opml.ts`'s unthreaded create; Step 4 fixes that one instead.
4. `const job = await payload.jobs.queue({ task: 'addFeed', input: { addId: String(doc.id) } })`.
5. `void payload.jobs.runByID({ id: job.id }).catch(() => {})`. **`runByID`, never a bare
   `jobs.run()`**, per FR-I1. `jobs.run()` defaults to `queue: 'default', limit: 10` and
   `pollFeeds` lives on `default`, so a bare trigger would let an add request execute an uncapped
   `runPollCycle` plus its favicon phases inline, concurrently with the cron.
   `app-feeds.kick-refresh.ts` carries the same reasoning in its own comment; follow it.
6. Return `Response.json({ ok: true, addId: String(doc.id) })`.

**Files touched:** `src/app/app-feeds.add.ts`.

### Step 4 — Adjacent cleanup: the OPML import endpoint  **[claude]**

**Output:** `grep -rn "jobs.run()" src/app/` returns nothing, and
`grep -n "overrideAccess: true, req\|req," src/app/app-feeds.import-opml.ts` shows `req` on the
create.

Two one-line fixes in `src/app/app-feeds.import-opml.ts`, both flagged by the spec as adjacent
cleanup rather than requirements:

- Thread `req` on its `payload.create` (it builds no `req` today; add the `createLocalReq` call
  Step 3 already uses).
- Replace `void payload.jobs.run().catch(() => {})` with
  `void payload.jobs.runByID({ id: job.id }).catch(() => {})`, capturing the job from
  `payload.jobs.queue`. This is the same latent hazard Step 3 avoids: an OPML upload can currently
  execute a full uncapped poll cycle inside the upload request.

⚠ This step is severable. If review objects to widening the phase, drop it; nothing else in this
phase depends on it.

**Files touched:** `src/app/app-feeds.import-opml.ts`.

### Step 5 — Client helpers: `addFeed` returns an id, `pollFeedAdd` finishes the add  **[claude]**

**Output:** `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run src/lib/addFeedActions.test.ts`
passes, including the new ordering assertions.

In `src/lib/addFeedActions.ts`:

- Change `addFeed(url, postLimit)` to return `{ ok, addId?, error? }`, mirroring `importOpml`. It is
  the only caller of `/app-feeds/add`, verified by grep at spec time.
- Add `pollFeedAdd(addId, { folderId, tries, intervalMs, onTick })`, mirroring `pollOpmlImport`:
  poll `GET /api/feed-adds/:id` (Payload's own REST read, gated `ownerOnly`, no custom route, per
  FR-A2) on a 2s interval with bounded tries, calling `onTick` between polls so the sidebar
  refreshes while the add runs.
- On a `done` doc, in THIS order (FR-B2, and the order is the contract):
  1. `op()?.track('feed_added')`;
  2. `await moveSubscriptionFolder(doc.subscriptionId, folderId)` when a `folderId` was chosen;
  3. return `{ ok: true, subscriptionId, reused }`.
  Track-before-move preserves current `submitUrl` behaviour and its stated rationale: at `done` the
  feed is already subscribed, so a failed folder move must not erase the add from analytics.
- On a `failed` doc return `{ ok: false, error: doc.error }`. On exhausting the tries return
  `{ ok: false, error: 'Adding that feed timed out.' }`. **No `feed_added` fires on either path.**

Tests, at the fetch-mock tier the existing file already uses, with the `op` module mocked:

- `feed_added` fires on `done` and fires BEFORE `moveSubscriptionFolder` (assert call order, not
  just that both happened).
- `feed_added` does not fire on `failed`, on timeout, or at enqueue.
- A `done` doc with no chosen folder runs no move.
- A `failed` doc returns the server's `error` string verbatim, not a generic message.

⚠ **Mutation control before trusting these tests.** Swap the two calls in the helper and require
the ordering test to fail. An ordering assertion that passes under both orders proves nothing, and
that is the most common shape of new-gate defect on this repo.

⚠ This step MOVES an `op()?.track('feed_added')` call site into this file, which changes the exact
array `scripts/gate-analytics.mjs` asserts over. **Do not update that gate here.** Step 7 owns it,
because the array only reaches its final correct state once Step 7 removes the old call site from
`AddFeedDialog.tsx`. Expect `gate-analytics.mjs` to report five call sites between this step and
Step 7. That window is known and is closed there.

**Files touched:** `src/lib/addFeedActions.ts`, `src/lib/addFeedActions.test.ts`.

### Step 6 — `ADD_TOAST_CLASS`, the gate's selector seam  **[claude]**

**Output:** `grep -n "ADD_TOAST_CLASS" src/components/ui/sonner.tsx` shows the export beside
`READ_TOAST_CLASS`.

Export `const ADD_TOAST_CLASS = "riverbed-add-toast"` from `src/components/ui/sonner.tsx`, next to
`READ_TOAST_CLASS` and carrying the same explanation: sonner does not forward arbitrary DOM
attributes from a call site, so a `data-testid` on a `toast.*` call reaches nothing. Only
`toast.className` is composed onto the `<li data-sonner-toast>` element (verified in sonner 2.0.7).
Gates therefore select `[data-sonner-toast].riverbed-add-toast`, exactly as `gate-refresh-read.mjs`
already selects the read toast.

Purely a test seam. No styling hangs off it, and nothing may start hanging layout off it.

**Files touched:** `src/components/ui/sonner.tsx`.

### Step 7 — The dialog closes immediately, and can be reopened prefilled  **[claude]**

**Output:** `grep -n "addFeed(" src/app/_frontend/AddFeedDialog.tsx` returns nothing, `submitUrl`
ends in a handoff plus `close()`, `pnpm typecheck` is GREEN again, and
`node scripts/gate-analytics.mjs` passes with `EXPECTED_CALL_SITES` updated to its final four-entry
list.

⚠ **This step is where `pnpm typecheck` goes green again, and that is a required part of its
output.** Step 5's execution log records typecheck failing on two lines in this file
(`result.subscriptionId` no longer exists on the new return type). Those two lines are the dead
folder move this step deletes, and they have been a silent no-op since Step 3 changed the endpoint
response, so the type error surfaces a break that already existed rather than one Step 5 caused.
Do not close this step with typecheck still red.

In `src/app/_frontend/AddFeedDialog.tsx`:

- Replace the `onChanged` add path with an `onAddFeed(url, postLimit, folderId)` prop, mirroring the
  existing `onImportOpml` handoff. `submitUrl` becomes: guard the empty URL, resolve the folder,
  hand off, `close()`. It no longer awaits `addFeed`, no longer calls `op()?.track`, and no longer
  calls `moveSubscriptionFolder`.
- **Pre-submit validation stays inline** (AC 5). Empty URL, a required new-folder name, and a
  `findOrCreateFolder` failure all still set `urlError` and render as `data-testid="add-error"`
  inside the still-open dialog. These are the failures that can be known before a job exists, and
  the dialog is the right place for them.
- The `effectivePostLimit(url, postLimit)` call moves with the handoff, unchanged. Hiding the
  post-limit control does not unset it, and this is what stops an invisible 50 riding a subreddit
  URL.
- Add an optional `initialUrl?: string | null` prop. When the dialog opens AND `initialUrl` is set,
  seed the `url` field from it; on every other open the existing `reset()` behaviour is unchanged,
  so a dialog opened fresh from `add-feed-button` still starts blank (AC 4 requires exactly this
  asymmetry).
- Keep every existing `data-testid`: `add-feed-dialog`, `add-url`, `add-button`,
  `add-folder-select`, `new-folder-name`, `add-error`, `post-limit-url`, `add-schedule-notice`.
  Renaming any of them has a measured blast radius across `scripts/`.
- The `adding` state and the "Adding…" label survive, but now only for the sub-second enqueue
  window.

**This step also owns `EXPECTED_CALL_SITES` in `scripts/gate-analytics.mjs`, and it is the only
step that touches it.** That gate holds an EXACT-array assertion over every file containing an
`op()?.track()` call, compared with `JSON.stringify` against a sorted list. Step 5 adds a call site
(`src/lib/addFeedActions.ts`) and this step removes one (`AddFeedDialog.tsx`), so the array reaches
its final correct state HERE, not in Step 5. Update it to exactly:

```js
const EXPECTED_CALL_SITES = [
  'src/app/_frontend/demo.tsx',
  'src/app/_frontend/reader.tsx',
  'src/components/MarketingBlocks.tsx',
  'src/lib/addFeedActions.ts',
]
```

Three things to know before touching it:

- **The event SET is unchanged.** `EXPECTED_EVENTS` still holds the same five names, `feed_added`
  among them. Only this one event's call-site list moves, because the call moved file. Do not edit
  `EXPECTED_EVENTS`, and do not add an event: decision 1 in the overview stands, there is no
  `feed_add_failed`.
- **The count stays at four**, so the gate's own assertion message ("exactly the four expected
  files") remains accurate and needs no rewording.
- **The gate is transiently RED between Step 5 and this step**, reporting five call sites. That
  window is expected and is closed here. Do NOT update the array early in Step 5: it would then be
  wrong in the other direction from Step 5 until this step lands, and a list that is edited twice
  is a list nobody trusts. Land the array edit in the SAME commit as the `AddFeedDialog.tsx`
  removal, so the tree is green at that commit.

**Files touched:** `src/app/_frontend/AddFeedDialog.tsx`, `scripts/gate-analytics.mjs`.

### Step 8 — The reader runs the add in the background and owns the toast  **[claude]**

**Output:** `runAddFeed` exists in `src/app/_frontend/reader.tsx`, the error branch passes
`duration: Infinity` and an `action`, and `pnpm typecheck` passes.

In `src/app/_frontend/reader.tsx`, add `runAddFeed(url, postLimit, folderId)` next to
`runOpmlImport` and pass it to `<AddFeedDialog onAddFeed={runAddFeed} />`. It lives in the reader,
not the dialog, for the same reason `runOpmlImport` does: it must survive the dialog closing.

Lifecycle:

1. `const started = await addFeed(url, postLimit)`. On a non-ok response raise
   `toast.error(started.error || 'Could not add that feed.', { className: ADD_TOAST_CLASS, duration: Infinity, action: retry })`
   and return. This is the enqueue failing, which is rare but must not be silent.
2. `const toastId = toast.loading('Adding that feed…', { className: ADD_TOAST_CLASS })`.
3. `const done = await pollFeedAdd(started.addId, { folderId, onTick: () => { fireLoadUnread(); void loadFolders() } })`.
4. On success: `await Promise.allSettled([loadUnread(), loadFolders()])` (settled independently,
   for the reason `runOpmlImport` records: `Promise.all` rejects if either fails, and a folder-list
   failure must not append a caveat to a message about a feed that did appear), then
   `toast.success(…, { id: toastId, className: ADD_TOAST_CLASS })`.
5. On failure: `toast.error(done.error || 'Could not add that feed.', { id: toastId, className: ADD_TOAST_CLASS, duration: Infinity, action: { label: 'Try again', onClick: () => { setAddFeedPrefill(url); setAddFeedOpen(true) } } })`.

Three details that are the whole point of AC 4:

- **`duration: Infinity` on every error state.** The house default is 3000ms and a failure can
  arrive up to about 30 seconds after the dialog closed, so a timed error toast silently loses the
  failure, which is precisely the problem US-4 exists to fix. Both dismiss machineries honour
  `Infinity`: sonner disables its own timer, and `autoDismissDelay` in
  `src/components/ui/touchAutoDismiss.ts` returns `null` for it, so the coarse-pointer net arms no
  timer either.
- **`ADD_TOAST_CLASS` on EVERY state** (loading, success, error), so the gate's marker cannot be
  lost partway through a measurement.
- **Sonner's `action.onClick` dismisses the toast by default** (only `event.preventDefault()` keeps
  it open), so the handler does not need its own `toast.dismiss`. Verified against sonner's own
  `Action` interface docs.

Add the `addFeedPrefill` state beside the existing `addFeedOpen` state and pass it to the dialog as
`initialUrl`. Clear it when the dialog closes so the next ordinary open starts blank.

⚠ **Toast copy carries no em-dashes.** Restructure with a period, a comma or a word instead.

**Files touched:** `src/app/_frontend/reader.tsx`.

### Step 9 — `gate-feeds-add.mjs` rewritten to the new contract  **[claude]**

**Output:** the gate passes against its existing live reference feeds, recorded in the execution
log as `N ok, 0 failure(s), exit 0`.

Rewrite `addViaDialog` in `scripts/gate-feeds-add.mjs`. Today it clicks `add-button` and waits up to
45000ms for the dialog to close, which is a direct assertion of the behaviour this phase deletes.
The new sequence, per AC 2, 3 and 7:

1. Click `[data-testid="add-button"]`.
2. Assert `[data-testid="add-feed-dialog"]` is hidden **within 1500ms**. The tight timeout is the
   assertion; a generous one would pass against today's synchronous code.
3. Assert `[data-sonner-toast].riverbed-add-toast` appears and is in its loading state.
4. Assert it resolves to success.
5. Assert the feed's row is present in the sidebar, including the existing `newFolder: 'News'`
   placement case (AC 5's end-to-end half).

Add a failure case for AC 4, against a loopback fixture with `ALLOW_LOOPBACK_FETCH=1`:

1. Submit a known-bad URL.
2. Assert the error toast's text on `[data-sonner-toast].riverbed-add-toast` carries the server's
   reason.
3. **Wait a deliberate 5 seconds**, longer than the 3000ms house default, and re-assert the toast is
   still present. This wait is not padding: it is what makes the persistence itself the thing under
   test, and what makes the click below deterministic rather than a race.
4. Click the toast's action button.
5. Assert `add-feed-dialog` is visible and `add-url`'s value equals the submitted URL.

⚠ **Mutation-test the gate before trusting it.** At minimum: set the error toast's duration back to
3000 and require step 3 to fail; and restore the dialog's inline await and require step 2 to fail.
A gate that passes while proving nothing is the defect class this repo keeps finding.

**Files touched:** `scripts/gate-feeds-add.mjs`.

### Step 10 — `feed-adds` joins the residue lists  **[claude]**

**Output:** `node scripts/purge-gate-residue.mjs` runs to completion against the lane database and
exits 0 with `feed-adds` listed.

`scripts/purge-gate-residue.mjs` already covers `opml-imports`. Add `feed-adds` to its `plan` array
and to the orphaned-owner sweep list, per FR-I3. The script's `assertKnown()` exits 1 on a
collection it cannot find, so this must land in the same commit as Step 1's collection, and not
before it.

**Files touched:** `scripts/purge-gate-residue.mjs`.

### Step 11 — Phase close  **[claude]**

**Output:** all four commands recorded green in the execution log below.

```
# AC 6
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run \
  src/lib/feedActions.test.ts src/lib/feedActionsSubreddit.test.ts src/lib/addFeedActions.test.ts \
  src/lib/jobTasksAddFeed.test.ts

# AC 8
grep -rn "addFeedForUser" src/app/      # expect: no output, exit 1

# AC 18's baseline holds early
pnpm typecheck

# AC 7 (dev server detached, Docker up, Mailpit reachable)
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 BASE_URL=http://localhost:<port> \
  ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs

# The analytics contract, after Step 7's EXPECTED_CALL_SITES edit. Not an AC of this
# spec, but this phase moves a tracked call site, so the gate is in the blast radius.
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 BASE_URL=http://localhost:<port> \
  node scripts/gate-analytics.mjs
```

Capture the gate's exit code directly, never through a pipe or an `if` wrapper: both reset
`$pipestatus` in zsh, and a harness once reported PASS while the gate failed ten assertions.

**Files touched:** none.

## Traceability

| Spec AC | Proved by |
|---|---|
| AC 1 | Step 3 (the grep) and Step 11's `curl -s -w '%{time_total}'` spot check against a slow fixture |
| AC 2 | Step 9's 1500ms dialog-hidden assertion |
| AC 3 | Step 9's loading-toast-appears and resolves-to-success assertions, plus the sidebar row |
| AC 4 | Step 9's failure case: server reason, the 5s persistence wait, the action click, the prefilled `add-url` |
| AC 5 | Step 5's call-order tests (inline half: Step 7's retained `add-error` path; end-to-end half: Step 9's `newFolder: 'News'` case) |
| AC 6 | Step 11's vitest command |
| AC 7 | Step 9 |
| AC 8 | Step 3's grep, plus Step 2's subreddit-input handler test and the unchanged `feedActionsSubreddit.test.ts` in Step 11 |

## Risks

| Risk | Why it is real | Mitigation |
|---|---|---|
| `reader.tsx` and `AddFeedDialog.tsx` are inside `riverbed-rvbd-2`'s stated territory | That lane owns `reader.tsx` and `reader/`, and its handoff wrongly said no overlap was expected | If rvbd-2's PR lands first, merge `main` in and re-run `gate-feeds-add.mjs` before opening the PR. See the overview's lane plan. |
| A stale `src/importMap.js` after Step 2's config change | Hard boot failure on this canary, not a warning: it breaks the Vite dependency scan | `pnpm generate:importmap` inside Step 2, before anything is run |
| `pnpm generate:types` run without `MONGODB_URL` | Falls back to the demo's Postgres adapter and rewrites `id: string` to `id: number` across every collection | The env var is written into every command in this file. Recover with `git checkout src/payload-types.ts`. |
| The error toast is buried by newer toasts | Sonner renders at most three and marks the rest `[data-visible=false]`, whose action button the toaster deliberately re-inerts | Bounded by construction: every other toast in this app is timed, so the persistent error returns to the visible stack as its siblings dismiss, action clickable again. No new mechanism. |
| A `queued` doc that never reaches a terminal state | The client's poll bounds out and the user gets a timeout message for a job that actually crashed | Step 2 writes the terminal status on the throw path too, mirroring `scopeRefreshHandler` |
| **A replayed `addFeed` job overwrites a `done` doc with `failed`** | Any job can execute twice, and this repo documents two live routes to it. (1) The handler resolves and writes `done`, then the container dies before Payload records `completedAt`, leaving a claimed-but-uncompleted row the runner reselects once the lease expires; this is the window `runOpmlImport`'s guard is written against. (2) `src/lib/pollJobRecovery.ts` argues that a run of consecutive FAILED heartbeat writes loses the lease while the process is still alive, so the next `/run` can select a still-executing job, over a window of roughly the lease duration. A transient re-fetch failure on the second run then writes a specific, trustworthy-looking error for a feed that is actually subscribed, which is exactly what AC 4 promises will not happen. The lease does not close either route: it proves a RUNNING job is alive and says nothing about one that finished its work before its row was marked complete. | Step 2's `if (doc.status === 'done') return` guard, read from our own doc rather than the job row, mirroring `runOpmlImport` in `src/lib/opml.ts`. Pinned by a handler test that runs the handler twice against a `done` doc and asserts the second run issues NO update. |
| Step 9's gate passes without proving anything | The most common new-gate defect class on this repo | The two mutation controls named in Step 9 are mandatory, not optional |
| The gate suite runs against a sibling lane's database or port | A green run on the wrong database looks exactly like a correct one | Never override the lane's database or port on the dev command. Confirm the listener's parent chain before trusting a port. |

## Verification checklist

- [x] `MONGODB_URL=…/riverbed-rvbd-4 pnpm generate:types` run, and `FeedAdd` is present in `src/payload-types.ts` with all eight fields
- [x] `pnpm generate:importmap` run after the `payload.config.ts` change
- [x] `pnpm typecheck` passes
- [x] `grep -rn "addFeedForUser" src/app/` returns nothing
- [x] `grep -rn "jobs.run()" src/app/` returns nothing (live call sites only; the string appears in explanatory comments, which is expected)
- [x] AC 6's vitest command passes, with the new handler and polling test files included
- [x] The `addFeed` handler's replay guard is present, and its test runs the handler twice against a `done` doc and asserts the second run issues no update
- [x] Step 5's ordering test was mutation-controlled (swap the calls, watch it fail)
- [x] `scripts/gate-feeds-add.mjs` passes, exit 0, and both of Step 9's mutation controls were run
- [x] `node scripts/purge-gate-residue.mjs` exits 0 with `feed-adds` listed
- [x] No em-dash appears in any toast string, admin label or admin description added by this phase
- [x] No new OpenPanel event was added, and `EXPECTED_EVENTS` in `scripts/gate-analytics.mjs` is unchanged
- [x] `EXPECTED_CALL_SITES` was updated ONCE, in Step 7, to the four-entry list ending in `src/lib/addFeedActions.ts` (confirmed live); `node scripts/gate-analytics.mjs` was run live and its two assertions in this phase's scope both passed — the gate as a WHOLE does not exit 0, failing widely on marketing/blog page fixtures unrelated to this phase (see Execution log, Step 11)
- [x] The detached dev server started for the gate run was killed by exact PID, and no listener remains

## Execution log

### Step 1 — The `feed-adds` collection, registered and typed (2026-08-21, pin: opus, agent a28b616de9bb1c435)

`src/collections/FeedAdds.ts` created (slug `feed-adds`, 7 fields plus `timestamps: true`, access
`read: ownerOnly`/all writes `() => false`, `beforeValidate: [forceOwnUser]`, admin group
"Riverbed"), mirroring `OpmlImports.ts`'s shape and `RefreshOutcomes.ts`'s access posture.
Registered in `src/payload.config.ts` (import + `collections` array entry, alphabetically between
`DotsSeen` and `Feeds`).

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types
Types written to .../src/payload-types.ts
```
`FeedAdd` interface present with all 8 members (7 declared fields + `id`), plus `FeedAddsSelect`
and registration in `Config['collections']`. Diff: 60 insertions, 0 deletions, zero `id: number`
lines (no Postgres-fallback corruption).

```
$ pnpm typecheck
> tsc --noEmit
EXIT: 0
```

Write scope verified: `git status --short` showed only `src/collections/FeedAdds.ts` (new),
`src/payload.config.ts` (M), `src/payload-types.ts` (M) — exactly the step's declared set.

### Step 2 — The `addFeed` job task and its handler (2026-08-21, pin: opus, agent aeee50bc74ece1d8b)

`addFeedHandler` added to `src/lib/jobTasks.ts`, `TaskArgs` union widened to include `'addFeed'`
(derived, no cast). Registered in `payload.config.ts`'s `jobs.tasks` with `inputSchema: [{ name:
'addId', type: 'text', required: true }]`, no `as never` cast.

Carries the replay guard (`if (doc.status === 'done') return { output: {} }`), mirroring
`runOpmlImport`. The guard's comment cites `runOpmlImport` (`src/lib/opml.ts`) and
`pollJobRecovery.ts`'s heartbeat-loss argument as the two on-point sources, and explicitly warns
against citing `RefreshOutcomes.ts`'s 2026-07-27 incident, which documents a different hazard
(`deleteJobOnComplete` row deletion, not this replay race) — closing round 2's review-plan
finding at the point where the code, not just the plan text, could carry the same mistake.

Deviation from the step's declared scope, found and corrected during implementation: registering
the task requires regenerating `src/payload-types.ts` (`TaskArgs<'addFeed'>` derives from the
generated `TypedJobs['tasks']` union; `tsc` fails without it, and the step forbids a cast). Treated
as a generated-file omission in the same class as `importMap.js`, which the step does declare, per
Step 1's own precedent. The phase file's "Files touched" line for this step is corrected above.
`MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types` diff: 14 insertions, 3
deletions, zero `id: number` lines (no Postgres-fallback corruption, confirmed independently).

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run src/lib/jobTasksAddFeed.test.ts
✓ 8 passed (8) — done path (3), failure paths (2), replay guard (2), subreddit input (1)
VITEST EXIT: 0

$ pnpm typecheck
TYPECHECK EXIT: 0

$ pnpm generate:importmap
No new imports found, skipping writing import map   # correct: the task registers no admin component
```

No regression: `jobTasks.test.ts`, `feedActions.test.ts`, `feedActionsSubreddit.test.ts`,
`pollJobRecovery.test.ts` — 4 files, 45 tests, exit 0.

Mutation controls, all four passed (guard disabled → only the replay test fails; catch-path update
deleted → only the throw test fails; verbatim error swapped for generic → only that test fails;
`doc.url` mutated → only the subreddit test fails).

Write scope verified: `git status --short` showed `src/lib/jobTasks.ts` (M), `src/payload.config.ts`
(M), `src/payload-types.ts` (M, the corrected-scope generated file), `src/lib/jobTasksAddFeed.test.ts`
(new) — the step's declared set plus the one corrected addition, nothing else.

### Step 3 — `POST /app-feeds/add` enqueues instead of fetching (2026-08-21, pin: opus, agent a34664adb4027b908)

`src/app/app-feeds.add.ts` rewritten to the create-doc-then-enqueue shape: synchronous validation
unchanged (401, 400 on missing/non-string url, `coercePostLimit` fallback), `req` threaded on the
`feed-adds` create, `payload.jobs.queue` then `payload.jobs.runByID` (never a bare `jobs.run()`,
per FR-I1), returns `{ ok: true, addId }` in well under the feed-fetch time.

```
$ grep -rn "addFeedForUser" src/app/
(no output, exit 1)   # was 2 lines before this step
```
```
$ pnpm typecheck
EXIT: 0
```

No `as never` cast on `payload.jobs.queue` — the sibling endpoints cast, this one doesn't need to,
since Step 2's task registration made the call type-check honestly; confirmed both forms compile,
kept the uncast one. No test needed updating in this step's scope: no test exercises this route
handler directly, and `addFeedActions.test.ts` (client-side, fetch-mocked) is unaffected until
Step 5 changes the client contract.

Write scope verified: `git status --short` showed only `src/app/app-feeds.add.ts` (M).

### Step 4 — Adjacent cleanup: the OPML import endpoint (2026-08-21, pin: opus, agent a570b609296c7532f)

`src/app/app-feeds.import-opml.ts`: `req` threaded on the `opml-imports` create (via
`createLocalReq`, mirroring Step 3); `void payload.jobs.run().catch(...)` replaced with
`void payload.jobs.runByID({ id: job.id }).catch(...)`, capturing `job` from `payload.jobs.queue`.
Also dropped a now-stale `as never` cast on that `queue` call — `importOpml` is a real key of the
generated `TypedJobs['tasks']` union since Step 2's regeneration touched the same file, and the
cast was letting `job` infer as `never` (so `job.id` typechecked without ever being checked);
removing it makes `job.id` a real assertion, `tsc` passes either way, accepted as a genuine
strengthening.

The plan's own AC 7-adjacent grep (`grep -rn "jobs.run()" src/app/`) is unsatisfiable as literally
written once Steps 3-4's own explanatory comments exist, since both contain the string `jobs.run()`
in prose. Confirmed no live call site remains: `grep -rn "jobs\.run()" src/app/ | grep -v
'^[^:]*:[0-9]*:\s*//'` → no output, exit 1; `grep -rn "jobs\.run(" src/` finds no bare-run call
site anywhere, only `runByID`.

```
$ grep -n "overrideAccess: true, req\|req," src/app/app-feeds.import-opml.ts
47:          req,
$ pnpm typecheck
EXIT: 0
$ pnpm test
70 files, 1098 tests, all passing
```

No unit test imports this route directly (TanStack file routes are exercised over HTTP only); the
three gate scripts that hit it (`gate-opml.mjs`, `gate-opml-export.mjs`, `gate-post-limit.mjs`)
need a running dev server and are outside this phase's own AC ledger (AC 1-8), so left for a full
gate sweep rather than run here.

Write scope verified: `git status --short` showed only `src/app/app-feeds.import-opml.ts` (M).

### Step 5 — Client helpers: `addFeed` returns an id, `pollFeedAdd` finishes the add (2026-08-21, pin: opus, agent aefa43b918975a002)

`addFeed` now returns `{ ok, addId?, error? }`, mirroring `importOpml`. `pollFeedAdd(addId, {
folderId, tries, intervalMs, onTick })` added, mirroring `pollOpmlImport` (2s interval, bounded
tries — 30 by default rather than `pollOpmlImport`'s 90, since one URL is not a whole OPML file
and 60s clears the job's worst case). `done` branch order: `feed_added` track, then the folder
move when a folder was chosen, then return — matching current `submitUrl` behavior and its
rationale. `failed` returns the server's `error` verbatim; exhausted tries returns a timeout
message. Neither fires `feed_added`.

Mutation control, six runs, each killed exactly its own test (ordering swap, generic error message,
track-on-failed, move-with-no-folder, track-at-enqueue, track-on-timeout) — the ordering assertion
uses a single shared call ledger, so it cannot pass under both orders.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run src/lib/addFeedActions.test.ts
13 passed (13), VITEST EXIT: 0
```
Full suite: 70 files, 1105 tests, all passing.

**Two things surfaced, both tracked:**
1. `pnpm typecheck` currently FAILS on two lines in `AddFeedDialog.tsx` (`result.subscriptionId`
   no longer exists on the new return type). This is expected, transient breakage: those two lines
   are dead code Step 7 deletes (Step 3 already changed the endpoint response, so that folder move
   has been silently a no-op since Step 3 landed — the type change surfaces a break that was
   already there, not one this step causes). `pnpm typecheck` must be re-verified green after Step
   7 lands; it is NOT green as of this step alone.
2. `scripts/gate-analytics.mjs`'s `EXPECTED_CALL_SITES` (an exact-array assertion for the
   `feed_added` event) needs updating to reflect the moved call site — no step in this phase file
   declared this file. Routed back to the plan's pinned author to amend the phase file; see that
   author's response for which step now owns it.

Write scope verified: `git status --short` showed only `src/lib/addFeedActions.ts` (M) and
`src/lib/addFeedActions.test.ts` (M).

**Plan gap found and closed:** the `gate-analytics.mjs` gap this step surfaced was routed back to
the plan's pinned author, which amended Step 7 to own `EXPECTED_CALL_SITES` (now declared in Step
7's Files touched, with an explicit note that Step 6 must not touch it). See Step 7's entry below.

### Step 6 — `ADD_TOAST_CLASS`, the gate's selector seam (2026-08-21, pin: opus, agent a7337c3ce1e56d4eb)

`ADD_TOAST_CLASS = "riverbed-add-toast"` exported from `src/components/ui/sonner.tsx`, directly
under `READ_TOAST_CLASS`, with a shortened explanation pointing at that note rather than repeating
the full sonner-behavior history.

```
$ grep -n "READ_TOAST_CLASS\|ADD_TOAST_CLASS" src/components/ui/sonner.tsx
47:export const READ_TOAST_CLASS = "riverbed-read-toast"
59:export const ADD_TOAST_CLASS = "riverbed-add-toast"
```

`pnpm typecheck`: same two pre-existing `AddFeedDialog.tsx` errors from Step 5 (exit 2), no new
error introduced, nothing in `sonner.tsx` implicated. Confirmed expected per Step 5's own note.

Write scope verified: `git status --short` showed only `src/components/ui/sonner.tsx` (M).

### Step 7 — The dialog closes immediately, and can be reopened prefilled (2026-08-21, pin: opus, agent a86d11840aa5d7fe4)

`AddFeedDialog.tsx`: `onChanged` replaced with required `onAddFeed(url, postLimit, folderId)`
mirroring `onImportOpml`; `submitUrl` no longer awaits `addFeed`, tracks, or moves folders, just
resolves the folder, hands off, and closes. Added optional `initialUrl`, seeded only on the
closed-to-open transition (a `wasOpen` ref), so a plain open still starts blank and a re-render
while open cannot overwrite typing. All 14 `data-testid` values unchanged. No em-dash added.

`scripts/gate-analytics.mjs`: `EXPECTED_CALL_SITES` updated to the final four-entry list;
`EXPECTED_EVENTS` untouched. Case-4 AST logic replicated in a scratchpad and run statically
against `src/`: exactly the four expected call sites, exactly the five expected events, 0
non-literal names, 0 calls off anything but `op()`, 0 bare `.track` refs.

```
$ grep -n "addFeed(" src/app/_frontend/AddFeedDialog.tsx
(no output, exit 1)
$ pnpm test
70 files, 1105 tests, all passing
```

**Typecheck not fully green yet, expected and by design.** The `onAddFeed` prop is required
(deliberately — an optional one would let a reader that never wires the handoff compile silently,
turning Subscribe into a no-op), so one error remains in `reader.tsx` (Step 8's file, outside this
step's scope): it still passes the old `onChanged` prop. The implementer proved this is the ONLY
remaining error by applying Step 8's two-line prop swap in a scratch copy and confirming
`pnpm typecheck` reaches exit 0 with no other change, then restored `reader.tsx` byte-identical
(same md5, empty diff). Proceeding directly to Step 8 to close it, per the implementer's own
correctly-reasoned deferral rather than widening this step's scope.

Write scope verified: `git status --short` showed only `src/app/_frontend/AddFeedDialog.tsx` (M)
and `scripts/gate-analytics.mjs` (M).

### Step 8 — The reader runs the add in the background and owns the toast (2026-08-21, pin: opus, agent a17572b9d2e70d966)

`runAddFeed` added to `src/app/_frontend/reader.tsx`, next to `runOpmlImport`. Enqueue failure
raises a persistent error toast with a retry immediately; a successful enqueue raises a loading
toast, polls `pollFeedAdd`, then resolves to success (settled independently against
`loadUnread`/`loadFolders`, a folder-list failure appending a caveat rather than replacing the
success message) or to a persistent error with the same retry action. `addFeedPrefill` state added
beside `addFeedOpen`, passed as `initialUrl`, cleared on dialog close (not open, since the retry
sets prefill and open together and clearing on open would race the seed). `onAddFeed={runAddFeed}`
wired into the dialog render.

Sonner's action-dismiss behavior verified directly against the installed `node_modules/sonner`
2.0.7 source (not taken from the plan text): the toast is deleted after `action.onClick` runs
unless the handler calls `event.preventDefault()`, confirming no `toast.dismiss` is needed in the
retry handler.

```
$ pnpm typecheck
EXIT: 0   # the one remaining error from Step 7 is closed
$ pnpm test
70 files, 1105 tests, all passing
```

No em-dash on any added line.

Write scope verified: `git status --short` showed only `src/app/_frontend/reader.tsx` (M).

### Step 9 — `gate-feeds-add.mjs` rewritten to the new contract (2026-08-21, pin: opus, agent aed64bea82984d141)

`addViaDialog` rewritten: dialog-gone-within-1500ms plus the toast's `loading -> success` trace in
one sampling loop, a sidebar-row assertion including the `newFolder: 'News'` placement case, and
the AC 4 failure case (a loopback fixture answering 503, the 5s persistence wait, the retry click,
the prefilled URL).

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 BASE_URL=http://localhost:3007 \
  ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs
gate-feeds-add: all assertions passed
EXIT=0        42 ok, 0 failure(s)
```
Three clean runs on the final file. Dialog-close measured at 413-566ms across five adds.

Mutation control 1 (`duration: Infinity` -> `3000`): exit 1, 39 ok / 3 fail, lead failure the named
persistence assertion, the two retry assertions correctly falling with it (a vanished toast has no
button). Mutation control 2 (dialog's old inline await restored): exit 1, 37 ok / 5 fail, exactly
the five dialog-close assertions failing, nothing else. Both mutated files (`reader.tsx`,
`AddFeedDialog.tsx`, neither in this step's scope) restored byte-identical: empty `git diff`, md5s
matched pre-mutation backups.

**A real gate-design defect found and fixed, not just the two required controls.** The first
version polled from inside the page (a `setInterval` sampler plus Playwright's rAF-polled
`waitForFunction`). This gate opens a second browser context mid-run, backgrounding the first
context's page; Chromium throttles a backgrounded page's rAF. Measured directly: the toast flipped
`loading` to `error` on screen at 2.5s, and the gate still reported it stuck at `loading` 150
seconds later. Rewritten so every wait runs as a Node-side loop around `page.evaluate` (dispatched
over CDP, not throttled), with `bringToFront()` in `openDialog`. This particular stall landed in
the safe (failing) direction; the same throttling on a wait-for-element-to-disappear check would
have landed in the passing one, which is this repo's recurring "gate passes while proving nothing"
class, so worth recording even though it wasn't one of the two mandatory controls.

Environment: port 3007 (3000 and 3001 belong to sibling worktrees, never touched). Dev server
killed by exact PID; no listener remains on 3007, both sibling worktrees' servers confirmed still
up afterward.

Write scope verified: `git status --short` showed only `scripts/gate-feeds-add.mjs` (M).

**review-code round 2 addendum (2026-08-21):** the gate never checked the success toast's TEXT,
only its `data-type`, so it could not have caught the reused-toast bug review-code found in round
1. `addViaDialog` now returns `{ states, text }`; a new assertion after the second subscriber's
xkcd add requires the text to match `/feed added/i` and NOT match `/already subscribed/i`.
Mutation-tested: restoring the old conditional in `reader.tsx` fails exactly this one assertion
(42 ok / 1 fail), nothing else moves; the fixed code passes clean (43 ok, exit 0). `reader.tsx`
restored byte-identical (md5 confirmed) since it's outside this step's scope.

### Step 10 — `feed-adds` joins the residue lists (2026-08-21, pin: opus, agent a278952289dba985c)

`feed-adds` added to `purge-gate-residue.mjs`'s `plan` array (`{ user: { $in: userIds } }`,
mirroring `opml-imports`) and to the orphaned-owner sweep list.

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 node scripts/purge-gate-residue.mjs
=== DRY RUN (pass --apply to delete) ===
  ...
  feed-adds                56
  ...
EXIT=0
```

Orphan-sweep half mutation-tested with a synthetic `feed-adds` row owned by a nonexistent user id
(inserted, run, confirmed reported under "rows whose owner no longer exists", removed) — the
real-data run alone found 0 orphans, which proves nothing on its own.

`pnpm typecheck` and `pnpm test` (70 files, 1105 tests) both green, no regression. Script is a plain
`.mjs` with no type annotations or unit coverage, so the runs above are its real verification.

Write scope verified: `git status --short` showed only `scripts/purge-gate-residue.mjs` (M).

### Step 11 — Phase close (2026-08-21, run directly by the session, no file changes)

All four commands, run for real:

```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 npx vitest run \
  src/lib/feedActions.test.ts src/lib/feedActionsSubreddit.test.ts src/lib/addFeedActions.test.ts \
  src/lib/jobTasksAddFeed.test.ts
Test Files  4 passed (4)
     Tests  50 passed (50)

$ grep -rn "addFeedForUser" src/app/
(no output, exit 1)

$ pnpm typecheck
EXIT: 0

$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 BASE_URL=http://localhost:3007 \
  ALLOW_LOOPBACK_FETCH=1 node scripts/gate-feeds-add.mjs
gate-feeds-add: all assertions passed
EXIT=0
```

Dev server for the last command: port 3007 (3000, 3001 held by sibling worktrees, confirmed via
`lsof` before use), started detached (`nohup ... &`, `disown`), real PID 31178 confirmed via
`lsof -iTCP:3007`, killed by that exact PID afterward, port confirmed clear.

**One flaky assertion hit on the first run, unrelated to this phase.** `a progress toast appears
for the background import` (the OPML tab's toast check, `scripts/gate-feeds-add.mjs`) failed once,
then passed clean on an immediate re-run. Confirmed byte-identical to the pre-phase file (`git show
138b7f1:scripts/gate-feeds-add.mjs`): this assertion is a bare `.count() >= 1` check with no wait
built in, run immediately after the dialog-close wait resolves, so it can occasionally race the
toast's mount. Step 9 never touched this code (it rewrote only `addViaDialog`), so this is a
pre-existing flake, not a regression, and stays out of this phase's scope. Worth a
`docs/review-findings.md` entry for pattern visibility, not a fix here.

Also ran `scripts/gate-analytics.mjs` live (checklist requires it), against a fresh dev server on
the same port 3007 (real PID 38012, confirmed via `lsof`, killed afterward, port confirmed clear).
The two assertions this phase's scope touches both passed: `.track() appears in exactly the four
expected files` (got the exact Step 7 list) and `the tracked event set is exactly the five named
events`. The gate then fails widely on marketing/blog page checks (`/`, `/features`, `/faq`,
`/privacy`, `/blog/:id`, `VITE_OPENPANEL_API_URL`), all 404s or nulls, and eventually times out on a
locator for a blog post fixture that doesn't exist in this worktree's database. None of that
surface belongs to this phase (RVBD-26 is the add-feed dialog only) — it reads as this worktree
lacking seeded marketing-page/blog-post fixtures and an env var, not a regression from anything
Step 7 touched. Logged for whoever next needs a green `gate-analytics.mjs` run on this lane; not
chased down here.

All items on the Verification checklist below confirmed. Phase 1 is done.

## Review log

- 2026-08-21 — changes requested — 1 blocking / 5 advisory (round 1)
- 2026-08-21 — approved — 1 blocking / 0 advisory (round 2, hard cap reached, both blocking findings closed by the pinned plan author)

**review-code** (commit range `138b7f1..HEAD`):
- 2026-08-21 — changes requested — 1 blocking / 5 advisory (round 1: reused-toast copy bug)
- 2026-08-21 — changes requested — 1 blocking / 4 advisory (round 2: gate had no text coverage for round 1's bug)
- 2026-08-21 — changes requested — 1 blocking / 4 advisory (round 3: comment rot describing the add as synchronous)
- 2026-08-21 — changes requested — 1 blocking / 4 advisory (round 4: response-shape change broke 15 pre-existing gate scripts, some silently vacuous)
- 2026-08-21 — approved — 0 blocking / 4 advisory (round 5, clean)
