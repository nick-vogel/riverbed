// Seed staggered `nextDueAt` values across every SUBSCRIBED feed, immediately
// before the production poll cron is scheduled for the first time.
//
// Why this exists (phase 1, step 1; prose rewritten by the poll-cycle-jitter
// project, phase 4, once the code fix landed):
//
//   This is a ONE-TIME RESET TOOL for the EXISTING production population. Those
//   feeds carry `nextDueAt` values that were stamped in lockstep, before the
//   per-feed jitter fix landed: the poller used to read one clock at cycle start
//   and write `now + interval` onto every feed in that cycle, so feeds polled
//   together came out holding the same due time and re-collected as one herd on
//   every later tick. Those stored values are still sitting in production.
//
//   The code fix does not reach them, and no collection-level default can. A
//   `defaultValue` NEVER REWRITES A STAMP THAT IS ALREADY STORED: Payload
//   consults it while resolving a write only when the incoming data omits the
//   field AND the stored document has no value there either (see the docblock on
//   `nextDueAtDefault` in `src/collections/Feeds.ts`, which walks the canary.27
//   source). It does fire on an update, but only on one whose stored `nextDueAt`
//   is absent, and every feed in this population already carries a value, which
//   is precisely the case the default leaves alone. `Feeds.nextDueAt` does now
//   carry `nextDueAtDefault`, which covers every feed created from here on, and
//   `runPollCycle` now stamps with a fresh clock plus a per-feed jitter offset,
//   which keeps new spreads from collapsing back into lockstep. Neither one
//   touches a row written before either shipped. Only a deliberate rewrite does,
//   which is this script.
//
//   So run it against a database whose feeds predate the fix, once. It is not
//   part of ongoing scheduling, and a database whose feeds were all created
//   after the fix does not need it at all.
//
//   For feeds on the default 60-minute cadence, `STAGGER_SPREAD_MINUTES` is an
//   exact multiple of the 15-minute tick, so the spread converges to up to four
//   stable, permanently-offset batches rather than a continuous per-feed
//   spread. Feeds with an override or a backed-off interval that is not a
//   multiple of 15 drift across ticks instead. Both are fine; the gate is
//   checked against the uniform initial assignment.
//
// RUN THIS IN THE SAME SITTING AS SCHEDULING THE CRON. The values are absolute
// timestamps: if the cron is not scheduled within roughly the hour, every
// staggered feed is already past due and the herd reforms silently.
//
// Idempotent — re-running simply reassigns the same uniform spread.
//
// Run:  MONGODB_URL=... BASE_URL=... ADMIN_COOKIE='...' \
//         pnpm payload run scripts/stagger-next-due.ts               (dry run)
//       STAGGER_COMMIT=1 MONGODB_URL=... BASE_URL=... ADMIN_COOKIE='...' \
//         pnpm payload run scripts/stagger-next-due.ts               (writes)
//
// Without the commit switch it reports what it would do and writes nothing.
//
// ⚠ The commit switch is an ENV VAR, not a CLI flag, for the same reason
// `migrate-reddit-canonical.ts` uses one: `pnpm payload run <script> --commit`
// does NOT forward the flag, so `process.argv` never sees it and the script
// reports DRY RUN while looking like it ran. `--commit` is still accepted for
// the case where argv does arrive.
//
// TypeScript, not .mjs, so it can IMPORT the shared Reddit host-class predicate
// instead of hand-copying the hostname test (Reddit rate-limits spec, AC 9). A
// copied predicate drifts from the class the poller uses, which is how a
// scheduling script and the scheduler end up disagreeing about which feeds are
// Reddit's.
import { MongoClient, ObjectId } from 'mongodb'

import { planStagger } from '../src/lib/staggerPlan'

const BASE = process.env.BASE_URL
const MONGO = process.env.MONGODB_URL
// Riverbed is PASSWORDLESS. Better Auth has `emailAndPassword: { enabled: false }`,
// and the Payload local (password) strategy survives only for the admin panel and
// test bootstrap — a production user created through magic link / OTP has no hash
// to log in with. So the target-proof authenticates with an existing browser
// SESSION COOKIE rather than minting a token from credentials.
//
// `ADMIN_PASSWORD` is still honoured, because the dev gates bootstrap a local-
// strategy admin and that path should keep working against a dev server.
const SESSION_COOKIE = process.env.ADMIN_COOKIE
const ADMIN = { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }
const COMMIT = process.env.STAGGER_COMMIT === '1' || process.argv.includes('--commit')

const TICK_MINUTES = 15

const redact = (u: unknown) => String(u).replace(/\/\/[^@]*@/, '//')
// Explicitly annotated as returning `never`, not merely inferred. TypeScript
// only lets a never-returning call narrow the code after it when the callee
// carries an explicit annotation, and that narrowing is what tells the compiler
// `MONGO` is defined by the time `new MongoClient(MONGO)` runs.
const die: (m: string) => never = (m) => {
  console.error(`stagger-next-due: ${m}`)
  process.exit(1)
}

// No defaults, deliberately. A destructive script must never infer its target,
// because an inferred one is how a production-intent run silently rewrites a dev
// database.
//
// Every script resolves its database through `lib/mongo-url.mjs`, which derives
// a per-worktree name and throws rather than guessing, so there is no fallback
// left for this refusal to contradict.
if (!BASE) die('BASE_URL is required (no default: an inferred target is how the wrong database gets written)')
if (!MONGO) die('MONGODB_URL is required (no default, same reason)')
if (!SESSION_COOKIE && !(ADMIN.email && ADMIN.password)) {
  die(
    'the target-proof needs an authenticated write, and this app is passwordless.\n' +
      '  Set ADMIN_COOKIE to your riverbedfeed.com session cookie (DevTools > Application >\n' +
      '  Cookies, copy the whole "name=value" pair, or several joined with "; ").\n' +
      '  ADMIN_EMAIL + ADMIN_PASSWORD still work against a dev server using the local strategy.',
  )
}

type ApiResult = { status: number; json: any }
const api = async (
  method: string,
  path: string,
  { token, body }: { token?: string | null; body?: unknown } = {},
): Promise<ApiResult> => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `JWT ${token}` } : {}),
      ...(SESSION_COOKIE ? { Cookie: SESSION_COOKIE } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json: any = null
  try {
    json = await res.json()
  } catch {
    /* empty body is fine */
  }
  return { status: res.status, json }
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
const db = mongo.db()

// Population: feeds with at least one subscriber.
//
// This matches `runPollCycle`'s own due query, which scopes to
// `subscribedFeedIds`. Unsubscribed feeds are never polled, so they are left
// with a null `nextDueAt` on purpose — giving them one would imply they are
// scheduled. `n` is resolved at run time; an earlier draft of the plan carried a
// hard-coded 63 taken from a stale dev-clone snapshot.
const allSubscribedIds = (await db.collection('subscriptions').distinct('feed')).filter(Boolean)

// The Reddit host class is excluded from the POPULATION, not from the write
// loop (Reddit rate-limits spec, AC 9a). `planStagger` owns that rule and the
// spread arithmetic; the reasoning lives with it in src/lib/staggerPlan.ts,
// where it is unit tested without a database.
//
// The urls come from the feed docs, keyed back onto the subscription ids, so a
// subscription whose feed doc is missing still reaches the plan (with an empty
// url, which is not in the Reddit class). That preserves the exact population
// the .mjs version staggered.
const subscribedDocs = await db
  .collection('feeds')
  .find({ _id: { $in: allSubscribedIds.map((id) => new ObjectId(String(id))) } }, { projection: { url: 1 } })
  .toArray()
const urlById = new Map(subscribedDocs.map((f) => [String(f._id), String(f.url ?? '')]))
const population = allSubscribedIds.map((id) => ({ id: String(id), url: urlById.get(String(id)) ?? '' }))

// Called once here for the population it yields (`n`, the probe feed, the
// read-back gate) and once again below for the assignment itself, so the
// timestamps stay anchored AFTER the target-proof exactly as they were. It is
// pure, so the two calls agree on membership and order.
const subscribedIds = planStagger(population, new Date()).map((p) => p.id)
const redditCount = allSubscribedIds.length - subscribedIds.length

const n = subscribedIds.length
if (allSubscribedIds.length === 0) die(`no subscribed feeds found in ${redact(MONGO)} — refusing to run against an empty or wrong database`)
if (redditCount > 0) console.log(`skipping ${redditCount} Reddit-hosted feed(s): they are scheduled by their daily slot, not by this spread`)
if (n === 0) die(`every subscribed feed is Reddit-hosted, so there is nothing for this script to stagger`)

// Target-proof: prove BASE_URL and MONGODB_URL are the same install, by WRITING.
//
// A read-only presence check is NOT sufficient. This repo routinely builds
// point-in-time clones that preserve ObjectIds, and a "confirm this feed id
// exists" probe passes against every one of them. Only a write made THROUGH the
// server, read back OUT of the connected database, distinguishes the real
// install from a copy of it. Modeled on `gate-post-limit.mjs`.
//
// The probe RESTORES the prior value immediately after verifying, so a dry run
// leaves production byte-identical. Relying on the real assignment to overwrite
// the sentinel is not enough: under a dry run nothing overwrites it, and a feed
// stranded at `nextDueAt: 2099` is never selected by the due query again.
//
// What this proves: BASE_URL and MONGODB_URL agree. What it does NOT prove: that
// the BASE_URL you supplied is production rather than another self-consistent
// deployment. That residual is inherited from the pattern, not introduced here.
let token: string | null = null
if (!SESSION_COOKIE) {
  const login = await api('POST', '/users/login', { body: ADMIN })
  token = login.json?.token
  if (!token) die(`cannot authenticate as ${ADMIN.email} at ${BASE} (status ${login.status}). The local password strategy only exists for the admin panel and test bootstrap — against production, use ADMIN_COOKIE.`)
}

// Confirm the credential actually resolves to a user BEFORE relying on a write,
// so an expired cookie fails here with a clear message rather than as a confusing
// 403 on the PATCH.
{
  const me = await api('GET', '/users/me', { token })
  const email = me.json?.user?.email
  if (!email) die(`the supplied credential does not resolve to a user at ${BASE} (status ${me.status}). If using ADMIN_COOKIE, log in again and copy a fresh cookie.`)
  console.log(`authenticated as ${email}`)
}

const probeFeedId = String(subscribedIds[0])
const sentinel = new Date(Date.UTC(2099, 0, 1, 0, 0, 0)).toISOString()
{
  // Capture the prior value FIRST so the probe can be undone. An earlier version
  // relied on the real assignment to overwrite the sentinel, which is true under
  // `--commit` but leaves a DRY RUN having mutated production: one feed stranded
  // at `nextDueAt: 2099`, which the due query never selects, so that feed would
  // silently never poll again. A dry run must not write. Found by running it.
  const prior = await db.collection('feeds').findOne({ _id: new ObjectId(probeFeedId) }, { projection: { nextDueAt: 1 } })
  const priorValue = prior?.nextDueAt ?? null

  const restore = async () => {
    if (priorValue === null) await db.collection('feeds').updateOne({ _id: new ObjectId(probeFeedId) }, { $unset: { nextDueAt: '' } })
    else await db.collection('feeds').updateOne({ _id: new ObjectId(probeFeedId) }, { $set: { nextDueAt: priorValue } })
  }

  const wrote = await api('PATCH', `/feeds/${probeFeedId}`, { token, body: { nextDueAt: sentinel } })
  if (wrote.status >= 400) {
    await restore()
    die(`target-proof write failed on feed ${probeFeedId} (status ${wrote.status})`)
  }

  const seen = await db.collection('feeds').findOne({ _id: new ObjectId(probeFeedId) }, { projection: { nextDueAt: 1 } })
  const landed = seen?.nextDueAt ? new Date(seen.nextDueAt).toISOString() : null
  if (landed !== sentinel) {
    // Do NOT restore here: if the sentinel did not land in this database, this
    // connection is not the one the server writes to, and writing to it is the
    // exact thing being refused.
    console.error(
      `stagger-next-due: ${BASE} does not write to ${redact(MONGO)}. ` +
        `Wrote ${sentinel} to feed ${probeFeedId}; that database reads back ${landed ?? 'nothing'}. ` +
        'Refusing to bulk-write a database this server does not own.',
    )
    await mongo.close()
    process.exit(1)
  }

  await restore()
  console.log(
    `target-proof: ${BASE} writes to ${redact(MONGO)} ` +
      `(sentinel round-tripped on feed ${probeFeedId}, prior value restored)`,
  )
}

// Assign: nextDueAt = now + (i / n) * STAGGER_SPREAD_MINUTES
const plan = planStagger(population, new Date())
const ordered = plan.map((p) => p.id)

if (!COMMIT) {
  console.log(`\nDRY RUN (${n} subscribed feeds). Re-run with STAGGER_COMMIT=1 to write.`)
  console.log(`first: ${plan[0].at.toISOString()}  last: ${plan[plan.length - 1].at.toISOString()}`)
  console.log('\nNo writes were made: the target-proof restored the probe feed to its prior value.')
  await mongo.close()
  process.exit(0)
}

for (const { id, at } of plan) {
  await db.collection('feeds').updateOne({ _id: new ObjectId(id) }, { $set: { nextDueAt: at } })
}
console.log(`assigned nextDueAt across ${n} subscribed feeds`)

// Gate: read back from Mongo directly, never from the loop above.
//
//   - zero subscribed feeds with a null nextDueAt
//   - no fixed-grid 15-minute window holds more than ceil(n / 4)
//
// The grid is FIXED (epoch-aligned), not sliding: the cron ticks on a fixed
// grid, so that is the partition that decides how many feeds land in one tick.
const after = await db
  .collection('feeds')
  .find({ _id: { $in: ordered.map((id) => new ObjectId(id)) } }, { projection: { nextDueAt: 1 } })
  .toArray()

let failures = 0
const assert = (cond: boolean, m: string) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const nulls = after.filter((f) => !f.nextDueAt)
assert(nulls.length === 0, `every subscribed feed has a nextDueAt (${after.length}/${n} read back, ${nulls.length} null)`)

const buckets = new Map<number, number>()
for (const f of after) {
  if (!f.nextDueAt) continue
  const key = Math.floor(new Date(f.nextDueAt).getTime() / (TICK_MINUTES * 60_000))
  buckets.set(key, (buckets.get(key) ?? 0) + 1)
}
const cap = Math.ceil(n / 4)
const worst = Math.max(...buckets.values())
assert(worst <= cap, `no fixed-grid ${TICK_MINUTES}-minute window holds more than ceil(${n}/4)=${cap} feeds (worst=${worst}, ${buckets.size} windows)`)

await mongo.close()
process.exit(failures === 0 ? 0 : 1)
