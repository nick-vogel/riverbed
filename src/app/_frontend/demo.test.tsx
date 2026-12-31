// @vitest-environment jsdom
//
// The repository's first render test. It states one rule: on a phone, `/demo`'s
// navigation drawer opens INSIDE the demo frame, and it does so before any feed
// data has arrived.
//
// ⚠ THE ASSERTION CONTRACT LIVES IN `src/test/renderDom.ts`. Read it before
// adding a second render test. In short: presence, absence, accessible name,
// visible text and containment are assertable; class strings, computed styles,
// source layout, implementation identifiers, props and internal state are not;
// and a testid locates, never asserts.
//
// # Why this test exists
//
// `Sidebar` reads `layout.portalContainer`'s resolved element DURING RENDER and
// renders nothing while it is null, so a portalled surface can never escape into
// `document.body`. `DemoBody` once resolved that element through a `useRef` read
// during render. A ref mutation schedules no re-render, so `Sidebar` could hold
// `container={null}` forever and the phone drawer would never appear.
//
// Four Playwright demo gates were run against that reverted code, including the
// one asserting the drawer is portalled into the frame, and all four PASSED. The
// defect self-corrected because the fixture's reads land as microtasks and
// re-render `DemoBody` for an unrelated reason. That is what makes this a render
// test and not a gate: a browser cannot be stopped from re-rendering, and a
// module mock can.
//
// ⚠ THE `useRef` MUTATION NAMED IN #133 NO LONGER FAILS THIS TEST, AND THAT IS
// NOT A HOLE IN IT. `ReaderSidebar` has since become a `useSidebar()` consumer,
// so opening the drawer re-renders it and the ref is re-read. Measured both
// ways; the evidence is the 2026-09-13 entry in `docs/review-findings.md`.
//
// # The determinism mechanism
//
// The fixture adapter is mocked so that every read returns a promise that NEVER
// SETTLES. `DemoBody` then has exactly one reason to re-render after mount: the
// callback ref that sets the frame element. There is no timing window, so fake
// timers buy nothing here — the reads resolve as microtasks, not timers.
//
// The mutation that proves this test, run by hand: drop `frameEl` from the
// `capabilities` memo's dependency list. The memo then keeps the closure that
// captured `frameEl` as null, `portalContainer()` answers null forever, and
// `Sidebar` renders nothing. The test fails with "Unable to find an accessible
// element with the role \"dialog\" and name \"Sidebar\"". That memo dependency
// carries a comment calling itself load-bearing; this is the test that makes the
// comment checkable.
//
// The mock is not a mock so specific that it asserts the implementation. It
// states a real product rule: the phone drawer must not need the feed data to
// render. A visitor on a slow connection opens the drawer while the list is
// still filling in.
//
// # What this test does not cover
//
// Geometry. jsdom evaluates no stylesheet, performs no layout and paints
// nothing, so this proves the drawer is in the frame's SUBTREE and not that it
// is visually inside the frame's box. `scripts/gate-demo-phone.mjs` holds that.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen } from '@testing-library/react'

import { renderDom } from '../../test/renderDom'
import { DemoBody } from './DemoPage'

/**
 * ⚠ EVERY ASYNCHRONOUS READ STALLS, not just the four `list*` members. The point
 * is that the callback ref is the ONLY thing that re-renders `DemoBody` after
 * mount, and `getPrefs` is a second one: it resolves as a microtask and writes
 * three pieces of state. Leaving it live would re-render the component for an
 * unrelated reason, which is precisely the accident that hid this defect from
 * four browser gates.
 *
 * The synchronous members are left real. `getThemePref` reads `localStorage` and
 * `capabilities` and `hostNavItems` are plain data; replacing them would make
 * this a test of the replacement.
 */
vi.mock('./readerFixtureAdapter', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./readerFixtureAdapter')>()
  const neverSettles = () => new Promise<never>(() => {})
  return {
    ...actual,
    createFixtureAdapter: () => ({
      ...actual.createFixtureAdapter(),
      listUnread: neverSettles,
      listRecentlyRead: neverSettles,
      listOutbox: neverSettles,
      listFolders: neverSettles,
      getPrefs: neverSettles,
    }),
  }
})

/** An iPhone-class viewport: below the `md` breakpoint, which is 48rem. */
const PHONE_WIDTH_PX = 375

afterEach(cleanup)

describe('/demo on a phone', () => {
  it('opens the navigation drawer inside the demo frame before any feed data arrives', () => {
    renderDom(<DemoBody />, PHONE_WIDTH_PX)

    fireEvent.click(screen.getByRole('button', { name: 'Toggle sidebar' }))

    const drawer = screen.getByRole('dialog', { name: 'Sidebar' })
    // A testid as a LOCATOR: the frame is a plain `div` with no role to ask for.
    // Nothing below asserts anything about the testid itself.
    const frame = screen.getByTestId('demo-frame')

    // THE ESCAPE CHECK, AND IT GOES FIRST because it is what makes the line
    // below mean anything. `document.body` contains every node on the page, so
    // a `frame` that resolved to the body would satisfy containment against
    // anything, including a drawer that escaped into the body exactly as
    // `Sidebar`'s null-container rule exists to prevent.
    //
    // ⚠ #133's step 6 reads "assert the drawer's parent is not the document
    // body", and that assertion is VACUOUS once these two hold: a drawer
    // contained by a frame that is not the body cannot be a child of the body.
    // This is the same rule on the one axis that can still fail.
    expect(frame).not.toBe(document.body)
    expect(frame.contains(drawer)).toBe(true)
  })
})
