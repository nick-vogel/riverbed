// Phase 6 (spec Phase E) attended-walkthrough fixture — Step 7's setup.
//
// Seeds ONE account that can exercise every case AC 34 changed, and the trick is
// that the scope selector is what switches between them:
//
//   scope = a GOOD feed  -> the kick succeeds, so it renders NOTHING. This is
//                           where "Nothing new" and the arrival count live.
//   scope = All          -> the scope includes a dead feed, and `aggregateOutcome`
//                           returns `failed` when ANY feed errored, so every tap
//                           shows the failure. This is partial failure, which the
//                           spec deliberately renders.
//
// The dead feed has to be seeded through the ADMIN API rather than added in the
// UI: `addFeedForUser` hard-fails the add when the initial fetch errors, so a
// dead feed simply cannot be added the normal way.
//
// PHASE 7 (spec Phase F) REUSES THIS FIXTURE and adds the two levers its own
// walkthrough needs. The mark's real timescale is hours — roughly 3 for a dead
// feed to reach the threshold, 4 to 24 for a recovered one to clear — so waiting
// for it is not a walkthrough, it is a day. `--mark` and `--heal` drive the same
// field the poller drives (`consecutiveFailures`), so what Nick sees on screen is
// what the poller would have produced.
//
// Usage:
//   node scripts/walkthrough-phase6.mjs           seed (safe to re-run)
//   node scripts/walkthrough-phase6.mjs --arrive  inject 2 new items, on demand
//   node scripts/walkthrough-phase6.mjs --mark    put the health mark on the dead feed
//   node scripts/walkthrough-phase6.mjs --heal    take it off, as a good poll would
//
// `--arrive` is what makes the "N new items" case testable: something has to
// genuinely arrive between two taps.
import { requireLane } from './lib/lane.mjs'

const BASE = (await requireLane({ server: true })).base
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const WALKTHROUGH_EMAIL = process.env.WALKTHROUGH_EMAIL || 'walkthrough@riverbed.test'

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

const adminLogin = async () => (await api('POST', '/users/login', { body: ADMIN })).json?.token ?? null
let token = await adminLogin()
if (!token) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  token = first.json?.token ?? (await adminLogin())
}
if (!token) {
  console.error('walkthrough: cannot bootstrap the admin account. Is the dev server up?')
  process.exit(1)
}

const GOOD = 'walkthrough-good.invalid'
// Hoisted next to GOOD: the --mark/--heal branches run before the seed section
// below and need it. The reason this particular host is used is explained where
// the dead feed is actually seeded.
const DEAD = 'walkthrough-unreachable.invalid'
const findFeed = async (host) => {
  const q = await api('GET', `/feeds?where[canonicalUrl][like]=${encodeURIComponent(host)}&limit=1`, { token })
  return q.json?.docs?.[0] ?? null
}

const addItems = async (feedId, prefix, count, startIndex) => {
  for (let i = 0; i < count; i += 1) {
    const n = startIndex + i
    await api('POST', '/items', {
      token,
      body: {
        feed: feedId,
        guidHash: `walkthrough-${prefix}-${n}-${Date.now()}`,
        title: `${prefix === 'good' ? 'Walkthrough story' : 'Story'} ${n}`,
        url: `https://${GOOD}/${n}`,
        summary: 'Seeded for the Phase E walkthrough. Tap Refresh and read what the button says.',
        publishedAt: new Date(Date.now() - (count - i) * 60_000).toISOString(),
      },
    })
  }
}

// --- --arrive: inject new items into the good feed and stop -------------------
if (process.argv.includes('--arrive')) {
  const good = await findFeed(GOOD)
  if (!good) {
    console.error('walkthrough: no seeded feed found. Run without --arrive first.')
    process.exit(1)
  }
  await addItems(good.id, 'good', 2, Math.floor(Math.random() * 9000) + 1000)
  console.log(
    '\n2 new items are now waiting.\n' +
      'Tap Refresh — it should say "2 new items".\n\n' +
      '⚠ ORDER MATTERS, and getting it wrong looks like a bug.\n' +
      'The reader must ALREADY BE OPEN when you run this. "Arrived" means\n' +
      '"not already on screen", so if you load the reader after running this,\n' +
      'the items are in the first paint and the tap correctly says "Nothing new".\n' +
      'Verified both ways: open-then-arrive gives "2 new items";\n' +
      'arrive-then-open gives "Nothing new".\n',
  )
  process.exit(0)
}

// --- --mark / --heal: drive the health mark on the dead feed -------------------
//
// Both write `consecutiveFailures`, which is the ONLY input to the mark and is
// normally written by the scheduled poll alone. `--heal` writes 0, which is what
// a successful poll writes (it resets rather than decrementing), so recovery
// looks exactly as it will in production.
//
// What this deliberately does NOT simulate is the WAIT. Say the timescales out
// loud during the pass: a dead feed earns the mark about 3 hours after its last
// success, and a feed that comes back wears it for another 4 to 24 until its next
// scheduled poll succeeds. That gap is the thing to react to, and it is a
// one-constant change if it grates.
for (const [flag, value, verb] of [
  ['--mark', 2, 'marked'],
  ['--heal', 0, 'healed'],
]) {
  if (!process.argv.includes(flag)) continue
  const dead = await findFeed(DEAD)
  if (!dead) {
    console.error(`walkthrough: no dead feed seeded yet. Run without ${flag} first.`)
    process.exit(1)
  }
  const res = await api('PATCH', `/feeds/${dead.id}`, { token, body: { consecutiveFailures: value } })
  if (res.status >= 400) {
    console.error(`walkthrough: could not set consecutiveFailures (${res.status})`)
    process.exit(1)
  }
  console.log(
    `\n"Unreachable Times" is ${verb} (consecutiveFailures = ${value}).\n\n` +
      (value === 0
        ? 'Reload the reader: the warning icon should be GONE from its sidebar row,\n' +
          'from Manage feeds, AND from the scope strip when you open that feed.\n\n' +
          'In production this clears only when a SCHEDULED poll succeeds, which is\n' +
          '4-24 hours after the feed comes back, because the poller backs off as it\n' +
          'fails. That delay is real and is the thing to have an opinion about.\n'
        : 'Reload the reader. The warning icon should appear in THREE places, and\n' +
          'each one is load-bearing, so check all three:\n' +
          '  1. its sidebar row;\n' +
          '  2. its row in Manage feeds — a feed you have read down to zero unread\n' +
          '     has NO sidebar row at all, so this is the only place its mark can\n' +
          '     appear, and it is the canonical complete list;\n' +
          '  3. the scope strip at the top of the main pane when you OPEN that feed\n' +
          '     (added 2026-08-02). This is the one that matters while you are\n' +
          '     reading: the sidebar row scrolls away, and on the phone it sits\n' +
          '     behind the sidebar sheet entirely.\n' +
          'Open a healthy feed too — the strip should name it with NO icon. A folder\n' +
          'and All name themselves with no icon either; that is the no-rollup rule.\n\n' +
          'In production a feed earns this about 3 hours after its last success:\n' +
          'the poller retries hourly and doubles its interval each failure, and the\n' +
          'mark needs two in a row.\n'),
  )
  process.exit(0)
}

// --- seed ---------------------------------------------------------------------
let good = await findFeed(GOOD)
if (!good) {
  good = (
    await api('POST', '/feeds', {
      token,
      body: { canonicalUrl: `${GOOD}/f`, url: `https://${GOOD}/f`, title: 'Walkthrough Daily' },
    })
  ).json?.doc
  await addItems(good.id, 'good', 6, 1)
}

// The DEAD feed. `.invalid` is reserved by RFC 2606, so it can never resolve —
// the fetch fails fast and deterministically rather than hanging on a timeout,
// which matters when the point is to look at a button.
let dead = await findFeed(DEAD)
if (!dead) {
  dead = (
    await api('POST', '/feeds', {
      token,
      body: { canonicalUrl: `${DEAD}/f`, url: `https://${DEAD}/f`, title: 'Unreachable Times' },
    })
  ).json?.doc
  await addItems(dead.id, 'dead', 2, 1)
}

const users = await api('GET', `/users?where[email][equals]=${encodeURIComponent(WALKTHROUGH_EMAIL)}&limit=1`, { token })
const existing = users.json?.docs?.[0]

// --- --subscribe: attach both feeds to the walkthrough account ----------------
// Needed because the DEAD feed cannot be added through the UI at all: the add
// path fetches, and a fetch failure fails the add. Run after signing in once.
if (process.argv.includes('--subscribe')) {
  if (!existing) {
    console.error(
      `\nwalkthrough: no account yet for ${WALKTHROUGH_EMAIL}.\n` +
        'Sign in on the reader once (the OTP lands in Mailpit), then run this again.\n',
    )
    process.exit(1)
  }
  for (const feed of [good, dead]) {
    const already = await api(
      'GET',
      `/subscriptions?where[user][equals]=${existing.id}&where[feed][equals]=${feed.id}&limit=1`,
      { token },
    )
    if (already.json?.docs?.length) {
      console.log(`already subscribed: ${feed.title}`)
      continue
    }
    const created = await api('POST', '/subscriptions', { token, body: { user: existing.id, feed: feed.id } })
    console.log(created.json?.doc?.id ? `subscribed: ${feed.title}` : `FAILED: ${feed.title} — ${JSON.stringify(created.json).slice(0, 200)}`)
  }
  console.log('\nReload the reader on your phone. Both feeds should be in the sidebar.\n')
  process.exit(0)
}

console.log(`
──────────────────────────────────────────────────────────────────────
  Phase E walkthrough fixture ready
──────────────────────────────────────────────────────────────────────

  Feeds seeded:
    "Walkthrough Daily"    ${good?.id ?? '?'}   healthy, 6 items
    "Unreachable Times"    ${dead?.id ?? '?'}   dead on purpose (${DEAD})

  Account: ${WALKTHROUGH_EMAIL}${existing ? '  (already exists, both feeds subscribed)' : '  (sign in once, then run --subscribe)'}

  The dead feed CANNOT be added through the UI — the add path fetches, and a
  fetch failure fails the add — so subscriptions are made here instead:

    node scripts/walkthrough-phase6.mjs --subscribe

  What each scope shows, verified end to end on a 390px viewport:

    scope = All                  the dead feed is in scope, so every tap raises a
                                 WARNING TOAST, "Could not reach some feeds".
                                 The read's own toast answers separately, so you
                                 should see TWO toasts and be able to read both.
    scope = "Walkthrough Daily"  the kick succeeds, so it says NOTHING at all and
                                 only the read's toast speaks.

  To see the arrival count, with the reader ALREADY OPEN:

    node scripts/walkthrough-phase6.mjs --arrive

  PHASES 7-8 — a failure is a WARNING TOAST now, not a message on the button, and
  the durable per-feed signal is a warning mark on the feed's own row:

    node scripts/walkthrough-phase6.mjs --mark    put the mark on "Unreachable Times"
    node scripts/walkthrough-phase6.mjs --heal    take it off again

  Check the mark on THREE surfaces, not two:

    1. its sidebar row;
    2. its row in Manage feeds — a feed read down to zero unread has NO sidebar
       row at all, so this is the only place its mark can show;
    3. the scope strip at the top of the main pane when you OPEN that feed.

  Surface 3 was added in phase 8 and is the one that matters while you are
  actually reading: the sidebar row scrolls away, and on the phone it sits behind
  the sidebar sheet entirely.
`)
