# Pre-PR review: riverbed#81 Bring feed icons back everywhere but the stories

**Branch:** `riverbed-81-feed-icons` vs `origin/main` (merge-base `c8dfd7b3e926554ea678a29542f850d040dea6fe`, `Merge pull request #80 from nick-vogel/bound-article-work`)
**Reviewed at:** HEAD `891500455536287c1bffba5bf4de72de04092a23` (`riverbed#81 Bring feed icons back everywhere but the stories`), clean working tree (0 uncommitted files, 0 untracked files), 12 files total, +175 / −65
**Reviewed against:** issue `nick-vogel/riverbed#81`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, `src/test/renderDom.ts`, `edd8593ee5bf24f3330a7c59d0f8ed33947b546d` (`riverbed#8: put the reading first in the reader, article, Save and Outbox`)
**Date:** 2026-12-29
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck | `pnpm typecheck` | Pass (exit 0) |
| Typed lint | `pnpm lint` | Pass (exit 0; also verified 0 new `void` or `eslint-disable` directives in changed lines) |
| Unit tests (full suite) | `pnpm exec vitest run` | Pass (166 files, 2,362 tests, exit 0; includes all 4 new/modified test files, 86 tests) |
| Modified gate script syntax | `node --check scripts/gate-demo-shell.mjs scripts/gate-favicons.mjs` | Pass |
| Module boundary gate (CI `build` job) | `node scripts/gate-module-boundary.mjs` | **Fail (exit 1)**: `AC 1(b)` flags `src/app/_frontend/reader/FeedIcon.tsx` missing from `src/app/_frontend/reader-modules.json` (Finding 1) |
| Module boundary + demo modules with candidate fix | Temp manifest copy via `READER_MANIFEST=...` on `gate-module-boundary.mjs` and `gate-demo-modules.mjs` | `gate-module-boundary.mjs` passes (23/23); `gate-demo-modules.mjs` fails `AC 26(b)` until `'feed-favicon'` is added to its on-load list (Finding 1) |
| Em-dash oracle gate (CI `build` job) | `node scripts/gate-emdash-oracle.mjs` | Pass (all 10 legs, 15 added string literals checked, exit 0) |
| Live gate: demo shell | `node scripts/gate-demo-shell.mjs` against running lane server (`:3085`) | Pass (exit 0) |
| Live gate: demo modules (unchanged manifest) | `node scripts/gate-demo-modules.mjs` against running lane server | Pass (16/16 declared modules, exit 0) |
| Live gate: demo reading | `node scripts/gate-demo-reading.mjs` against running lane server | Pass (exit 0) |
| Live gate: favicons | `node scripts/gate-favicons.mjs` against running lane server | New icon, missing-icon, and pre-hydration 404 fallback assertions all pass; exits 1 solely on pre-existing `payload@4.0.0-beta.15` rename bug `(e) the favicon URL is unchanged` (`docs/payload-v4-feedback.md` item 20) |
| Live gate: reading first (Chromium + WebKit) | `node scripts/gate-reading-first.mjs` against running lane server | Pass (exit 0; story rows, grid cards, and article sheet stay text-only) |
| Live gate: manage feeds | `node scripts/gate-manage-feeds.mjs` against running lane server | Pass (exit 0) |
| Live gate: folder nav | `node scripts/gate-folder-nav.mjs` against running lane server | Pass (exit 0) |
| Live gate: outbox view | `node scripts/gate-outbox-view.mjs` against running lane server | Pass (exit 0) |
| `img.decode()` and `naturalWidth` probe | Playwright Chromium + WebKit scratch script in `mktemp -d` over `viewBox`-only SVG, unsized SVG, broken SVG/PNG, 404, and HTML responses | Confirmed `decode()` resolves for valid SVGs/PNGs and rejects with `EncodingError` for all broken responses in both engines; confirmed broken CSS-sized `<img>` still reports `complete: true` and `getBoundingClientRect().width: 16` while `naturalWidth` is `0` (Finding 2) |
| Tautology audit: base-checkout oracle | Not run (`git worktree add` stays out of non-Claude review runs) | Audited all 4 new/modified test files by reading and against `$BASE` diffs; no removal tests or tautology shapes found |
| Production build & boot (`pnpm build`, `gate-production-boot.mjs`) | Not run (avoids mutating `.output/` and conflicts with running dev server on port 3085) | Verified `riverbed-dev-favicons` is `apply: 'serve'` and `sec-fetch-dest` appears only in `node_modules/nitro/dist/_build/vite.dev.mjs` |
| Visual browser check (light/dark, desktop/phone) | Not run in this automated pass | Issue #81 lists a manual browser check in both themes, desktop and phone |

**Overall:** The icon restoration itself is clean, minimal, and faithful to issue #81: one shared `FeedIcon` component serves all five non-story feed surfaces with SSR-safe failure fallback, stories stay text-only, `/demo` stays offline with `data:` URIs, and the dev-only Vite middleware fixes Nitro's `sec-fetch-dest: image` 404 in dev without touching production routes. One introduced CI blocker must be fixed before opening the PR: `src/app/_frontend/reader/FeedIcon.tsx` was not added to `src/app/_frontend/reader-modules.json`, which fails `scripts/gate-module-boundary.mjs` (a required CI step in `.github/workflows/ci.yml`), and adding it requires adding `'feed-favicon'` to `scripts/gate-demo-modules.mjs` so the demo suite stays green. One LOW test-assertion gap in `scripts/gate-demo-shell.mjs` can be tightened alongside it or left as a follow-up.

## Confirmed Issues

### 1. New `reader/FeedIcon.tsx` is missing from `reader-modules.json`, failing CI's module boundary gate (and registering it requires updating `gate-demo-modules.mjs`) — MEDIUM

- **Location:** `src/app/_frontend/reader-modules.json:29-39` and `scripts/gate-demo-modules.mjs:139`
- **Attribution:** introduced. `src/app/_frontend/reader/FeedIcon.tsx` was added in `891500455536287c1bffba5bf4de72de04092a23` (`riverbed#81 Bring feed icons back everywhere but the stories`). At merge-base `c8dfd7b3e926554ea678a29542f850d040dea6fe`, `git show c8dfd7b3:src/app/_frontend/reader-modules.json` listed all 22 non-test files under `src/app/_frontend/reader/`.
- **Real-world trigger:** Opening a PR runs `.github/workflows/ci.yml:179-180` (`node scripts/gate-module-boundary.mjs` in the `build` job), which fails the required `checks` job on AC 1(b). Fixing only `reader-modules.json` then makes `pnpm gate:demo` fail `scripts/gate-demo-modules.mjs` on AC 26(b).

**Evidence**

`src/app/_frontend/reader-modules.json:28-33`:
```json
    { "path": "src/app/_frontend/reader/ArticleCardBody.tsx", "rendersDom": true, "testid": "open-item" },
    { "path": "src/app/_frontend/reader/ArticleView.tsx", "rendersDom": true, "testid": "article-view" },
    { "path": "src/app/_frontend/reader/EmptyState.tsx", "rendersDom": true, "testid": "empty-state" },
    { "path": "src/app/_frontend/reader/GridCard.tsx", "rendersDom": true, "testid": "grid-card" },
```

`scripts/gate-demo-modules.mjs:139-141`:
```js
  for (const testid of ['reader-shell', 'reader-sidebar', 'reader-toolbar', 'scope-strip', 'reader-action-bar', 'unread-list', 'unread-item', 'open-item']) {
    await present(testid, 'on load')
  }
```

**Failure mode**

Running `node scripts/gate-module-boundary.mjs` on HEAD exits 1:
```text
FAIL: AC 1(b): 1 file(s) under src/app/_frontend/reader/ are NOT in the manifest: src/app/_frontend/reader/FeedIcon.tsx
```

Adding `{ "path": "src/app/_frontend/reader/FeedIcon.tsx", "rendersDom": true, "testid": "feed-favicon" }` to a temporary manifest copy (`READER_MANIFEST`) makes `node scripts/gate-module-boundary.mjs` exit 0 (23 of 23 modules pass AC 1(a)-(f), AC 3, AC 4(a), AC 26(a), and AC 27), and then running `READER_MANIFEST=... node scripts/gate-demo-modules.mjs` exits 1:
```text
FAIL: AC 26(b): the sequence reached every rendersDom module in the manifest (17) (NOT reached: FeedIcon.tsx (feed-favicon))
```

**Recommended fix**

```diff
--- a/src/app/_frontend/reader-modules.json
+++ b/src/app/_frontend/reader-modules.json
@@ -28,6 +28,7 @@
     { "path": "src/app/_frontend/reader/ArticleCardBody.tsx", "rendersDom": true, "testid": "open-item" },
     { "path": "src/app/_frontend/reader/ArticleView.tsx", "rendersDom": true, "testid": "article-view" },
     { "path": "src/app/_frontend/reader/EmptyState.tsx", "rendersDom": true, "testid": "empty-state" },
+    { "path": "src/app/_frontend/reader/FeedIcon.tsx", "rendersDom": true, "testid": "feed-favicon" },
     { "path": "src/app/_frontend/reader/GridCard.tsx", "rendersDom": true, "testid": "grid-card" },
     { "path": "src/app/_frontend/reader/KeyboardHint.tsx", "rendersDom": true, "testid": "sheet-hint" },
     { "path": "src/app/_frontend/reader/SavePrompt.tsx", "rendersDom": true, "testid": "save-prompt" },
```

```diff
--- a/scripts/gate-demo-modules.mjs
+++ b/scripts/gate-demo-modules.mjs
@@ -136,7 +136,7 @@ try {
   await page.waitForSelector('[data-testid="unread-item"]')
   await sleep(600)
 
-  for (const testid of ['reader-shell', 'reader-sidebar', 'reader-toolbar', 'scope-strip', 'reader-action-bar', 'unread-list', 'unread-item', 'open-item']) {
+  for (const testid of ['reader-shell', 'reader-sidebar', 'reader-toolbar', 'scope-strip', 'reader-action-bar', 'unread-list', 'unread-item', 'open-item', 'feed-favicon']) {
     await present(testid, 'on load')
   }
```

**Remediation brief**

- **Design intent:** `src/app/_frontend/reader-modules.json` is the enforced manifest of every non-test file under `src/app/_frontend/reader/`, ensuring every shared reader module stays free of route/network/env coupling and is reachable from both `reader.tsx` and `demo.tsx`. Every `rendersDom: true` module declares a unique `data-testid` rendered in its own source, and `scripts/gate-demo-modules.mjs` drives `/demo` to verify every declared `rendersDom` module actually renders at runtime.
- **Full surface:**
  - `src/app/_frontend/reader-modules.json:28-32` (add `FeedIcon.tsx` with `rendersDom: true` and `testid: "feed-favicon"`).
  - `scripts/gate-demo-modules.mjs:139` (add `'feed-favicon'` to the on-load `present` list, since `/demo` renders both fixture feeds with `data:` URI icons in the sidebar immediately on load).
  - Checked for other consumers of `reader-modules.json`: `scripts/gate-demo-reading.mjs:63` scans all manifest modules for bare `104` (`FeedIcon.tsx` contains none), and no script hardcodes the module count (`22`) or `rendersDom` count (`16`).
- **Must preserve:** All existing 22 manifest entries and their testids, `KNOWN_SHARED_TESTIDS` in `scripts/gate-demo-modules.mjs:96` (`feed-favicon` is rendered only by `FeedIcon.tsx`, so the shared set does not grow), and `gate-demo-reading.mjs` passing.
- **Do not touch:** `src/app/_frontend/reader/FeedIcon.tsx` (its `data-testid="feed-favicon"` at line 31 already satisfies AC 1(f)) and `REQUIRED_MODULES` in `scripts/gate-module-boundary.mjs:43-56` (that list tracks the 12 core phase-1 modules, not helper components like `EmptyState.tsx` or `GridCard.tsx`).
- **If the fix itself fails:** If `FeedIcon.tsx` later drops `data-testid="feed-favicon"` or stops rendering on `/demo`, `gate-module-boundary.mjs` AC 1(f) and `gate-demo-modules.mjs` AC 26(b) fail loudly naming `FeedIcon.tsx`.
- **Proof:** From the repo root (with this lane's dev server running for `gate-demo-modules.mjs`):
  1. `node scripts/gate-module-boundary.mjs` (exits 1 before the fix; must exit 0 with 23 modules after).
  2. `node scripts/gate-demo-modules.mjs` (exits 1 if only `reader-modules.json` is updated; must exit 0 with 17 `rendersDom` modules reached after both edits).
  3. `node scripts/gate-demo-reading.mjs` (must exit 0).

### 2. `gate-demo-shell.mjs` checks CSS box width instead of `naturalWidth` when claiming a demo icon loaded — LOW

- **Location:** `scripts/gate-demo-shell.mjs:176`
- **Attribution:** introduced. Line 176 was added in `891500455536287c1bffba5bf4de72de04092a23`; at `c8dfd7b3`, lines 173-175 checked `[data-testid="feed-glyph"]` width and `img` count `0`.
- **Real-world trigger:** No direct user path (gate assertion only). If a demo fixture `data:` URI were broken and `FeedIcon`'s fallback also failed to swap it out (or had not yet settled), `icon.complete && icon.getBoundingClientRect().width > 0` would still report `drawn: true` because `FeedIcon` gives `<img>` explicit `h-4 w-4` (`16px`) CSS dimensions. Kept at LOW because `FeedIcon`'s own fallback removes a failed `<img>` from the DOM, so a single fault in the fixture still fails the `icons.length === 1` check.

**Evidence**

`scripts/gate-demo-shell.mjs:174-177`:
```js
      icons: [...el.querySelectorAll('img')].map((icon) => ({
        inline: icon.src.startsWith('data:'),
        drawn: icon.complete && icon.getBoundingClientRect().width > 0,
      })),
```

**Failure mode**

Measured in Playwright Chromium and WebKit against a `16px × 16px` `<img>`: a broken `data:image/svg+xml,<svg` and a broken `data:image/png;base64,notvalid` both report `complete: true, rectWidth: 16, naturalWidth: 0`. Meanwhile, the valid `viewBox="0 0 32 32"` fixture SVGs report `complete: true, rectWidth: 16, naturalWidth: 150` in both engines. Compare `scripts/gate-favicons.mjs:223`, which checks `icon?.complete && icon.naturalWidth > 0 && icon.getBoundingClientRect().width`.

**Recommended fix**

```diff
--- a/scripts/gate-demo-shell.mjs
+++ b/scripts/gate-demo-shell.mjs
@@ -173,7 +173,7 @@ try {
       visible: el.checkVisibility(),
       icons: [...el.querySelectorAll('img')].map((icon) => ({
         inline: icon.src.startsWith('data:'),
-        drawn: icon.complete && icon.getBoundingClientRect().width > 0,
+        drawn: icon.complete && icon.naturalWidth > 0 && icon.getBoundingClientRect().width > 0,
       })),
     })),
   )
```

**Remediation brief**

- **Design intent:** `gate-demo-shell.mjs` verifies that `/demo` renders both fixture feeds with valid inline `data:` URI icons that actually decoded, matching the decoded-image check in `scripts/gate-favicons.mjs:223`.
- **Full surface:** `scripts/gate-demo-shell.mjs:176` only (`scripts/gate-favicons.mjs:223` already checks `icon.naturalWidth > 0`).
- **Must preserve:** Both fixture feeds (`FIXTURE_FAVICONS` in `src/app/_frontend/readerFixtureAdapter.ts:70-78`) continue to pass in Playwright Chromium (`naturalWidth === 150`).
- **Do not touch:** `src/app/_frontend/reader/FeedIcon.tsx:22` (which intentionally uses `decode()` rather than `naturalWidth` so unsized SVGs in Firefox do not false-fail).
- **If the fix itself fails:** If a future fixture SVG omits `viewBox` and `width`/`height` in a browser that reports `naturalWidth === 0`, the gate will fail visibly on `drawn: false` rather than passing silently.
- **Proof:** With this lane's server and Mailpit running, `node scripts/gate-demo-shell.mjs` exits 0.

## Needs Further Investigation

None. (Issue #81 also calls for a manual browser check in light and dark themes on desktop and phone, which is visual QA rather than a code defect.)

## Reviewed and Dismissed

- `src/app/_frontend/reader/FeedIcon.tsx:22` (`decode()` on `viewBox`-only and unsized SVGs) — proved in real Playwright Chromium and WebKit that `img.decode()` resolves on `FIXTURE_FAVICONS` and unsized SVGs, and rejects with `EncodingError` on broken SVGs, broken PNGs, 404s, and HTML responses.
- `src/app/_frontend/reader/FeedIcon.tsx:22` (stale `decode()` rejection racing with a `src` change) — `src` only changes on a 30-day TTL refresh; even if an older `decode().catch` overwrote `failedSrc` after a newer `src` failed, re-mounting `<img src={newSrc}>` triggers `onError`/`decode()` once and converges back to `<Rss>` with no loop.
- `src/app/_frontend/reader/FeedIcon.tsx:15` (`failedSrc` retained if `src` ever cycled `A -> B -> A`) — all five call sites key rows by `feedId`, `subscriptionId`, or `save.id`, and Payload's replacement filenames are monotonic (`a.ico` -> `a-1.ico`).
- `src/app/_frontend/reader/FeedIcon.tsx:22` (`image.current.decode()` absent in jsdom) — jsdom defaults `HTMLImageElement.prototype.complete` to `false`, so `image.current?.complete` short-circuits in every jsdom test unless explicitly stubbed (`FeedIcon.test.tsx:39`, which cleans up in `finally`).
- `vite.config.ts:45-57` (`riverbed-dev-favicons` stripping `sec-fetch-dest` on `/app-favicons?`) — verified in `node_modules/nitro/dist/_build/vite.dev.mjs:136-143` that `sec-fetch-dest` is only inspected by Nitro's dev middleware (never in production Nitro), `src/app/app-favicons.ts` ignores `sec-fetch-dest`, `/app-favicons` without `?` already 404s, and `gate-favicons.mjs` proved `<img>` loads `/app-favicons?f=...` in dev.
- `scripts/gate-favicons.mjs:266` (`(e) the favicon URL is unchanged across the replacement` failing on run) — pre-existing, untouched `payload@4.0.0-beta.15` bug already documented as `EXPECTED RED` in the gate and in `docs/payload-v4-feedback.md` item 20.
- Surface completeness against `edd8593` and issue #81 — audited all 30 files touched by `edd8593` plus `demo.tsx`, `reader.tsx`, `ReaderSidebar.tsx`, `ManageFeedsPanel.tsx`, `ReaderOutboxView.tsx`, `ReaderHistoryView.tsx`, `ReaderScopeStrip.tsx`, and `AddFeedDialog.tsx`: all five non-story feed surfaces render `<FeedIcon>`, story rows, grid cards, article view/sheet, and Recently read stay text-only, later #27/#55 changes are intact, and no OpenPanel event was added.

## Minor / nits

- `vite.config.ts:29-58`: the new `riverbed-dev-favicons` plugin was inserted between the 16-line `// ⚠ traceDeps: ['tslib*'] IS LOAD-BEARING` warning comment and the `nitro({ traceDeps: ['tslib*'] })` call it documents. Placing `riverbed-dev-favicons` above line 29 keeps that warning attached to `nitro()` while preserving plugin order.
- `src/app/_frontend/reader/FeedIcon.test.tsx`: covers `complete: true` + rejecting `decode()` but not `complete: true` + resolving `decode()` (keeping the `<img>` mounted); covered live by `gate-demo-shell` and `gate-favicons`.
- `src/app/_frontend/demoReading.test.tsx:120`: stray blank line before `})` closing `describe('stories are text', ...)`.

## Test quality

Tests added/modified: 4 files (`src/app/_frontend/reader/FeedIcon.test.tsx` new with 5 `it` blocks / 7 cases; 1 modified test in `src/app/_frontend/ManageFeedsPanel.test.tsx`; 1 modified test in `src/app/_frontend/reader/ReaderOutboxView.test.tsx`; 3 modified tests in `src/app/_frontend/demoReading.test.tsx`) · base-checkout oracle: not run (`git worktree add` stays out of non-Claude review runs; by inspection against `$BASE`, all modified and new tests assert `feed-favicon` or `FeedIcon` behaviour absent at `$BASE`) · removal tests found: 0 · tautology shapes found: 0. Every new and updated test asserts rendered DOM output (`feed-favicon` / `feed-glyph` presence, `src`, or containment beside the source name), keeps the `stories are text` assertions intact, and follows `src/test/renderDom.ts`'s contract.

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run`, and `node scripts/gate-emdash-oracle.mjs` all pass; `node scripts/gate-module-boundary.mjs` (CI `build` job) fails until Finding 1 is fixed.
- **Commit hygiene:** Working tree is clean at `891500455536287c1bffba5bf4de72de04092a23` (plus this review doc once written). Keep the manual browser check in both themes (desktop and phone) requested by issue #81 before marking ready.
- **Likely reviewer asks:** Manifesting `FeedIcon.tsx` in `reader-modules.json` and reaching it in `gate-demo-modules.mjs` (Finding 1); confirmation of the light/dark desktop + phone browser pass required by issue #81.

## Verdict

**Not ready to open a PR yet.** Fix Finding 1 (MEDIUM — register `FeedIcon.tsx` in `reader-modules.json` and add `'feed-favicon'` to `gate-demo-modules.mjs`) before opening the PR, because `node scripts/gate-module-boundary.mjs` is a required CI check and currently exits 1. Finding 2 (LOW) can be tightened in the same pass or tracked as a follow-up.
