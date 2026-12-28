/**
 * The reader's render-test harness: mount a real component tree at a stated
 * viewport width and query it the way a person uses it.
 *
 * # The assertion contract
 *
 * A reader render test may assert exactly five things, and nothing else:
 *
 *  1. **Presence** — this node is in the tree.
 *  2. **Absence** — this node is not in the tree.
 *  3. **Accessible name** — what a screen reader announces this node as.
 *  4. **Visible text** — what a sighted visitor reads.
 *  5. **Containment** — which ancestor element this node renders inside.
 *
 * Containment is on the list for one reason, and the reason is a product rule
 * rather than a DOM accident: a portalled surface must not escape the frame it
 * was given. `/demo` renders the reader inside a bordered frame on a marketing
 * page, and a drawer that portals to `document.body` covers that page. Without
 * containment the contract cannot express the defect this harness exists for.
 *
 * **Forbidden**: class strings, computed styles, source layout, implementation
 * identifiers, props and internal state. Those are the categories the global
 * rule `tests-state-a-rule` names for deletion, and #110 spent a whole issue
 * removing them from the gate suite. A render harness makes every one of them
 * cheap to reintroduce, which is why the rule is stated here, at the point of
 * use, rather than in a document a test author has to go and find.
 *
 * **`data-testid` is a locator of last resort and never the subject of an
 * assertion.** Locate by role and accessible name first. A testid may stand in
 * for a container that has no role of its own, and even then only to obtain the
 * element some other assertion is about.
 *
 * # What this cannot observe, and who does
 *
 * jsdom evaluates no stylesheet, performs no layout, and paints nothing. It has
 * no geometry, no transforms, no scrolling and no touch. A test here can prove a
 * node is in the frame's SUBTREE. It cannot prove the node is visually inside
 * the frame, or visible at all. The Playwright demo gates keep that job, and
 * `scripts/gate-demo-phone.mjs` is the one that holds it for the phone drawer.
 *
 * # The width is an argument
 *
 * jsdom implements `window.matchMedia` as a permanent `matches: false`, so a
 * component that branches on a media query takes its desktop path by default and
 * silently. The width is passed per call rather than installed once in
 * `vitest.setup.ts`, because the width is usually the subject of the test and
 * belongs where the reader of the test can see it. The setup file also states in
 * its own docblock that it does exactly one thing, and handing a media-query
 * implementation to every node-environment file that never asked for one is not
 * that thing.
 */

import { render, type RenderResult } from '@testing-library/react'
import type { ReactElement } from 'react'

/**
 * The browser default font size, which is what a `rem` in a MEDIA QUERY resolves
 * against — not the page's font size. `src/lib/breakpoint.ts` exists because of
 * that distinction; this constant is the jsdom side of the same fact.
 */
const ROOT_FONT_SIZE_PX = 16

const WIDTH_CONDITION = /^\(\s*(min|max)-width\s*:\s*(-?[0-9.]+)(px|rem|em)\s*\)$/

/**
 * Answer one media query for a viewport of `viewportWidthPx`.
 *
 * ⚠ A QUERY THAT MENTIONS WIDTH AND DOES NOT PARSE THROWS, rather than answering
 * `false`. A false answer is indistinguishable from a genuine non-match, so an
 * unsupported width condition would quietly send the component down its other
 * branch and the test would report a conclusion about a branch it never reached.
 * That is the failure shape jsdom's own `matchMedia` has, and the one this stub
 * exists to replace. A compound query such as
 * `(min-width: 48rem) and (orientation: landscape)` lands here on purpose:
 * widen this deliberately when a test needs it.
 *
 * Every other feature answers `false`, which is the initial value of the
 * preference queries a component tree reaches for. `sonner`'s `Toaster` asks
 * `(prefers-color-scheme: dark)` on mount, and false is the correct answer for
 * an environment with no user preference at all.
 */
function evaluateMediaQuery(query: string, viewportWidthPx: number): boolean {
  const condition = query.trim()
  const parsed = WIDTH_CONDITION.exec(condition)
  if (!parsed) {
    if (condition.includes('width')) {
      throw new Error(
        `renderDom's matchMedia understands only a single min-width or max-width condition, and got "${query}". ` +
          `Widen the stub deliberately rather than letting the query answer false.`,
      )
    }
    return false
  }
  const [, bound, value, unit] = parsed
  const boundaryPx = unit === 'px' ? Number(value) : Number(value) * ROOT_FONT_SIZE_PX
  return bound === 'min' ? viewportWidthPx >= boundaryPx : viewportWidthPx <= boundaryPx
}

/**
 * Render `ui` with a `matchMedia` that answers for `viewportWidthPx`.
 *
 * The viewport does not change during the render, so no `MediaQueryList` ever
 * fires a change event. A test that needs a resize is a different test and needs
 * a different helper; this one states one width and holds it.
 *
 * The stub replaces `window.matchMedia` for the rest of the file. jsdom builds a
 * fresh `window` per test file, so the replacement cannot reach another file.
 * Inside one file it is LAST CALL WINS: a second `renderDom` at a different width
 * answers the first render's listeners at the second width. One width per file
 * until a test needs otherwise.
 */
export function renderDom(ui: ReactElement, viewportWidthPx: number): RenderResult {
  stubMatchMedia(viewportWidthPx)
  return render(ui)
}

/**
 * The `matchMedia` half of `renderDom`, for a test that cannot use `render`:
 * hydration starts from server HTML and needs `hydrateRoot`.
 */
export function stubMatchMedia(viewportWidthPx: number): void {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: evaluateMediaQuery(query, viewportWidthPx),
    media: query,
    onchange: null,
    // ⚠ THE FOUR SUBSCRIPTION METHODS ARE NO-OPS AND THE LISTENERS ARE NOT
    // KEPT. The width is fixed for the render, so no change event can ever be
    // raised, and a collection nothing reads is a promise of a notification this
    // stub does not make. `useIsMobile` subscribes and unsubscribes on every
    // mount, so the methods have to EXIST; they have nothing to do.
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })
}
