---
title: Riverbed Reader v3 — Phase 3: article sheet
status: approved
spec: ../../specs/riverbed-reader-v3.md
phase: 3
asana: 1216805365452762
created: 2026-07-22
updated: 2026-07-22
---

# Phase 3 — article sheet

Rounds out the reading surface: shortcuts become discoverable, swipe pages the sheet on
mobile, a real read-time estimate appears, and the sheet gets its designed loading
state. This is the final phase — its AC ledger leaves nothing open.

*(Coarser than Phase 1 by design — its just-in-time `review-plan` pass will demand full
step detail against the codebase as it stands after Phases 1–2 ship, and after the AC 19
loading-state design is located. Current-state facts below are the anchors.)*

## AC ledger

- **Closes:** AC 15, 16, 17, 18, 19, 20, 21.
- **Inherited-open from earlier phases:** none (Phase 1 closes 1–8, Phase 2 closes
  9–14).
- **Opens for later phases:** none — this is the last phase; the ledger is empty after
  it.

## Current-state facts (re-verified against source 2026-07-23, post-Phases 1-2)

- The sheet is rendered inline in `reader.tsx`, driven by `openItem` (~454); there is no
  separate `ArticleSheet.tsx`. `navigateSheet(dir)` (~1254) pages within **`visibleItems`**
  (`const items = visibleItems` at ~1280 — NOT the unfiltered `items`; AC 16 swipe bounds
  must match this, same as the pager's `sheetIdx`/`sheetTotal`/`atStart`/`atEnd`). Top
  pager buttons render at ~3129/3139, bottom at ~3259/3274; ArrowLeft/Right hand off to
  `navigateSheet` when the sheet is open (~1551, guarded by `sheetPageable`). Keyboard
  map lives at ~1514–1558 (j/k, o/Enter, m, s).
- **`sheetPageable` (Phase 1, `reader.tsx:459`) is the Recently-Read entry-context flag**
  — defaults `true`, set via `openArticle(item, { pageable })`, and Recently-Read rows
  call it with `pageable: false` (~2448). AC 15's hint omits `← →` and AC 16's swipe is a
  no-op when `!sheetPageable`. Phase 1 shipped, so this flag exists now.
- **The sheet header (kicker/title/date/source) renders EAGERLY from `openItem`**
  (~3181–3207) the moment the sheet opens — it is NEVER in a loading state. Only the
  BODY is gated on `openContent.status` (`{openContent.status === 'loading' && <p>Loading…
  </p>}` at ~3208; `openContent.html` from `POST /app-items/:id/open`). This is why the
  AC 19 skeleton is BODY-ONLY (see Step 4). The article body box is the
  `<div data-testid="article-view" class="mx-auto w-full max-w-[42rem] px-5 pb-12 pt-7">`
  at reader.tsx:3180 (locate it by that class, which is unique) — the skeleton must use
  THIS box, not the design's literal 680/26px values, so the reserved box matches
  exactly.
- **No touch handlers exist** on the sheet — paging is button + keyboard only.
- The sheet has the FULL extracted article HTML (`openContent.html`, unlike GridCard at
  list time), so a real read-time is computable in the sheet and deliberately impossible
  on cards (AC 18).

## Client / external dependency (AC 19) — LOCATED 2026-07-22

**AC 19 loading-state design: FOUND** in the Riverbed Claude Design project
(`d952891f-…`, `components/ArticleSheet.jsx`). It is a **shimmer skeleton** that mirrors
the article's real structure inside the SAME `maxWidth:680; margin:0 auto; padding:10px
26px 48px` content box the loaded article uses — so the loading→loaded swap reserves the
final content box (directly satisfies AC 19's no-layout-jump requirement). Spec:
- A `skel(w, h)` primitive: a `linear-gradient(90deg, var(--muted), var(--accent),
  var(--muted))` at `background-size:200% 100%`, animated by `@keyframes riverbedShimmer`
  (`1.3s ease-in-out infinite`, `background-position` → `-200% 0`), `border-radius:6`.
- Layout: kicker (96×12) → title two lines (92%×30, 64%×30) → meta row (120×13 + 96×13)
  → quote block (3px left border, 88%×15 + 52%×15) → 5 body lines (92/100/84/96/70 %,
  h14) → section heading (180×22) → 4 more body lines. Wrapper `role="status"
  aria-label="Loading article"`.
The build target: replace the current `<p>Loading…</p>` body interim (reader.tsx ~3208)
with the skeleton, using the app's tokens. **BODY-ONLY (review-plan blocker):** the app
renders the kicker/title/date/source eagerly from `openItem` before the body fetch, so
they are never loading — render ONLY the skeleton's quote-block + body-lines + section-
heading portions, and DROP the design's kicker/title/meta skeleton pieces (rendering
them would duplicate the real header already on screen). The skeleton sits inside the
same `<div data-testid="article-view" max-w-[42rem] px-5 pt-7 pb-12>` (reader.tsx:3180) box the loaded body uses, so the
loading→loaded swap reserves the exact content box. The design does NOT include the
AC 15 keyboard hint or the AC 17 read-time (both are separate ACs, added per their own
specs; read-time placement is fixed by `docs/article-sheet-enhancements.md` = the meta
line near date/source). **No blocker remains.**

## Steps

### Step 1 — Keyboard-hint legend (AC 15)

- **Build:** Surface the existing shortcuts in the sheet — `← →` (prev/next), `s`
  (save), `m` (mark read/unread) — as a persistent footer strip or a `?` affordance
  (form decided at the rendered checkpoint). No new shortcuts; `m` stays the toggle. In
  Recently Read (pager suppressed) the hint omits `← →`.
- **Verify:** `gate-sheet-hint.mjs` asserts the hint's presence and its exact key set
  per entry path (with `← →` from an unread scope, without from Recently Read) and that
  axe passes in both themes. **Gate output:** `ok: hint keys per path` + `ok: axe clean`.

### Step 2 — Swipe-to-page on touch (AC 16)

- **Build:** Add touch handlers on the sheet (onTouchStart/End, deciding on `touchend`
  from the total dx/dy — no live drag-follow, so React's passive `onTouchMove` and its
  no-op `preventDefault` never bite) that call `navigateSheet(1)`/`(-1)` past a
  horizontal threshold (implementer's choice of px, documented; only fire when
  `|dx| > |dy|` so a vertical scroll is never hijacked), respecting `atStart`/`atEnd`
  against `visibleItems` (the SAME array `navigateSheet` uses — see current-state facts).
  Suppressed when `!sheetPageable` (Recently Read). **Prototype the CDP touch dispatch
  FIRST** (this repo has no `Input.dispatchTouchEvent` precedent — `gate-d-passkey` uses
  CDP only for WebAuthn) so the gate mechanism is proven before the step's logic depends
  on it.
- **Verify:** `gate-sheet-swipe.mjs` with CDP touch emulation at 375px: a horizontal
  swipe pages, vertical scroll still works, an atEnd swipe is a no-op, and a swipe from
  Recently Read is a no-op. **Gate output:** `ok: swipe pages / scroll intact / atEnd
  + RR no-op`.

### Step 3 — Read-time estimate, sheet-only (AC 17, 18)

- **Build:** After extraction, show a read-time in the sheet's meta line (near
  date/source, ~3188–3204), computed from the extracted plaintext word count at 225 wpm,
  rounded to nearest minute, 1-minute floor ("~4 min read"). **Strip markup via the DOM,
  not a regex:** parse `openContent.html` into a detached element and read `.textContent`
  (robust against nested tags/entities), then tokenize with `/\S+/g`. It renders only
  when `openContent.status === 'ok'` (post-extraction); the meta line already exists
  above the body, so adding a read-time item to that flex row is a horizontal addition
  and does not shift the body. No read-time on GridCard/list rows.
- **Verify:** `gate-sheet-readtime.mjs` opens a fixture article of known word count,
  asserts the exact rendered estimate, and asserts NO read-time on cards in both list
  densities and grid. **Gate output:** `ok: exact estimate` + `ok: absent on cards/grid`.

### Step 4 — Designed loading state (AC 19) — design LOCATED (see dependency note)

- **Build:** Replace the current `<p>Loading…</p>` body interim (~3208) with the located
  shimmer skeleton — **BODY-ONLY** (quote block + body lines + section heading; DROP the
  design's kicker/title/meta skeleton pieces, since the real header renders eagerly from
  `openItem` and skeletoning it would duplicate what's on screen). The skeleton sits
  inside the SAME `<div data-testid="article-view" max-w-[42rem] px-5 pt-7 pb-12>` (reader.tsx:3180) box the loaded body uses, so
  the loading→loaded swap reserves the exact content box (no layout jump; ties to the
  Step 3 read-time in the meta line above). Use `skel(w,h)` shimmer divs on
  `var(--muted)/var(--accent)` with the `riverbedShimmer` keyframes; wrapper
  `role="status" aria-label="Loading article"`.
- **Verify:** `gate-sheet-loading.mjs` throttles/delays the article response and asserts
  (a) the loading state is present during the delay, (b) it swaps to the article on
  resolve, (c) cumulative layout shift stays below 0.1 across the swap. Visual
  conformance to the design is checked at the rendered checkpoint + walkthrough, not the
  gate. **Gate output:** `ok: loading present → swap, CLS < 0.1`.

### Step 5 — Whole-spec regression (AC 20)

- **Verify:** `pnpm typecheck` clean; `pnpm test` green; full `scripts/gate-*.mjs` suite
  logged with 0 unexpected failures (watch `gate-sheet`, `gate-keyboard`,
  `gate-article`, `gate-mobile`, `gate-grid`, `gate-density`).

### Step 6 — Ship walkthrough checkpoint (AC 21) — autonomous-run variant, closes the spec

- **Context:** v3 autonomous run (see spec Constraints). This final checkpoint is where
  Nick's end-of-run review lands — assemble the artifact for it.
- **Verify:** Capture screenshots of the sheet keyboard hint (both entry paths), a
  swipe-page sequence at 375px, the read-time estimate, and the loading→loaded swap.
  Save to `docs/plans/riverbed-reader-v3/checkpoints/phase-3/`. Assemble a short
  end-of-run summary linking all three phases' checkpoints for Nick's review, and note
  in the Execution log that the spec's automated ACs are all green. Nick's end-of-run
  review is the final human gate; swipe-on-phone (AC 16) is his to confirm there.

## Traceability

| Spec AC | Proven by |
|---|---|
| 15 | Step 1 — `gate-sheet-hint.mjs` keys-per-path + axe |
| 16 | Step 2 — `gate-sheet-swipe.mjs` swipe/scroll/atEnd/RR |
| 17 | Step 3 — `gate-sheet-readtime.mjs` exact estimate |
| 18 | Step 3 — `gate-sheet-readtime.mjs` absent on cards/grid |
| 19 | Step 4 — `gate-sheet-loading.mjs` present→swap + CLS |
| 20 | Step 5 — typecheck + `pnpm test` + full gate-suite log |
| 21 | Step 6 — Nick's attended ship sign-off |

## Risks

| Risk | Fallback |
|---|---|
| AC 19 design asset can't be located | Phase-blocks per the dependency note above — surface to Nick, do not improvise. Steps 1–3 proceed independently. |
| Touch swipe hijacks vertical scroll inside long articles | Threshold is horizontal-dominant (compare |dx| vs |dy| before deciding it's a page gesture); gate asserts vertical scroll still works. |
| Read-time's post-extraction appearance causes the layout jump AC 19 forbids | Reserve the content box (shared fix for AC 17 + AC 19); the loading gate's CLS assertion catches a regression. |
| `/\S+/g` word count disagrees with the fixture's "known" count (markup, entities) | Fix the tokenization on markup-stripped plaintext and derive the fixture's expected count with the SAME function in the gate. |

## Verification (run before calling the phase done)

- [ ] AC 19 design asset located (or Nick's exception authorized) before Step 4.
- [ ] `pnpm typecheck` clean.
- [ ] `pnpm test` green.
- [ ] `gate-sheet-hint.mjs`, `gate-sheet-swipe.mjs`, `gate-sheet-readtime.mjs`,
      `gate-sheet-loading.mjs` all pass.
- [ ] Full `scripts/gate-*.mjs` suite logged, 0 unexpected failures.
- [ ] Nick's attended ship walkthrough signed off (AC 21) — closes the spec.

## Execution log

**2026-07-23 — Phase 3 implemented (branch `project/riverbed-reader-v3`, dev on :3200).**

- **Step 1 (AC 15) — DONE.** Keyboard-hint strip in the sheet footer (`sheet-hint`):
  `← →` navigate / `s` save / `m` mark read/unread; the arrows (`hint-arrows`) are
  omitted when `!sheetPageable` (Recently Read). `gate-sheet-hint.mjs`: key set per entry
  path + axe (scoped to the hint) clean in both themes.
- **Step 2 (AC 16) — DONE.** Touch handlers on the sheet root decide on `touchend` from
  total dx/dy (`|dx|>|dy|` and `>60px`): swipe left = next, right = prev, respecting
  `atStart`/`atEnd` against `visibleItems`; vertical/short gestures fall through to
  scroll; suppressed when `!sheetPageable`. `gate-sheet-swipe.mjs` via CDP
  `Input.dispatchTouchEvent` (touchStart→touchMove→touchEnd) at 375px — all 5 assertions
  pass (pages both ways, vertical no-page, atEnd no-op, Recently-Read no-op).
- **Step 3 (AC 17-18) — DONE.** `readTimeMin` memo strips markup via DOM `.textContent`,
  tokenizes `/\S+/g`, 225 wpm, 1-min floor; rendered in the meta line only when
  `openContent.status === 'ok'`. `gate-sheet-readtime.mjs`: 450 words → "~2 min read",
  100 → "~1 min read"; absent on list rows + grid cards.
- **Step 4 (AC 19) — DONE.** `<p>Loading…</p>` replaced by a BODY-ONLY shimmer skeleton
  (`article-skeleton`, `rb-skel` + `rb-shimmer` keyframes in globals.css, reduced-motion
  falls back to a static bar) inside the real article-view box; the real header stays
  eager. `gate-sheet-loading.mjs` (SW blocked so `page.route` can delay `/open`): skeleton
  shows → swaps to content, CLS = 0.0029 (< 0.1).
- **Step 5 (AC 20) — DONE.** `pnpm typecheck` clean; `pnpm test` 44/44; full gate suite
  = 51 passed / 3 failed, the 3 being the documented carve-outs (`gate-b-flag`,
  `gate-poll`, `gate-pwa-shell`). All 7 v3 gates + `gate-sheet` pass. No regression.
- **Step 6 (AC 21): checkpoint captured** to `checkpoints/phase-3/` (the screenshots were removed before the repository went public): hint+read-time
  (unread), loading skeleton (real header + body shimmer + hint), hint (Recently Read,
  arrows omitted), mobile sheet at 375px.
- **Discovered (pre-existing, NOT this phase):** the sheet's `text-ember-strong` kicker +
  "Read at source" link fail WCAG-AA color contrast in DARK mode (axe, 2 nodes). Present
  before v3; surfaced because this is the first gate to run axe on the sheet. Logged for
  Nick — a token/contrast fix, out of Phase 3 scope.
- **Post-review-code advisory fixes (2026-07-23):** (1) `readTimeMin` now parses via an
  inert `DOMParser` instead of `el.innerHTML` on a detached div — the old form
  double-fetched every article image just to count words; word count is identical (gate
  still passes). (2) The footer actions + hint + bottom pager are now hidden while the
  body loads, so a LONG article's content appears (not shifts) on swap; added a
  long-article case to `gate-sheet-loading.mjs` and CLS holds (short 0.0001 / long 0.0002,
  both < 0.1) — this closes the reviewer's "CLS only tested for short bodies" gap for
  real, and matches the design (footer lives only in the loaded branch). (3) fixed the
  globals.css comment mislabel (Phase 2 → Phase 3) and the overstated skeleton comment.
  Checkpoints re-captured. typecheck + 44/44 tests + all 4 sheet gates green after.

## Review log

- 2026-07-23 — review-code CLEAN — 0 blocking / 4 advisory (pinned Opus, commit
  ecb61ff). Verified: swipe no-ops (atStart/atEnd guard, tap threshold, multi-touch null,
  no scroll hijack), SSR safety, read-time math + sheet-only, no em-dashes, gates sound.
  Advisories: (1) read-time image double-fetch — FIXED (DOMParser). (2) CLS only tested
  for short bodies + overstated comment — FIXED (footer hidden during load + long-article
  gate case; CLS 0.0002). (3) axe scoped to the hint because of the pre-existing
  ember-strong dark-contrast issue — recorded for Nick, out of scope. (4) globals.css
  comment mislabel — FIXED. Final phase: clean review closes the spec.

- 2026-07-23 — changes requested — 2 blocking / 5 advisory (JIT review-plan, Sonnet).
  Blockers (both mechanical, Nick approved the fixes): (1) the AC 19 skeleton would
  duplicate the eagerly-rendered header — Step 4 + the dependency note now pin a
  BODY-ONLY skeleton in the app's actual `<div data-testid="article-view" max-w-[42rem] px-5 pt-7 pb-12>` (reader.tsx:3180) box;
  (2) current-state fact said `navigateSheet` pages `items` (the Phase-1 error
  resurfaced) — corrected to `visibleItems`, with AC 16 bounds pinned to it. Advisories
  folded: line numbers re-verified post-Phase-2; read-time markup-strip pinned to DOM
  `.textContent` (not regex); skeleton box reconciled to the real container; CDP swipe
  dispatch to be prototyped first (no precedent in repo); passive-`onTouchMove` note
  (decide-on-`touchend`, no `preventDefault` needed). Verified clean by the review:
  `sheetPageable` exists + wired, `openContent.html` gives read-time its count with no
  new fetch, GridCard has no read-time (AC 18), axe tooling present, ledger covers
  AC 15-21 with no gap. Re-review pending.
- 2026-07-23 — approved — 0 blocking / 5 advisory. Re-review confirmed both blockers
  resolved and all advisories folded; one cosmetic slip fixed (the body box is a
  `<div data-testid="article-view">` at 3180, not an `<article>` at 3209). Approved for
  implementation.
