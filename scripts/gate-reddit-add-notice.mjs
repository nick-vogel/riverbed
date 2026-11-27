// Phase 3, Step 3 gate: THE ADD FLOW EXPLAINS THE SCHEDULE (AC 16).
//
// A subreddit added today shows nothing until its first fill, and its steady
// state is once a day. Without a notice at add time that reads as a broken add,
// and the user's next move is to add it again.
//
// THE COPY SPLITS, AND THE SPLIT IS THE POINT. The Reddit host class is
// deliberately WIDER than the set of URLs that get canonicalized onto
// `top/.rss?t=day`:
//
//   * a SUBREDDIT URL gets both clauses — the daily cadence AND the day's top
//     posts, because it really does land on the canonical top-posts endpoint;
//   * a /u/<name> feed or a comment permalink is Reddit-hosted, so it inherits
//     the daily cadence (which keys on host), but it never reaches that
//     endpoint. Promising it top posts would be a lie the UI tells, so it gets
//     the cadence clause ONLY;
//   * a non-Reddit URL gets neither.
//
// All three legs are asserted. The third is what stops the notice being drawn
// unconditionally, and the second is what stops the two Reddit variants
// collapsing into one string — the specific defect this split exists to
// prevent.
//
// The notice is checked BEFORE Subscribe is pressed, because that is the
// requirement: an explanation the user sees while they can still change their
// mind, not a receipt afterwards. Nothing is actually added by this gate.
//
// Needs a dev server. No Mongo writes, no CRON_SECRET.
import { chromium } from 'playwright'
import { requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })

// Transcribed from `src/lib/feedScheduleCopy.ts`, deliberately not imported.
// The copy IS this step's deliverable, so a change to it must fail here until
// someone updates the gate too.
const ADD_REDDIT_NOTICE = 'Reddit feeds update once a day.'
const ADD_SUBREDDIT_NOTICE =
  "Reddit feeds update once a day. This one carries the day's top posts. Expect the first batch within a day."

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const stamp = Date.now()
const email = `gate-reddit-add-${stamp}@riverbed.test`

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
await page.fill('input[type="email"]', email)
await page.click('button:text-is("Email me a code")')
await page.waitForSelector('input[inputmode="numeric"]')
let otp = null
for (let i = 0; i < 12 && !otp; i++) {
  const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
  otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
  if (!otp) await sleep(400)
}
if (!otp) {
  console.error('gate-reddit-add-notice: no OTP arrived. Is Mailpit up?')
  process.exit(1)
}
await page.fill('input[inputmode="numeric"]', otp)
await page.click('button:text-is("Sign in")')
await page.waitForURL(`${BASE}/reader`, { timeout: 15000 })
await sleep(1200)

// Open the dialog once and reuse it. Every case is a different value in the
// same field, which is also how a real user meets this: they paste, they read,
// they change their mind.
const addTrigger = page.locator('[data-testid="add-feed-button"], [data-testid="sidebar-add-feed"]').first()
if ((await addTrigger.count()) > 0) {
  await addTrigger.click()
} else {
  // Fall back to the accessible name, so a testid rename does not silently turn
  // this gate into a no-op that reports a clean pass.
  await page.getByRole('button', { name: /add feed/i }).first().click()
}
const addFeedDialogOpened = await page
  .waitForSelector('[data-testid="add-feed-dialog"]', { timeout: 10000 })
  .then(() => true)
  .catch(() => false)
assert(addFeedDialogOpened, 'the Add feed dialog opened')

const urlField = page.locator('[data-testid="add-url"]')
const notice = page.locator('[data-testid="add-schedule-notice"]')

const typeUrl = async (value) => {
  await urlField.fill('')
  await urlField.fill(value)
  // The notice is derived on every keystroke, so a short settle is enough; it
  // does not wait on any network call, which is itself part of AC 17.
  await sleep(250)
}
const noticeText = async () => ((await notice.count()) ? (await notice.innerText()).trim() : null)

// CASE 1 — A SUBREDDIT URL gets BOTH clauses.
await typeUrl('https://www.reddit.com/r/rust/')
const subredditCopy = await noticeText()
assert(subredditCopy !== null, 'subreddit: a schedule notice is shown')
assert(
  subredditCopy === ADD_SUBREDDIT_NOTICE,
  `subreddit: it is the approved subreddit copy, both clauses (got ${JSON.stringify(subredditCopy)})`,
)
assert(/once a day/i.test(subredditCopy ?? ''), 'subreddit: it carries the daily cadence clause')
assert(/top posts/i.test(subredditCopy ?? ''), 'subreddit: and the top-posts clause')

// The already-canonical shape, which is what Phase 2 rewrites onto and what
// production actually holds, must behave identically.
await typeUrl('https://www.reddit.com/r/rust/top/.rss?t=day')
assert((await noticeText()) === ADD_SUBREDDIT_NOTICE, 'subreddit: the canonical top/.rss?t=day shape reads the same')

// CASE 2 — A REDDIT URL THAT IS NOT SUBREDDIT-SHAPED gets the cadence ONLY.
//
// This is the leg that stops the two variants collapsing into one string.
await typeUrl('https://www.reddit.com/u/someone/.rss')
const userCopy = await noticeText()
assert(userCopy !== null, '/u/<name>: a schedule notice is shown, because the cadence keys on HOST')
assert(userCopy === ADD_REDDIT_NOTICE, `/u/<name>: it is the cadence-only copy (got ${JSON.stringify(userCopy)})`)
assert(
  !/top posts/i.test(userCopy ?? ''),
  '/u/<name>: and it does NOT promise the day\'s top posts, which it would never receive',
)
assert(userCopy !== subredditCopy, 'the two Reddit variants are genuinely different strings')

await typeUrl('https://www.reddit.com/r/rust/comments/abc123/some_slug/')
assert(
  (await noticeText()) === ADD_REDDIT_NOTICE,
  'comment permalink: /r/-shaped but not a listing, so it gets the cadence-only copy too',
)

// CASE 3 — A NON-REDDIT URL gets NOTHING. Without this, a build that rendered
// the notice unconditionally would pass every assertion above.
await typeUrl('https://example.com/feed.xml')
assert((await notice.count()) === 0, 'non-Reddit: no schedule notice at all')

// A lookalike host is not in the class. The predicate matches on the parsed
// hostname, never as a substring, and this is the assertion that says so from
// the outside.
await typeUrl('https://notreddit.com/r/rust/.rss')
assert((await notice.count()) === 0, 'lookalike host: notreddit.com gets no notice — the class is not a substring match')

// CASE 4 — THE NOTICE CLEARS. A user who pastes a subreddit and then replaces
// it with something else must not be left reading a promise about the URL they
// just deleted.
await typeUrl('https://www.reddit.com/r/rust/')
assert((await notice.count()) === 1, 'precondition: the notice is showing before the field is replaced')
await typeUrl('https://example.com/feed.xml')
assert((await notice.count()) === 0, 'the notice clears when the URL stops being Reddit-hosted')

// CASE 5 — THE SEED-LIMIT CONTROL IS HIDDEN FOR A SUBREDDIT, AND ONLY THERE.
//
// Nick's call at the 2026-08-06 walkthrough. "Posts to start with" is
// implemented as the subscriber's floor, and `addFeedForUser` skips that query
// outright for a subreddit listing, so on that path the control changes nothing
// while still reading as a promise.
//
// THE VISIBILITY RULE IS WIDER THAN THE NOTICE'S, deliberately, and these cases
// are what stop the two being confused. The notice keys on subreddit SHAPE; this
// keys on the Reddit host plus a leading /r, so it fires at `reddit.com/r`,
// before a subreddit name exists (Nick, 2026-08-06: the earliest signal, because
// the exact rule left the field up through `reddit.com/r/` and dropped it on the
// next keystroke).
//
// The permalink leg asserts the ACCEPTED COST rather than a nicety: a permalink
// is /r-shaped but takes the ordinary seed path, so hiding its control means
// that add silently uses the default. `/u/<name>` is where the widening stops.
const postLimit = page.locator('[data-testid="post-limit-url"]')
const postLimitLabel = page.locator('label[for="add-feed-post-limit-url"]')

await typeUrl('https://www.reddit.com/r/rust/')
assert((await postLimit.count()) === 0, 'subreddit: the seed-limit control is hidden — it does nothing on this path')
assert(
  (await postLimitLabel.count()) === 0,
  'subreddit: and its "Posts to start with" label goes with it, not just the select',
)

await typeUrl('https://www.reddit.com/r/rust/top/.rss?t=day')
assert((await postLimit.count()) === 0, 'subreddit: the canonical top/.rss?t=day shape hides it too')

await typeUrl('https://www.reddit.com/r')
assert(
  (await postLimit.count()) === 0,
  'reddit.com/r: hidden at the FIRST /r segment, before any subreddit name is typed',
)
await typeUrl('https://www.reddit.com/r/')
assert((await postLimit.count()) === 0, 'reddit.com/r/: still hidden with the trailing slash and nothing after it')

await typeUrl('https://www.reddit.com/u/someone/.rss')
assert(
  (await postLimit.count()) === 1,
  '/u/<name>: the control STAYS — Reddit-hosted but never /r-shaped, so the limit applies normally',
)

await typeUrl('https://www.reddit.com/r/rust/comments/abc123/some_slug/')
assert(
  (await postLimit.count()) === 0,
  'comment permalink: hidden too, the accepted cost of the earliest-signal rule',
)

await typeUrl('https://example.com/feed.xml')
assert((await postLimit.count()) === 1, 'non-Reddit: the control is present, which is the ordinary case')
// THE POSITIVE HALF OF THE LABEL ASSERTION, and without it the absence check
// above can never fail for the reason it names. `label[for=…]` matching nothing
// satisfies a count of 0 whatever the cause, so renaming the field's `id` or
// dropping its `htmlFor` would orphan "Posts to start with" from its select —
// clicking the label focuses nothing — while the gate still reported ok, since
// every other assertion here selects on a `data-testid` the change cannot touch.
assert(
  (await postLimitLabel.count()) === 1,
  'non-Reddit: the label is bound to the select by `for`, so the absence check above is real',
)

await urlField.fill('')
await sleep(250)
assert(
  (await postLimit.count()) === 1,
  'empty field: the control is present before anything is typed, so it cannot flicker away mid-entry',
)

// IT COMES BACK. A user who pastes a subreddit and then corrects the URL must
// get the field again; a one-way hide would be indistinguishable from this on
// every assertion above.
await typeUrl('https://www.reddit.com/r/rust/')
assert((await postLimit.count()) === 0, 'precondition: hidden again before the field is corrected')
await typeUrl('https://xkcd.com/atom.xml')
assert((await postLimit.count()) === 1, 'the control returns when the URL stops being a subreddit')

// A LOOKALIKE HOST KEEPS ITS CONTROL. The widened rule reads a path segment, so
// this is the assertion that says the HOST half is still a parsed-hostname match
// rather than a substring — without it, a build that hid on "/r" alone would
// pass everything above.
await typeUrl('https://notreddit.com/r/rust/')
assert((await postLimit.count()) === 1, 'lookalike host: a /r path on notreddit.com does NOT hide the control')

// THE OPML TAB IS UNTOUCHED. One file carries many feeds, of which a subreddit
// is at most a few, so the choice still applies to the rest. This asserts the
// hide was scoped to the URL tab rather than applied to the shared component.
await typeUrl('https://www.reddit.com/r/rust/')
await page.click('[data-testid="tab-opml"]')
await sleep(300)
assert(
  (await page.locator('[data-testid="post-limit-opml"]').count()) === 1,
  'OPML tab: its seed-limit control is unaffected by a subreddit URL typed on the other tab',
)
// AND THE CARRY-BACK IS DRIVEN, not just asserted about. The wire cases below
// describe a 50 chosen on the OPML tab and carried back to a URL whose control
// is hidden, so this leg has to actually SET it there — otherwise the only path
// those cases pin is the same-tab one, and the OPML carry-back is covered by a
// comment rather than by the gate.
await page.selectOption('[data-testid="post-limit-opml"]', '50')
await page.click('[data-testid="tab-url"]')
await sleep(300)
assert(
  (await postLimit.count()) === 0,
  'carry-back: a 50 set on the OPML tab does not resurrect the hidden control on the URL tab',
)

// WHAT IS SUBMITTED, not just what is drawn. HIDING A CONTROL DOES NOT UNSET IT.
//
// The defect this closes was found at review, 2026-08-06: `postLimit` is ONE
// value shared by both tabs and reset only when the dialog closes, so a 50
// chosen on the OPML tab and carried back — the round trip driven a few lines
// up, which now sets 50 there — was submitted for a URL whose control is off
// screen. A comment permalink is not a subreddit, so the server honours that 50
// and seeds a 50-item floor the user never asked for and cannot see.
//
// Every assertion above is about VISIBILITY and none of them can see this, which
// is why it is measured on the wire. The route is FULFILLED rather than allowed
// through, so CASE 6's "nothing was subscribed" still holds.
let addBody = null
await page.route('**/app-feeds/add', async (route) => {
  try {
    addBody = JSON.parse(route.request().postData() || '{}')
  } catch {
    addBody = { parseError: true }
  }
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'intercepted by gate-reddit-add-notice' }),
  })
})

/**
 * Open the Add feed dialog, unless it is already open.
 *
 * ⚠ NEEDED BECAUSE SUBSCRIBE NOW CLOSES THE DIALOG. The add runs as a background
 * job and reports through a toast, so the dialog no longer waits for a result:
 * it closes on the click. It used to stay open until the add resolved, which is
 * why every block below a submit here simply carried on typing into it. Without
 * reopening, the first `selectOption('[data-testid="post-limit-url"]')` after a
 * submit waits 30 seconds for a control that is no longer mounted and the gate
 * dies mid-run, having reported nothing about the cases underneath it.
 */
const openDialog = async () => {
  if (await page.locator('[data-testid="add-feed-dialog"]').isVisible().catch(() => false)) return
  const trigger = page.locator('[data-testid="add-feed-button"], [data-testid="sidebar-add-feed"]').first()
  if ((await trigger.count()) > 0) await trigger.click()
  else await page.getByRole('button', { name: /add feed/i }).first().click()
  await page.waitForSelector('[data-testid="add-feed-dialog"]', { timeout: 10000 })
}

const submitAndCapture = async () => {
  addBody = null
  await page.locator('[data-testid="add-button"]').click()
  for (let i = 0; i < 20 && addBody === null; i++) await sleep(150)

  // Restore the invariant the rest of this gate is written against: the dialog
  // is open and its controls are interactable.
  //
  // ⚠ WAIT FOR THE CLOSE TO FINISH FIRST. `close()` calls `onOpenChange(false)`
  // and then defers the field reset by 200ms so it does not flash during the
  // animation, so for a moment after the click the dialog is still VISIBLE while
  // already on its way out. Asking "is it open?" in that window answers yes,
  // `openDialog` no-ops, the dialog then vanishes underneath us, and the next
  // `selectOption` waits 30 seconds for a control that is gone. That is the
  // failure this block is written to avoid, not a hypothetical.
  await page
    .locator('[data-testid="add-feed-dialog"]')
    .waitFor({ state: 'hidden', timeout: 5000 })
    .catch(() => {})
  // Past the deferred reset, so the dialog we reopen is in its clean state
  // rather than being wiped a moment after we start typing into it.
  await sleep(300)
  await openDialog()
}

// THE CARRY-BACK PATH FIRST, from the state the block above left behind: 50 was
// set on the OPML tab, the URL tab holds a subreddit and its control is hidden.
// Nothing here re-selects on the URL tab, so this leg fails if the fix only
// covers a value chosen where the control was visible.
//
// ⚠ ITS OWN VACUITY GUARD, and it is not optional. Nothing else here proves the
// OPML tab's 50 ever reached the shared state, so if `postLimit` were ever split
// into a per-tab pair (the dialog's own comment contemplates exactly that), the
// URL tab would hold 25, the assertion below would still report ok, and this leg
// would silently cover nothing while its comment claimed otherwise. Reading the
// value back on a URL where the control IS shown is what makes the hidden case
// mean something.
await typeUrl('https://xkcd.com/atom.xml')
assert(
  (await postLimit.inputValue()) === '50',
  `carry-back: the OPML tab's 50 really is the URL tab's value (got ${JSON.stringify(await postLimit.inputValue())})`,
)
await typeUrl('https://www.reddit.com/r/rust/comments/abc123/some_slug/')
await submitAndCapture()
assert(addBody !== null, 'precondition: the add request was captured for the permalink')
assert(
  addBody?.postLimit === 25,
  `OPML-tab 50 carried back to a permalink submits the DEFAULT (got ${JSON.stringify(addBody?.postLimit)})`,
)

// Then the same-tab path: pick 50 where the control IS shown, then move to a URL
// where it is not. Both are states the user can reach and then no longer see.
const chooseFiftyThen = async (targetUrl) => {
  await typeUrl('https://example.com/feed.xml')
  await page.selectOption('[data-testid="post-limit-url"]', '50')
  await typeUrl(targetUrl)
  await submitAndCapture()
}

await chooseFiftyThen('https://www.reddit.com/r/rust/comments/abc123/some_slug/')
assert(addBody !== null, 'precondition: the add request was captured for the same-tab permalink')
assert(
  addBody?.postLimit === 25,
  `permalink with 50 chosen beforehand submits the DEFAULT, not the unseen 50 (got ${JSON.stringify(addBody?.postLimit)})`,
)

await chooseFiftyThen('https://www.reddit.com/r/rust/')
assert(
  addBody?.postLimit === 25,
  `subreddit with 50 chosen beforehand submits the default too (got ${JSON.stringify(addBody?.postLimit)})`,
)

// THE VACUITY GUARD. Without this leg a build that always sent 25 would pass
// both assertions above while breaking the control everywhere else.
await chooseFiftyThen('https://xkcd.com/atom.xml')
assert(
  addBody?.postLimit === 50,
  `a URL whose control is VISIBLE still submits the user's 50 (got ${JSON.stringify(addBody?.postLimit)})`,
)

await page.unroute('**/app-feeds/add')
// Back to a clean field so the dialog's own state cannot colour CASE 6.
await urlField.fill('')
await sleep(250)

// CASE 6 — NOTHING WAS ADDED. The notice is pre-confirmation, so this gate must
// not have subscribed the user to anything.
// ⚠ THE RESPONSE IS CHECKED BEFORE ITS CONTENTS. `docs?.length ?? 0 === 0` is
// satisfied by a 401, a 403, or any error body carrying no `docs` at all, so on
// its own this assertion would certify "nothing was subscribed" without ever
// having read the subscription list. It is the one claim in this gate that a
// broken session would make LOOK true.
const subsRes = await ctx.request.get(`${BASE}/api/subscriptions?limit=5`)
const subs = await subsRes.json().catch(() => null)
assert(subsRes.status() === 200, `precondition: the subscription list is readable (HTTP ${subsRes.status()})`)
assert(Array.isArray(subs?.docs), 'precondition: the response carries a docs array, so a count of 0 means something')
assert(
  (subs?.docs?.length ?? -1) === 0,
  `the notice is shown BEFORE confirmation — nothing was subscribed (${subs?.docs?.length ?? 'no docs array'} subscriptions)`,
)

await ctx.close()
await browser.close()

console.log(failures === 0 ? '\ngate-reddit-add-notice: PASS' : `\ngate-reddit-add-notice: ${failures} failure(s)`)
process.exit(failures === 0 ? 0 : 1)
