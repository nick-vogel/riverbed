# Pre-PR review: riverbed#34 Fix gate checks that can't fail, part 1

**Branch:** `riverbed-34-gate-checks-1` vs `origin/main` (merge-base `d3c837d9497f33a6229a5afd27f0fa74293e143d`, "Merge pull request #17 from nick-vogel/ci-node-modules-cache")
**Reviewed at:** HEAD `5d993034532df17e822efc203a444894db1c8f2f` ("riverbed#34 reader gates: assert the step each check depends on") + 0 files with uncommitted changes, 0 untracked files, 26 files total, +243 / −241
**Reviewed against:** `nick-vogel/riverbed#34` (body, no comments), `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules in `~/.claude/rules/` and `~/.claude/docs/review/rules/`. No earlier review doc exists for this issue. Run with `--fresh`.
**Date:** 2026-12-28
**Reviewer:** 2 code-review agents + verify pass

## What was verified and how
| Check | Method | Result |
| --- | --- | --- |
| Syntax | `node --check` on the 26 changed files | Pass |
| Typecheck | `pnpm typecheck` | Pass |
| Typed lint | `pnpm lint` | Pass. It does not cover `scripts/**/*.mjs`, so it says nothing about this diff |
| Unit suite | `pnpm exec vitest run` | Pass, 122 files, 1703 tests |
| Static gates | `gate-capture-consumers.mjs`, `gate-module-boundary.mjs`, `gate-emdash-oracle.mjs` | All pass |
| `gate-capture-consumers.mjs`, mutated | `repro/capture-consumers-gaps.sh` | The control goes red. Two of three mutations are missed (Finding 2). The proposed fix catches both |
| Marketing audit in `gate-a11y.mjs` | `repro/a11y-hidden-sections.mjs`: axe on the real `MarketingLayout`, `MarketingBlocks` and `globals.css`, with blocks copied from the seed and shortened | 8 of 10 scroll-in sections are invisible to axe across `/` and `/features`. One hides a real failure (Finding 1, Finding 4) |
| `pnpm gate:reader` membership | The runner's two selection rules applied at base and at HEAD | 76 members at both, same list |
| `pnpm gate:demo` membership | It selects by file name, and no file was added, removed or renamed | Unchanged |
| App behaviour | `git diff --name-only` | Only `scripts/gate-*.mjs` changed |
| Each removed assertion | Read against the app code it names | None was a working check (see Dismissed) |
| Remaining checks that cannot fail | Pattern scan of the 26 files for a wait followed by the same assertion, and for skips, then read by hand | 6 found (Finding 3). The scan is a heuristic and can miss other shapes |
| Browser and database gates, `pnpm gate:reader`, `pnpm gate:demo` | Not run: they need this lane's app server and Mailpit, and a review starts no infrastructure | Not run. 25 of the 26 changed files are such gates, so whether they pass today rests on reading |
| `pnpm build` | Not run: it writes into the live worktree, and no app code changed | Not run |

**Overall:** The branch does what it sets out to do in most places. The removed checks could not fail, and the replacements are real. Three MEDIUM findings remain, all of the kind the issue describes: two gates still report more than they checked, and six checks in the edited files still cannot fail. Fix those, then run the changed gates against a live lane before the PR, because this review could not.

## Approach decisions
- **A wait followed by an assertion of the same thing:** make the wait's outcome the assertion, `.then(() => true).catch(() => false)` and then `assert(outcome, ...)`. Precedent: `reachesCount` in `scripts/gate-demo-optimistic.mjs` and `listShown` in `scripts/gate-mobile.mjs`, both from this branch.
- **A check on a store or control the case never populates, where another case proves the same rule with real data:** delete it. Precedent: this branch removed the fresh-account API-token check from `gate-account-delete.mjs` in `5355f0d`.
- **A gate that audits a page with scroll-in sections:** use a `reducedMotion: 'reduce'` context. Precedent: `scripts/gate-video-embed.mjs:124`.
- **A unit test for a static gate:** run the gate in a temporary copy of `src/`, `video/` and `scripts/` with one line added, because the gate anchors itself to its own checkout. `scripts/lib/gate-capture-consumers.test.mjs`, after the spawned-process tests in `scripts/lib/run-child.test.mjs`.

## Confirmed Issues

### 1. The accessibility audit cannot see most of the home and features pages — MEDIUM
- **Location:** `scripts/gate-a11y.mjs:163-177`
- **Attribution:** pre-existing, exposed. The light audit had the same blind spot at base. `26bac9f` ("riverbed#34 a11y: audit real rows, real pages and both themes") adds the dark pass and reports it as clean.
- **Real-world trigger:** any contrast or naming mistake in a section below the first screen. One exists today: a visitor in dark theme on https://riverbedfeed.com/features meets Finding 4, and this gate reports the page as passing.

**Evidence**
```tsx
<div ref={ref} className={`rb-reveal ${visible ? 'is-visible' : ''} ${className}`}>
```
```css
.rb-reveal { opacity: 0; transform: translateY(16px); }
```
That CSS is inside `prefers-reduced-motion: no-preference`, and `visible` turns true only when the section scrolls into view. The gate never scrolls, and axe's contrast rule skips text at opacity 0.

**Failure mode:** executed, at the gate's 1280x900 viewport:
```
/features dark motion=no-preference: 3/4 sections at opacity 0; serious/critical: 0
/features dark motion=reduce: 0/4 sections at opacity 0; serious/critical: 1
/ dark motion=no-preference: 5/6 sections at opacity 0; serious/critical: 0
```
The seeded pages carry more content than the copied blocks, so the counts on a live page can differ.

**Recommended fix**
```diff
-    const c = await browser.newContext({ viewport: { width: 1280, height: 900 } })
+    const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
@@ after the mainCount assertion
+    const unseen = await p.$$eval('.rb-reveal', (els) => els.filter((el) => getComputedStyle(el).opacity === '0').length)
+    assert(unseen === 0, `${path} (${theme}): every section is visible to the audit (${unseen} at opacity 0)`)
```
Change only the marketing context at line 165. The `/login` context at line 142 has no scroll-in sections.

**Remediation brief**
- **Design intent:** `Reveal` in `src/components/MarketingBlocks.tsx` fades each marketing section in as it scrolls into view. Visitors who prefer reduced motion see every section at once. The audit must see every section of each page in both themes. The new assertion keeps the audit from going blind again if the reveal mechanism changes.
- **Full surface:** `scripts/gate-a11y.mjs:165` (the context) and `:171-172` (where the new assertion goes). `MarketingBlocks.tsx:619` must change with it or before it, or the gate goes red (Finding 4).
- **Must preserve:** the status, single `<main>` and theme assertions in the same loop, and the `payload-theme` init script. One behaviour is dropped on purpose: the hero video is audited in its reduced-motion state (poster and play button), not while autoplaying. `scripts/gate-video-embed.mjs` covers the autoplay state.
- **Do not touch:** the 200-status assertion and its seed instruction (see Dismissed).
- **Proof:** `node docs/reviews/riverbed-34/repro/a11y-hidden-sections.mjs` exits 1 now and 0 once Finding 4 is fixed. It proves the mechanism and the colour, not the gate itself. For the gate, on a live seeded lane, run `pnpm gate gate-a11y`: with this fix alone `/features (dark)` fails on `color-contrast`, and with Finding 4 fixed it passes.
- **Escalation:** the issue says "No app behaviour changes", and this fix needs a one-word colour change in the app. Nick decides whether Finding 4 rides in this PR (recommended) or lands first under its own issue.

### 2. The converter check says it scans every bundled file, and misses two ways in — MEDIUM
- **Location:** `scripts/gate-capture-consumers.mjs:83-110`
- **Attribution:** introduced for the claim, pre-existing for the gap. `62277d2` ("riverbed#34 capture consumers: scan every file each bundle reaches") adds the comment "EVERY FILE EACH ENTRY REACHES IS SCANNED". The base scanned only the entry files, so coverage did grow.
- **Real-world trigger:** someone moves part of `video/Walkthrough.tsx` into a file beside it and imports the converter there, or adds a re-export of `turndown` to a shared module. Both are rare. This is MEDIUM because the issue's first requirement is that breaking what a check names turns it red, and both breaks were run and stayed green. The product is correct today.

**Evidence**
```js
...src.matchAll(/^\s*import\s[^'"]*from\s*['"]([^'"]+)['"]/gm),
```
```js
'video/Walkthrough.tsx',
...specifiersOf(readFileSync('video/Walkthrough.tsx', 'utf8'))
  .filter((s) => s.startsWith('../src/'))
  .flatMap((s) => reachedFrom(`${s.slice(3)}.ts`)),
```
The pattern has no `export ... from`. `Walkthrough.tsx` also imports `./constants` and `./palette`, which are never opened.

**Failure mode:** executed with `repro/capture-consumers-gaps.sh`:
```
ok: control: captureTemplate.ts imports turndown (exit 1)
WRONG: captureTemplate.ts re-exports turndown (exit 0, wanted 1)
WRONG: video/palette.ts imports the converter (exit 0, wanted 1)
```

**Recommended fix** (run against the same script: all four cases correct)
```diff
-import { readFileSync } from 'node:fs'
+import { existsSync, readFileSync } from 'node:fs'
@@
-    ...src.matchAll(/^\s*import\s[^'"]*from\s*['"]([^'"]+)['"]/gm),
+    ...src.matchAll(/^\s*(?:import|export)\s[^'"]*from\s*['"]([^'"]+)['"]/gm),
@@
+const resolveTs = (base) => ['.ts', '.tsx'].map((ext) => base + ext).find((path) => existsSync(path)) ?? base
+const videoFiles = ['video/Walkthrough.tsx']
+for (const file of videoFiles) {
+  for (const s of specifiersOf(readFileSync(file, 'utf8')).filter((s) => s.startsWith('./'))) {
+    const path = resolveTs(`video/${s.slice(2)}`)
+    if (!videoFiles.includes(path)) videoFiles.push(path)
+  }
+}
 const BROWSER_BUNDLED = {
@@
-    'video/Walkthrough.tsx',
-    ...specifiersOf(readFileSync('video/Walkthrough.tsx', 'utf8'))
+    ...videoFiles,
+    ...videoFiles
+      .flatMap((file) => specifiersOf(readFileSync(file, 'utf8')))
       .filter((s) => s.startsWith('../src/'))
-      .flatMap((s) => reachedFrom(`${s.slice(3)}.ts`)),
+      .flatMap((s) => reachedFrom(resolveTs(s.slice(3)))),
```
Then change the comment at lines 85-87 to say the video is entered through its own files and the `src/` modules they import.

**Remediation brief**
- **Design intent:** `articleToMarkdown` and `turndown` are server-only and must not enter a browser bundle. `scripts/measure-module-graph.mjs` lists the `src/` files an entry reaches, following imports, re-exports and the `@/` alias, but it drops packages. The gate then looks in each listed file for the two names. It cannot walk `video/`, so the gate walks that folder itself.
- **Full surface:** `scripts/gate-capture-consumers.mjs:25`, `:83-87` (comment), `:88-94`, `:100-110`. The header at `:15` is in Finding 6.
- **Must preserve:** `bundled.includes(file)`, which turns an empty tool answer into a failure, and the `CAPTURE_BUILDERS` assertion. `resolveTs` returns the bare path when no file matches, so an unresolved local import throws and names the path instead of being skipped.
- **Do not touch:** `scripts/measure-module-graph.mjs`. `gate-module-boundary.mjs` depends on its output.
- **Proof:** `bash docs/reviews/riverbed-34/repro/capture-consumers-gaps.sh` exits 1 now and must exit 0. It tests the working copy of the gate in a scratch worktree.

### 3. Six checks in the edited gates still cannot fail — MEDIUM
- **Location:** `scripts/gate-chrome.mjs:191`, `scripts/gate-blog.mjs:261`, `scripts/gate-features.mjs:324`, `scripts/gate-features.mjs:403`, `scripts/gate-account-delete.mjs:637`, `scripts/gate-demo-stateless.mjs:114-118`
- **Attribution:** pre-existing, untouched. `git show d3c837d:<file>` holds all six. The issue lists these gates and asks for every such check to be fixed or removed, so they are unfinished scope and not a regression.
- **Real-world trigger:** none for a reader of the app. MEDIUM because the issue's first two requirements are not met while they stand. For the first four, a real break still turns the gate red, because the wait above throws. What is lost is the named result.

**Evidence**

Four repeat the wait directly above them:
```js
await page.waitForSelector('[data-testid="passkey-banner"]', { state: 'detached', timeout: 8000 })
assert((await page.$('[data-testid="passkey-banner"]')) === null, 'banner gone after dismiss')
```
One counts a store the case never fills, beside the `account` check this branch did repair:
```js
assert((await db.collection('passkey').countDocuments({ userId: anyId(baId) })) === 0, `passkey: ${pkBefore} row(s) before, 0 after (keyed by userId)`)
```
One is a skip. `/demo` does not render the control, so the block never runs, and its comment still says the click "guards" something:
```js
const themeOpt = page.locator('[data-testid="reader-theme-dark"]')
if (await themeOpt.count()) {
```

**Failure mode:** stop deleting passkeys on account deletion, and the `identity` case still prints "passkey: 0 row(s) before, 0 after" as ok. Replace the demo's no-op theme setter with one that writes storage, and `gate-demo-stateless.mjs` stays green, because nothing clicks it. Both read from the code, not run.

**Recommended fix**

For the four repeated waits, make the wait the check. `gate-chrome.mjs`:
```diff
-await page.waitForSelector('[data-testid="passkey-banner"]', { state: 'detached', timeout: 8000 })
-assert((await page.$('[data-testid="passkey-banner"]')) === null, 'banner gone after dismiss')
+const bannerGone = await page
+  .waitForSelector('[data-testid="passkey-banner"]', { state: 'detached', timeout: 8000 })
+  .then(() => true)
+  .catch(() => false)
+assert(bannerGone, 'banner gone after dismiss')
```
Do the same at `gate-blog.mjs:260-261`, `gate-features.mjs:323-324` and `gate-features.mjs:402-403`, keeping each selector, state and message.

In `gate-account-delete.mjs`, delete line 617 (`pkBefore`), lines 623-626 (its comment and `console.log`) and line 637, and take "passkey" out of the `runIdentity` comment at lines 567-569, adding that the `isolation` case covers it.

In `gate-demo-stateless.mjs`, delete lines 87-118: the comment and the conditional click.

**Remediation brief**
- **Design intent:** each printed "ok" must be a result the app could have failed. A wait that throws gives a stack trace, where a named check gives the rule that broke.
- **Full surface:** the six sites above and, in `gate-account-delete.mjs`, lines 567-569, 617, 623-626 and 637.
- **Must preserve:** passkey deletion stays proved by `runIsolation` in `gate-account-delete.mjs` (`:888`, `:920`, `:942`), which enrols a real passkey. The missing theme control on `/demo` stays proved by `gate-demo-shell.mjs:156`. In `gate-features.mjs`, the `aria-current` check at `:325` stays.
- **Do not touch:** `gate-demo-optimistic.mjs:88` and `:113`, and `gate-chrome.mjs:192` (see Dismissed).
- **Proof:** no command shows this offline. On a live lane, run `pnpm gate gate-chrome`, `pnpm gate gate-blog`, `pnpm gate gate-features`, `pnpm gate gate-account-delete` and `pnpm gate gate-demo-stateless`, and all must pass. To see one go red by name, comment out the "Do not ask again" click in `gate-chrome.mjs:189` for one run: it must print `FAIL: banner gone after dismiss`.

### 4. One label on the dark features page is too low in contrast — LOW
- **Location:** `src/components/MarketingBlocks.tsx:619`
- **Attribution:** pre-existing, untouched. `git show d3c837d:src/components/MarketingBlocks.tsx` holds the same line, and this branch changes no app code.
- **Real-world trigger:** a visitor in dark theme on https://riverbedfeed.com/features, at the "The keep" label. LOW because it is one short label and it misses by a small margin.

**Evidence**
```tsx
className={`mb-3 text-xs font-bold tracking-[0.1em] uppercase ${emberRow ? 'text-ember-strong' : 'text-primary'}`}
```
**Failure mode:** axe reports 4.1:1 (`#b4601c` on `#0c1417`, 12px bold) where 4.5:1 is required.

**Recommended fix**
```diff
-${emberRow ? 'text-ember-strong' : 'text-primary'}
+${emberRow ? 'text-ember-text' : 'text-primary'}
```
Tested in a scratch copy: the repro then reports no violation on either page in either theme.

**Remediation brief**
- **Design intent:** `src/globals.css` has two tokens. `--ember-strong` is a fill dark enough for white text. `--ember-text` is ember used as text. They are the same colour in light, so only dark changes.
- **Full surface:** line 619 is what Finding 1 needs. The same mistake, small text in `text-ember-strong`, is also at `src/components/BlogIndex.tsx:124`, `src/components/BlogIndex.tsx:141`, `src/components/BlogPost.tsx:26` and `src/components/BlogPost.tsx:102`. Those were found by search and not measured, and no gate audits `/blog`. Put them in a follow-up issue unless Nick widens this one.
- **Must preserve:** `MarketingBlocks.tsx:636` and `:478` colour icons, and `:698` colours large text, where 3:1 is enough. Leave them.
- **Proof:** `node docs/reviews/riverbed-34/repro/a11y-hidden-sections.mjs` exits 1 now and must exit 0.
- **Remediation scope:** needs Nick's decision first, because the issue rules out app changes (Finding 1, Escalation).

### 5. The blog gate will fail on a correct app after two more posts — LOW
- **Location:** `scripts/gate-blog.mjs:141-145`, with the fixture date at `:105`
- **Attribution:** introduced by `1b331f8` ("riverbed#34 blog, RSS and features: check what the page renders"). The old check found the title in the page's loader data, which holds every post.
- **Real-world trigger:** two more published posts dated after 15 June 2026, from the seed script or left by a killed run. LOW because the failure is loud and no user meets it.

**Evidence**
```js
featured: true,
body: bodyWithCode,
publishedDate: '2026-06-15T00:00:00.000Z',
```
**Failure mode:** `/blog` shows one lead and 9 cards. All 7 seeded posts are newer than the fixture, one of them takes the lead, and the gate's second fixture is a day newer. That makes this post the 8th card. Two more newer posts make it the 10th, on page 2, and the title and card checks both fail. Worked out from the sort order and page size, not run.

**Recommended fix**
```diff
-        publishedDate: '2026-06-15T00:00:00.000Z',
+        publishedDate: new Date().toISOString(),
```
**Remediation brief**
- **Design intent:** `getPublishedPostsFn` sorts by `-publishedDate`, and `BlogIndex` gives the lead slot to the first post with `featured: true`. The newest featured post is always the lead, however many posts exist.
- **Full surface:** `scripts/gate-blog.mjs:105` only.
- **Must preserve:** `pub2` keeps its older date, so the post still has a neighbour for the navigation check. The `cardsShown === 9` check does not depend on which post leads.
- **Do not touch:** the fixture dates in `gate-canonical.mjs` and `gate-blog-rss.mjs`. Neither reads the `/blog` page order.
- **Proof:** on a live lane, publish two posts dated today, then run `pnpm gate gate-blog`. It fails now and must pass after.

### 6. Comment hygiene — LOW (aggregated)
- `scripts/gate-capture-consumers.mjs:15` — "no browser-bundled consumer imports the server-only converter" → "no browser-bundled consumer reaches the server-only converter"
- `scripts/gate-cold-arrival.mjs:12` — "an SSR-seeded list that a mount effect blanks" → "an SSR-seeded list that is gone once the page settles" (the pass waits for the network to go quiet, so it cannot see a brief blank)
- `scripts/gate-favicons.mjs:230-231` — the edited line runs past the rest of the block → re-wrap it
- `scripts/gate-demo-reading.mjs:112` — a bare `//` left when the note below it was removed → delete the line
- `scripts/gate-features.mjs:197-202` — keep the first two sentences on escaping, delete the last one ("The raw comparison that stood here therefore reported...") because it describes the old code
- `CLAUDE.md:186` — "Two suite members need analytics env that no worktree has, and one needs seeded content." → "... and two need seeded content.", and name `gate-a11y.mjs` with `node scripts/seed-marketing-copy.mjs` in the last sentence of that item

## Needs Further Investigation
### A. The changed browser gates pass on the current app
Reading found no reason they would fail. Confirm with a live lane: seed with `node scripts/seed-marketing-copy.mjs` and `node scripts/seed-blog-posts.mjs`, then run `pnpm gate:reader` and `pnpm gate:demo`, and run on their own the five changed gates that neither suite selects: `pnpm gate gate-blog`, `pnpm gate gate-blog-rss`, `pnpm gate gate-features`, `pnpm gate gate-opml` and `gate-c-limits` (two modes with a server restart between them, described in its header).

## Reviewed and Dismissed
- `gate-analytics.mjs`, zero beacons without JavaScript, removed. No client code runs in that context and the app renders no `<noscript>` pixel, so it could not fail. The 200-status check stays.
- `gate-cold-arrival.mjs`, three checks removed. Page code cannot run before the document arrives. The "stranger" string was never stored. "A cold load makes no list request" was false: `reader.tsx:2541-2556` calls `loadUnreadOnMount()` on mount, as the new comment says.
- `gate-kick-outcome-latency.mjs`, "finished inside the window", removed. The polling loop stops at that same window, so a slow job already fails `tJob !== null`.
- `gate-account-delete.mjs`, fresh-account API-token check, removed. This case creates no token, so there was nothing prior to see. The cascade and isolation cases create one.
- `gate-account-delete.mjs`, planted `account` row. The id type matches the counting query, and no unique index on `account` was found in the repo.
- `gate-opml.mjs`, `reused === 3 && skipped === 1`. Matches the import code and the fixture. The second pass fetches three live hosts again, as the first already does.
- `gate-c-limits.mjs`, exactly the 6th attempt. `src/lib/auth.ts:122` allows 5 per hour, and the run clears the counters first.
- `gate-blog.mjs`, `cardsShown === 9`. The lead has its own test id, and 10 filler posts guarantee a second page.
- `gate-a11y.mjs` fails on a database with no marketing pages. That is what the issue asks for, and the comment names the seed script. `CLAUDE.md` needs the matching line (Finding 6).
- `gate-demo-reading.mjs`, the `104` scan now strips comments. All manifest paths exist, only `reader/shared.ts` carries it in code, and no scanned file has a `104` after a URL.
- `gate-keyboard.mjs`, switch to Triage and back. The mode is a saved user setting, the gate restores River before any reload, and the later `j` still lands on an unread row.
- `gate-mobile.mjs`, flow 3 label. Opening an article does not mark it read, and marking it keeps the sheet open.
- `gate-folders.mjs`, exactly one folder for B. Nothing seeds folders for a new user, and B makes none earlier.
- `gate-demo-optimistic.mjs:88` and `:113`, "still in flight at that moment". These follow another read of the page, so a mark that settled early would fail them.
- `gate-chrome.mjs:192`, "prompt gone after dismiss". The wait above it is on the banner, not the prompt.

## Minor / nits
- `gate-demo-optimistic.mjs:84,106,156`, `gate-demo-reading.mjs:756` and `gate-mobile.mjs:174` pass `{ timeout }` as the second argument of `waitForFunction`, which is the function's argument. The wait uses the 30 s default. The new `reachesCount` passes it correctly.
- `gate-c-limits.mjs:69`: `s !== 429` also accepts five server errors. `s === 200` would be stricter.
- `gate-kick-outcome-latency.mjs:295`: the null branch of `jobElapsed` is now unused. Inline `tJob - kickAt` at `:313`.
- `gate-demo-reading.mjs:29`: `readdirSync` is imported and unused, also at base.
- `gate-layout-coercion.mjs:275-278`: the new wait counts any read of `/api/users/me`, not the rewritten one. Correct today.
- `gate-demo.mjs`, zero-import scan of `captureDefaults.ts`: a line that starts with `export ... from` passes it. Finding 2's fix covers the converter case.

## Test quality
The branch adds no unit tests, so the base-checkout run does not apply. The gates are the tests here, and each changed assertion was read for the shapes in the tautology audit. Findings 1, 2 and 3 are the result. No removal test was added.

## Before opening the PR
- **CI readiness:** typecheck, lint, the unit suite and the three static gates pass. CI runs none of the 26 changed gates, so a green CI run says nothing about them.
- **Commit hygiene:** the tree is clean apart from this folder. Commit it as `riverbed#34 pre-PR review 1`.
- **Likely reviewer asks:** the output of a live run of the changed gates, and for each changed check, what was broken to see it go red. The commits have no bodies, so that evidence is recorded nowhere yet.

## Verdict
**Not ready.** Fix Findings 1, 2 and 3 first, and run the changed gates on a live lane. Finding 1 needs Nick's decision on Finding 4. Findings 5 and 6 are small enough to ride along and can also be follow-ups.

## Remediation — 2026-12-28
Scope: findings 1, 2 and 3, plus finding 4's one-word colour change, which finding 1 needs. Findings 5 and 6 were left out of this pass.

| Finding | Commit | Proof | Comments added | Verify verdict |
| --- | --- | --- | --- | --- |
| 2 (MEDIUM) | `7836d61` the converter check missed re-exports and the video's own files | red→green: `pnpm exec vitest run scripts/lib/gate-capture-consumers.test.mjs` and `repro/capture-consumers-gaps.sh` | 1 (a JSDoc line on the test helper); one gate comment corrected as briefed | proved by execution |
| 3 (MEDIUM) | `16db4cb` six checks could not fail | live: `gate-chrome`, `gate-blog`, `gate-features`, `gate-account-delete`, `gate-demo-stateless` and `gate-demo-shell` pass. The four repaired waits each go red by name with the click before them removed. The two deletions have no red run | 0; one comment corrected as briefed | proved by execution |
| 4 (LOW) | `34f4db6` the ember label on the dark features page was too low in contrast | red→green: `repro/a11y-hidden-sections.mjs` | 0 | proved by execution |
| 1 (MEDIUM) | `94b57dc` the accessibility audit could not see sections below the first screen | live `gate-a11y`: red on `/features (dark)` without `34f4db6`, red on 4 page and theme pairs without `reducedMotion`, green with both | 0 | proved by execution |
| 5, 6 (LOW) | skipped | none | none | deferred: outside this pass |

`34f4db6` and `94b57dc` wait on Nick's answer about the app change. They are the last two fix commits, so both can be dropped together. Dropping `34f4db6` alone turns `gate-a11y` red.

At `94b57dc`: typecheck and lint pass, the unit suite passes (123 files, 1706 tests), and `gate-module-boundary` and `gate-emdash-oracle` pass. No verify agent ran, because every fix is MEDIUM or below with an executed proof. Of the changed browser gates, only the ones named above were run live. The others under Needs Further Investigation A are still not confirmed by this pass.

### Known regressions, deferred
- None found.
