// Phase 2 Step 5 gate (was Phase 3 Step 2): the reader's INLINE Add Feed
// dialog. Adds the three reference feeds (RSS, Atom, page-URL autodiscovery)
// without leaving /reader; a feed added with a new folder lands in it (folder
// picker + create-at-add-time, replacing the free-text folder input Step 1
// removed); OPML import runs through the same dialog and maps folders from the
// file's nesting; shared-feed dedupe across users; and the direct write path
// stays closed to readers. Live network to the reference feeds.
//
// The add itself is a BACKGROUND JOB now (feed-add-and-crawl-signal phase 1, AC
// 2/3/4/7), so what this gate asserts about it changed shape: the dialog closes
// on handoff instead of on completion, a marked sonner toast carries the job to
// its outcome, and a failure reports the server's own reason on a toast that
// waits for the user. `addViaDialog` below owns all four of those.
import { createServer } from 'node:http'

import { chromium } from 'playwright'
import { MongoClient, ObjectId } from 'mongodb'
import { laneFixturePort, mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()

// THE ADD AXIS'S MARKER, TRANSCRIBED FROM `ADD_TOAST_CLASS` IN
// `src/components/ui/sonner.tsx` RATHER THAN IMPORTED. A gate that imports the
// value it checks cannot fail when that value changes.
//
// It may not be selected positionally. Sonner PREPENDS (`[toast, ...toasts]`),
// so `querySelector('[data-sonner-toast]')` returns the NEWEST toast; this
// reader raises save, undo, read and refresh toasts of its own, and any of them
// landing mid-add would put a different element under a positional selector.
const ADD_TOAST = '[data-sonner-toast].riverbed-add-toast'

// THE OPML-IMPORT AXIS'S MARKER, TRANSCRIBED FROM `IMPORT_TOAST_CLASS` IN
// `src/components/ui/sonner.tsx` for the same reason as `ADD_TOAST` above, and
// selected the same way for the same reason: positional selection
// (`querySelector('[data-sonner-toast]')`) is forbidden because Sonner prepends
// and other toasts land inside the capture window.
//
// Selection BY TEXT was considered and rejected. Matching the toast whose copy
// starts with "Import" would make the copy under test do the selecting, so a
// copy regression would present as "no toast found" instead of as a failed copy
// assertion, and the text assertion below is the whole point of this section.
const IMPORT_TOAST = '[data-sonner-toast].riverbed-import-toast'

// The dialog is BACKGROUND-HANDOFF fast now (AC 2), so this ceiling is the
// assertion rather than a convenience. The code this phase deletes awaited up to
// three sequential 10s feed fetches inside the click handler, so any generous
// timeout here would pass against it just as happily.
const DIALOG_CLOSE_MS = 1500

// Longer than the 3000ms house default in `sonner.tsx`, which is the whole
// point: an error toast that honours the default is GONE by the time this
// elapses, and AC 4's `duration: Infinity` is what keeps it on screen. It also
// makes the action click below deterministic instead of a race with a fading
// element.
const ERROR_PERSIST_MS = 5000

// A local origin that always fails, for AC 4's failure case. Loopback is
// reachable only because the dev server was started with
// ALLOW_LOOPBACK_FETCH=1; the SSRF guard refuses 127.0.0.1 otherwise.
// 39288 is unused by the sibling fixtures (39281/2/4/5/6/91), in every lane.
const FIXTURE_PORT = laneFixturePort(39288)
const FIXTURE_STATUS = 503

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const otpLogin = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('input[type="email"]', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 10 && !otp; i++) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })
}

// Open the inline dialog from the reader (proves the add flow never navigates
// away from the reading view).
const openDialog = async (page) => {
  // Front the tab first. This gate drives two contexts, so whichever page acted
  // last leaves the other in the background, where Chromium slows its timers and
  // stops its rAF; Playwright's own actionability waits are rAF-polled, so a
  // backgrounded page can stall a plain `click` as readily as a `waitForFunction`
  // (see the note on `pollFromNode`).
  await page.bringToFront()
  await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await page.click('[data-testid="add-feed-button"]')
  await page.waitForSelector('[data-testid="add-feed-dialog"]')
}

// ⚠ EVERY WAIT IN THIS GATE IS DRIVEN FROM NODE, NOT FROM A TIMER INSIDE THE
// PAGE, AND THAT IS NOT A STYLE CHOICE.
//
// Chromium throttles a page that is not the front tab: its timers are slowed
// (down to one wake a minute under intensive throttling, which arrives after
// five minutes in the background) and its requestAnimationFrame is paused
// outright. This gate opens a SECOND browser context for the dedupe and OPML
// cases, which puts the first user's page in the background for the rest of the
// run, and both a `setInterval` sampler and Playwright's own `waitForFunction`
// (rAF-polled by default) then went blind on it. Measured during this step: the
// add toast flipped loading to error ON SCREEN at 2.5s, and the gate still
// reported it stuck at `loading` 150 seconds later. That run failed in the
// SAFE direction; the identical stall on a "wait for the toast to go" check
// would have failed in the passing one.
//
// `page.evaluate` is dispatched over CDP on demand and is not throttled, so
// every wait below is a Node-side loop around one evaluate.
const pollFromNode = async (page, fn, arg, { timeout, interval = 100 }) => {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await page.evaluate(fn, arg).catch(() => null)
    if (value) return value
    if (Date.now() >= deadline) return null
    await sleep(interval)
  }
}

// Add via the dialog, and assert the whole background contract on the way
// through (AC 2, 3, 7): the dialog goes immediately, a marked LOADING toast
// takes over, and it settles to the expected terminal state. `opts.newFolder`
// creates a folder at add time; `opts.expect` is 'success' (default) or 'error'.
//
// One sampling loop reads BOTH the dialog and the toast, so the close time and
// the toast's state sequence come from the same clock and cannot contend with
// each other for evaluate turns.
const addViaDialog = async (page, url, opts = {}) => {
  const expect = opts.expect || 'success'
  await openDialog(page)
  await page.fill('[data-testid="add-url"]', url)
  if (opts.newFolder) {
    await page.selectOption('[data-testid="add-folder-select"]', '__new__')
    await page.fill('[data-testid="new-folder-name"]', opts.newFolder)
  }

  // The LIFECYCLE is what AC 3 asks for, a loading toast that resolves, so the
  // states are recorded from the click onwards. A single read taken at the end
  // could only ever see the terminal state, and would pass just as happily
  // against an add that never showed a loading state at all.
  const states = []
  const t0 = Date.now()
  await page.click('[data-testid="add-button"]')

  // 150s, and it is not padding. `pollFeedAdd` bounds itself at 30 tries x 2s,
  // but each try also runs the caller's `onTick` (a full unread reload plus a
  // folder-list reload), so a slow origin walks the whole bound out at well over
  // 2s a lap. The tight assertion here is `DIALOG_CLOSE_MS` below; this ceiling
  // only has to OUTLAST every bound the client can hit.
  const settleDeadline = Date.now() + 150_000
  let closedAt = null
  let settled = false
  for (;;) {
    // ⚠ `getClientRects()`, NOT `offsetParent`. The dialog is
    // `position: fixed`, and a fixed element's `offsetParent` is null even while
    // it is on screen, so an `offsetParent === null` test would have reported
    // the dialog closed with it standing wide open, a pass in the silent
    // direction.
    const now = await page
      .evaluate((sel) => {
        const dialog = document.querySelector('[data-testid="add-feed-dialog"]')
        return {
          dialogUp: Boolean(dialog) && dialog.getClientRects().length > 0,
          type: document.querySelector(sel)?.getAttribute('data-type') || null,
        }
      }, ADD_TOAST)
      .catch(() => null)
    if (now) {
      if (closedAt === null && !now.dialogUp) closedAt = Date.now() - t0
      if (now.type && now.type !== states[states.length - 1]) states.push(now.type)
      if (now.type === 'success' || now.type === 'error') {
        settled = true
        break
      }
    }
    if (Date.now() >= settleDeadline) break
    await sleep(50)
  }

  // AC 2.
  assert(
    closedAt !== null && closedAt <= DIALOG_CLOSE_MS,
    `the dialog is gone within ${DIALOG_CLOSE_MS}ms of Subscribe, the add did not block it (${url}: ${
      closedAt === null ? 'still open' : `${closedAt}ms`
    })`,
  )

  // AC 3.
  const trace = states.join(' -> ') || 'no toast at all'
  assert(states[0] === 'loading', `a loading toast carries the add while the job runs (${url}: ${trace})`)
  assert(settled && states[states.length - 1] === expect, `the add toast resolves to ${expect} (${url}: ${trace})`)

  // The settled toast's TEXT, handed back for the caller to assert on.
  //
  // ⚠ A `data-type` alone is not the message. `success` is the same attribute
  // whether the toast says the right thing or the wrong thing, and this gate
  // shipped one round asserting only the type: a real defect that told a
  // first-time subscriber "Already subscribed to that feed." lived on the
  // success path and left every assertion here green. What the toast SAYS is
  // part of the contract, so the text leaves this helper with the states.
  const text = settled ? await page.locator(ADD_TOAST).first().textContent().catch(() => null) : null
  return { states, text }
}

// The end-to-end half of AC 5 and AC 3's last clause: the feed has to land in
// the tree the user is actually looking at, not only in the API. `opts.folder`
// additionally requires the row to sit INSIDE that named folder's group.
const sidebarHasFeed = async (page, re, opts = {}) =>
  Boolean(
    await pollFromNode(
      page,
      ({ source, folder }) => {
        const rx = new RegExp(source, 'i')
        const label = (el) => el.getAttribute('title') || el.textContent || ''
        const scopes = folder
          ? [...document.querySelectorAll('[data-testid="folder-group"]')].filter((g) =>
              label(g.querySelector('[data-testid="folder-row"]') || g).trim().startsWith(folder),
            )
          : [document]
        return scopes.some((scope) =>
          [...scope.querySelectorAll('[data-testid="feed-row"]')].some((el) => rx.test(label(el))),
        )
      },
      { source: re.source, folder: opts.folder ?? null },
      { timeout: 15_000 },
    ),
  )

// Clear the auth rate limiter first, like every sibling gate does. Without
// this, running gate-feeds-add after a few other gates trips the limiter, no
// OTP is sent, and the run dies in `otpLogin` with a bare timeout — which reads
// as "the add flow is broken" rather than "the environment was dirty".
{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const browser = await chromium.launch({ headless: true })
const stamp = Date.now()

const ctx1 = await browser.newContext()
const p1 = await ctx1.newPage()
const r1 = `gate-feeds-r1-${stamp}@riverbed.test`
await otpLogin(p1, r1)

// Discoverability: the add flow is now an inline dialog opened from the reader
// (AC 13), not a link to a separate page. Assert the affordance exists AND
// opens the dialog, and that Manage Feeds opens the IN-READER panel (reader-v2
// Phase 3 Steps 2-3 change: the old <a href="/feeds"> became a main-pane view,
// staying on /reader — /feeds remains only as a fallback route).
await p1.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
const addBtn = p1.locator('[data-testid="add-feed-button"]')
assert((await addBtn.count()) > 0, 'reader exposes an inline "Add feed" affordance (data-testid=add-feed-button)')
await addBtn.first().click()
assert((await p1.locator('[data-testid="add-feed-dialog"]').count()) > 0, 'the Add feed affordance opens the inline dialog (no navigation)')
await p1.keyboard.press('Escape')
const manageBtn = p1.locator('[data-testid="manage-feeds-link"]')
await manageBtn.first().click()
await sleep(300)
assert(p1.url().endsWith('/reader'), 'Manage feeds opens in-reader (no navigation away from /reader)')
assert((await manageBtn.first().getAttribute('aria-pressed')) === 'true', 'Manage feeds view is active after clicking it')
// Return to the unread view so the subsequent add flow starts from the reader.
await p1.locator('[data-testid="feed-row-all"]').click()
await sleep(200)

// The seed-limit control is on BOTH tabs, defaulting to 25. Two instances share
// one piece of state, so this also pins that they cannot drift apart: changing
// the URL tab's selection has to be what the OPML tab shows.
await openDialog(p1)
assert(
  (await p1.locator('[data-testid="post-limit-url"]').inputValue()) === '25',
  'URL tab: seed-limit control defaults to 25',
)
await p1.click('[data-testid="tab-opml"]')
await p1.waitForSelector('[data-testid="post-limit-opml"]')
assert(
  (await p1.locator('[data-testid="post-limit-opml"]').inputValue()) === '25',
  'OPML tab: seed-limit control defaults to 25',
)
const limitOptions = await p1.locator('[data-testid="post-limit-opml"] option').allTextContents()
assert(
  limitOptions.length === 3 && /10/.test(limitOptions[0]) && /25/.test(limitOptions[1]) && /50/.test(limitOptions[2]),
  `seed-limit offers 10/25/50 (${limitOptions.join(', ')})`,
)
await p1.selectOption('[data-testid="post-limit-opml"]', '50')
await p1.click('[data-testid="tab-url"]')
assert(
  (await p1.locator('[data-testid="post-limit-url"]').inputValue()) === '50',
  'the two tabs share one seed-limit choice, they do not drift',
)
await p1.keyboard.press('Escape')
await sleep(200)

// Closing resets the choice, so the 50 selected above does not silently become
// the seed limit for every add later in this gate (or for the user's next add).
await openDialog(p1)
assert(
  (await p1.locator('[data-testid="post-limit-url"]').inputValue()) === '25',
  'closing the dialog resets the seed limit to the default',
)
await p1.keyboard.press('Escape')
await sleep(200)

// Add the RSS feed WITH a brand-new folder created at add time.
await addViaDialog(p1, 'https://feeds.arstechnica.com/arstechnica/index', { newFolder: 'News' })
assert(
  await sidebarHasFeed(p1, /ars/, { folder: 'News' }),
  'the Ars Technica row is in the sidebar under the folder created at add time (AC 5, end to end)',
)
// Atom + page-URL autodiscovery, both top level.
await addViaDialog(p1, 'https://xkcd.com/atom.xml')
assert(await sidebarHasFeed(p1, /xkcd/), 'the xkcd row is in the sidebar once its add resolves')
await addViaDialog(p1, 'https://daringfireball.net')
assert(await sidebarHasFeed(p1, /daring ?fireball/), 'the Daring Fireball row is in the sidebar once its add resolves')

await p1.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
await sleep(500)
const rows = await p1.$$eval('[data-testid="sub-row"]', (els) => els.map((e) => e.textContent))
assert(rows.length === 3, `reader has 3 subscriptions after the three adds (got ${rows.length})`)
assert(rows.some((r) => /ars/i.test(r)), 'Ars Technica (RSS 2.0) subscribed')
assert(rows.some((r) => /xkcd/i.test(r)), 'xkcd (Atom) subscribed')
assert(rows.some((r) => /daring ?fireball/i.test(r)), 'Daring Fireball via page-URL autodiscovery subscribed')

// The new-folder add landed the feed in that folder (folder created + assigned
// at add time). Assert via the API (depth=1 populates the folder relationship).
const subsAfterAdd = await ctx1.request
  .get(`${BASE}/api/subscriptions?limit=100&depth=1`)
  .then((r) => r.json())
const arsSub = subsAfterAdd.docs.find((d) => /ars/i.test(d.title || d.feed?.title || d.feed?.url || ''))
assert(
  arsSub?.folder && typeof arsSub.folder === 'object' && arsSub.folder.name === 'News',
  'a feed added with a new folder lands in that folder (create-at-add-time)',
)

// Second user adds the same feed URL through the dialog: the shared doc is reused.
const mongo = new MongoClient(MONGO)
await mongo.connect()
// ⚠ MATCH THE EXACT CANONICAL URL, NOT A SUBSTRING. This counted
// `{ canonicalUrl: /xkcd/ }`, which also swept up ANOTHER gate's fixtures:
// `gate-cold-arrival` subscribes to `https://xkcd.com/atom.xml#cold-<stamp>`,
// deliberately unique per run so it always gets a fresh feed. Five of those had
// accumulated by 2026-08-01, so `before` was 7 and this case had been RED for
// days while the property it tests was never once violated — there is, and was,
// exactly ONE doc at the real canonical URL.
//
// The absolute `=== 1` is correct and STAYS. A first attempt at this fix
// weakened it to `after === before`, on the theory that the extra docs were this
// gate's own residue; the unique index on `canonicalUrl` disproved that, since
// seven docs cannot share one canonical URL and so were never duplicates at all.
// The count was wrong, not the assertion.
const XKCD_CANONICAL = 'https://xkcd.com/atom.xml'
const countXkcd = async () => mongo.db().collection('feeds').countDocuments({ canonicalUrl: XKCD_CANONICAL })
const before = await countXkcd()
const ctx2 = await browser.newContext()
const p2 = await ctx2.newPage()
await otpLogin(p2, `gate-feeds-r2-${stamp}@riverbed.test`)
const secondSubscriberAdd = await addViaDialog(p2, 'https://xkcd.com/atom.xml')
const after = await countXkcd()
assert(before === 1 && after === 1, `xkcd feed doc count stays 1 across two subscribers (${before} -> ${after})`)

// WHAT THE SUCCESS TOAST SAYS, AT THE ONE PLACE IN THIS GATE WHERE THE TWO
// MEANINGS OF "reused" COME APART.
//
// This user has never subscribed to xkcd. The shared FEED DOC has existed since
// the first user added it moments ago, so `addFeedForUser` reports
// `reused: true`, a fact about the doc and not about this subscriber. A success
// message keyed on that flag therefore tells a first-time subscriber "Already
// subscribed to that feed.", which is simply false, and the user's next move is
// to go looking for a subscription they do not have. That defect was real and
// was fixed by making the message unconditional; nothing else in the repo
// asserts on the string, so this is the only place it can be caught.
//
// Stated in BOTH directions on purpose. The positive clause alone would pass
// against a message that appended the false claim, and the negative clause alone
// would pass against an empty toast.
const secondText = secondSubscriberAdd.text || ''
assert(
  /feed added/i.test(secondText) && !/already subscribed/i.test(secondText),
  `a first-time subscriber to an ALREADY-KNOWN feed is told the feed was added, not that they were already subscribed (got: ${JSON.stringify(
    secondSubscriberAdd.text,
  )})`,
)
// The dedup property stated POSITIVELY, because it catches what a count cannot.
// `canonicalUrl` is uniquely indexed, so a dedup failure can never appear as a
// second doc at the same URL — it appears as the second subscriber getting a doc
// under a DIFFERENT canonical url, which leaves this count at 1 and sails past
// the assertion above. What has to hold is that both subscriptions resolve to
// the SAME feed doc.
//
// SCOPED TO THIS RUN'S TWO USERS, and that scoping is what makes it able to
// fail. A first version counted every subscription pointing at the doc and
// asserted `>= 2`; on this machine that was 79, accumulated over months of
// runs, so no defect could ever have driven it below the bar. An assertion that
// cannot fail is not a check.
const meOf = async (c) => (await c.request.get(`${BASE}/api/users/me`).then((r) => r.json()))?.user?.id
const [u1, u2] = [await meOf(ctx1), await meOf(ctx2)]
const xkcdDoc = await mongo.db().collection('feeds').findOne({ canonicalUrl: XKCD_CANONICAL }, { projection: { _id: 1 } })
const runUserKeys = [u1, u2].filter(Boolean).flatMap((id) => [id, ...(ObjectId.isValid(id) ? [new ObjectId(id)] : [])])
const subsOnXkcd = xkcdDoc
  ? await mongo.db().collection('subscriptions').countDocuments({ feed: xkcdDoc._id, user: { $in: runUserKeys } })
  : 0
assert(
  subsOnXkcd === 2,
  `both of THIS RUN's subscribers resolve to the SAME xkcd feed doc (their subscriptions pointing at it: ${subsOnXkcd} of 2)`,
)
await mongo.close()

// Direct write path stays closed to readers.
const direct = await ctx1.request.post(`${BASE}/api/feeds`, {
  data: { canonicalUrl: `https://evil-${stamp}.example.com/feed`, url: 'x' },
})
assert(direct.status() === 403, `reader direct POST /api/feeds still 403 (${direct.status()})`)

// OPML import THROUGH the dialog: upload a folder-nested export and confirm it
// imports, maps the folder, and SAYS THE RIGHT THING while doing it. The nested
// entry maps to a Folder doc via the Step 1 relationship fix, and a reused feed
// still takes the OPML folder.
//
// The fixture is daringfireball, and the choice carries two reasons.
//
// 1. No new live domain is fetched. `p1` already added daringfireball earlier in
//    this same run through its own `addViaDialog` call, so that origin has
//    already been hit by this gate.
// 2. It is the FIRST-EVER SUBSCRIPTION case, which is the one the bug got wrong.
//    `p2` has never subscribed to daringfireball, while the shared feed doc
//    already exists because `p1` created it. That is exactly the shape that
//    makes the importer count `reused > 0` on a first-ever subscription, and a
//    summary keyed on that count then tells this user they were "already
//    subscribed" to a feed they have never had. The old fixture reused xkcd,
//    which `p2` HAD already subscribed to moments before, so it was a TRUE
//    already-subscribed case and could never catch the false claim.
const OPML = `<?xml version="1.0"?>
<opml version="2.0"><head><title>Export</title></head><body>
  <outline text="Imported">
    <outline type="rss" text="Daring Fireball" xmlUrl="https://daringfireball.net"/>
  </outline>
</body></opml>`
await openDialog(p2)
await p2.click('[data-testid="tab-opml"]')
await p2.setInputFiles('[data-testid="opml-file"]', { name: 'export.opml', mimeType: 'text/x-opml', buffer: Buffer.from(OPML) })

// The import runs in the background: the dialog closes immediately (freeing the
// UI) and a marked toast carries the job to its summary.
//
// ONE sampling loop reads BOTH the dialog and the toast, exactly as
// `addViaDialog` does, so the close time and the toast's state sequence come
// from the same instant and cannot be observed at different ones.
const importStates = []
const importT0 = Date.now()
await p2.click('[data-testid="opml-import"]')

// 200s, and like the ceiling in `addViaDialog` it is a bound, not padding.
// `pollOpmlImport` defaults to 90 tries x 2000ms with no override at this call
// site, so the CLIENT alone can spend 180000ms before raising its own timeout,
// and each lap additionally runs a full unread reload plus a folder-list reload
// through `onTick`, so real laps run longer than 2000ms. This has to outlast
// that 180000ms bound with margin.
const importDeadline = importT0 + 200_000
let importClosedAt = null
let importSettled = false
let settledText = null
for (;;) {
  // ⚠ `getClientRects()`, NOT `offsetParent`, for the reason spelled out in
  // `addViaDialog`: the dialog is `position: fixed`, so its `offsetParent` is
  // null while it is on screen.
  const now = await p2
    .evaluate((sel) => {
      const dialog = document.querySelector('[data-testid="add-feed-dialog"]')
      const toast = document.querySelector(sel)
      return {
        dialogUp: Boolean(dialog) && dialog.getClientRects().length > 0,
        type: toast?.getAttribute('data-type') || null,
        text: toast?.textContent || null,
      }
    }, IMPORT_TOAST)
    .catch(() => null)
  if (now) {
    if (importClosedAt === null && !now.dialogUp) importClosedAt = Date.now() - importT0
    if (now.type && now.type !== importStates[importStates.length - 1]) importStates.push(now.type)
    if (now.type === 'success' || now.type === 'error') {
      // Text and type come from the SAME sample, so the copy asserted below is
      // the copy that was on screen at the instant the import settled.
      importSettled = true
      settledText = now.text
      break
    }
  }
  if (Date.now() >= importDeadline) break
  await sleep(50)
}

assert(
  importClosedAt !== null && importClosedAt <= DIALOG_CLOSE_MS,
  `OPML import closes the dialog immediately, the background import frees the UI (${
    importClosedAt === null ? 'still open' : `${importClosedAt}ms`
  })`,
)

const importTrace = importStates.join(' -> ') || 'no toast at all'
assert(importStates[0] === 'loading', `a loading toast carries the background import while the job runs (${importTrace})`)

// WHAT THE IMPORT SUMMARY SAYS, stated in BOTH directions in one assertion, for
// the same reason as the `secondSubscriberAdd` check above. `p2` has never
// subscribed to daringfireball, so the summary has to report a completed import
// and must NOT claim this user was already subscribed. The positive clause alone
// would pass against a summary that appended the false claim; the negative
// clause alone would pass against an empty or missing toast.
assert(
  /import complete/i.test(settledText || '') && !/already subscribed/i.test(settledText || ''),
  `the OPML import summary reports a completed import and does NOT claim "already subscribed" for a first-ever subscription (${
    importSettled ? 'settled' : 'never settled'
  }, got: ${JSON.stringify(settledText)})`,
)
// Poll the API until the background job has mapped the nested folder.
let mapped = false
for (let i = 0; i < 45 && !mapped; i++) {
  const p2Subs = await ctx2.request.get(`${BASE}/api/subscriptions?limit=100&depth=1`).then((r) => r.json())
  mapped = p2Subs.docs.some((d) => d.folder && typeof d.folder === 'object' && d.folder.name === 'Imported')
  if (!mapped) await sleep(2000)
}
assert(mapped, 'OPML import through the dialog mapped the nested folder (feed grouped under "Imported")')

// AC 4: a FAILED add reports the server's own reason, and the report waits for
// the user. Last, because the error toast it raises is deliberately permanent
// and would otherwise sit over every assertion after it.
//
// A loopback fixture rather than a made-up public URL: the reason has to be
// deterministic and recognisably the SERVER'S, and a fixture that answers 503 to
// both the feed fetch and the autodiscovery retry produces exactly one, "HTTP
// 503". A real dead domain would produce whatever DNS said that day.
const fixture = createServer((_req, res) => {
  res.writeHead(FIXTURE_STATUS, { 'Content-Type': 'text/plain' })
  res.end('fixture is failing on purpose')
})
try {
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
} catch (err) {
  console.error(`gate-feeds-add: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  await browser.close()
  process.exit(1)
}
const BAD_URL = `http://127.0.0.1:${FIXTURE_PORT}/not-a-feed.xml`

await addViaDialog(p1, BAD_URL, { expect: 'error' })
const errorText = await p1.locator(ADD_TOAST).first().textContent()
assert(
  (errorText || '').includes(`HTTP ${FIXTURE_STATUS}`),
  `the error toast carries the SERVER's reason, not a house string (got: ${JSON.stringify(errorText)})`,
)

// The persistence itself is the thing under test. `duration: Infinity` is what
// AC 4 buys, and the house default is 3000ms, so a toast that survives this wait
// cannot be running the default timer. Sonner's own timer and the coarse-pointer
// net in `touchAutoDismiss.ts` are separate machineries and both have to honour
// it; this catches either one regressing.
await sleep(ERROR_PERSIST_MS)
const stillThere = await p1.locator(ADD_TOAST).count()
assert(
  stillThere === 1,
  `the error toast is STILL on screen ${ERROR_PERSIST_MS}ms later, past the 3000ms house default (found ${stillThere})`,
)

// And its retry reopens the dialog with the URL that failed, so the fix is one
// edit away rather than a retype. `[data-button]` is sonner's own attribute on
// the action button.
// ⚠ TOLERANT of a missing button ON PURPOSE. A bare `click` THROWS when the
// toast is not there, and a throw here kills the run before the two assertions
// below are ever reached. That is exactly what happened under this step's
// duration mutation, turning a clean three-line failure report into a stack
// trace. The assertions do the failing; the click only has to not abort.
await p1.click(`${ADD_TOAST} [data-button]`, { timeout: 5000 }).catch(() => {})
const reopened = await pollFromNode(
  p1,
  () => Boolean(document.querySelector('[data-testid="add-feed-dialog"]')),
  null,
  { timeout: 5000 },
)
assert(Boolean(reopened), "the error toast's retry reopens the add dialog")
assert(
  (await p1.locator('[data-testid="add-url"]').inputValue().catch(() => null)) === BAD_URL,
  'the reopened dialog is prefilled with the URL that failed',
)

fixture.close()
await browser.close()
if (failures > 0) {
  console.error(`gate-feeds-add: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-feeds-add: all assertions passed')
