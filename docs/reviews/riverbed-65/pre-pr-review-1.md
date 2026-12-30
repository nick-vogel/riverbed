# Pre-PR review: riverbed#65 small bugs on /demo and in the seed and cleanup scripts

**Branch:** `riverbed-65-demo-and-scripts` vs `origin/main` (merge-base `323b64ddd9c1158583a4898c2acfda10ab1bcd81`, `Merge pull request #64 from nick-vogel/riverbed-63-page-feed-links`)
**Reviewed at:** HEAD `c728d88077577aef826ef137acef571a4f3a2b90` (`riverbed#65 Match only test addresses in the waitlist purge rule`), no uncommitted changes and no untracked files at the start, 10 files total, +252 / −19
**Reviewed against:** `nick-vogel/riverbed#65`. No plan or earlier review names it
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6 (1 code-review agent + verify pass)

## What was verified and how

"Base" is the code at the merge-base, which is also `origin/main`. "Live" is this lane's own server, database and mail, with analytics sent to a discard port.

| Check | Method | Result |
| --- | --- | --- |
| Unit suite, typecheck, lint | `pnpm exec vitest run`, `pnpm exec tsc --noEmit`, `pnpm exec eslint` on the changed code files and `scripts/lib` | 153 files, 2,110 tests pass. The others are clean |
| The new tests can go red | The 4 changed test files, run on a copy of the base | All 13 new cases fail there, each in an assertion. The other 90 pass |
| An edited post is kept by an unnamed seed run | Live: one post edited, one edited and unpublished, then the seed | Both unchanged, "left alone" for all 7, exit 0 |
| The same when the lookup fails | Live, through a proxy that answers only the lookup with a 500, a 403 or a page of HTML | Both posts unchanged in all three. The seed tries to create each post, the unique slug refuses it with a 400, exit 1. See finding 2 for how that reads |
| A named slug whose lookup fails | Live, lookup answers 500 | Post unchanged, exit 1 |
| A named slug, healthy | Live, two slugs named | Both written, no other post touched |
| Callers of the two seeds | Every reference in scripts, CI, README and docs | A fresh database still gets every post and page. CI, `gate-features` and `gate-content-restore` now stop on a refused write |
| Purge, dry run against `--apply` | Live, one database state with 4 items, 12 saves, 12 item states, 6 subscriptions, 5 sign-ups, 2 pages, 2 feeds and 2 users. Some rows were reachable only through a fixture feed, an item with a fixture address, an item with no feed, or an owner that is gone | The text from "what remains" to the end is identical, and so are the deleted counts above it. All 8 counts match a direct count after `--apply`. The base's dry run differs in all 8 |
| Waitlist rule | `gate-waitlist` live, then the rule over the rows left in the lane, and over the address shapes of `gate-waitlist`, `gate-account-delete` and `gate-analytics` | Every gate address matches. The rows it leaves out are the three near misses |
| Generator, Node versions | On a copy with every markdown value replaced, started from `/`, on Node 26.3.0 and 24.24.0 | Exit 0, and the fixture is byte for byte the one in the repo. 24.22.3, the lowest version allowed, was not run |
| Generator, what Vite reads | The same copy with a `vite.config.ts` that throws, and `.env` files with marker values | The config is not loaded, no `.env` file is opened, no marker reaches the environment, no file is left behind, and the process ends by itself. Vite does load the repo's own `postcss.config.js` and `postcss-wrap-layer.js`, which hold no values |
| /demo keys | Live in Chromium at 1280 and 390 pixels wide | `j k j m s o` do nothing in Outbox and Recently read, and no row is lost. `j` works at once after a switch back. A prompt left open survives a switch, and Escape closes it in both places. `o` and Escape work on an article |
| /demo with the site drawer | `gate-demo-shortcuts`, live | Pass |
| Other gates, live | `gate-demo-reading`, `gate-demo-modules`, `gate-demo-outbox`, `gate-demo-fixture`, `gate-blog`, `gate-version-orphans` | Pass |
| Not run | The other demo gates, the reader suite, `gate-features`, `gate-account-delete`, `gate-analytics`, a production build | The branch changes no reader or app code outside `demo.tsx`. CI builds it |

**Overall:** all six bugs in the issue are fixed, and each fix was seen working live or on both Node lines. No way was found for the blog seed to overwrite a post that was not named. What is missing is a check on the purge fix: the gate that compares the two modes skips that part on purpose, and its reason is now wrong. The other findings are small.

## Approach decisions

- The purge summary reads `survivors`, as the feed list below it already did. Finding 1 extends the existing comparison in `gate-version-orphans.mjs` and adds no new gate.
- Both seeds try every write, collect what failed, and exit 1 at the end. Finding 2 keeps that and adds two more ways to fail to the same list.
- Slugs on the command line follow the marketing seed: checked before sign-in, and an unknown one stops the run.

## Confirmed Issues

### 1. Nothing checks the purge fix, and the gate that could says it must not — MEDIUM

- **Location:** `scripts/gate-version-orphans.mjs:93-95` and `:106`
- **Attribution:** introduced. The comment was true on `origin/main`, where the two modes did differ. `c119ae2` (`riverbed#65 Let the purge dry run show what --apply leaves`) made it false. `origin/main` has no check of this part either.
- **Real-world trigger:** someone edits the summary in `purge-gate-residue.mjs` and goes back to a live read. Every check stays green, and the comment in the gate tells them that a difference is right. The next person who reads a dry run before `--apply` sees users listed as kept that are then deleted. MEDIUM because the issue asks for this behaviour and nothing holds it. The purge refuses any database that is not local.

**Evidence**

```js
 * ⚠ `what remains` IS EXCLUDED, and must be. It counts what the database still
 * holds, so a dry run legitimately reports more there than an apply does, and
 * including it would make the parity assertion permanently red.
...
      else section = heading === 'what remains' ? null : heading
```

**Failure mode:** the branch's gate was run with the old purge script in place. It passes. With the diff below it fails on the old script in two assertions (the counts, and 3 users against 2), and passes on the branch's script.

**Recommended fix:** compare that section too, with the names of the users. The full diff is `docs/reviews/riverbed-65/repro/finding-1-gate.patch`. Its core:

```diff
- * ⚠ `what remains` IS EXCLUDED, and must be. It counts what the database still
- * holds, so a dry run legitimately reports more there than an apply does, and
- * including it would make the parity assertion permanently red.
- *
@@
-      else section = heading === 'what remains' ? null : heading
+      else section = heading
@@
+  assert(
+    JSON.stringify(keptUsers(dry.stdout)) === JSON.stringify(keptUsers(applied.stdout)),
+    `the dry run names the users the apply run keeps (${keptUsers(dry.stdout).length} vs ${keptUsers(applied.stdout).length})`,
+  )
```

The patch also adds one marked test user, so there is a user to lose.

**Remediation brief**

- **Design intent:** a dry run describes the same operation as `--apply`. Every delete goes through `take`, which records the ids in both modes, and `survivors` is what the database holds minus those ids. The gate runs both modes over one database state and compares what they print.
- **Full surface:** `scripts/gate-version-orphans.mjs:93-95` (comment), `:106` (section), `:148` (`SEEDED` gains `users`), the seed of the test user beside the fixture feed, the new assertion after `:264`, and `:265`.
- **Must preserve:** the check at `:265` that the two reports are not empty. The summary always prints counts, so the patch leaves the `what remains/` keys out of that check. `versionCounts` reads only its own section and is not affected. `clear()` removes the test user by its mark, so an empty CI database stays without users after the gate.
- **Do not touch:** the summary code in `purge-gate-residue.mjs`. It is right.
- **Proof:** on a running lane, `git apply docs/reviews/riverbed-65/repro/finding-1-gate.patch`, then `node scripts/gate-version-orphans.mjs` passes. For the red, put back the old summary with `git show 323b64d:scripts/purge-gate-residue.mjs > scripts/purge-gate-residue.mjs`, run the gate, see two failures, and undo with `git checkout HEAD -- scripts/purge-gate-residue.mjs`. The gate runs `--apply` on the lane's database.

### 2. A dropped connection is not named, and a failed lookup reads as a failed create — LOW

- **Location:** `scripts/seed-blog-posts.mjs:526` and `:533-537`, `scripts/seed-marketing-copy.mjs:110-113`, `:376-388`
- **Attribution:** pre-existing, exposed. `origin/main` has both. `9b7f772` (`riverbed#65 Fail a seed run when a write failed`) names a write that was refused, and leaves these two out.
- **Real-world trigger:** the server restarts or the network drops during a seed run. LOW, because the run still exits 1, nothing is overwritten, and a second run finishes the work.

**Evidence**

```js
const existing = (await api('GET', `/posts?where[slug][equals]=${post.slug}&limit=1&depth=0`, { token })).json?.docs?.[0]
...
console.log(`${existing ? 'updated' : 'created'}  ${post.slug} (${r.status})`)
if (r.status >= 400) failed.push(`${post.slug} (${r.status})`)
```

**Failure mode:**

- Live, with the connection closed on the create: the run ends with `TypeError: fetch failed` and a stack trace. The post is not named and the ones after it are not tried. The issue asks that a failed write is named.
- Live, with a 500 on the lookup: the seed takes the post as missing and prints `created  save-with-why (400)` for a post that exists and was not created. Only the unique slug stops a second copy. The reason for the 400 is not printed.

**Recommended fix:** stop at a lookup that gave no list, and catch a request that got no answer. The full diff for both scripts is `docs/reviews/riverbed-65/repro/finding-2-fix.patch`. For the blog seed:

```diff
+const attempt = (...args) =>
+  api(...args).catch((error) => ({ status: error.cause?.code ?? error.message, json: null }))
@@
-  const existing = (await api('GET', `/posts?where[slug][equals]=${post.slug}&limit=1&depth=0`, { token })).json?.docs?.[0]
+  const found = await attempt('GET', `/posts?where[slug][equals]=${post.slug}&limit=1&depth=0`, { token })
+  if (!Array.isArray(found.json?.docs)) {
+    console.log(`not looked up  ${post.slug} (lookup ${found.status})`)
+    failed.push(`${post.slug} (lookup ${found.status})`)
+    continue
+  }
+  const existing = found.json.docs[0]
@@
-  console.log(`${existing ? 'updated' : 'created'}  ${post.slug} (${r.status})`)
-  if (r.status >= 400) failed.push(`${post.slug} (${r.status})`)
+  if (r.json?.doc) {
+    console.log(`${existing ? 'updated' : 'created'}  ${post.slug} (${r.status})`)
+  } else {
+    console.log(`failed  ${post.slug} (${r.status}) ${JSON.stringify(r.json?.errors ?? '')}`)
+    failed.push(`${post.slug} (${r.status})`)
+  }
```

**Remediation brief**

- **Design intent:** a seed run tries every target, says what happened to each, and exits 1 when any was not done. A post that was not named is written only when the lookup said it does not exist.
- **Full surface:** the lookup, both writes and the failure check in `scripts/seed-blog-posts.mjs:522-538` and `scripts/seed-marketing-copy.mjs:110-113` and `:374-390`. `idFor` has one caller and goes away.
- **Must preserve:** the summary line `<n> of <total> writes failed: <slug> (<status>)` and exit 1, held by `scripts/lib/seed-scripts.test.mjs`. The sign-in steps keep plain `api`, so a server that is down still stops the run at once.
- **Changed on purpose:** a 2xx answer with no document now counts as failed. Payload sends the document with every write that worked.
- **If the fallback fails too:** `attempt` turns a lost connection into a status and does not retry. When the server stays down, every target is listed as failed and the exit is 1.
- **Do not touch:** the unique slug on posts and pages. It is the last guard.
- **Proof:** `git apply docs/reviews/riverbed-65/repro/finding-2-tests.patch`, then `pnpm exec vitest run scripts/lib/seed-scripts.test.mjs`: 4 cases fail. After `git apply docs/reviews/riverbed-65/repro/finding-2-fix.patch` all pass. The fixed scripts were also run live: a named post and a named page are written, and an unnamed run leaves all 7 posts alone.

### 3. No test holds `j` and `k` in Outbox and Recently read — LOW

- **Location:** `src/app/_frontend/demoReading.test.tsx:322-339`, for the guard at `src/app/_frontend/demo.tsx:1348`
- **Attribution:** introduced by `d2d637d` (`riverbed#65 Ignore the list shortcuts on /demo when the list is not shown`). `origin/main` has the bug itself and no test.
- **Real-world trigger:** a later edit moves the guard below the `j` and `k` branch. A visitor who presses `j` in Outbox then comes back to a list with another row selected. LOW, because nothing is marked or opened.

**Evidence:** every case presses `j` and then `m`, `o` or `s`, and asserts only what the second key did. `k` is never pressed.

**Failure mode:** with the guard moved below that branch, all 41 tests in the file pass.

**Recommended fix:** `docs/reviews/riverbed-65/repro/finding-3-tests.patch`, inside the same `describe.each`:

```diff
+  it.each(['j', 'k'])('%s moves no hidden selection', async (key) => {
+    await renderDemo()
+    fireEvent.click(screen.getByTestId(nav))
+    await waitFor(() => expect(screen.queryByRole('heading', { name: STORY })).toBeNull())
+    fireEvent.keyDown(document, { key })
+
+    fireEvent.click(screen.getByTestId('feed-row-all'))
+    expect((await screen.findByTestId('unread-list')).getAttribute('aria-activedescendant')).toBeNull()
+  })
```

**Remediation brief**

- **Design intent:** `items` is always the unread list. The other two views draw their own lists, so a key that acts on `items` acts on something nobody sees. Escape stays above the guard because a prompt can be left open across a switch.
- **Full surface:** the test file only.
- **Must preserve:** the six cases that are there. They fail on the base.
- **Do not touch:** the guard and its place in `demo.tsx`.
- **Proof:** `git apply docs/reviews/riverbed-65/repro/finding-3-tests.patch`, then `pnpm exec vitest run src/app/_frontend/demoReading.test.tsx` passes. Move the guard line below the `if (e.key === 'j' || e.key === 'k')` block, and the 4 new cases fail.

### 4. Comment hygiene — LOW (aggregated)

The first entry is new on this branch. In the others the text is on `origin/main` too, and this branch made it wrong.

- `scripts/lib/seed-scripts.test.mjs:15-16`: "For the marketing pages the `request` job in CI shows that: it seeds a real database and runs `gate-features.mjs` on it." → "For the marketing pages, the `request` job in CI seeds a real database and fails on a refused write. `gate-features.mjs` reads the features page back, and only `pnpm gate:site` runs it, by hand." No CI job runs `gate-features.mjs`.
- `scripts/gen-demo-markdown.mjs:15`: "not run in CI" → "CI runs it only on a copy, in `scripts/lib/gen-demo-markdown.test.mjs`".
- `scripts/gen-demo-markdown.mjs:21-25`: the paragraph on the Node version says the limit is fine because the script is local only → "Imports `demoData.ts` directly, which every Node version in `package.json` can do."
- `docs/plans/riverbed-v1-phase-6-deploy.md:819` and `:1368`: "Both are idempotent upserts by slug" → "The marketing seed writes every page again. The blog seed creates only the posts that are missing." The advice there to run them again after a partial failure still holds.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- `/reader` has the same shortcut bug in Outbox, Settings, Manage feeds and Account: true, and already item 4 of `nick-vogel/riverbed#53`. Not part of this issue.
- The blog seed could overwrite a post when the lookup fails: no. An update needs the id from the lookup, and a create is refused by the unique slug. Proved live with four kinds of bad answer.
- The seed would publish a post that was unpublished in the admin: no. It is found and left alone. Proved live.
- `gate-features` now stops when any of the four pages is refused: wanted. It used to go on with a page that was not written.
- `survivors` loads every id for a count: the script already does this for the same collections.
- Vite's `runnerImport` could read env files: no. It turns env files and the config file off itself, and the marker test agrees. The `configFile: false` in the script is not needed and does no harm.
- The effect in `demo.tsx` could still hold the old view right after a switch: no. `view` is in its dependency list, and `j` works at once after a switch at both widths.

## Minor / nits

- A post whose slug was changed, or that was deleted in the admin, is created again by an unnamed run. That was so before, and it follows from "creates each post that is missing". The header could say it.
- `/^gate-/i` still matches a real address that starts with "gate-". Every address the gates send ends in `example.com` or `riverbed.test`, so this part of the rule could go, with its line in the test.
- The closing hint of the blog seed names the first post it left alone, without `BASE_URL`. After a run against another server, the pasted line goes to the local one.

## Test quality

Tests added: 13. Green against the base: 0. Tautology shapes found: 0. Removal tests: 0. The seed tests run the real scripts against a stand-in that keeps rows, and say what it cannot show, with one wrong claim (finding 4). The generator test compares with the fixture in the repo. The purge change has no test (finding 1), and `j` and `k` are not covered (finding 3).

## Before opening the PR

- **CI readiness:** unit suite, typecheck and lint are green. `gate-version-orphans` passes live.
- **Commit hygiene:** six commits, one per bug. This folder is the only addition of the review.
- **Likely reviewer asks:** a check for the purge fix (finding 1).

## Verdict

**Ready after finding 1.** It is the one finding to fix before the PR opens. Findings 2, 3 and 4 are small and can go in the same pass or a follow-up. No HIGH finding. All six "Done when" points hold, with one gap in point 4: a write that fails because the connection dropped gives a non-zero exit but is not named (finding 2).

## Remediation: 2026-12-29

This pass covers finding 1 only. Findings 2, 3 and 4 are LOW and stay open.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 1 (MEDIUM) | `e54c69f` riverbed#65 pre-PR review 1 finding 1: Compare what remains in the purge gate | red to green: `node scripts/gate-version-orphans.mjs`, with the purge script from `323b64d` and then with the one on the branch | 1 | proved by execution |

The comment that was added says why the user addresses are not in `reportedCounts`: the purge prints them with no count. The wrong comment about "what remains" is gone.

### What was run on the fix

- The gate on this lane's database: 2 failures with the old purge script (the counts, and 3 users against 2), and a pass with the script on the branch.
- The gate on an empty database that the server had just set up (43 collections, no rows), as in CI: 2 failures with the old script (1 user against 0), and a pass with the script on the branch. No row was left after it.
- The gate on this lane's database after `gate-waitlist`, `gate-refresh` and `access-matrix` had left rows in it: a pass, with 5 test users deleted and the same 2 kept.
- `gate-fixture-widening`, `check-indexes` and `gate-account-delete`, which use the same script or taxonomy: a pass.
- Typecheck, lint, `gate-optimistic-sources` and the full unit suite (153 files, 2,110 tests): a pass. The number of unit tests is the same as before, because the fix is in a gate.
