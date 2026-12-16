import { readFileSync } from 'node:fs'
import path from 'node:path'
import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { addFeedForUser } from './feedActions'
import { runOpmlImport } from './opml'
import { PROCESSING_LEASE_MS, ensurePollJobQueued, recoverBeforeRun } from './pollJobRecovery'

// WHAT THIS FILE USED TO BE. Until Payload `4.0.0-canary.27` the queue had no
// lease, so a container killed mid-job wedged that job forever. This repo broke
// the deadlock itself, and this file was ~740 lines proving it: a transcription
// of Payload's own candidate-selection predicate, a heartbeat rate-limit case,
// a slug-partitioning case, a reclaim-vs-runner race case, and a "the deadlock
// cannot return" pair.
//
// All of that tested a mechanism that no longer exists. Payload now stamps
// `processingUntil` + `processingToken`, extends the lease from inside the
// runner, and treats an expired lease as selectable, so the deleted cases were
// not merely redundant — they asserted against a `processing` field the schema
// no longer has.
//
// THREE PROPERTIES SURVIVED THE DELETION, and they are here because each one
// outlived the mechanism that motivated it:
//
//   1. the lease must expire inside the cron cadence (the old `STALE_AFTER_MS`
//      bound, retargeted at the constant that replaced it);
//   2. the pending count must stay scoped to `pollFeeds`;
//   3. `recoverBeforeRun` must not be able to throw.
//
// Plus the two OPML replay cases, which were only ever filed here because the
// reclaim is what made replay reachable. The replay guard itself is ordinary
// `runOpmlImport` behaviour and is still live.

vi.mock('./feedActions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./feedActions')>()),
  addFeedForUser: vi.fn(),
}))

// `runOpmlImport` reaches for `createPayloadRequest` through a dynamic import. Every
// other `payload` import in this dependency graph is type-only today, but the
// original module is spread in rather than replaced wholesale: without it, the
// next runtime import from `payload` anywhere in this graph would silently
// become `undefined` instead of failing loudly.
vi.mock('payload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('payload')>()),
  createPayloadRequest: vi.fn(async () => ({})),
}))

// A small in-memory Payload stand-in, with a real `where` evaluator rather than
// hard-coded returns, so the queries under test are actually evaluated.

type Doc = Record<string, unknown> & { id: string }

const matchesCondition = (doc: Doc, field: string, op: string, value: unknown): boolean => {
  const actual = doc[field]
  switch (op) {
    case 'equals':
      return actual === value
    case 'not_equals':
      return actual !== value
    case 'exists':
      return (actual !== undefined && actual !== null) === value
    case 'less_than':
      return String(actual) < String(value)
    case 'less_than_equal':
      return String(actual) <= String(value)
    case 'in':
      return (value as unknown[]).map(String).includes(String(actual))
    case 'not_in':
      return !(value as unknown[]).map(String).includes(String(actual))
    default:
      throw new Error(`fake payload: unsupported operator "${op}" — teach the fake before using it`)
  }
}

const matchesWhere = (doc: Doc, where: Record<string, unknown> | undefined): boolean => {
  if (!where) return true
  return Object.entries(where).every(([key, value]) => {
    if (key === 'and') return (value as Record<string, unknown>[]).every((w) => matchesWhere(doc, w))
    if (key === 'or') return (value as Record<string, unknown>[]).some((w) => matchesWhere(doc, w))
    const [op, operand] = Object.entries(value as Record<string, unknown>)[0]
    return matchesCondition(doc, key, op, operand)
  })
}

/**
 * Starts at the real current time on purpose. `ensurePollJobQueued` reads the wall
 * clock (that is how it runs in production), so a fixture pinned to a fixed date
 * would make every job look hours old and these cases would pass or fail for
 * reasons having nothing to do with the logic.
 */
const makeClock = (startMs: number = Date.now()) => {
  let t = startMs
  return { now: () => t, advance: (ms: number) => (t += ms), iso: () => new Date(t).toISOString() }
}

type Clock = ReturnType<typeof makeClock>

const makeFakePayload = (clock: Clock, seed: Record<string, Doc[]> = {}) => {
  const store: Record<string, Doc[]> = { 'payload-jobs': [], subscriptions: [], feeds: [], items: [], ...seed }
  const queued: Doc[] = []

  const payload = {
    find: async ({ collection, where }: { collection: string; where?: Record<string, unknown> }) => {
      const docs = (store[collection] ?? []).filter((d) => matchesWhere(d, where))
      return { docs, totalDocs: docs.length }
    },
    findByID: async ({ collection, id }: { collection: string; id: string }) => {
      const doc = (store[collection] ?? []).find((d) => String(d.id) === String(id))
      if (!doc) throw new Error(`fake payload: no ${collection} doc ${id}`)
      return doc
    },
    count: async ({ collection, where }: { collection: string; where?: Record<string, unknown> }) => ({
      totalDocs: (store[collection] ?? []).filter((d) => matchesWhere(d, where)).length,
    }),
    update: async ({ collection, id, data }: { collection: string; id: string; data: Record<string, unknown> }) => {
      const doc = (store[collection] ?? []).find((d) => d.id === id)
      if (!doc) throw new Error(`fake payload: no ${collection} doc ${id}`)
      Object.assign(doc, data, { updatedAt: clock.iso() })
      return doc
    },
    create: async ({ collection, data }: { collection: string; data: Record<string, unknown> }) => {
      const doc = { id: `${collection}-${(store[collection] ?? []).length + 1}`, ...data } as Doc
      ;(store[collection] ??= []).push(doc)
      return doc
    },
    jobs: {
      queue: async ({ task }: { task: string }) => {
        const doc: Doc = { id: `job-${store['payload-jobs'].length + 1}`, taskSlug: task, updatedAt: clock.iso() }
        store['payload-jobs'].push(doc)
        queued.push(doc)
        return doc
      },
    },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  }

  return { payload: payload as unknown as Payload, store, queued }
}

beforeEach(() => {
  vi.mocked(addFeedForUser).mockReset()
})


describe('the processing lease is actually wired into the config', () => {
  // WHY THIS IS HERE AT ALL. Everything else in this file pins the VALUE of
  // PROCESSING_LEASE_MS, and none of it notices if the constant is never handed
  // to Payload. Deleting the one `processingLease:` line from payload.config.ts
  // leaves tsc clean, all tests green and CI green, while the lease silently
  // reverts to Payload's 20-minute default. That default is longer than the
  // 15-minute cron cadence, so a job orphaned by a redeploy stays unselectable
  // past the next cron hit, `ensurePollJobQueued` keeps counting it as pending
  // and refuses to enqueue a replacement, and a poll cycle is skipped outright.
  // The 300 lines this file used to hold were deleted on the strength of that
  // one line, so it is the last thing that should be unguarded.
  //
  // WHAT THIS CAN AND CANNOT PROVE. `payload.config.ts` cannot be imported here:
  // vitest declares no `@/` alias, and adding one to pull the whole Payload
  // config (mongoose, s3, sharp, every collection, live env vars) into the unit
  // suite costs far more than it proves. So this reads the source, in the same
  // spirit as `adminFonts.test.ts` and with the same honesty about its limit: it
  // proves the wiring EXISTS, not that Payload received it. Line comments are
  // stripped first, because the failure this repo has actually shipped is a
  // regex matching its own commented-out subject.
  const configSource = readFileSync(path.resolve(__dirname, '../payload.config.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

  it('passes PROCESSING_LEASE_MS to jobs.processingLease', () => {
    expect(configSource).toMatch(/processingLease:\s*\{\s*duration:\s*PROCESSING_LEASE_MS\s*\}/)
  })

  it('imports the constant rather than redeclaring the number', () => {
    // A literal duration would satisfy a looser check while drifting from the
    // constant every test above pins.
    expect(configSource).toMatch(/import\s*\{\s*PROCESSING_LEASE_MS\s*\}\s*from\s*'\.\/lib\/pollJobRecovery'/)
  })
})

describe('the processing lease duration', () => {
  it('expires a dead job well inside the 15-minute cron cadence', () => {
    // The property the deleted workaround's `STALE_AFTER_MS` carried, moved to
    // the constant that replaced it. A dead job must become selectable before
    // the NEXT cron hit, or a poll is skipped outright. Payload's own default is
    // 20 minutes, which fails this — that is why the value is set at all.
    //
    // If the cadence is ever tightened below ~10 minutes, re-derive it.
    expect(PROCESSING_LEASE_MS).toBeLessThan(15 * 60_000)
  })

  it('is long enough that a normal cycle is never near it', () => {
    // Anti-vacuity in the other direction: driving the constant toward zero
    // would satisfy the bound above while making the lease expire under a
    // healthy run whose heartbeat is only every `duration / 3`.
    expect(PROCESSING_LEASE_MS).toBeGreaterThanOrEqual(60_000)
  })
})

describe('the pending count stays scoped to pollFeeds', () => {
  it('does not let a pending import suppress the poll enqueue', async () => {
    // `ensurePollJobQueued` counts PENDING pollFeeds jobs to decide whether to
    // queue one. Widening that count to other task slugs would mean a pending
    // OPML import suppresses polling for the whole import.
    const clock = makeClock()
    const { payload, queued } = makeFakePayload(clock, {
      'payload-jobs': [{ id: 'job-1', taskSlug: 'importOpml', updatedAt: clock.iso() }],
    })

    await ensurePollJobQueued(payload)

    expect(queued.map((j) => j.taskSlug)).toEqual(['pollFeeds'])
  })

  it('does not queue a second pollFeeds job when one is already pending', async () => {
    // The other half, and the one that matters after the lease landed: a job
    // whose container died still has no `completedAt`, so it still counts here
    // and must NOT be duplicated. Payload's lease is what makes the existing
    // doc selectable again; enqueuing a replacement would give two jobs for one
    // cycle.
    const clock = makeClock()
    const { payload, queued } = makeFakePayload(clock, {
      'payload-jobs': [{ id: 'job-1', taskSlug: 'pollFeeds', updatedAt: clock.iso() }],
    })

    await ensurePollJobQueued(payload)

    expect(queued).toHaveLength(0)
  })
})

describe('recoverBeforeRun — the /run wrapper cannot be broken by its own recovery', () => {
  // The wrapper's whole value is that the cron hit still runs the queue. If this
  // can throw, a transient database error 500s the cron and skips the poll
  // entirely. The config's fall-through is unconditional only because this holds.
  it('swallows a failure from the pending count and logs it', async () => {
    const clock = makeClock()
    const { payload } = makeFakePayload(clock)
    ;(payload as unknown as { count: () => Promise<never> }).count = () =>
      Promise.reject(new Error('connection reset'))

    await expect(recoverBeforeRun(payload)).resolves.toBeUndefined()
    expect(payload.logger.error).toHaveBeenCalled()
  })

  it('swallows a failure from the enqueue too', async () => {
    const clock = makeClock()
    const { payload } = makeFakePayload(clock)
    ;(payload as unknown as { jobs: { queue: () => Promise<never> } }).jobs = {
      queue: () => Promise.reject(new Error('queue unavailable')),
    }

    await expect(recoverBeforeRun(payload)).resolves.toBeUndefined()
    expect(payload.logger.error).toHaveBeenCalled()
  })

  it('still queues normally when nothing is wrong', async () => {
    const clock = makeClock()
    const { payload, queued } = makeFakePayload(clock)
    await recoverBeforeRun(payload)
    expect(queued).toHaveLength(1)
    expect(payload.logger.error).not.toHaveBeenCalled()
  })
})

describe('an OPML import is replayed only when it really died midway', () => {
  // `status` takes one of the collection's REAL enum values (OpmlImports.ts:
  // queued | running | done). Fixtures previously seeded `pending`, which is not
  // a value any import can hold, so no case exercised a status the runner can
  // actually encounter — and widening the done-guard to also skip `running`
  // passed the whole suite while silently abandoning every replayed import
  // half-done.
  const mkImport = (clock: Clock, entryCount: number, status: 'queued' | 'running' | 'done' = 'queued') => {
    const outlines = Array.from(
      { length: entryCount },
      (_, i) => `<outline type="rss" text="Feed ${i}" xmlUrl="https://example.com/${i}/rss" />`,
    ).join('\n')
    return {
      id: 'import-1',
      user: 'user-1',
      postLimit: 25,
      status,
      opml: `<opml version="1.0"><body>\n${outlines}\n</body></opml>`,
      updatedAt: clock.iso(),
    }
  }

  const mkFixture = (clock: Clock, entryCount: number, status: 'queued' | 'running' | 'done' = 'queued') =>
    makeFakePayload(clock, {
      'payload-jobs': [{ id: 'job-1', taskSlug: 'importOpml', updatedAt: clock.iso() }],
      'opml-imports': [mkImport(clock, entryCount, status)],
      users: [{ id: 'user-1', email: 'importer@riverbed.test' }],
    })

  it('does not replay an import that already finished', async () => {
    // Reachable whenever a job outlives its own completion record: the import
    // writes `done`, the container dies before Payload records `completedAt`,
    // the lease expires and the runner re-selects it. Replaying would flip the
    // doc back to `running` for the length of a full re-fetch and overwrite a
    // real report with an all-`reused` one.
    const clock = makeClock()
    const { payload, store } = mkFixture(clock, 5, 'done')
    store['opml-imports'][0].created = 5
    vi.mocked(addFeedForUser).mockResolvedValue({ ok: false, error: 'must not be called' })

    await runOpmlImport(payload, 'import-1')

    expect(vi.mocked(addFeedForUser), 'a finished import must not re-fetch anything').not.toHaveBeenCalled()
    expect(store['opml-imports'][0].status).toBe('done')
    expect(store['opml-imports'][0].created).toBe(5)
  })

  it('DOES replay an import that died midway, which is left at running', async () => {
    // The other direction, and the one the guard must not swallow. A container
    // killed mid-import leaves the doc at `running`, so it has to re-run.
    //
    // Without this, tightening the guard to `status === 'done' || status ===
    // 'running'` — a very plausible "don't re-enter a running job" edit — passes
    // every other case, while every replayed import is silently abandoned
    // half-done with the reader UI spinning until its three-minute timeout.
    const clock = makeClock()
    const { payload, store } = mkFixture(clock, 3, 'running')
    vi.mocked(addFeedForUser).mockResolvedValue({
      ok: true,
      feedId: 'f1',
      feedTitle: 'F',
      subscriptionId: 's1',
      reused: true,
    })

    await runOpmlImport(payload, 'import-1')

    expect(vi.mocked(addFeedForUser), 'a half-finished import must resume').toHaveBeenCalledTimes(3)
    expect(store['opml-imports'][0].status).toBe('done')
  })

  it('runs a queued import end to end', async () => {
    const clock = makeClock()
    const { payload, store } = makeFakePayload(clock, {
      'opml-imports': [mkImport(clock, 3)],
      users: [{ id: 'user-1', email: 'importer@riverbed.test' }],
    })
    vi.mocked(addFeedForUser).mockResolvedValue({ ok: false, error: 'stand-in' })

    await expect(runOpmlImport(payload, 'import-1')).resolves.toBeUndefined()

    expect(vi.mocked(addFeedForUser)).toHaveBeenCalledTimes(3)
    expect(store['opml-imports'][0].status).toBe('done')
    expect(store['opml-imports'][0].skipped).toBe(3)
  })
})
