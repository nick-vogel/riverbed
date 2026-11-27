---
title: Demo parity — Phase 3, chrome, theme, mobile and copy
status: approved
spec: ../../specs/riverbed-demo-parity.md
phase: 3
jira: RVBD-35
epic: RVBD-3
asana: 1217208887944847
created: 2026-08-08
updated: 2026-08-12
---

<!--
⚠ `jira:` IS THE PHASE'S TASK, `epic:` IS THE PROJECT'S EPIC, and the two were
conflated once. Nick offered RVBD-3 on 2026-08-12 as "where most of this work is
located", which is correct at the project level: RVBD-3 is the Epic "Public site
and /demo". The board also carries a Task per phase under it, read directly
rather than guessed: RVBD-28 is phase 1, RVBD-33 is phase 2, and **RVBD-35,
"Phase 3 — Chrome, theme, mobile and ship", is this file's**. PIPELINE.md's
status mapping moves the PHASE's issue at each step and the Epic only when the
last phase closes, so putting the Epic here would have moved RVBD-3 to In Review
for one phase of three.

The `asana:` id is history and is kept rather than deleted, so the phase-1 and
phase-2 records stay resolvable; both of those closed under the old tracker and
their own files still carry only `asana:` keys.
-->


# Phase 3 — chrome, theme, mobile, copy

Wraps `/demo` in `MarketingLayout` at direction B's geometry, makes the nav's theme choice reach the
frame, delivers phone parity and accessibility, and closes the project.

**Coarsest of the three, deliberately.** Its `/eng:review-plan` pass runs immediately before
implementation and is the staleness gate: this file describes a codebase two phases will have changed,
and PR #38's breakpoint work is the reason AC 18 and AC 21 already had to be amended once.

## AC ledger

| Closes | Open after this phase |
|---|---|
| AC 18, 19, 20, 21, 22, 23, 24, 25, **26(b)**, 27 | **None.** This is the final phase. |

**AC 26(a) is NOT in that list, and its absence is deliberate.** Phase 2 took it on 2026-08-10 and
closed it; phase 2's own ledger instructs this file to drop it. `gate-module-boundary.mjs` already
reports `AC 26(a): demo.tsx reaches all 22 manifest modules` with no `--ac27-only` flag. Do not
re-derive it and do not re-prove it here.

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

**An individual gate does NOT read `.env`.** Every gate script reads `process.env` and falls back to
port 3000 and the shared `riverbed` database, so running one by hand means exporting all four values
in that shell first. **The two SUITE RUNNERS are the exception**: `gate-reader-suite.mjs` and
`gate-demo-suite.mjs` both call `process.loadEnvFile('.env')` before they select members, and both
refuse to start on an empty guard variable — `MONGODB_URL` for `pnpm gate:reader`, `BASE_URL` for
`pnpm gate:demo`. So both suites are correct with no prefix at all, and an explicit prefix still
wins because `loadEnvFile` does not override a variable already in the environment.

## Steps

1. **`MarketingLayout` wraps `/demo`, at direction B geometry (AC 18).** Page reads: site nav, then the
   sample-data banner at page level, then the fixed-height frame, then the footer. The frame is 520px at
   or above the `md` breakpoint and 540px below it, expressed as the Tailwind `md:` variant on a class
   that is a **literal in scanned source** — an interpolated arbitrary value is invisible to Tailwind
   v4's scan and silently yields no height. The gate reads `--breakpoint-md` in-page, asserts the token
   is `48rem`, then queries at that boundary; it must not call `mdMediaQuery()`, which a Node-side gate
   cannot reach, and must not hard-code a pixel width.
   *Gate:* nav, footer, wordmark href, banner testid, CTA href exactly `/#waitlist`, the banner as a
   sibling above the frame, the computed height at both branches, the footer within one viewport of the
   frame's bottom, no horizontal scroll, **and the theme follow** — this
   is AC 6's end-to-end proof and only runs once the layout wraps the route.

   **The contained-sidebar assertion moved to step 2** *(2026-08-11)*. It cannot run here: nothing
   honours `layout.containment` until step 2 builds it, so asserting it in this step's gate would
   fail on a correct build of this step.

   ⚠ **THE SUBTREE THEME STAMP ALREADY EXISTS. DO NOT REBUILD IT** *(corrected at this phase's
   review-plan pass, 2026-08-11; the paragraph this replaces was written on 2026-08-08 and described
   the work as still to do)*. Phase 1 built both sides of the seam: `serverThemeSlice` in
   `readerServerAdapter.ts` exports `getThemePref`, and `readerFixtureAdapter.ts`'s
   `readThemePref`/`subscribeThemePref` are aliased onto the adapter object as
   `getThemePref`/`subscribeTheme`. Phase 2 then wired the consuming half while it rebuilt the route.
   Measured 2026-08-11:

   - `ReaderShell` stamps `data-theme` on its own root element from its `themeOverride` prop.
   - `DemoPage` seeds state from `adapter.getThemePref()` and stays current through
     `adapter.subscribeTheme?.()`, then passes `themeOverride` into `ReaderShell`.
   - `demo.tsx`, `reader/ReaderShell.tsx`, `readerFixtureAdapter.ts` and `readerServerAdapter.ts`
     contain no `documentElement` write at all.

   `/reader` still writes `document.documentElement` from its own route file, which is correct and
   unchanged: rerouting it would change `/reader` in a project whose AC 2 forbids exactly that.

   **What remains here is the GATE, not the mechanism.** The theme follow named in this step's gate is
   the end-to-end proof that the built behaviour is right: toggle the nav, and the framed reader
   follows without a reload. That assertion still fails if the subscription is ever dropped, which is
   the defect it exists to catch, because `storage` does not fire in the tab that wrote it and on
   `/demo` the nav and the frame are one document. The gate is new work; the code under it is not.

   **This step's dependency on `MarketingLayout.tsx`'s `applyThemePref`:** the spec lists the same-tab
   notification it must emit as one of the four deliberate `MarketingLayout` exceptions. Verified
   2026-08-11: `providers/Theme/shared`'s `applyThemePref` already dispatches the
   `riverbed:theme-change` event. No work.

   ⚠ **THIS STEP TOUCHES THREE FILES THE 2026-08-08 DRAFT DOES NOT NAME** *(plan drift found at
   implementation, 2026-08-11; Nick chose to adapt rather than send the change back to
   `/eng:create-plan`)*. The cause is a testid collision that only exists once `MarketingLayout`
   wraps the route.

   `MarketingLayout` renders TWO theme controls, `theme-toggle` and `theme-toggle-mobile`, both in
   the DOM at every width. `ReaderToolbar` uses `theme-toggle` for its own control. So the wrap
   introduces a duplicate testid on `/demo`, and it breaks two gates phase 2 relies on:

   - `gate-demo-shell.mjs` asserts `theme-toggle` has a count of zero on `/demo`, proving
     `themeControl: false`. After the wrap it finds the marketing control and fails.
   - `gate-demo-stateless.mjs` clicks `theme-dark` **if it exists**, then asserts every
     `localStorage` key is byte-identical across a scripted pass. After the wrap that selector
     resolves to the marketing control, the click writes `payload-theme`, and assertion (b), which
     is half of AC 16, fails on a correct build.

   **AC 18 already prescribes the fix**, so this is forced rather than chosen: "The reader toolbar's
   control is given a distinct testid so the two are separable." Rename `ReaderToolbar`'s control to
   `reader-theme-toggle`, and its option buttons to `reader-theme-<opt>`, then point both gates at
   the new names.

   **That preserves `gate-demo-stateless.mjs`'s meaning exactly, and the preservation is the point.**
   Its conditional click exists so the `themeControl: true` mutant reaches assertion (b). Pointed at
   `reader-theme-dark`, a correct build still renders nothing and clicks nothing, and the mutant
   still renders the control, still clicks, still writes `payload-theme`, and still fails. **Do not
   instead exempt `payload-theme` from assertion (b)**: that kills the mutation control, because the
   mutant's write would then be ignored.

   Files: `reader/ReaderToolbar.tsx`, `scripts/gate-demo-shell.mjs`, `scripts/gate-demo-stateless.mjs`.

2. **The two shadcn primitives honour `portalContainer` and `containment` (AC 21's containment half,
   and AC 18's contained-sidebar assertion).** *(Added at this phase's review-plan pass, 2026-08-11.
   The 2026-08-08 draft asserted containment in two gates and named no step that built it.)*

   Measured 2026-08-11: `ReaderShell` destructures **only** `landmark` out of the resolved layout
   capability, and its own comment says `sizing`, `containment` and `portalContainer` land in phase 3.
   Neither `src/components/ui/sheet.tsx` nor `src/components/ui/sidebar.tsx` mentions any of the three.
   Only the type-level scaffolding exists: `READER_LAYOUT_DEFAULTS` and `resolveCapabilities` in
   `reader/adapter.ts`. So the Risks table's portal fallback, this step's own gate, and step 5's
   drawer-bounds assertion all rest on members nothing reads yet.

   The spec already names the files and already bounds the blast radius, so this step implements a
   decision that is made rather than taking a new one: `src/components/ui/sheet.tsx` (`SheetContent`
   renders `SheetPortal` with no `container` prop and no passthrough) and
   `src/components/ui/sidebar.tsx` (its mobile branch hardcodes the drawer's `Sheet`; its desktop
   branch carries the `fixed h-svh` classes). Neither becomes a manifest module.

   ⚠ **THE SPEC'S BLAST-RADIUS SENTENCE IS PRE-PHASE-1 AND NO LONGER TRUE** *(measured 2026-08-11)*.
   It says `ui/sidebar.tsx` is imported only by `reader.tsx`. `reader.tsx` does not import it at all
   any more. The direct importers are three manifest modules, `reader/ReaderShell.tsx`,
   `reader/ReaderSidebar.tsx` and `reader/ReaderToolbar.tsx`, and `demo.tsx` imports and renders all
   three. **So BOTH routes reach `ui/sidebar.tsx` today**, and have since phase 2. `ui/sheet.tsx` is
   still imported only by `ui/sidebar.tsx`.

   That does not change what this step builds, because both routes need the containment members and
   only `/demo` supplies them. It does change the safety argument: the guard is not "`/reader` never
   loads this file", it is the next paragraph.

   **`/reader` passes no `layout`, takes every default, and renders byte-identical DOM.** That is what
   keeps AC 2 true, and it is the acceptance condition on every edit in this step.

   *Gate:* at desktop width on `/demo`, the sidebar's bounding box and the article sheet's bounding
   box both lie inside the frame's; `contain: paint` is computed on the frame; and the AC 2 suite is
   green, which is the `/reader` half. Mutation-test it by reverting the `container` passthrough and
   requiring the sheet-containment assertion to fail by name.

   ⚠ **A THIRD FILE OWNS THE ARTICLE SHEET'S PORTAL, AND IT IS NOT A shadcn PRIMITIVE** *(plan drift
   found at implementation, 2026-08-11)*. `reader/ReaderArticleSheet.tsx` renders its own
   `DialogPrimitive.Portal` and never imports `ui/sheet.tsx`; only the mobile sidebar drawer goes
   through that file. Wiring the two primitives alone leaves this step's own article-sheet assertion
   measuring a surface nothing honoured. It takes a required `capabilities` prop, from both routes.
3. **The waitlist anchors land (AC 19).** Two bare `href="#waitlist"` become `/#waitlist`. Both are in
   `MarketingLayout.tsx`, in the desktop nav CTA and the mobile drawer CTA; the footer's own CTA is
   already correct, so the count is exactly two.
   *Precondition:* the database is seeded with the `home` marketing page, or `/` 404s.
   *Gate:* from `/demo`, clicking each link leaves the `#waitlist` element **in the viewport** after
   navigation settles, not merely a URL containing the fragment. Record the reproduction before the fix.
   If it still is not in view once the hrefs are right, the next suspect is `src/router.tsx`'s
   `scrollRestoration`; investigate rather than assume.
4. **Shortcuts yield to the drawer (AC 20).** *(Rewritten at this phase's review-plan pass,
   2026-08-11. The 2026-08-08 draft said `Cmd/Ctrl+B` joins "the suppression set alongside
   `j`/`k`/`o`/`m`/`s`". Those are two different listeners in two different files, and the obvious
   reading of the old sentence produces a no-op.)*

   Measured 2026-08-11:

   - `demo.tsx`'s document-level `onKey` handler returns early on
     `if (e.metaKey || e.ctrlKey || e.altKey)`, **before** any of its `j`/`k`/`o`/`m`/`s` branches. So
     it never sees `Cmd/Ctrl+B`, and adding a `b` case there changes nothing.
   - The `Cmd/Ctrl+B` toggle is a **separate `window` keydown listener inside `SidebarProvider`** in
     `src/components/ui/sidebar.tsx`, keyed on that file's `SIDEBAR_KEYBOARD_SHORTCUT`. It fires
     through the site drawer's scrim, which is what makes it the only route to the two-drawer state.
   - `MarketingLayout.tsx`'s `menuOpen` is private state with no context and no callback, exactly as
     the spec describes, so no signal is published today.

   The work is therefore in two places. `MarketingLayout` publishes the drawer-open signal. That
   signal reaches BOTH suppression points: `demo.tsx`'s `onKey`, for `j`/`k`/`o`/`m`/`s`, and
   `SidebarProvider`'s window listener, for `Cmd/Ctrl+B`.

   **THE SIGNAL TRAVELS BY CONTEXT, NOT BY A PROP** *(decided 2026-08-11, see Clarifications)*. A
   plain prop cannot cross this boundary. `MarketingLayout`'s signature takes `children` as an
   already-instantiated `React.ReactNode`, and `SidebarProvider` is rendered by `ReaderShell` from
   inside that `children` tree, so `MarketingLayout` has no element to pass a prop to.
   `SidebarInset`'s `as` prop is not a precedent for this: `ReaderShell` renders `SidebarInset`
   directly in its own return statement, which is the easy same-tree case.

   `MarketingLayout` therefore provides a context around its `children` carrying `menuOpen`, and
   `SidebarProvider` and `demo.tsx`'s `onKey` both read it. **`/reader` never renders
   `MarketingLayout`**, so on `/reader` there is no provider, the consumer takes its default of
   `false`, and neither the DOM nor the shortcuts change. That default is structural rather than a
   convention someone must remember, which is what keeps AC 2 true. Do not derive route identity
   inside the shared primitive.

   *Gate:* AC 20's own Verify clause, at phone width, with the site drawer open: (a) `j`, `o` and
   `Cmd/Ctrl+B` all do nothing, so selection does not move and no sheet or frame drawer opens;
   (b) `Escape` closes the site drawer; (c) with the site drawer closed, `Escape` closes the frame's
   sheet or drawer and nothing else. Plus modality asserted directly: with the frame's drawer open,
   `nav-mobile-toggle` is not actionable. Mutation-test (a) by removing the `Cmd/Ctrl+B` suppression
   and requiring that assertion to fail by name.

   ⚠ **THE ROUTE COMPONENT IS THE PARENT OF THE PROVIDER, SO THE CONTEXT DOES NOT REACH `demo.tsx`'s
   HANDLER ON ITS OWN** *(plan drift found at implementation, 2026-08-11)*. `DemoPage` renders
   `MarketingLayout` inside its own return, so a hook called there sits ABOVE the provider and reads
   the `false` default. `SidebarProvider` is unaffected, because it really is inside `children`. The
   remedy is a component split: `DemoPage` becomes a wrapper that renders `<MarketingLayout><DemoBody
   /></MarketingLayout>`, and `DemoBody` holds everything the route had. See the Execution log.
5. **Phone parity (AC 21).** 375×812: no horizontal overflow, the drawer and its scrim inside the frame
   bounds, the toolbar on its own row, a save completed. Nav-overlap measured **at page scroll 0**,
   since the header is `sticky top-0 z-50` and legitimately overlaps once the page scrolls.
   *Depends on step 2*: the drawer-and-scrim-inside-the-frame assertion is the phone half of the
   containment step 2 builds, so it cannot pass before step 2 lands.
6. **Banner copy is a committed constant (AC 22).** `DEMO_BANNER_COPY`, declared in the route file, not
   a manifest module. No em-dashes in any UI string this work ships.
   *Gate:* the rendered banner text equals the constant's value, so the wording can change without
   reopening this AC.
7. **Accessibility (AC 24).** axe-core at both widths in both themes, zero violations across the four
   WCAG tags `gate-a11y.mjs` pins (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`), **plus an explicit
   single-`main` assertion**. Confirmed 2026-08-11 against axe-core's own rule metadata:
   `landmark-no-duplicate-main`, `landmark-main-is-top-level` and `landmark-unique` are tagged
   `best-practice` only and fall outside all four pinned tags, so the tag filter alone passes a page
   with two mains. The shell takes `layout.landmark: 'region'` with an `aria-label`; a `section` with
   no accessible name is not exposed as a landmark at all.
8. **Graceful exit (AC 25), `gate-demo.mjs` rewritten (AC 23's gate half), and the boundary gate joins
   AC 2's suite (AC 26(b), AC 27).** Rewrite `gate-demo.mjs` against the new structure, keeping its
   `ROW_H = 104` pin. It navigates only to `/demo`, so it is not an AC 2 suite member. AC 25 is proven
   inside it: from `/demo`, the wordmark reaches `/` without using the CTA.

   ⚠ **THE SUITE-MEMBERSHIP INSTRUCTION IN THE 2026-08-08 DRAFT WAS WRONG, AND FOLLOWING IT LITERALLY
   CHANGES NOTHING** *(corrected 2026-08-11)*. The draft said to move `gate-module-boundary.mjs` "off
   AC 2's exclusion list and into the suite". Deleting the `EXCLUSIONS` entry alone does not add it,
   because the exclusion table is never reached for this gate.

   The real mechanism, measured 2026-08-11:

   - `gate-reader-suite.mjs` DERIVES membership. It scans each gate's source for a `/reader`
     navigation (`NAVIGATES`) or for the literal string in its `READER_SOURCE` constant,
     `src/app/_frontend/reader.tsx` (`NAMES_READER_SOURCE`), and does `continue` on any gate matching
     neither, **before** it consults `EXCLUSIONS`.
   - `gate-module-boundary.mjs` matches neither. It asks `measure-module-graph.mjs` for reachability
     rather than reading the route file, and its route table labels the AC 27 row with the bare
     basename `reader.tsx`, not the full path.
   - `node scripts/gate-reader-suite.mjs --list` resolves 72 members, does not list
     `gate-module-boundary.mjs`, and prints zero `excluded:` lines. The zero is the proof: the gate is
     filtered out by the derived rule, not by the exclusion table.

   So this step does two things in order. First, make the gate name the literal path
   `src/app/_frontend/reader.tsx` in a **load-bearing** position. Second, delete the now-inert
   `EXCLUSIONS['gate-module-boundary.mjs']` entry.

   ⚠ **LOAD-BEARING IS THE WHOLE POINT, AND THE OBVIOUS FIX IS NOT.** `NAMES_READER_SOURCE` is a
   whole-file regex, so a path in a comment satisfies it while proving nothing. So does the route
   table's `label`: it is display-only, used solely inside the `ok`/`fail` message strings, while the
   substantive check indexes the oracle's report by `key`. Renaming the route would leave both
   spellings passing. That is the vacuity this project already found once, in AC 1(f)'s testid check
   satisfied by a comment.

   **Assert the oracle's entry instead.** `measure-module-graph.mjs` reports an `entry` field on each
   reach block, carrying the route path it actually measured. Have the gate assert
   `report.readerReach.entry` equals `src/app/_frontend/reader.tsx`, and the demo half likewise. That
   is a real check: it fails if the oracle ever measures a different file, which is exactly the
   silent-drift case AC 27 cannot otherwise see. It also puts the literal path in the gate's source
   where the derived membership rule can honestly find it.

   *Mutation control:* change the asserted path to a file that exists but is not the route, and
   require the new entry assertion to fail by name. A gate that still passes is reading the wrong
   thing.

   *Gate:* `node scripts/gate-reader-suite.mjs --list` names `gate-module-boundary.mjs` and reports
   73 members, one more than today; then the full suite runs green with it inside. Record both the
   before and after member counts, since the count is the assertion.

   **AC 26(a) IS ALREADY CLOSED. Phase 2 took it on 2026-08-10**, when a second review stall made
   driving `/demo` through the shared optimistic core the cheapest way out of a defect class that had
   failed three rounds. `gate-module-boundary.mjs` already passes without `--ac27-only`, and
   `measure-module-graph.mjs` already reports `demo.tsx reaches 22/22`. Do not re-derive either.
9. **The project close (AC 23's three deliverables).** Append the dated `docs/monetization.md` entry.
   Extract `docs/lanes/demo-rebase.md`'s durable findings into the PR body, **then** delete the brief;
   PIPELINE.md says that extraction is not optional and the order is the whole point. Delete
   `docs/HANDOFF-demo-rebase.md` before opening the PR.
   *Gate:* a checklist, each item verified by inspection: the ledger entry exists and carries today's
   date, the PR body carries the extracted findings, and neither deleted file remains tracked.

## Traceability

| Spec AC | Proven by |
|---|---|
| AC 18 | Step 1 gate, including the theme follow (AC 6's end-to-end half). The contained-sidebar half moved to step 2 |
| AC 19 | Step 3 gate — element in viewport, not just the fragment |
| AC 20 | Step 4 gate — AC 20's own (a)(b)(c) clause, plus modality asserted directly |
| AC 21 | Step 5 gate — at page scroll 0. Its containment half is built in step 2 |
| AC 22 | Step 6 gate — rendered text equals the constant |
| AC 23 | Steps 8 and 9 — `gate-demo.mjs` passes and the suite is re-run (step 8); ledger entry, PR body carries the extracted findings, brief deleted (step 9) |
| AC 24 | Step 7 — axe plus the single-`main` assertion |
| AC 25 | Step 8 — wordmark navigation without the CTA, inside the rewritten `gate-demo.mjs` |
| AC 26(b), AC 27 | Step 8 — `gate-demo-modules.mjs` drives the manifest's 16 `rendersDom` modules on `/demo` at runtime (half (b)), and the boundary gate joins AC 2's suite by naming the literal route path in code. **The `KeyboardHint.tsx` and `ArticleView.tsx` before-and-after live in PHASE 1's file**, under its checkpoint 2, where the oracle first reported `demo reaches 4/9, NOT reached: KeyboardHint.tsx` and `reader reaches 8/9, NOT reached: ArticleView.tsx`; this phase does not re-record them. **AC 26(a) closed in Phase 2**, see that phase file's "The second stall, and the port that ended it" |

**Step 2 closes no AC on its own.** It builds the `layout.portalContainer` and `layout.containment`
behaviour that AC 18's and AC 21's containment assertions both stand on, so it is listed against
neither AC and is required by both.

## Risks

| Risk | Fallback |
|---|---|
| Radix portals escape the frame | `layout.portalContainer` + `layout.containment`, with `contain: paint` pinned. A transform establishes a containing block but does not clip. **This is step 2's deliverable, not a fallback available before it lands**: measured 2026-08-11, `ReaderShell` destructures only `landmark`, and neither `ui/sheet.tsx` nor `ui/sidebar.tsx` reads any layout member |
| `portalContainer` resolves null on first render (these routes SSR) | Defined null behaviour: the sheet and drawer **do not render at all**. They must never fall back to `document.body`, which is the escape the member exists to prevent |
| PR #37's release is not cut | The work proceeds; the funnel story is incomplete until a release is cut. Outside this spec |
| The `md` boundary moved again | Step 1's gate asserts the token is `48rem` and fails deliberately on a theme edit, rather than absorbing it |

## Clarifications

### Session 2026-08-11

**1. AC 20's drawer-open signal travels by React context, provided by `MarketingLayout`.** Taken by
the session rather than by Nick, and flagged to him as taken, so it is his to overrule.

Round 2 of review-plan found that round 1's fix named no mechanism that could work.
`MarketingLayout` receives `children` as an already-instantiated `React.ReactNode`, and
`SidebarProvider` sits inside that tree, so no prop can reach it. Two mechanisms were available:
a context provided around `children`, or lifting `menuOpen` out of `MarketingLayout` into the demo
route so it can be passed to both sides.

Context wins on three counts. The spec already names the gap as "no context or callback", so it
anticipates this shape. `MarketingLayout`'s public signature does not change, so no other marketing
page is touched. And `/reader` never renders `MarketingLayout` at all, so the consumer's `false`
default is reached structurally rather than by anyone remembering to pass it, which is the property
AC 2 needs.

Lifting the state was rejected because it changes `MarketingLayout`'s signature for every page that
renders it, to serve one route.

**2. The boundary gate's route path is made load-bearing rather than decorative.** Round 2 showed
that the fix round 1 proposed, changing the route table's `label`, satisfies the suite's membership
regex without proving anything, because `label` only reaches console output. Step 8 now asserts the
oracle's reported `entry` path instead. This is a small scope addition to step 8, taken because the
alternative is a gate that joins AC 2's suite on a cosmetic string.

## Verification

- [x] `pnpm typecheck`, `pnpm test`, `pnpm build` all pass, and `pnpm gate:demo` is 16 of 16. **The
      tallies are not restated here**; run the commands. Review round 1 added seven
      `resolveContainment` tests, which is the only change to the test surface this phase makes
- [x] **`pnpm gate:reader` GREEN, 73 of 73, 48.6 min, no retry fired** (2026-08-12, Nick's terminal).
      This is the phase close. Two earlier attempts are recorded in the Execution log and neither was
      evidence: one was killed at member 41, and one found three real failures
- [x] Membership is now **73**, up from 72, with `gate-module-boundary.mjs` named in `--list`. Both
      numbers are recorded in step 8's Execution log, along with the intermediate state that proves
      the order of the two edits mattered. This half is measured and does not need the full run
- [x] `node scripts/gate-demo.mjs` green against the new structure — exit 0, golden capture oracle
      unchanged and now read from the outbox
- [x] Every new gate mutation-tested, each one with its controls recorded in the Execution log. The
      gates themselves are the list; `node scripts/gate-demo-suite.mjs --list` prints the current
      membership. **Four controls SURVIVED and are written up rather than quietly re-run**: two
      exposed vacuous assertions in the gates themselves, and two showed that `contain: paint` makes
      the obvious `layout.containment` assertion prove nothing at either width
- [x] **Attended walkthrough PASSED with Nick on 2026-08-12, at desktop and phone width.** `/demo` is
      clean on both. `/reader` produced six findings; the two that could have been regressions were
      both a stale client in a long-lived tab and cleared on a hard reload. The other four are
      improvements Nick raised and none blocks the PR. **This releases the hold on the PR.**
      **⚠ THIS NOW CARRIES PHASE 1'S `/reader` WALKTHROUGH TOO** (Nick, 2026-08-11): sidebar,
      folders, article sheet, swipe, keyboard, settings, manage feeds, account. Both were deferred
      to the project close rather than run per phase, so this is the one attended gate for the whole
      project and it is what releases the PR.
- [x] `docs/monetization.md` entry appended — dated 2026-08-11, on the demo as a funnel surface
- [ ] Lane brief findings extracted into the PR body, then the brief deleted
- [ ] `docs/HANDOFF-demo-rebase.md` deleted before the PR opens
- [ ] This phase's Jira issue moved to Done at review-code. **The key is the `jira:` field in this
      file's frontmatter, and the comment block under it explains why it is not the `epic:` field.**
      Repeating the key here is what let a corrected frontmatter and a stale checklist disagree, so
      this line points at the one copy instead of carrying a second. Phases 1 and 2 closed under
      Asana and their own files still carry only `asana:` keys, which is history rather than a gap.

## Execution log

⚠ **THIS LOG DOES NOT RESTATE ANY COUNT A COMMAND PRINTS. Cite the command instead** *(Nick's
decision, 2026-08-12, taken at review round 2's declared stall)*.

Six of round 2's nine blocking findings were this file disagreeing with itself, and round 1's own
edits caused most of them: a stale unit-test tally, two stale gate assertion counts, a mutant table
still reporting a survivor after it was killed, and a `grep` whose quoted output changed when the
rename it described landed. None was carelessness. **A number copied out of a run is correct exactly
once**, and this file held dozens of them, so every edit invalidated some and a reviewer was right to
flag each one. The loop could not converge on merit, which is the stall definition.

Phase 2 reached the same point and Nick resolved it the same way: rounds 14 to 16 there found defects
only in a gate-modification table, and the table was **deleted rather than corrected a sixth time**.
File memory carries it as "a doc guard can cost more than the rot".

So: record what a run PROVED and how to reproduce it. Do not record how many assertions a gate has,
how many tests passed, or how many files they live in. `exit 0` plus the gate's name is the claim,
and the count belongs to the gate, which prints it on every run and cannot go stale.

**Two kinds of number STAY, because they are the assertion rather than a report of it:** the suite's
membership count (72 to 73 IS what AC 26(b) and AC 27 turn on) and any figure a step's own gate pins,
such as the `48rem` breakpoint token or the drawer's 288px width. The test is whether the number is
the claim, or a byproduct of running the claim.

### Step 1 — `MarketingLayout` wraps `/demo` (AC 18) — 2026-08-11

**Built.** `demo.tsx` renders inside `MarketingLayout`. The banner and the frame are direct siblings,
banner first. The frame carries `DEMO_FRAME_HEIGHT_CLASS`, resolved once at module load from
`frameHeightClass(frameHeightKey(DEMO_FRAME_SIZING))` and throwing at import rather than rendering a
0px frame. `capabilities.layout.sizing` is the same pair. `ReaderShell` now reads `sizing` and swaps
`h-dvh` for `h-full` when framed, with both class names kept as whole literals so Tailwind's scanner
sees them. `DEMO_BANNER_COPY` is declared here rather than in step 6, because it is the same element
step 1's gate already asserts; step 6's own gate still runs against it independently.

**New gate:** `scripts/gate-demo-chrome.mjs`, exit 0. Navigates only to `/demo`, so it
is not an AC 2 suite member.

**The block below is a SUBSET, grouped by subject rather than by run order.** Every line is the
gate's own text, but the live run prints the chrome and banner assertions before the breakpoint pin.
Diff it against a real run and expect the order to differ; the strings will not.

```
ok: --breakpoint-md is pinned at 48rem (got 48rem)
ok: precondition: 1280px is at or above md
ok: frame is 520px at or above md (got 520px)
ok: precondition: 375px is below md
ok: frame is 540px below md (got 540px)
ok: banner is the frame's immediately preceding sibling
ok: banner is NOT inside the frame
ok: banner CTA href is exactly /#waitlist (got /#waitlist)
ok: footer top is within one viewport height of the frame bottom (gap 112px, viewport 900px)
ok: document does not scroll horizontally at desktop (1280 <= 1280)
ok: frame follows the nav to dark without a reload (was null, now dark)
ok: frame follows the nav back to light without a reload (got light)
ok: the shell fills the frame even when the viewport is shorter than the frame (shell 538px, frame 540px, viewport 400px)

gate-demo-chrome: PASS
```

**Mutation controls, four run, all killed by the named assertion:**

| Mutant | Result |
|---|---|
| `sizing` deleted from the capability object | **SURVIVED at first.** See below |
| CTA href `/#waitlist` → `#waitlist` | killed: `banner CTA href is exactly /#waitlist` |
| frame height class dropped from the frame's `className` | killed: both height assertions (771px, 847px) |
| `adapter.subscribeTheme` subscription removed | killed: both theme-follow assertions (`now null`) |

⚠ **THE FIRST MUTANT SURVIVED TWENTY-FOUR ASSERTIONS, AND THE REASON IS WORTH KEEPING.** The frame is
a column flex container and flex items shrink by default, so at any viewport TALLER than the frame a
900px `h-dvh` shell simply shrinks to the 520px frame. `h-dvh` and `h-full` are indistinguishable
there. They diverge only BELOW the frame's own height, where `h-dvh` is the smaller number and
shrinking never grows it back. The gate now tests at 375x400 against the 540px branch, and the mutant
fails with `shell 400px, frame 540px`. **A mutation control that requires a specific viewport to bite
is not optional decoration; the first version of this gate proved nothing about `sizing` at all.**

**Plan drift, three files step 1 did not name.** Recorded in the step body above. Nick chose to adapt
on 2026-08-11. `ReaderToolbar`'s theme control is now `reader-theme-toggle` / `reader-theme-<opt>`,
and `gate-demo-shell.mjs` and `gate-demo-stateless.mjs` follow it.

**A fourth file, found while re-running the drifted gates: `gate-demo-shell.mjs`'s landmark count.**
It asserted `mains === 0`, which was correct only while `/demo` had no `MarketingLayout` above it. The
page now has exactly one `<main>`, MarketingLayout's, which is what AC 24 wants. The assertion is now
a pair: exactly one `<main>` on the page, and zero inside `[data-testid="demo-frame"]`. The count
alone is not enough in either direction, since 1 would also be satisfied by the reading surface
rendering a `<main>` while MarketingLayout rendered none.

⚠ **A PRE-EXISTING VACUOUS MUTATION CONTROL WAS FOUND AND CORRECTED, and it is not one this step
introduced.** `gate-demo-stateless.mjs`'s conditional theme click carried a comment claiming it made
the `themeControl: true` mutant reach assertion (b). Measured 2026-08-11 by flipping the flag: this
gate PASSED and `gate-demo-shell.mjs` FAILED. The cause is that `demo.tsx` passes `setTheme={NOOP}` to
`ReaderToolbar` on purpose, so the control renders under the mutant and writes nothing. The click is
kept, because it still guards the case where that `NOOP` becomes a real writer, but the comment now
says what is true and points at the gate that actually owns the flag. **This is the "a mutation
control passed while proving nothing" pattern the phase 2 handoff already recorded once.**

**Suite members re-run after the drift fixes, both green:** `gate-demo-shell.mjs` (all assertions
passed), `gate-demo-stateless.mjs` (all assertions passed).

**Repo-wide:** `pnpm typecheck` clean. `pnpm test` green.

**Not done in this step, deliberately:** the frame carries no `overflow-hidden`. Clipping here would
hide the escaping sidebar and article sheet instead of containing them, which would make step 2's gate
pass without `layout.containment` being honoured.

### Step 2 — the portalled surfaces stay inside the frame — 2026-08-11

**Built.** `reader/adapter.ts` gains `resolveContainment`, one resolver that turns
`layout.portalContainer` (a ref or a getter) into an element-or-null and `layout.containment` into a
boolean. `ReaderSidebar` and `ReaderArticleSheet` call it and drive the primitives with plain props;
`ui/sheet.tsx` and `ui/sidebar.tsx` take `container` and `containment` and learn nothing about
capabilities. `demo.tsx` declares `containment: 'framed'` and puts `contain-paint` on the frame.

**New gate:** `scripts/gate-demo-frame.mjs`, exit 0. The name is the one step 1's
gate header already promised, so no reference dangles. Navigates only to `/demo`, so it is not an
AC 2 suite member.

**Mutation controls, four run, all killed by the named assertion:**

| Mutant | Result |
|---|---|
| `container` dropped from `ReaderArticleSheet`'s portal | killed: sheet-descendant, sheet-geometry, scrim-geometry (box `0/1280/900/640`) |
| `container` dropped from `Sidebar`'s mobile `SheetContent` | killed: drawer-descendant |
| `containment: 'framed'` deleted from `demo.tsx` | killed: rail-position (`fixed`) and rail-geometry (bottom 1076 against frame bottom 695) |
| `contain-paint` deleted from the frame | killed: the paint-containment pin, and NOTHING else |

⚠ **MUTANT 3 LEFT EVERY SHEET ASSERTION GREEN, AND THAT IS THE FINDING.** `contain: paint` makes
the frame a containing block for `fixed` descendants as well as `absolute` ones, so a sheet that is
portalled into the frame is already contained whether or not `containment` reaches it. The member is
therefore proven by the DESKTOP RAIL alone, because `h-svh` is the small-viewport height however the
box is positioned: the rail stayed at the frame's left edge and ran 381px past its bottom. The gate
header says this in full. **Do not "strengthen" the sheet assertions to cover `containment`; they
cannot, and writing them as though they do is this project's assertion-proves-nothing shape.**

⚠ **MUTANT 4 CONFIRMS THE `contain: paint` ASSERTION IS A PIN, NOT A PROOF**, and the gate labels it
as one. `relative` on the frame is what puts the boxes inside it. Paint containment buys CLIPPING,
for the two cases geometry does not reach: the offcanvas rail's `-left-64` resting position and the
sheet's slide-in transform, both laid out outside the frame by design.

**Plan drift, one file the step body does not name: `reader/ReaderArticleSheet.tsx`.** The step names
"the two shadcn primitives", and the article sheet is not one of them. It renders its own
`DialogPrimitive.Portal` and never touches `ui/sheet.tsx`; only the mobile sidebar drawer goes through
that file. So the step's own gate would have asserted containment on a surface nothing had wired.
`ReaderArticleSheet` gains a required `capabilities` prop, which both routes now pass. Same shape and
same decision as step 1's three-file drift.

**`/reader` is unmoved, which is this step's acceptance condition.** It passes no `layout`, so the
defaults give `document.body` and `'viewport'`, which is what both primitives did before either prop
existed. Proven by running the reader-side gates that own these two surfaces rather than by reading
the diff:

```
node scripts/gate-sidebar.mjs           exit=0
node scripts/gate-sheet.mjs             exit=0
node scripts/gate-sheet-swipe.mjs       exit=0
node scripts/gate-article-layout.mjs    exit=0
node scripts/gate-a11y.mjs              exit=0
```

**The demo suite members re-run, all green:** `gate-demo-chrome.mjs`, `gate-demo-shell.mjs`,
`gate-demo-stateless.mjs`, `gate-demo-reading.mjs`, `gate-demo-swipe.mjs`.

**Repo-wide:** `pnpm typecheck` clean, `pnpm test` green, `pnpm build` exit 0.

**Not done in this step, deliberately:** the drawer's GEOMETRY at phone width, and its scrim's. Step 5
owns both under AC 21 and measures them beside the rest of the phone layout. What this gate takes is
the drawer's descendant check only, because that path goes through `ui/sheet.tsx` and no other
assertion here would reach a `container` dropped on it.

### Step 3 — the waitlist anchors land (AC 19) — 2026-08-11

**Built.** The two bare `href="#waitlist"` in `MarketingLayout.tsx` are now `/#waitlist`. The count
was exactly two, as the step body says: the desktop nav CTA and the mobile drawer CTA. The footer's
own CTA already carried the correct spelling, which is how the two survived side by side.

**Two testids added, and they are not the fix:** `marketing-waitlist-cta` and
`marketing-waitlist-cta-mobile`, following the file's existing `marketing-login-link` /
`marketing-login-link-mobile` convention. They were added BEFORE the fix so the gate could record the
reproduction. A text selector was the alternative and was rejected: `Join the waitlist` matches four
elements on `/demo`, including the demo banner's own CTA.

**New gate:** `scripts/gate-waitlist-anchor.mjs`, exit 0. Review round 1 added the three
assertions that click the banner CTA. Navigates to `/demo` and `/`,
never to `/reader`, so it is not an AC 2 suite member.

**The reproduction, recorded before the fix, exactly as the step requires:**

```
ok:   precondition: / is seeded and carries a #waitlist element
FAIL: desktop CTA leaves /demo for / (path /demo#waitlist)
FAIL: desktop CTA reaches a page that has a #waitlist element
FAIL: desktop CTA leaves #waitlist in the viewport (top nullpx, viewport 900px)
FAIL: mobile CTA leaves /demo for / (path /demo#waitlist)
FAIL: mobile CTA reaches a page that has a #waitlist element
FAIL: mobile CTA leaves #waitlist in the viewport (top nullpx, viewport 812px)
```

`/demo#waitlist` is the whole defect in one string: it CONTAINS the fragment, so every substring
check anyone would reach for passes, and it goes nowhere, because `/demo` has no `#waitlist` element
to scroll to. The gate asserts the path, the element's existence and its position in the viewport
separately, so no one of them can carry the other two.

**`scrollRestoration` did NOT interfere.** The step names `src/router.tsx` as the next suspect if the
element is still out of view once the hrefs are right. Measured after the fix: `#waitlist` lands at
`top 80px` at both widths. No investigation needed and no change made there.

**Mutation controls, two run, each killing only its own CTA's three assertions:**

| Mutant | Result |
|---|---|
| desktop href back to a bare `#waitlist` | killed: the three desktop assertions. The three mobile assertions stayed green |
| mobile href back to a bare `#waitlist` | killed: the three mobile assertions. The three desktop assertions stayed green |

**Both directions were run on purpose.** The pre-fix reproduction has all six failing at once, which
proves the gate reacts to the defect but not that the two CTAs are covered INDEPENDENTLY. One mutant
each is what shows the mobile assertions are not echoing the desktop ones through shared state.

**Marketing gates re-run, because this file wraps every marketing page:** `gate-content.mjs` exit 0,
`gate-demo-chrome.mjs` exit 0 (re-run at step 2 and unaffected since).

⚠ **`gate-features.mjs` IS RED IN THIS WORKTREE AND WAS ALREADY RED BEFORE THIS STEP.** Three
assertions fail: `homepage renders the featureCards block`, `homepage renders three feature cards`,
`homepage renders the editorialQuote block`. Confirmed pre-existing by restoring the committed
`MarketingLayout.tsx` from `HEAD` and re-running: the SAME three assertions fail, and no others. It
is a lane seed-data gap in `riverbed_demo_parity`, not a product defect and not this phase's work.
`node scripts/gate-reader-suite.mjs --list` does not name it, so it is not an AC 2 suite member and
the phase-close suite run is unaffected. **Flagged to Nick 2026-08-11; not fixed here.**

**Repo-wide:** `pnpm typecheck` clean, `pnpm test` green.

### Step 4 — shortcuts yield to the drawer (AC 20) — 2026-08-11

**Built.** `src/hooks/use-shortcut-suppression.tsx` holds the context and its hook.
`MarketingLayout` wraps its `children` in the provider with `suppressed={menuOpen}`. Both suppression
points read it: `SidebarProvider`'s `window` listener in `ui/sidebar.tsx` for `Cmd/Ctrl+B`, and
`demo.tsx`'s document handler for the letters.

**Named for the property, not for the owner.** The context is `ShortcutSuppression`, not
`SiteDrawer`. Calling it the site-drawer signal would have put marketing identity inside
`ui/sidebar.tsx`; the primitive only needs to know that some surface has the viewport, never which.

⚠ **THE PLAN'S MECHANISM REACHED ONE SUPPRESSION POINT AND NOT THE OTHER, AND THE GATE IS WHAT
FOUND IT.** `DemoPage` rendered `MarketingLayout` inside its own return, so the route component was
the PARENT of the provider and `useShortcutsSuppressed()` there read the `false` default forever.
`SidebarProvider` worked, because it genuinely is inside `children`. The measured first run:

```
ok:   AC 20(a): Cmd/Ctrl+B does not open the frame drawer
FAIL: AC 20(a): j does not move the selection (activedescendant reader-opt-river-2)
FAIL: AC 20(a): o does not open the article sheet
```

**Half of AC 20 passing is the worst shape this could have failed in**, and it is exactly the shape a
single combined assertion would have hidden. The two shortcuts go through two listeners in two files,
and the gate asserts them separately because of that.

**The fix is a component split, and nothing else moved.** `DemoPage` is now a four-line wrapper
rendering `<MarketingLayout><DemoBody /></MarketingLayout>`; `DemoBody` is the previous component,
returning the same banner and frame in a fragment rather than in the layout element. Lifting
`menuOpen` into the route was the alternative and stays rejected for the reason Clarifications
already gives: it changes `MarketingLayout`'s signature for every marketing page to serve one route.

**Scope widened deliberately: the route's WHOLE handler yields, including `Escape`.** The step names
`j`/`k`/`o`/`m`/`s`. Suppressing only those leaves one path where AC 20(b) is false: the save prompt
is inline rather than modal, so a visitor can open it, open the site drawer over it, and have one
`Escape` dismiss both. Nothing is lost by yielding everything, because the site drawer's scrim covers
the frame and no frame surface is reachable to close.

**New gate:** `scripts/gate-demo-shortcuts.mjs`, exit 0. It asserts AC 20's own
(a)(b)(c) clause plus (d), the modality claim the clause rests on. Navigates only to `/demo`, so it is
not an AC 2 suite member.

**Mutation controls, three run, each killing only its own suppression:**

| Mutant | Result |
|---|---|
| the `suppressed` guard removed from `SidebarProvider`'s listener | killed: the `Cmd/Ctrl+B` assertion. `j` and `o` stayed green |
| the `shortcutsSuppressed` guard removed from `demo.tsx`'s handler | killed: the `j` and `o` assertions. `Cmd/Ctrl+B` stayed green |
| the provider pinned to `suppressed={false}` | killed: all three. This is the one that proves the SIGNAL rather than the two guards |

⚠ **TWO GATE DEFECTS WERE FOUND BY RUNNING THE MUTANTS, NOT BY READING THE GATE.**

1. **The selection was established by clicking a row, which opens the article sheet at phone width.**
   Radix then sets `pointer-events: none` on the document, so `nav-mobile-toggle` stopped being
   clickable and the gate died before it opened the site drawer. It now presses `j`, which selects
   the first row and opens nothing. That also makes `j` its own control: it is used before the
   drawer opens and asserted inert after, so a build where `j` was never wired fails the
   precondition rather than passing the suppression check.
2. **A failing mutant CASCADED into a 30-second Playwright timeout and buried its own finding.** With
   the `Cmd/Ctrl+B` suppression gone the frame drawer is left open and modal, so every later click
   waits and throws. The gate now names that state in one assertion at the point it becomes wrong,
   and a throw is recorded as a failure rather than crashing the process, so a mutation run always
   prints its summary and exit code.

**Regression sweep, all exit 0**, because the route split and the shared-primitive edit are both
wide: `gate-module-boundary.mjs` (`demo.tsx` still reaches 22/22), `gate-demo-chrome.mjs`,
`gate-demo-frame.mjs`, `gate-demo-shell.mjs`, `gate-demo-reading.mjs`, `gate-demo-stateless.mjs`,
`gate-waitlist-anchor.mjs`, `gate-sidebar.mjs`, `gate-content.mjs`, `gate-a11y.mjs`.

**Repo-wide:** `pnpm typecheck` clean, `pnpm test` green.

### Step 5 — phone parity (AC 21) — 2026-08-11

**No product change. This step is a gate**, and AC 21 is satisfied by what steps 1 and 2 already
built. Measured at 375x812: the frame is 540px, the header ends at 65px and the frame starts at 227px,
the document does not scroll horizontally, the drawer and its scrim sit inside the frame, and the
drawer keeps the primitive's 288px width.

**New gate:** `scripts/gate-demo-phone.mjs`, exit 0. Review round 1 added the two assertions
that pin the toolbar's own row. Navigates only to `/demo`, so it
is not an AC 2 suite member.

⚠ **THE CONTEXT EMULATES TOUCH, AND WITHOUT THAT THIS IS A NARROW DESKTOP WINDOW.** `hasTouch: true`
is what makes `(pointer: coarse)` true, which the item rows key their reveal on, and it is what makes
`tap()` available. Every interaction in the gate is a real touch event.

⚠ **THE SAVE RUNS THROUGH THE SHEET, BECAUSE THAT IS THE ONLY PHONE PATH.** A row's per-row actions
sit in a container that is `opacity-0` and `pointer-events: none` until `group-hover`, with a
`pointer-coarse:` escape hatch that applies ONLY at condensed density. Measured under `hasTouch` at
the default comfortable density: the row's `save` computes `opacity: 0` and `pointer-events: none`.
`/reader` is identical, because the container is shared reader code from an earlier phase. So the
phone save is: tap the row, save inside the sheet. **A gate that called `hover()` first would have
reported a working touch save on a build where none exists.**

**Four things this step measured that the plan did not anticipate:**

1. **The drawer reads as ESCAPING the frame by 4px if it is measured mid-animation.** At 400ms into a
   500ms slide it sits at left 20 against a frame at left 24. The gate now waits for the element's
   computed `transform` to be `none` and asserts the settle, so a containment failure can never be an
   animation in flight and a slow machine cannot turn this gate red at random.
2. **The article sheet has no tappable scrim at this width.** `max-w-[40rem]` is 640px against a
   327px frame, so `w-full` wins and the sheet covers the frame edge to edge. Its own
   `close-article` control is the only pointer close a phone visitor has, so that is what is
   asserted.
3. **The row leaves the unread list only once the sheet is closed.** Saving from inside the sheet
   deliberately keeps the pager anchored while the save settles, which `gate-demo-reading.mjs`
   asserts directly. Checking for detachment before closing reads that anchoring as a failed save.
4. **The first version of the toolbar assertion was vacuous.** It counted distinct `top` values among
   the toolbar's direct children and required two or more. Removing `flex-wrap` from the toolbar left
   that count at 2 and the gate PASSED, because the toolbar is `items-center` and a short trigger
   button and a tall control group have different tops whether anything wraps or not. **It was
   measuring vertical alignment.** Step 5 replaced it with "no toolbar control lies outside the
   frame", and ⚠ **THAT WAS THE WRONG REPLACEMENT AND REVIEW ROUND 1 CAUGHT IT.** The frame-bounds
   check is a real property and it is kept, but it is a DIFFERENT one: dropping `flex-wrap`
   compresses the controls onto one row rather than pushing any of them out, so the same mutant
   survived a second time and this paragraph recorded the survival as a finding rather than as a
   defect. What AC 21 asks for is the toolbar taking its own row, and round 1 asserts it directly.
   See "Review round 1 — the fixes".

**Mutation controls, four run:**

| Mutant | Result |
|---|---|
| the drawer's `w-72` changed to `w-64` | killed: the drawer-width assertion (`got 256px`) |
| `flex-wrap` removed from the toolbar's control group | killed: the toolbar-control assertion (`outside: density-full@342-374`) |
| `flex-wrap` removed from the toolbar itself | **SURVIVED at step 5**, which exposed defect 4 below. **Killed at review round 1**, once the assertion became the one AC 21 actually asks for |
| `containment: 'framed'` deleted from `demo.tsx` | **SURVIVED every assertion in this gate** |

⚠ **THE LAST SURVIVOR IS THE INFORMATIVE ONE, AND THE GATE HEADER NOW STATES ITS LIMIT.** `contain:
paint` makes the frame a containing block for `fixed` descendants as well as `absolute` ones, so a
drawer portalled into the frame is contained whether or not `containment` reaches it. **This gate
proves `portalContainer`, not `containment`.** The latter is proven by the desktop rail in
`gate-demo-frame.mjs`, whose `h-svh` stays viewport-tall however it is positioned. This is the SAME
vacuity step 2 recorded for the article sheet, found again from the other width, which is why the
header says it in full rather than leaving it to be rediscovered.

### ✅ CLOSED 2026-08-11, on Nick's decision: the first `Escape` closes an invisible tooltip

**Nick chose to fix it rather than carry it, 2026-08-11**, after the section below was written. The
record below is kept as the reproduction and the mechanism; this block is the resolution.

**The fix, in `SidebarMenuButton`:** the `TooltipContent` element is no longer rendered at all when it
would be hidden, instead of being rendered with `hidden`. `Tooltip` and `TooltipTrigger` STAY, so the
button keeps every attribute `TooltipTrigger` puts on it and `/reader`'s buttons are unchanged. Only
the content element goes, and it was the only part that was ever a dismissable layer.

**The regression assertion is a NEW FIRST BLOCK in `scripts/gate-demo-shortcuts.mjs`**, not an edit to
the existing AC 20(c) assertion. ⚠ **Its position is the whole point.** One `Escape`, on a page that
has had none, is the only arrangement that can see this defect; the existing assertion runs after
three earlier presses and passed straight through it. Moving the new block later makes it vacuous.

**Mutation control:** restoring `hidden={tooltipHidden}` on a mounted `TooltipContent` fails the new
assertion by name, and cascades into the next precondition because the drawer is left open. Both are
in the run, which is what a mutant of a modal-state defect looks like.

**`/reader` is unmoved, proven by the gates that own the sidebar and its menu buttons:**

```
node scripts/gate-sidebar.mjs        exit=0
node scripts/gate-sidebar-dots.mjs   exit=0
node scripts/gate-folder-kebab.mjs   exit=0
node scripts/gate-manage-feeds.mjs   exit=0
node scripts/gate-a11y.mjs           exit=0
```

**Demo gates re-run, all exit 0:** `gate-demo-shortcuts.mjs`, `gate-demo-phone.mjs`,
`gate-demo-shell.mjs`, `gate-demo-frame.mjs`. `pnpm typecheck` clean and `pnpm test` fully green;
the tally is what `pnpm test` prints and is not repeated here.

### The reproduction and the mechanism, kept from step 5

**Reproduced deterministically.** At phone width, open the frame's sidebar drawer and press `Escape`
once: nothing happens. Press it again and the drawer closes. Tapping the scrim closes it first time,
and so does clicking inside the drawer before pressing `Escape`.

**The mechanism, measured.** `SidebarMenuButton` in `src/components/ui/sidebar.tsx` renders its
`TooltipContent` with `hidden={state !== "collapsed" || isMobile}`. `hidden` suppresses the visuals
but the content still MOUNTS, so a Radix popper wrapper with empty text is live above the drawer.
Radix's `DismissableLayer` registers its `Escape` handler only for the highest layer, and that is the
tooltip. The first `Escape` dismisses the invisible tooltip; the second reaches the drawer. Confirmed
by enumerating open layers around the press, and by watching the drawer's `data-state`, which does
not change on the first press.

**It is AC 20(c), not AC 21.** AC 20(c) requires `Escape` to close the frame's sheet or drawer "and
nothing else". Today the first `Escape` closes something else and not the drawer.

**Why step 4's gate is green anyway, and why that is a weakness worth naming.** By the time
`gate-demo-shortcuts.mjs` reaches its frame-drawer assertion it has already pressed `Escape` three
times, so the tooltip is long gone. The assertion passes for a reason that has nothing to do with
what it claims.

**Held for Nick rather than fixed by the loop**, because the remedy is in a SHARED primitive and
removes an element from `/reader`'s DOM, which AC 2 makes his call. **He chose to fix it the same
day; see the resolution block above.**

**`gate-demo-phone.mjs` deliberately does not touch `Escape`**, and says so: a phone has no `Escape`
key, so the scrim tap is the close a visitor at this width actually has.

**Regression sweep, all exit 0**, because four product files were mutated and restored during this
step: `gate-demo-frame.mjs`, `gate-demo-shortcuts.mjs`, `gate-sidebar.mjs`. `git status` confirms the
product tree is byte-identical to the step 4 commit.

**Repo-wide:** `pnpm typecheck` clean, `pnpm test` green.

### Step 6 — the banner copy is a committed constant (AC 22) — 2026-08-11

**No product change.** `DEMO_BANNER_COPY` was declared in `demo.tsx` at step 1, because it is the same
element step 1's gate already asserts. Step 6 is its own independent gate, as the step body requires.

**New gate:** `scripts/gate-demo-banner.mjs`, exit 0. Navigates only to `/demo`.

**The constant is the ORACLE and the rendered text is the subject**, which is what lets the wording
change without reopening this AC. The gate reads the declaration out of `src/app/_frontend/demo.tsx`
rather than restating the sentence: `demo.tsx` is a TSX route module and a Node gate cannot import it,
and a gate that spelled the sentence out would be comparing itself to itself.

**It also asserts no em-dash and no en-dash**, on the CONSTANT rather than on the rendered text,
because the constant is what an author edits. That is the house rule for every UI string this project
ships, and the banner is the one new sentence phase 3 adds.

**Mutation control:** replacing `{DEMO_BANNER_COPY}` at the render site with a literal sentence failed
`AC 22: the rendered banner text equals the committed constant` by name, printing both strings.

### Step 7 — accessibility (AC 24) — 2026-08-11

**No product change.** `/demo` is already clean at both widths in both themes.

**New gate:** `scripts/gate-demo-a11y.mjs`, exit 0. Four axe runs (desktop and phone,
light and dark) over the four pinned tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, each reporting
26 checks passed and zero violations. It does not duplicate `scripts/gate-a11y.mjs`, which covers
`/reader` behind a login; this one is public and navigates only to `/demo`.

**The single-`main` claim is asserted directly, and the mutation control is the argument for it.**
Setting `layout.landmark` to `'main'` in `demo.tsx` gave the page two `main` elements and **all four
axe runs stayed green**, exactly as the step body predicted: `landmark-no-duplicate-main`,
`landmark-main-is-top-level` and `landmark-unique` are tagged `best-practice` only and fall outside
every pinned tag. The two landmark assertions failed by name.

⚠ **THE MUTANT ALSO CAUGHT A DEFECT IN THIS GATE, and it is the reason to run one at all.** The
region-name assertion selected `[data-testid="reader-shell"] section` and passed under the mutant,
reporting `aria-label="Notifications alt+T"`: with the reading surface no longer a `section`,
`querySelector` had fallen through to the Sonner toaster. It now finds the landmark from the toolbar
outwards with `closest('section')`, which names the element the assertion is about and returns null
when that element is not a section. Re-run under the mutant, all three landmark assertions fail.

### Step 8 — `gate-demo.mjs` rewritten, the boundary gate joins AC 2's suite — 2026-08-11

**The membership change worked exactly as the step body predicted, and the three counts are the
evidence:**

| After | `--list` reports | `excluded:` lines |
|---|---|---|
| nothing (before this step) | 72 members, gate not named | **zero** |
| the entry assertion added | 72 members, gate not named | **one**, naming it |
| the `EXCLUSIONS` entry deleted | **73 members, gate named** | zero |

⚠ **THE MIDDLE ROW IS THE PROOF THAT THE ORDER MATTERED.** Deleting the entry alone would have
changed nothing: membership is derived first, and a gate matching neither `NAVIGATES` nor
`NAMES_READER_SOURCE` is skipped by `continue` BEFORE the exclusion table is consulted. The zero in
the first row says the table was never reached for this gate; the one in the second says the entry
assertion is what made it selectable.

**The assertion is on the ORACLE's reported entry, not on a label or a comment.**
`measure-module-graph.mjs` reports the `entry` it measured, and `gate-module-boundary.mjs` now asserts
it equals `src/app/_frontend/reader.tsx` for AC 27 and `src/app/_frontend/demo.tsx` for AC 26(a). That
catches the silent-drift case AC 27 cannot otherwise see: the oracle measuring a different file while
every reachability number stays green.

**Mutation control:** pointing AC 27's expected path at `reader/ReaderShell.tsx`, a file that exists
and is not the route, failed `AC 27: the oracle measured src/app/_frontend/reader.tsx, not
src/app/_frontend/reader/ReaderShell.tsx` by name while the reachability line below it stayed green.
That pair is the whole argument for the new assertion.

**`gate-demo.mjs` rewritten. FIVE things it referred to had moved or gone**, and every one of them
failed silently or with a 30-second timeout rather than with a useful message:

1. **`data-read` on the row.** Phase 1's extraction into `reader/ReaderRow.tsx` dropped it.
   `page.getAttribute` returns `null` for an absent attribute rather than throwing, so three
   `=== 'true'` comparisons simply went false. Read state is now the toggle's identity, `mark-unread`
   when read and `mark-read` when not, which is what `/reader`'s own gates assert.
2. **The `dismiss` control.** It does not exist anywhere in `src/`: triage's keep/dismiss pair became
   one labelled read toggle in the v1.5 UI overhaul. The behaviour under test is unchanged.
3. **The inline `demo-capture` block.** `gate-capture-consumers.mjs` asserts its absence by name. A
   save is terminal now, so the capture lands in the Outbox and is rendered by `ReaderOutboxView`
   under `capturePreview`. **The golden oracle itself is unchanged**, which is the point of moving
   the assertion rather than dropping it: it is still a hand-authored literal compared against what
   the product renders, and that is the only version that proves correctness rather than determinism.
4. **The waitlist href.** It expected `/` and step 3 made it `/#waitlist`.
5. **A 400px-tall viewport.** The frame is 520px from step 1, so the whole thing was off screen.

⚠ **THE SCROLL TEST MOVED OFF THE ISOLATED RIVER FEED, AND THE FRAME FORCED IT.** The list gets a
373px viewport inside the 520px frame. The river feed is four rows at 104px, so it is 416px of
content and can scroll **43px total**: row 1 cannot be pushed fully past at all, and every auto-mark
assertion on that feed reported "not marked" on a correct build. The full list is six rows, 624px,
which gives 251px of overflow. **The gate now asserts that overflow before relying on it**, so the
same trap cannot come back quietly, and it takes the two row ids from the rendered order instead of
naming them.

**Two more things the rewrite had to learn:** the per-row actions are hover-revealed, so a bare click
waits out its timeout while other elements report intercepting the pointer, and the settle before the
first scroll is load-bearing because auto-mark fires only for a row that WAS intersecting.

**AC 25 is proven inside it, without the CTA.** Both links reach the same page, so asserting the CTA
would satisfy the words and miss the requirement: AC 25 is about leaving the demo and finding the
site, which is the wordmark. The gate also asserts the page reached carries `#waitlist`, so a shell
or a 404 cannot pass.

**`node scripts/gate-demo.mjs` exit 0.** `ROW_H = 104` is unchanged and still correct: the row
measures 104px in the framed layout.

### The suite — GREEN, 73 of 73, and this is the phase close — 2026-08-12

```
gate:reader — 73 gates in 48.6 min
gate:reader: PASS
```

**No retry fired**, so every one of the 73 passed on its first result. Run in Nick's own terminal,
which is the arrangement the killed attempt below proved is necessary.

⚠ **`scripts/gate-reader-timings.json` DATES THIS SAME RUN 2026-08-11, AND BOTH DATES ARE CORRECT.**
The runner writes `recordedAt: new Date().toISOString().slice(0, 10)`, which is **UTC**, and it writes
it only on a full run with zero failures. This run finished late on 2026-08-11 UTC and early on
2026-08-12 local, so the artifact and this heading disagree by a timezone rather than by a fact. Said
out loud because the two numbers sit in the same commit, and a reader comparing them would otherwise
have to guess which one is wrong.

**The timing table is the diagnostic the lane brief asks for, and it is clean.** `gate-probe-poll.mjs`
took 1183.5s against 1183.1s in the previous run, a difference of 0.41s on a twenty-minute gate. The brief's rule is that a gate moving by an order of magnitude means the run is
not reporting on the code. Nothing moved.

**Membership is 73, up from 72, with `gate-module-boundary.mjs` inside it**, which is the number step 8
predicted before the change was made. ⚠ **That closes AC 27 and AC 26(a), NOT AC 26(b).** Suite
membership of a source-level import gate cannot close the RUNTIME half; `gate-demo-modules.mjs`,
built at review round 1, is what closes that.

### The second suite attempt — 3 FAILURES, both causes found and fixed — 2026-08-11

**Nick ran the full suite in his own terminal after the session-owned attempt was killed.** 73 gates
in 49.5 min, three CONFIRMED failures: `gate-optimistic-settings.mjs`, `gate-pwa-shell.mjs` and
`gate-reader-unread.mjs`.

⚠ **CAUSE 1: STEP 1'S THEME RENAME REACHED THREE MORE GATES THAN STEP 1 KNEW ABOUT.** Renaming the
reader toolbar's control to `reader-theme-toggle` / `reader-theme-<opt>` was forced by AC 18, because
`MarketingLayout` renders `theme-toggle` and the wrap made the testid ambiguous on `/demo`. Step 1
found and fixed the two `/demo` gates that broke. **All three of these are `/reader` gates, and they
click the same control on the route the rename actually changed.** None of them was re-run at step 1,
because step 1's blast radius was reasoned as "the demo gates" rather than measured as "every gate
that names this testid".

The one-line check that would have found all three at step 1:

```
grep -ln 'data-testid="theme-' scripts/*.mjs
```

**It returned six files WHEN THIS WAS WRITTEN**, before the rename landed. At HEAD it returns three,
because the three gates below now select `reader-theme-*`. The six are what the check would have
shown at step 1, which is the point being made. Two are `/demo` gates using `MarketingLayout`'s own control and are correct as
they stand; one, `gate-video-embed.mjs`, drives `/` and is also correct. The other three are these.

**Fixed** by pointing all three at `reader-theme-*`. `gate-optimistic-settings.mjs` needed the bare
strings changed too, not just the selectors, because it passes testids into `pressed()` and
`refuseAndClick()` helpers.

⚠ **CAUSE 2 WAS MASKED BY CAUSE 1, and it is a gate defect rather than a product one.** With the
theme click fixed, `gate-optimistic-settings.mjs` got further and failed one SETUP assertion, `E3
setup: the reconcile read is genuinely parked`. Every E3 assertion below it passed, **including the
one that reports `parked: 2`**, which is the proof the reads did arrive and simply arrived later than
the three-second window allowed.

**Repeated five times, per this project's own rule about spending a suite run on a flake.** Run 1
failed against a cold server; runs 2 to 5 passed against the warm one. That is the inverse of the
warm-server determinism recorded in phase 1, and it points at the same root cause: a fixed window
sized against a warm machine.

**Fixed by raising that window from 3s to 12s, and it is a SYNCHRONISATION rather than a loosened
assertion.** The assertion still requires the read to be parked and still fails if the interception
never happens; only the time allowed for a round trip genuinely in flight changed. The neighbouring
`holdN` helper in the same file already waits 4s for the same class of event, so 3s was the outlier.

**All three gates then exited 0 individually, and the re-run above is green**, so both fixes hold
under the full suite rather than only in isolation.

### The first suite attempt — KILLED AT 41 OF 73, NOT EVIDENCE — 2026-08-11

**Membership resolved to 73, which is the number this step predicted**, and the run reached member 41
of 73 with **1044 assertions and zero failures** before the session harness killed it. Roughly 25
minutes in, against a run that takes about 45.

⚠ **AN INCOMPLETE RUN IS NOT A GREEN SUITE, and it must not be recorded as one.** The 32 members it
never reached include every gate after `gate-optimistic-settings.mjs` in alphabetical order. Zero
failures across 41 members is encouraging and it is not the phase close. The Verification box stays
unticked.

⚠ **THE CAUSE IS THE SAME ONE THIS PROJECT ALREADY RECORDED FOR DEV SERVERS, arriving from the other
side.** A session-owned process does not survive a run this long: the handoff's own rule is that a
long-running process belongs in Nick's terminal, not in the agent session, and that rule was written
about the dev server. It applies to the 45-minute suite for exactly the same reason. **Ask Nick to
run `pnpm gate:reader` in his own terminal rather than starting it from a session.**

The lane's four environment values must be exported in that shell, or the runner refuses to start:
the runner loads the lane's `.env` itself and will not run on an unset `MONGODB_URL`, because it
opens with a prefix-wide destructive purge.

### Step 9 — the project close (AC 23) — 2026-08-11

**`docs/monetization.md` entry appended**, dated 2026-08-11, recording what the demo surface now is:
the only place a stranger uses the product before signing up, direction B's short-scroll geometry
as a conversion choice, and `demo_save` kept separable from `save_created` in the funnel.

**The lane brief extraction, the brief's deletion and this handoff's deletion are NOT done**, and
they are the last three items. All three are tied to opening the PR, which is held until Nick's
attended walkthrough. See the Verification list.

### The attended walkthrough — RUN 2026-08-12, `/demo` clean, six `/reader` findings

**`/demo` passed every check at both widths**: the framed reader sits below the site nav, the sidebar
drawer and the article sheet both stay inside the frame, a save with a why-line completes, the frame
follows the nav's theme without a reload, nothing scrolls sideways, and the footer sits close under
the frame.

**`/reader` passed six of its eight checks.** One check was confirmed as correct-by-design rather than
a defect: the toolbar's sidebar trigger appears to move when the rail collapses, because the toolbar
itself shifts. AC 12 asks the control never to relocate BETWEEN PLACES, not to hold a fixed screen
position, and it keeps its slot at the toolbar's left edge.

**Preparing the walkthrough surfaced a seventh thing, about the lane rather than the product.** The
lane database held gate residue only, and `nick@example.com` had zero feeds, so `/reader` was empty.
Three real feeds were subscribed through the product's own `/app-feeds/add` route inside a signed-in
session, so access control applied exactly as it does for a person. **A lane whose suite has just run
is not a lane you can walk through**; budget the seeding.

**The phone pass needed one environment change, and the mechanism already existed.** Better Auth
rejects a LAN origin with `403 INVALID_ORIGIN`, and `src/lib/devTrustedOrigins.ts` is the documented
hatch for exactly this. The lane's `.env` now carries `DEV_TRUSTED_ORIGINS`. That file is gitignored,
so the value does not travel and the next machine re-reads its own address.

#### The six findings, in the order they need deciding

**⚠ A and B FIRST, BECAUSE THEY MIGHT BE REGRESSIONS AND THE OTHERS CANNOT BE.** AC 2 says `/reader`
does not move. If either is caused by phase 1's extraction it is this project's to fix before the PR;
if it predates the project it is separate work.

- **A. A folder with unread items does not collapse.** The total count is correct. Desktop.
- **B. Unsubscribe does not take effect until a reload.** The rest of manage-feeds works. Desktop.

⚠ **NEITHER REPRODUCES ON A CLEAN SESSION, measured 2026-08-12 against the running lane.** Both were
driven in a fresh browser context signed in as the same account, on the same build Nick used.

**A, measured.** Collapsing the folder that had feed rows took them from 2 to 0, and expanding it
returned them to 2. `aria-expanded` followed on every click. One thing that DID look like A and is
not: a folder whose feeds all sit at zero unread renders no feed rows at all, because
`visibleFolders` in `reader.tsx` filters to `unreadCount > 0`. Its chevron still turns, over nothing.
`gate-manage-feeds.mjs` names that same row-absent versus row-hidden conflation as something this
repo "has already shipped five times". **Nick reports he saw it with content in the folder, so this
stays OPEN rather than closed.**

**B, measured on the exact path Nick used**, the in-reader Manage feeds view rather than the `/feeds`
route. The row left the sidebar within 400ms and stayed gone at 1s, 2s and 4s, on returning to the
unread view, and after a reload. Reading the code agrees: the panel's `unsubscribe` calls `reload()`,
which calls `refresh()` and then `onChanged?.()`, and the reader's `onChanged` fires both
`fireLoadUnread()` and `loadFolders()`. `gate-manage-feeds.mjs` covers both entry points and is green
in the 73-gate run.

✅ **BOTH CLOSED 2026-08-12: A STALE CLIENT, NOT A REGRESSION.** The hypothesis was that one tab held
open across many source edits was running stale code, because both symptoms are "the interface does
not update", both are absent from a fresh context, and prod behaves correctly. Nick hard-reloaded
that tab and **both faults cleared**. `/reader` registers a service worker, which
`gate-pwa-shell.mjs` exercises, so a stale shell in a long-lived dev tab is the mechanism.

⚠ **THE LESSON IS ABOUT THE WALKTHROUGH, NOT THE PRODUCT, AND IT IS WORTH THE PARAGRAPH.** An attended
walkthrough run in a tab that has been open all day tests an unknown build. Two of the six findings
were phantoms, and each cost a full reproduction to clear. **Hard-reload before an attended
walkthrough begins**, and treat "the interface does not update" as a stale-client symptom before it
is a defect.

**`/reader` therefore has NO open defects from this walkthrough.** The four remaining findings are
improvements Nick raised, none is a regression, and none blocks the PR.

The remaining four are improvements Nick raised, and none is a regression:

- **C. The reader has no keyboard hint outside the article sheet.** The sheet's `KeyboardHint` is the
  only place the shortcuts are discoverable, and `j`/`k`/`o`/`m`/`s` work in the list too.
- **D. The toolbar row has a lot of unused space.** Between the sidebar trigger and the control
  cluster there is a wide gap, and the scope strip and action bar below it are each sparse.
- **E. The mobile drawer should dismiss when a selection is made inside it.** It stays open today,
  which Nick confirmed has always been the behaviour.
- **F. The article sheet's keyboard hint wraps badly at phone width**, putting its dismiss control
  alone on a second row. It also offers key hints on a device with no keyboard, which is the deeper
  question behind C.

### Review round 1 — the fixes — 2026-08-12

**5 BLOCKING / 8 ADVISORY / 3 REGISTER. Every one applied.** The two that mattered were both the same
shape: an AC recorded as closed against evidence that does not test it.

⚠ **AC 26(b) WAS RECORDED CLOSED AND WAS NEVER BUILT.** Step 8 moved `gate-module-boundary.mjs` onto
AC 2's suite, which is half (a): a source-level walk proving `demo.tsx` REACHES all 22 manifest
modules. Half (b) is a RUNTIME assertion that every module flagged `rendersDom` actually renders on
`/demo`, and nothing did it. Measured at review time: of the manifest's 16 `rendersDom` testids, five
were asserted by no gate on `/demo`, and two of those (`reader-action-bar`, `grid-card`) by no gate on
either route. An import edge is not a render, which is the entire reason AC 26 has two halves.

**Built: `scripts/gate-demo-modules.mjs`, exit 0.** It reads the manifest, drives a
sequence reaching all five conditional modules, and **ends by asserting that the sequence reached
every `rendersDom` entry**. That last assertion is what makes the gate self-checking: adding a module
to the manifest that the sequence never reaches fails the gate rather than passing silently.
*Mutation control:* deleting `data-testid="grid-card"` from `GridCard.tsx` failed both the
grid-card assertion and the coverage assertion, the latter naming the module.

⚠ **AC 21's TOOLBAR CLAUSE HAD BEEN REPLACED WITH A WEAKER ONE, AND STEP 5'S OWN MUTANT TABLE SAID
SO.** The AC requires the toolbar to take its own row; step 5 recorded that mutant as SURVIVING and
substituted "no control lies outside the frame". A recorded survivor is a defect, not a note. The
discriminator is where the control group sits relative to the trigger: wrapped, its top is at or
below the trigger's bottom; compressed onto one row, it is above. That is now asserted, and removing
`flex-wrap` fails it at `group top 240, trigger bottom 290`. The frame-bounds assertion is kept
beside it, because it is a real and separate property.

**The other three blocking findings:**

- **AC 19's banner CTA was verified by an href string.** The AC names it alongside the nav link and
  requires the element in the viewport after navigation. `gate-waitlist-anchor.mjs` now clicks it and
  asserts all three parts, so an `onClick` that reports and then routes cannot pass on the markup.
- **`resolveContainment` had no test.** Seven added to `reader/adapter.test.ts`, covering the getter
  and ref forms, both null forms, both containment strings, and the empty object. *Mutation control:*
  giving the resolver a `?? document.body` fallback failed exactly the two null tests. **No gate can
  reach that branch**, because every containment gate measures after mount.
- **A Traceability row claimed the `KeyboardHint`/`ArticleView` before-and-after.** It is recorded, in
  PHASE 1's file under checkpoint 2. The row now says where.

**Eight advisories fixed:** a stale assertion count (16, now 17), the `1183.2s`/`0.41s` arithmetic, the
step 1 output block relabelled as the reordered subset it is, `gate-demo-frame.mjs`'s mutation-control
3 naming the position assertion as the primary killer, `SidebarInner` corrected to `Sidebar`, the
frame's 290 children re-indented under it (`git diff -w` over that hunk is empty, so the re-indent
itself is whitespace only; the className split onto its own lines is a separate, visible change), and the UTC-versus-local date disagreement stated out loud rather
than silently corrected in one direction.

**Three register findings applied once and not re-reviewed**, per the pipeline's single-pass rule: the
`⚠ ALL-CAPS` opener demoted in nine places where it was decoration rather than a rule, and the nullish
fallback rule stated once in `resolveContainment` instead of three times.

### Review round 2 — the fixes, and a DECLARED STALL — 2026-08-12

**9 BLOCKING / 7 ADVISORY. All applied.** Four were real gaps in the work; six were this document
contradicting itself, and that split is the finding.

**The four real ones:**

- ⚠ **CI STILL RAN THE BOUNDARY GATE WITH `--ac27-only`**, which skips the AC 26(a) half entirely.
  `.github/workflows/ci.yml`'s own comment said "Drop the flag in the phase that closes AC 26", and
  this is that phase. A PR that inlined a module's markup and dropped its import would have gone
  green on every CI check. The flag is gone and the gate passes without it.
- ⚠ **`gate-demo-modules.mjs`'s HEADER DELEGATED A CHECK THAT DOES NOT EXIST.** It claimed AC 1(f)
  guarantees a testid can only be satisfied by its own module's markup. AC 1(f) checks that no two
  manifest ENTRIES DECLARE the same testid and that each occurs in its own file; neither says the
  literal occurs ONLY there. Measured: `open-item` is declared by `ArticleCardBody.tsx` and also
  rendered by `ReaderRow.tsx`, `ReaderArticleSheet.tsx` and `GridCard.tsx`; `unread-item` is declared
  by `ReaderRow.tsx` and also rendered by `GridCard.tsx`. **The spec names `open-item` as exactly
  this hazard.** Renaming a product testid is out of reach here (the `/reader` gates select them and
  AC 2 says that route does not move), so the gate now PINS the shared set and fails if it grows, and
  the header names the two assertions that are weaker and why.
- ⚠ **THE NEW GATES WERE REACHABLE FROM NOTHING.** No `package.json` script, no CI job, no suite.
  They navigate only to `/demo`, so `gate-reader-suite.mjs` correctly never selects them, and AC
  26(b) asks the BROWSER SUITE to carry the drift guard. **`pnpm gate:demo` now runs every demo gate
  in under three minutes, all green.** Membership is derived from the filename rather than listed,
  with a floor that fails the suite if the glob ever resolves short; the floor tracks the current
  membership exactly, because a floor set below it is slack rather than an anti-vacuity check.
- **AC 21's clause names a layout that does not exist.** The spec says the toolbar takes its own row
  "beneath the scope strip"; `ReaderShell` renders the toolbar ABOVE the scope strip, so the clause
  as written is not assertable. The property the AC is reaching for is asserted (its own row), and
  **the ordering half is a spec inaccuracy for Nick, not a code defect.**

### ⚠ THE STALL, DECLARED RATHER THAN FIRED AT AGAIN

**Six of round 2's nine blocking findings were this file disagreeing with itself, and round 1's own
edits caused most of them.** A stale test count, two stale gate assertion counts, a mutant table
still reporting SURVIVED after the mutant was killed, a sentence still crediting suite membership
with closing AC 26(b) sixty lines above the section explaining that it does not, and a `grep` whose
quoted output changed when the rename it describes landed.

**That is the pipeline's stall definition exactly: the same root cause returning, and a fix carrying
the next defect.** The root cause is not carelessness. **This file restates, in prose, dozens of
numbers the gates already print.** Every edit invalidates some of them, and the reviewer is right to
flag each one, so the loop cannot converge on merit.

**Phase 2 hit this and Nick resolved it by DELETION** (rounds 14 to 16 there found defects only in a
gate-modification table, and the table was deleted rather than corrected a sixth time). File memory
carries the same lesson as "a doc guard can cost more than the rot".

**The decision this needs is about the document, not about round 3**: stop recording in prose any
count a gate prints on every run, and cite the gate instead. All six of these findings are in that
class. **Raised with Nick 2026-08-12; the six are corrected for now, and the design change is his.**

**Advisories fixed:** an `assert(true, …)` in `gate-demo.mjs` that printed `ok:` and could not fail,
two gates whose `try`/`finally` had no `catch` so a mid-run throw skipped the summary line, two
computed-and-unread values, an export with no cross-module consumer, and two inaccuracies in the
monetization entry (three layouts, not two; the frame is a responsive pair, not a fixed 520px).

**Repo-wide after the fixes:** `pnpm typecheck`, `pnpm test` and `pnpm gate:demo` all pass.

## Review log

- 2026-08-11 — review-plan round 1 — BLOCKING — 5 blocking / 2 advisory. Every finding was
  code-discoverable and closed against the repo; none needed a decision, so Gate A was skipped.
  The two structural outcomes: a new step 2 now builds the `layout.portalContainer` and
  `layout.containment` behaviour that two gates already asserted and no step built, which renumbered
  the later steps; and step 8's suite-membership instruction was rewritten, because the draft's
  "move it off the exclusion list" is a no-op against a derived membership rule. B1 and B4 were both
  the same shape: the draft described as future work things phases 1 and 2 had already built, or had
  not built at all.
- 2026-08-11 — review-plan round 2 — APPROVED — 2 blocking / 2 advisory, all four fixed. **Every
  finding this round landed inside round 1's own edits**, which is what the second pass is for. Both
  blocking findings were inherited claims that round 1 copied from the spec without re-measuring:
  the `ui/sidebar.tsx` importer list, which phase 1's extraction had already invalidated, and the
  `SidebarInset` `as` prop cited as a precedent for a boundary it cannot cross. One advisory
  improved on round 1's own fix: the suite-membership change is now an assertion on the oracle's
  reported entry path rather than a display-only label. Two decisions were recorded in
  Clarifications; neither went to Nick as a gate, and the first is flagged for him to overrule.
  **Cap reached: 2 of 2 passes. No third round.**

- 2026-08-12 — review-code round 1 — 5 blocking / 8 advisory / 3 register, all applied. The two
  structural findings were the same shape: an AC recorded closed against evidence that does not test
  it. AC 26(b) had never been built (a source-level import walk was standing in for a runtime render
  assertion), and AC 21's toolbar clause had been replaced by a weaker one after its own mutant
  survived. Both now have a gate with a killing mutant.

- 2026-08-12 — review-code round 2 — 9 blocking / 7 advisory, all applied, and a **STALL DECLARED**.
  Four findings were real gaps: CI still skipped AC 26(a) behind `--ac27-only`, the new module gate
  delegated a uniqueness check that does not exist, the new gates were reachable from no
  automated run (now `pnpm gate:demo`), and AC 21 names an element ordering the product
  does not have. **The other six were this phase file disagreeing with itself, most of them caused by
  round 1's own edits.** That is the same root cause returning, so the loop stopped rather than
  firing a third round: the file restates numbers the gates already print, and every edit invalidates
  some of them. The design decision is with Nick.

- 2026-08-12 — review-code round 3 — 2 blocking / 8 advisory, all applied. **The two blocking
  findings were the round 2 stall returning for a third time, in the same file, inside the very
  commit that claimed to close it.** `b98292d` is titled "Stop the phase log restating counts, and
  correct the Jira key", and round 3 found both halves still broken: the Verification checklist
  still told the closer that "the key is `RVBD-3`" (the Epic, not this phase's `RVBD-35`), and a
  `pnpm test` tally three commits stale was still sitting in step 5's log. A third instance was a
  gate count that had been correct when written and was overtaken when review round 1 added an
  eighth gate.

  **The root cause was not the wrong values, it was that the values were here at all.** Round 2's
  fix CORRECTED the Jira key in place rather than removing the duplicate, which leaves two sources
  of truth and guarantees the next edit desynchronises them again. Nick's decision, 2026-08-12:
  delete the duplicate rather than correct it. The checklist now points at the `jira:` frontmatter
  field, the gate count is replaced by the command that prints the membership, and the test tally is
  gone. **A count that a command prints does not belong in this file in any form, including a form
  that happens to be accurate today.**

  The six real defects were code, not documentation, and none of them is stall-class: the demo
  suite's anti-vacuity floor sat at half the real membership, so a rename could have silently
  dropped eight gates and still printed PASS; `/demo` resolved its portal container through a
  `useRef` read during render, which self-corrects today only because the fixture's reads land
  asynchronously; `gate-demo-frame.mjs` and `gate-demo.mjs` had no throw handler, so a blocked
  interaction produced a raw stack instead of the FAIL summary the other gates print; and three
  comments described code that had moved underneath them.

  **Round 3's own fixes were mutation-tested, because two of them ARE gate machinery and a guard
  that has never been proven to fire is the defect class this phase keeps finding.**

  **The two literal commands every run below used, and nothing about where their values come from.**
  An earlier version of this block explained the env resolution instead, and was wrong twice in five
  lines. Reproduce with these, verbatim:

  ```
  ALLOW_LOOPBACK_FETCH=1 pnpm dev --port 3600 --host 0.0.0.0
  pnpm gate:demo
  ```

  ⚠ **AN EARLIER ROUND-3 SWEEP WAS DISCARDED FOR RUNNING ON THE WRONG PORT AND THE WRONG DATABASE.**
  It passed 16 of 16, and that result proved nothing about this lane: the server had been started on
  port 3000 against the database `riverbed`, which is the MAIN checkout's, not this lane's. The
  worktree was right and the environment was not, and **a wrong-environment run is
  indistinguishable from a correct one in the output**. Nick caught it; nothing in the run did.

  **That is now closed structurally rather than by instruction.** `gate-demo-suite.mjs` loads the
  lane's `.env` itself and refuses to start on an empty `BASE_URL`, which is what
  `gate-reader-suite.mjs` has always done. A bare `pnpm gate:demo` in this worktree is therefore
  correct by construction, and the prefix that used to be mandatory is now only an override. Both
  halves of the guard were controlled: `BASE_URL= pnpm gate:demo` exits 1 with the refusal, and the
  bare command resolves full membership and passes.

  - `gate-demo.mjs`'s new throw handler: pointed the triage click at `feed-DOES-NOT-EXIST` with a
    4s timeout. The run printed `FAIL: the gate threw before finishing: page.click: Timeout 4000ms
    exceeded.` followed by the `gate-demo: 1 failure(s)` summary, and exited 1. Before the fix the
    same mutation produced a raw Playwright rejection and no summary line at all.
  - `gate-demo-frame.mjs`'s new `catch`: pointed the drawer `waitForSelector` at
    `[data-mobile="NOPE"]`, same 4s timeout. The run printed the FAIL line and `gate-demo-frame:
    FAIL (1)`, and exited 1.
  - The suite floor: with the floor at the exact membership, dropping any single gate from the glob
    now puts the count below the floor and fails the suite. At the old floor of 8 it took nine
    disappearing gates to trip it.

  ⚠ **THE FILE WAS COPIED BEFORE EACH NEGATIVE CONTROL AND RESTORED FROM THE COPY**, never reverted
  with `git checkout`, which would have taken the round's uncommitted fixes with it. Both gates were
  re-run after the restore and both exit 0.

  **`pnpm gate:demo` is green at 16 of 16 on this environment**, and `pnpm typecheck` and `pnpm test`
  are both clean.

- 2026-08-12 — review-code round 4 — 3 blocking / 2 advisory. Four applied; **one is open and it is
  the reason this phase does not close here.**

  **Two of the three blocking findings were defects inside round 3's own evidence block, which is
  the third consecutive round where the previous round's fix carried the next defect in THIS FILE.**
  The block claimed its `BASE_URL` and `MONGODB_URL` were "read from `.env`" (no gate loads `.env`;
  they were passed on the command line) and that "`.env` already carries all three" including
  `PORT` (there is no `PORT` key, and `vite.config.ts` hard-codes 3000, which is why `--port 3600`
  is required). An operator following that text would have started the server on 3000 and then
  measured it, which is the exact discarded sweep described in the paragraph below it.

  **Both were fixed by removing the explanation rather than correcting it**, the same move Nick's
  round-3 decision made for counts: the block now records the two literal commands and says nothing
  about where their values come from. A verbatim command asserts no mechanism, so it cannot be
  wrong about one.

  **And the class was then closed structurally**, which instruction alone never does:
  `gate-demo-suite.mjs` now loads the lane's `.env` and refuses to start on an empty `BASE_URL`.
  Both halves controlled.

  Two advisories, both applied. `gate-demo.mjs`'s `reportThrow` set no `process.exitCode`, so a
  `browser.close()` that never settled would have drained the loop and exited **0** after printing a
  failure; it now sets the code first and unconditionally, and a latch stops a second teardown
  rejection inflating the count. `ReaderSidebar` ran the full capability merge twice per render on a
  module that renders on every scroll frame of a virtualized list; `resolveContainmentFrom` takes an
  already-resolved object and the module now merges once.

  ⚠ **THE THIRD BLOCKING FINDING IS A SCOPE QUESTION, AND IT CLOSED AS ONE: round 3's `demo.tsx`
  portal-container fix is witnessed by nothing.** The reviewer reverted it to the old `useRef` form
  and ran `gate-demo-phone.mjs`, `gate-demo-frame.mjs`, `gate-demo-chrome.mjs` and
  `gate-demo-shortcuts.mjs`; all four passed, including `the mobile drawer is portalled into the
  frame`. `resolveContainment`'s unit tests cover the resolver, not the consumer's re-render
  trigger. So a future refactor can undo the fix with the whole suite green.

  **Nick's decision, 2026-08-12: keep the fix, do NOT add a test framework inside the review loop,
  and track the capability as its own work. It is `RVBD-67`.**

  The reviewer's own negative control is what reframes the finding. Reverting the fix changed
  nothing observable, so the old form is fragile only under a synchronous seed that `/demo` does not
  have. **This is defensive hardening, not a bug fix with a missing test**, and what it relies on is
  React's guarantee that a callback ref calling `setState` schedules a re-render, which is close to
  a property of React rather than of this code. Against that, `@testing-library/react` is not a
  review fix: it is a new test category with a vitest environment split, a render helper and
  conventions that none of the existing unit-test files have. A framework earns its cost across many
  tests, and buying one to hold a single assertion at the tail of a four-round review is the shape
  that becomes the next round's finding — this phase has already spent two rounds on defects in its
  own tooling. PIPELINE.md classifies a finding whose fix is a new dependency as a scope question
  that goes back through the spec, not as an advisory the loop absorbs.

  **So this phase closes with one finding recorded as unwitnessed hardening rather than as fixed**,
  and that is deliberate and visible rather than quiet.
