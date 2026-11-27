# Spec: reader fetch helpers must honour the response status

Issue: [#67](https://github.com/nick-vogel/riverbed/issues/67)
Lane: `riverbed-67`, branch `riverbed-67-outbox-res-ok`, merging into `project/riverbed-1.8`.

## Problem Statement

When a request from the reader fails, the reader tells the user nothing went wrong, and in several
places it destroys what the user was looking at.

The reader's client talks to the server through a set of fetch helpers. None of the read helpers
looks at the HTTP status. Every one of them parses the response body and hands it to the caller as
if it were a success. The callers, in turn, were written to be tolerant: a missing `items` array
reads as "there are no items", a missing `docs` array reads as "there are no folders", a missing
`user` reads as "you are signed out", a missing template reads as "you never saved one".

Tolerance plus an unchecked status produces a reader that lies:

- A 401 from the outbox paints an EMPTY outbox over the user's real rows, clears every in-flight
  save badge entry, and reports the load as successful. This is the failure the issue quotes.
- A transient 500 on the current-user read redirects the user to `/login`. A server hiccup signs
  the user out.
- A failed capture-template read makes the settings editor load the built-in defaults and forget
  the saved template's id. The user's next Save then writes a NEW row over their own template.
  This is silent data loss in the user's vault formatting.
- A refused template save still shows "Saved."
- A failed folders read yields a move-to menu with no destinations, and says nothing.
- A failed Recently Read load paints an empty history, and says nothing.
- A failed API tokens read renders "no tokens", which is indistinguishable from having none.
- A failed first load on mount leaves the reader on "Loading…" forever, with no way out but a
  manual page refresh.

The bug is pre-existing. It was found by the round-3 review of RVBD-31 on 2026-08-30 and recorded
in `docs/review-findings.md` under that block. The issue names one helper; the grilling that
produced this spec established the full set.

## Solution

Every fetch helper that reads a body starts to inspect the response status. A non-2xx response
becomes a thrown, typed error carrying the status and the raw body, instead of a parsed object that
looks like data. A body that is not JSON becomes the same typed error, so a caller has exactly one
failure shape to catch rather than two.

Every call site then gains an explicit catch, and each catch picks the surface that is right for
that read. The governing rule is that a failure must never erase a good paint: when a read fails,
the rows already on the screen stay on the screen, and the reader says the read failed.

From the user's point of view:

- The outbox keeps its rows and tells the user it could not refresh, rather than going blank.
- A server hiccup no longer signs the user out. The user is redirected to `/login` only when the
  server successfully answers that there is no session.
- The settings editor refuses to overwrite a template it could not read. It shows an inline error
  and disables Save until a read succeeds.
- A refused template save says it was refused.
- A failed first load shows an error state with a Retry button, instead of a permanent "Loading…".
- The background outbox poll reports a failure ONCE, not every four seconds.

## User Stories

1. As a reader user whose session expires, I want my outbox rows to stay on the screen, so that I do not believe my saves disappeared.
2. As a reader user whose session expires, I want the reader to tell me the outbox could not refresh, so that I know the list is stale.
3. As a reader user with saves in flight, I want my in-flight save badge to survive a failed outbox read, so that a pending save is not silently forgotten.
4. As a reader user, I want a transient server error to leave me signed in, so that a hiccup does not throw away my place in the list.
5. As a reader user, I want to be sent to the sign-in page only when the server actually says I have no session, so that the redirect means what it says.
6. As a reader user who has saved a capture template, I want a failed settings read to leave my template alone, so that my vault formatting is never overwritten by the defaults.
7. As a reader user who has saved a capture template, I want Save disabled while the template could not be read, so that I cannot write a duplicate row over my own.
8. As a reader user editing my capture template, I want an inline message when the template could not be loaded, so that I know why the editor is empty.
9. As a reader user saving my capture template, I want a refused save to say it was refused, so that I do not walk away believing it saved.
10. As a reader user moving an item to a folder, I want to know when the folder list failed to load, so that an empty destination menu is not mistaken for having no folders.
11. As a reader user opening Recently Read, I want to know when the history failed to load, so that an empty list is not mistaken for having read nothing.
12. As a reader user opening my API tokens, I want to know when the token list failed to load, so that "no tokens" is not mistaken for a revoked token.
13. As a reader user loading the reader for the first time in a session, I want an error state instead of a permanent "Loading…", so that I am not stuck.
14. As a reader user whose first load failed, I want a Retry button, so that I can recover without reloading the page by hand.
15. As a reader user opening an article sheet, I want the sheet to reach its failed state when the server returns an error page, so that the sheet does not spin forever.
16. As a reader user with a server that is down, I want the background outbox poll to report the failure once, so that I am not buried in repeated messages.
17. As a reader user whose server recovers, I want a later failure to report again, so that the silence after the first report does not hide a new outage.
18. As a reader user refreshing the list by hand, I want the existing failure message to keep working, so that the behaviour I already know does not change.
19. As a reader user marking all as read and then undoing, I want the existing undo failure message to keep working, so that the behaviour I already know does not change.
20. As a reader user managing feeds, I want the existing inline note to keep working, so that the behaviour I already know does not change.
21. As a developer adding a new fetch helper, I want one shared wrapper to call, so that the status check cannot be forgotten again.
22. As a developer debugging a failure, I want the typed error to carry the status and the raw body, so that I can tell a 401 from a 500 from an HTML error page.
23. As a developer reviewing this change, I want a gate that fakes a 401 and a 500 for each read, so that the fix is proven in the real browser and not only in a unit test.
24. As a developer, I want unit tests for the wrapper, so that each distinguishable outcome has an oracle that the gate is too coarse to give.
25. As a maintainer, I want `docs/review-findings.md` to record which finding this lane answers, so that the audit record stays complete.

## Implementation Decisions

### One shared wrapper, not a check per helper and not a result object

A single function, provisionally `jsonOrThrow(res)`, lives beside the fetch helpers in the reader's
server adapter module. Each read helper changes from `return res.json()` to
`return jsonOrThrow(res)`. That is a one-line change per helper, and it leaves one place to audit.

The rejected alternatives, and why:

- A status check written inline in each helper duplicates the same three lines eleven times, and the
  twelfth helper will forget it. That is how this bug arose.
- A result object of the shape `{ ok, data }` forces every caller to branch on a discriminant even
  where the caller has nothing useful to do with a failure. It also changes eleven return types at
  once, which makes the diff about types rather than about behaviour.

### The wrapper throws a typed error

The wrapper throws an `HttpError` carrying, at minimum, the response status and the raw response
text. A plain `Error` with the status in its message is rejected: `fetchCurrentUser` has to tell
"the server says there is no session" apart from "the request failed", and only a machine-readable
status does that reliably.

The wrapper reads the response as text FIRST, then attempts to parse it. A non-2xx response throws
with the text attached. A 2xx response whose body does not parse as JSON throws the same error type.
This is deliberate: a 500 usually returns HTML, so the parse failure and the status failure are the
same failure from the caller's point of view, and collapsing them to one shape means one catch per
call site instead of two.

### The helpers that already return the status are left alone

Four helpers deliberately return `{ ok: res.ok }` rather than a parsed body, and a fifth already
checks the status and returns `null` on a non-2xx. These five are not the bug. Converting them to
the wrapper would change contracts their callers depend on, for no fix. They stay as they are, and
the spec records that this is a decision rather than an oversight.

### Every call site gains an explicit catch

A throwing wrapper turns each currently uncaught read into an unhandled rejection, so the catch is
not optional. The catch goes at the call site, not in one central load helper, because each read
needs a different surface and only the call site knows which.

### The surface per read

The house style for a reported failure is a `toast.error` with an explicit id and duration, using
the repo's existing rule that resolving a loading toast requires a type-setting variant.

- Reads the user triggers directly get a toast.
- Reads inside the settings panel get an inline message next to the affected control, because a
  toast for a panel the user is looking at is redundant.
- The first load on mount gets a full error state with a Retry action, because it has no other way
  out.
- The article sheet keeps its existing failed content state and gets no toast, because the sheet
  already shows the failure where the user is looking.

### The first-load error state gets its own variant

The reader's empty-state module already carries an `offline` variant that no call site uses. It is
NOT reused. "Offline" asserts a cause the status code does not prove, and a 500 from a reachable
server is not an offline browser. A new `error` variant is added, and the unused `offline` variant
is left alone.

### The background poll reports once

The outbox load runs on a four-second interval. Reporting every failure would produce a message
every four seconds for the length of an outage. Instead the reader holds a flag: the first failure
reports, and subsequent failures stay silent. One SUCCESSFUL poll clears the flag, so the next
failure after a recovery reports again. A manual user action is deliberately not the reset
condition, because the user should not have to poke the reader to learn that a new outage started.

### The `/login` redirect condition narrows

The mount-time current-user read redirects to `/login` on exactly one condition: the request
SUCCEEDS and the response body carries no user. A thrown `HttpError`, including a 401, is caught
and surfaced as a failed load with a Retry, and does not redirect. A 401 during a transient outage
signing the user out is precisely the bug being fixed; treating a 401 as proof of session expiry
would preserve it. A dedicated session-expiry redirect is a reasonable future behaviour and belongs
to its own issue.

### The capture-template read fails closed

On a failed template read the settings editor leaves the template fields EMPTY, disables Save, and
shows an inline error. It does NOT populate the built-in defaults. An editor holding the defaults
with Save disabled is one state change away from writing those defaults over the user's row, and the
empty-plus-disabled state cannot be.

### The capture-template save reports refusal

The save handler stops showing "Saved." unconditionally. It shows the saved note only when the
response is 2xx and carries a document. A refused save surfaces as an inline error in the same place
as the read error.

### Paths that already report failures keep their copy

The manual refresh path, the mark-all undo path, and the manage-feeds paths already surface a
failure. They are changed only so far as catching the typed error requires. Their strings are not
rewritten for consistency with the new strings, because that widens the diff without fixing
anything.

### The demo is unaffected by construction

`demo.tsx` imports nothing from the reader's server adapter. It uses the fixture adapter, which
defines none of these helper names. No demo gate is a target for this change, and none is expected
to move.

### No analytics

The new surfaces report server failures, not user actions, so they get no OpenPanel events. The
analytics gate additionally requires analytics environment that this lane's worktree does not carry.

### The issue record

Issue #67 is widened to cover the full set rather than split into sub-issues. The lane is one
pattern applied once across one file plus its call sites, and sub-issues would split a single
indivisible diff. `docs/review-findings.md` gains an appended block recording the helper set and
the wrapper decision, answering the round-3 finding that opened this.

## Testing Decisions

### What makes a good test here

A good test here asserts what the USER sees after a server failure, never how the helper reached
that state. "The outbox still shows three rows and a message says the refresh failed" is the
assertion. "The wrapper was called" is not. The wrapper's own tests are the exception that proves
the rule: the wrapper IS external behaviour to every helper that calls it, so its inputs and its
thrown output are the contract.

### Two seams, and why not one

Seam 1 is the wrapper as a pure function, tested with vitest beside the adapter module. Seam 2 is
the real browser, tested by a new gate script.

One seam would be better than two. The call-site handling lives in the reader's single large
component, which has no unit seam today, and extracting eleven catches into a pure module was
considered and rejected as a larger change than the fix it serves. This split has direct prior art:
`readerOutboxLoad.test.ts` documents exactly this division of labour. The pure function has more
distinguishable outcomes than a gate run can arrange, so the unit tests give each outcome an oracle,
while the gate proves the wiring reaches the real screen.

### Seam 1: the wrapper

A new test file beside the adapter module. Cases, at minimum:

- A 2xx response with a valid JSON body resolves to the parsed value.
- A 401 with a JSON body throws, and the thrown error carries status 401 and the raw body.
- A 500 with an HTML body throws the same error type, and carries status 500 and the HTML text.
- A 200 with a body that is not JSON throws the same error type.
- A 204 or otherwise empty 2xx body resolves to a defined, documented value rather than throwing.

Prior art: `readerOutboxLoad.test.ts` for the style and for the documented seam split;
`kickWarning.test.ts` and `useNewItemsProbe.test.ts` for the file conventions in this directory.

### Seam 2: the gate

A new script, `gate-fetch-status.mjs`. It joins `pnpm gate:reader` automatically, because the suite
derives its membership by scanning for `gate-*.mjs` files that navigate to `/reader`. No runner
edit is needed, and the file must therefore contain a literal `/reader` navigation.

One gate file, not one per failure class. The login and fixture setup is the expensive part of a
gate run, and one file pays it once.

The gate arms a faked response per read in turn and asserts the user-visible outcome:

- Outbox 401: the previously painted rows are STILL present, an in-flight badge entry survives, and
  a failure message appears.
- Outbox 500 repeated: exactly one message for many consecutive failed polls, and a second message
  after one success followed by a further failure.
- Current-user 500 on mount: the browser does NOT navigate to `/login`, and an error state with a
  Retry appears.
- Current-user 200 with no user: the browser DOES navigate to `/login`.
- Retry after a first-load failure: with the fake removed, Retry paints the real list.
- Capture template read 500: the template fields are empty, Save is disabled, and an inline error
  appears.
- Capture template save 4xx: no "Saved." note appears, and an inline error does.
- Folders 500, Recently Read 500, API tokens 500: each shows its failure surface rather than an
  empty list.
- Article sheet with an HTML error body: the sheet reaches its failed state rather than spinning.

Two mechanics are load-bearing and are treated as such. The browser context must set
`serviceWorkers: 'block'`, because the reader's pass-through service worker re-issues requests from
its own thread and silently defeats route interception. Where an assertion turns on a request having
LANDED rather than having been issued, the gate listens on `requestfinished`, because continuing a
route does not wait for a response.

Prior art: `gate-optimistic-save.mjs` for the interception pattern and the service-worker note;
`gate-kick-failure.mjs` for fulfilled error statuses and for aborting a request outright;
`gate-sheet-readtime.mjs` for the smallest complete gate skeleton, the lane declaration, the OTP
login, and the pass/fail reporting shape.

### The regression budget, and how it is paid

This change makes tolerant call sites strict, so an existing reader gate that leaned on the
tolerance may start to fail. A new failure caused by this lane is in scope for this lane. A failure
inherited from the branch point is not.

Telling those apart needs a before-and-after comparison, and the full suite is too slow to run on
every step. So:

- BEFORE the first edit, record a baseline over a small named set: `gate-outbox-view.mjs`,
  `gate-outbox-render.mjs`, `gate-optimistic-save.mjs`, and the new gate once it exists.
- DURING the work, the inner loop is vitest plus that same named set.
- AT THE END, and only at the end, run the full `pnpm gate:reader` suite once, and judge each
  failure against the baseline and against the branch point.

### Copy

The lane introduces roughly six new user-visible strings. They are drafted here for review rather
than left as placeholders, and no string uses an em-dash.

- Outbox refresh failed: "Could not refresh the outbox. The list may be out of date."
- First load failed: "Could not load your items." with a "Try again" action.
- Folders read failed: "Could not load your folders. Try again in a moment."
- Recently Read failed: "Could not load your reading history."
- API tokens read failed: "Could not load your tokens."
- Capture template read failed: "Could not load your saved template. Editing is disabled until it loads."
- Capture template save refused: "Could not save your template. Try again."

## Out of Scope

- A session-expiry redirect on a 401. It is a reasonable behaviour and it gets its own issue.
- The five helpers that already return or check the response status. They are explicitly left alone.
- Rewriting the copy of the failure surfaces that already exist.
- Any change to the server routes themselves. This spec changes only how the client reads their
  responses.
- Any change to `demo.tsx` or the fixture adapter.
- OpenPanel events for the new surfaces.
- The unused `offline` empty-state variant. It is neither reused nor removed here.
- Retry or backoff logic for failed reads. The only retry added is the explicit button on the
  first-load error state.
- Extracting the reader component's call-site handling into a pure module so that one seam covers
  the whole change. Considered and rejected as larger than the fix.

## Further Notes

Phasing is deliberately absent from this spec. The phase breakdown comes from `/to-tickets` after
this spec is approved.

This lane merges into `project/riverbed-1.8`, not into `main`. One pull request to `main` covers all
three 1.8 streams at the end. The repo takes no doc-only pull requests, so this spec file rides the
pull request that carries the code.
