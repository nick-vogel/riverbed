// Optimistic feed and folder management gate — phase 3, AC 19 and AC 20.
//
//   Case 1 (AC 19) — feed rename, route held open: the new name is visible
//                    WHILE the request is still in flight.
//   Case 2 (AC 19) — feed rename refused: the old name returns and the feed
//                    rename's OWN message shows.
//   Case 3 (AC 19) — folder rename, route held open.
//   Case 4 (AC 19) — folder rename refused: the old name returns and the FOLDER
//                    rename's own, different message shows.
//   Case 5 (AC 20) — feed move, route held open: the feed is under the target
//                    folder for the WHOLE window, sampled, never snapping back.
//   Case 6 (AC 20) — feed move refused: the feed returns to its origin folder
//                    and the move's own message shows.
//
// ⚠ FEED RENAME AND FOLDER RENAME ARE TWO MUTATIONS, TWO ROUTES AND TWO
// MESSAGES, and each gets its own held-open case AND its own refusal case. A
// gate that covered one and assumed the other is the shape AC 19 was written to
// forbid. Each refusal is asserted by its EXACT message text for the same
// reason: two cases asserting "a manage note is showing" would both pass with
// the wrong message, and these two messages differ on purpose (a folder clash
// says so, because folders are unique on user + name).
//
// The oracle is ORDERING, not timing: every "before the response" assertion runs
// while the request is genuinely held open, so a fast server cannot be mistaken
// for an optimistic paint.
//
// ⚠ `serviceWorkers: 'block'` IS LOAD-BEARING. `public/sw.js` re-issues requests
// from its own thread, which silently defeats `page.route`. Without the block
// nothing is held open and this gate goes green against server-first code.
import { chromium } from 'playwright'
import { MongoClient } from 'mongodb'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}
const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null

let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-optimistic-feeds: cannot bootstrap admin')
  process.exit(1)
}

{
  const pre = new MongoClient(MONGO)
  await pre.connect()
  await pre.db().collection('rateLimit').deleteMany({})
  await pre.db().collection('authOtpCounters').deleteMany({})
  await pre.close()
}

const stamp = Date.now()
const PREFIX = `gate-optimistic-feeds-${stamp}`

// Two feeds: one is renamed and moved, the other exists so the sidebar is never
// down to a single row (a one-row sidebar cannot tell "moved into the target"
// from "the only row there is").
const feedIds = []
for (const suffix of ['a', 'b']) {
  const id = (
    await api('POST', '/feeds', {
      token: adminToken,
      body: {
        canonicalUrl: `${PREFIX}-${suffix}.invalid/f`,
        url: `https://${PREFIX}-${suffix}.invalid/f`,
        title: `Manage Outlet ${suffix.toUpperCase()}`,
      },
    })
  ).json?.doc?.id
  feedIds.push(id)
  // One unread item each, so both feeds appear in the sidebar's unread tree.
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: id,
      guidHash: `${PREFIX}-${suffix}-0`,
      title: `Manage fixture ${suffix}`,
      url: `https://${PREFIX}-${suffix}.invalid/a0`,
      summary: 'A fixture article for the optimistic feed-management gate.',
      publishedAt: '2026-01-01T00:00:00.000Z',
    },
  })
}
assert(feedIds.every(Boolean), 'admin fixture feeds + items created')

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

const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' })
const page = await ctx.newPage()
const pageErrors = []
page.on('pageerror', (err) => pageErrors.push(String(err?.message ?? err)))
await otpLogin(page, `${PREFIX}@riverbed.test`)

// Subscriptions and the two folders are created as the SIGNED-IN USER through
// the browser context, so ownership and access control are the real ones rather
// than an admin token's.
const subIds = []
for (const feedId of feedIds) {
  const res = await ctx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })
  subIds.push((await res.json())?.doc?.id)
}
const folderIds = {}
for (const name of ['Alpha Folder', 'Beta Folder']) {
  const res = await ctx.request.post(`${BASE}/api/folders`, { data: { name } })
  folderIds[name] = (await res.json())?.doc?.id
}
// Feed A starts inside Alpha, so the move case has a real origin to leave and a
// real target to land in. A move out of Unsorted would only ever test one of
// those.
await ctx.request.patch(`${BASE}/api/subscriptions/${subIds[0]}`, { data: { folder: folderIds['Alpha Folder'] } })
assert(subIds.every(Boolean) && Object.values(folderIds).every(Boolean), 'user fixture subscriptions + folders created')

try {
  // Hold PATCHes open per collection. Every held request keeps its OWN resolver
  // and `release` frees all of them: a single reassigned variable only frees the
  // last, which is invisible while one request is in flight and wrong the moment
  // two are.
  const held = { subscriptions: [], folders: [] }
  const release = (which, decision) => {
    for (const resolve of held[which].splice(0)) resolve(decision)
  }
  // `mode` is per collection and per case: 'pass' lets the PATCH through,
  // 'hold' parks it until released, and the release decision decides whether it
  // then succeeds or fails.
  const mode = { subscriptions: 'pass', folders: 'pass' }

  const intercept = (which) => async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    if (mode[which] !== 'hold') return route.continue()
    const decision = await new Promise((resolve) => {
      held[which].push(resolve)
    })
    if (decision === '500') {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ errors: [{ message: 'boom' }] }) })
    }
    return route.continue()
  }
  await page.route('**/api/subscriptions/**', intercept('subscriptions'))
  await page.route('**/api/folders/**', intercept('folders'))

  const openReader = async () => {
    await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    await sleep(800)
  }
  await openReader()

  const feedRow = (feedId) => page.locator(`[data-testid="feed-row"][data-feed-id="${feedId}"]`)
  const feedRowText = async (feedId) => ((await feedRow(feedId).innerText()) ?? '').trim()
  // ⚠ Folder headers are CSS-uppercased, and `innerText` returns the TRANSFORMED
  // text, so a case-sensitive `includes` fails against a name that is on screen
  // and correct. That cost a false failure on this gate's first run. Feed rows
  // are not transformed, which is exactly why only this one needs folding.
  const folderRowText = async (folderId) =>
    ((await page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`).innerText()) ?? '').trim().toLowerCase()
  const folderShows = async (folderId, name) => (await folderRowText(folderId)).includes(name.toLowerCase())
  const manageNote = () => page.locator('[data-sidebar="group"] p[role="status"]')
  const manageNoteText = async () => ((await manageNote().count()) ? ((await manageNote().first().innerText()) ?? '').trim() : '')

  // Opens a feed's kebab and starts its rename. The HOVER is required, not
  // decoration: the kebab is opacity-0 until the row is hovered, so a click
  // without it times out.
  const startFeedRename = async (feedId, title, draft) => {
    await feedRow(feedId).hover()
    await page.click(`[aria-label="Manage ${title}"]`)
    await page.click('[data-testid="rename-feed"]')
    await page.waitForSelector('[data-testid="rename-input"]')
    await page.fill('[data-testid="rename-input"]', draft)
  }

  const startFolderRename = async (folderId, draft) => {
    await page.locator(`[data-testid="folder-row"][data-folder-id="${folderId}"]`).hover()
    await page.click(`[data-testid="folder-row-menu-trigger"][data-folder-id="${folderId}"]`)
    await page.click('[data-testid="rename-folder"]')
    await page.waitForSelector('[data-testid="folder-rename-input"]')
    await page.fill('[data-testid="folder-rename-input"]', draft)
  }

  // Which folder the feed is RENDERED under, read from the DOM rather than from
  // any state the app exposes. `folder-group` wraps one folder's header and its
  // feed list, so the enclosing group's header id is the honest answer to "where
  // does this feed appear right now". Unsorted's id renders as the empty string.
  const parentFolderOf = (feedId) =>
    page.evaluate((id) => {
      const row = document.querySelector(`[data-testid="feed-row"][data-feed-id="${id}"]`)
      if (!row) return '__missing__'
      const group = row.closest('[data-testid="folder-group"]')
      if (!group) return '__ungrouped__'
      return group.querySelector('[data-testid="folder-row"]')?.getAttribute('data-folder-id') ?? '__noheader__'
    }, feedId)

  const moveFeedTo = async (feedId, folderId) => {
    const title = await feedRowText(feedId)
    await feedRow(feedId).hover()
    await page.click(`[aria-label="Manage ${title.split('\n')[0].trim()}"]`)
    await page.click('[data-testid="move-folder-trigger"]')
    await page.click(`[data-testid="move-folder-option"][data-folder-id="${folderId ?? ''}"]`)
  }

  const waitForHeld = async (which, n) => {
    for (let i = 0; i < 60 && held[which].length < n; i++) await sleep(50)
  }

  // ── Case 1 — feed rename, route held open.
  {
    mode.subscriptions = 'hold'
    await startFeedRename(feedIds[0], 'Manage Outlet A', 'Renamed While Open')
    await page.click('[data-testid="confirm-rename"]')
    await waitForHeld('subscriptions', 1)

    assert(held.subscriptions.length === 1, 'Case 1 setup: the rename PATCH is genuinely still open')
    assert(
      (await feedRowText(feedIds[0])).includes('Renamed While Open'),
      'Case 1 (AC 19): the new feed name is painted in the sidebar WHILE the request is still in flight',
    )
    assert((await page.locator('[data-testid="rename-input"]').count()) === 0, 'Case 1 (AC 19): the rename input closed on confirm, not on the response')

    release('subscriptions', 'continue')
    await sleep(900)
    mode.subscriptions = 'pass'
    assert((await feedRowText(feedIds[0])).includes('Renamed While Open'), 'Case 1: the name survives the reconciling reload')
    assert((await manageNoteText()) === '', 'Case 1: a SUCCESSFUL rename leaves no manage note')
  }

  // ── Case 2 — feed rename refused.
  {
    mode.subscriptions = 'hold'
    await startFeedRename(feedIds[0], 'Renamed While Open', 'Doomed Feed Name')
    await page.click('[data-testid="confirm-rename"]')
    await waitForHeld('subscriptions', 1)
    assert(
      (await feedRowText(feedIds[0])).includes('Doomed Feed Name'),
      'Case 2 setup: the refused rename painted first, so the bounce-back is a real rollback',
    )

    release('subscriptions', '500')
    await sleep(900)
    mode.subscriptions = 'pass'

    assert((await feedRowText(feedIds[0])).includes('Renamed While Open'), 'Case 2 (AC 19): the OLD feed name returned after the refusal')
    assert(!(await feedRowText(feedIds[0])).includes('Doomed Feed Name'), 'Case 2: the refused name is gone from the sidebar')
    assert(
      (await manageNoteText()) === 'Rename did not save. Try again.',
      `Case 2 (AC 19): the FEED rename's own message showed, got "${await manageNoteText()}"`,
    )
  }

  // ── Case 3 — folder rename, route held open.
  {
    await openReader()
    mode.folders = 'hold'
    await startFolderRename(folderIds['Alpha Folder'], 'Alpha Renamed Open')
    await page.click('[data-testid="confirm-folder-rename"]')
    await waitForHeld('folders', 1)

    assert(held.folders.length === 1, 'Case 3 setup: the folder rename PATCH is genuinely still open')
    assert(
      await folderShows(folderIds['Alpha Folder'], 'Alpha Renamed Open'),
      `Case 3 (AC 19): the new folder name is painted in the sidebar WHILE the request is still in flight, row reads "${await folderRowText(folderIds['Alpha Folder'])}"`,
    )
    assert(
      (await page.locator('[data-testid="folder-rename-input"]').count()) === 0,
      'Case 3 (AC 19): the folder rename input closed on confirm, not on the response',
    )

    release('folders', 'continue')
    await sleep(900)
    mode.folders = 'pass'
  }

  // ── Case 4 — folder rename refused. Its message differs from case 2's and is
  // asserted by exact text, which is the whole point of splitting the cases.
  {
    mode.folders = 'hold'
    await startFolderRename(folderIds['Alpha Folder'], 'Doomed Folder Name')
    await page.click('[data-testid="confirm-folder-rename"]')
    await waitForHeld('folders', 1)
    // Cases 2 and 6 both assert this and case 4 did not, which made it the one
    // refusal case that could not tell a rollback from a paint that never
    // happened.
    assert(
      await folderShows(folderIds['Alpha Folder'], 'Doomed Folder Name'),
      'Case 4 setup: the refused folder rename painted first, so the bounce-back is a real rollback',
    )

    release('folders', '500')
    await sleep(900)
    mode.folders = 'pass'

    assert(
      await folderShows(folderIds['Alpha Folder'], 'Alpha Renamed Open'),
      `Case 4 (AC 19): the OLD folder name returned after the refusal, row reads "${await folderRowText(folderIds['Alpha Folder'])}"`,
    )
    assert(!(await folderShows(folderIds['Alpha Folder'], 'Doomed Folder Name')), 'Case 4: the refused folder name is gone from the sidebar')
    assert(
      (await manageNoteText()) === 'Rename did not save (that name may be taken). Try again.',
      `Case 4 (AC 19): the FOLDER rename's own message showed, distinct from the feed rename's, got "${await manageNoteText()}"`,
    )
  }

  // ── Case 5 — feed move, route held open, sampled across the WHOLE window.
  //
  // A start-and-end assertion would pass straight over a visible bounce: the
  // feed could land in the target, snap back to its origin the moment the
  // response arrives, and be re-placed by the reconciling `loadUnread` a few
  // frames later, and both endpoints would still read "target". So the parent
  // folder is sampled continuously from the drop through the reconciled redraw
  // and must be the target at EVERY sample.
  {
    await openReader()
    const target = folderIds['Beta Folder']
    const origin = folderIds['Alpha Folder']
    assert((await parentFolderOf(feedIds[0])) === origin, 'Case 5 precondition: the feed starts in its origin folder')

    mode.subscriptions = 'hold'
    await moveFeedTo(feedIds[0], target)
    await waitForHeld('subscriptions', 1)

    const samples = []
    samples.push(await parentFolderOf(feedIds[0]))
    assert(held.subscriptions.length === 1, 'Case 5 setup: the move PATCH is genuinely still open')
    assert(samples[0] === target, 'Case 5 (AC 20): the feed is under the TARGET folder while the request is still in flight')

    // Keep sampling across the release and the reconciling reload, which is
    // where a snap-back would live.
    const sampling = (async () => {
      for (let i = 0; i < 40; i++) {
        samples.push(await parentFolderOf(feedIds[0]))
        await sleep(50)
      }
    })()
    await sleep(200)
    release('subscriptions', 'continue')
    await sampling
    await sleep(600)
    samples.push(await parentFolderOf(feedIds[0]))
    mode.subscriptions = 'pass'

    const strays = samples.filter((s) => s !== target)
    assert(
      strays.length === 0,
      `Case 5 (AC 20): the feed NEVER snapped back — ${samples.length} samples from the drop to the reconciled redraw, all under the target (strays: ${JSON.stringify(strays.slice(0, 5))})`,
    )
    assert((await manageNoteText()) === '', 'Case 5: a SUCCESSFUL move leaves no manage note')
  }

  // ── Case 6 — feed move refused.
  {
    const target = folderIds['Alpha Folder']
    const origin = folderIds['Beta Folder']
    assert((await parentFolderOf(feedIds[0])) === origin, 'Case 6 precondition: the feed sits where case 5 left it')

    mode.subscriptions = 'hold'
    await moveFeedTo(feedIds[0], target)
    await waitForHeld('subscriptions', 1)
    assert((await parentFolderOf(feedIds[0])) === target, 'Case 6 setup: the refused move re-homed first, so the bounce-back is a real rollback')

    release('subscriptions', '500')
    await sleep(900)
    mode.subscriptions = 'pass'

    assert((await parentFolderOf(feedIds[0])) === origin, 'Case 6 (AC 20): the feed returned to its ORIGIN folder after the refusal')
    assert(
      (await manageNoteText()) === 'Move did not save. Try again.',
      `Case 6 (AC 20): the move's own message showed, got "${await manageNoteText()}"`,
    )
  }

  // ── Case 7 (AC 19) — a CHAINED rename: a second write onto a key that is
  // still in flight, with both refused.
  //
  // No other case in any phase-3 gate drives two writes onto one key, and that
  // gap hid a real defect: `renameFeed`'s rollback carried an `if (trimmed)`
  // guard copied down from `apply`, where it belongs. In a chain the first write
  // is SUPERSEDED so its rollback is discarded per AC 9, and the second write's
  // rollback is the only one that runs — so a guard that no-ops on an empty
  // title left the sidebar showing a name the server never accepted, with only a
  // generic note to explain it.
  //
  // The baseline is the CHAIN's, captured when the key went from idle to busy,
  // so the correct end state is the ORIGINAL title, not the intermediate one.
  {
    await openReader()
    const original = (await feedRowText(feedIds[1])).split('\n')[0].trim()
    mode.subscriptions = 'hold'

    await startFeedRename(feedIds[1], original, 'Chained Intermediate')
    await page.click('[data-testid="confirm-rename"]')
    await waitForHeld('subscriptions', 1)
    assert((await feedRowText(feedIds[1])).includes('Chained Intermediate'), 'Case 7 setup: the first rename painted while its request is open')

    // The second write, queued behind the first, clearing the title.
    await startFeedRename(feedIds[1], 'Chained Intermediate', '')
    await page.click('[data-testid="confirm-rename"]')
    await sleep(300)

    // Fail the first. The second then dispatches and is held in its turn.
    release('subscriptions', '500')
    await waitForHeld('subscriptions', 1)
    assert(held.subscriptions.length === 1, 'Case 7 setup: the second rename was sent once the first had failed')
    release('subscriptions', '500')
    await sleep(1000)
    mode.subscriptions = 'pass'

    assert(
      (await feedRowText(feedIds[1])).includes(original),
      `Case 7 (AC 19): after a chain where BOTH writes failed, the sidebar is back to the chain's baseline "${original}", got "${(await feedRowText(feedIds[1])).replace(/\s+/g, ' ')}"`,
    )
    assert(!(await feedRowText(feedIds[1])).includes('Chained Intermediate'), 'Case 7: the intermediate name the server never accepted is gone')
    assert((await manageNoteText()) === 'Rename did not save. Try again.', 'Case 7 (AC 19): the failure is surfaced')
  }

  assert(pageErrors.length === 0, `AC 19/20: the reader threw nothing while driving these paths (${pageErrors.join(' | ') || 'none'})`)
} catch (crash) {
  failures += 1
  console.error(`FAIL: the gate CRASHED before finishing — ${crash?.message ?? crash}`)
  console.error(crash?.stack ?? '')
  if (pageErrors.length) console.error(`page errors seen: ${pageErrors.join(' | ')}`)
  try {
    console.error(`page url at crash: ${page.url()}`)
    console.error(`page text at crash: ${((await page.locator('body').innerText()) ?? '').slice(0, 400).replace(/\s+/g, ' ')}`)
  } catch {
    /* the page may be gone entirely */
  }
} finally {
  await browser.close().catch(() => {})
  await cleanupFixtures({ feeds: new RegExp(PREFIX), users: new RegExp(PREFIX) })
}

console.log(failures === 0 ? '\ngate-optimistic-feeds: PASS' : `\ngate-optimistic-feeds: ${failures} FAILED`)
process.exit(failures === 0 ? 0 : 1)
