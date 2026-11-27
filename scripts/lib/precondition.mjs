// A precondition is not a test case, and this module is the one shape for one.
//
// The global rule `tests-state-a-rule` names for deletion "a test that passes
// whatever the implementation does". A gate's fixture creation is exactly that: it asserts
// that the gate's own POST calls returned an id, which the product had no part in
// deciding, and it scored a green `ok:` line for it. 42 such lines are converted to
// this shape, across the fourteen gates RVBD #107 names, and each one had been
// inflating the total it sat in.
//
// THE SHAPE SURVIVES IN GATES #107 DOES NOT LIST, and knowingly so. Roughly twenty
// more carry `assert(cond, 'fixture: ...')` today. A new one is a review finding
// rather than a precedent.
//
// A broken fixture must ABORT the run, not add a green line to it. Everything
// after it measures nothing, so a summary printed on the far side of one is worse
// than no summary at all: it reads as a verdict.
//
// THROWING, RATHER THAN `process.exit(1)`, IS WHAT LETS A CALLER PUT CLEANUP IN
// ITS PATH. Three callers have a `finally` (`gate-ribbon.mjs`,
// `gate-optimistic-save.mjs`, `gate-optimistic-settings.mjs`) and it runs on the
// way out; the rest close their browser on a straight line at the end and clean
// no Mongo fixtures on ANY path, so an abort costs them nothing a green run keeps.
// MEASURED, NOT ASSUMED, because the obvious reading is wrong and two reviewers
// reached it independently. `gate-sheet-swipe.mjs` carries a comment about an
// uncaught `TimeoutError` that once "killed the run ... before `browser.close()`
// ran, leaking a chromium", which reads as a warning against throwing after the
// launch. Forcing that file's first post-launch precondition red leaves ZERO
// `ms-playwright` processes behind, the same count as before the run: Playwright
// closes its own browser on node exit, so the throw costs nothing here.
//
// A gate that cleans up through its OWN exit path instead of a `finally` cannot
// use this module, because the throw would fly straight past that path.
// `gate-retirement.mjs` is the one such gate, and it carries its own
// `preconditionOrExit` for the purpose.
export class PreconditionFailed extends Error {
  constructor(message) {
    super(message)
    this.name = 'PreconditionFailed'
  }
}

export const precondition = (cond, message) => {
  if (cond) return
  throw new PreconditionFailed(message)
}
