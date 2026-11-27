import type { Payload, PayloadRequest, Where } from 'payload'
import { describe, expect, it } from 'vitest'

import { probeNewItems } from './newItemsProbe'

// The dot must rise ONCE per finished crawl, not once per feed the crawl walks.
//
// `probeNewItems` therefore holds back the items written by the scheduled poll
// cycle that is running RIGHT NOW, and only those. Everything about that
// sentence is load-bearing, and each clause has a scenario below:
//
//   * "running right now" — the singleton is upserted, so a `pending` status
//     outlives the process that wrote it. Liveness is checked against the
//     `payload-jobs` row, never assumed (scenario d).
//   * "and only those" — the exclusion names ONE job id. A blanket false during a
//     cycle would lower an already-raised dot at cron cadence, because
//     `nextProbeState` lowers the dot on a current-cursor false (scenario c).
//   * "the scheduled cycle" — a manual kick overlapping a cycle is a different
//     job, and its items are what the user is watching for (scenario e).
//
// The stub EVALUATES the `where` the function builds against seeded items rather
// than asserting its shape, so a clause that is present but wrong still fails.
// `not_equals` is modelled the way Mongo's `$ne` behaves: an item with NO
// `createdByJob` matches it. That is the untagged half of scenario (c), and it is
// also the exact reason Step 4's threading needed its own mutation control.

const CURSOR = '2026-08-23T10:00:00.000Z'

type SeedItem = { id: string; feed: string; createdAt: string; createdByJob?: string }

const matches = (item: SeedItem, where: Where): boolean => {
  if (Array.isArray(where.and)) return where.and.every((w) => matches(item, w as Where))
  if (Array.isArray(where.or)) return where.or.some((w) => matches(item, w as Where))

  for (const [field, condition] of Object.entries(where)) {
    const value = (item as unknown as Record<string, unknown>)[field]
    for (const [op, operand] of Object.entries(condition as Record<string, unknown>)) {
      switch (op) {
        case 'equals':
          if (String(value) !== String(operand)) return false
          break
        case 'in':
          if (!(operand as unknown[]).map(String).includes(String(value))) return false
          break
        case 'not_equals':
          // Mongo's `$ne` MATCHES a document whose field is absent, and the probe
          // depends on that: items written before `createdByJob` existed, and
          // every item a manual kick wrote, must stay visible.
          if (value != null && String(value) === String(operand)) return false
          break
        case 'greater_than':
          if (!(value != null && String(value) > String(operand))) return false
          break
        case 'greater_than_equal':
          if (!(value != null && String(value) >= String(operand))) return false
          break
        default:
          // A new operator must be modelled here rather than silently ignored:
          // an unmodelled clause would read as "matches everything".
          throw new Error(`unmodelled query operator: ${op}`)
      }
    }
  }
  return true
}

const mkPayload = (opts: {
  items: SeedItem[]
  /** The `poll-outcomes` singleton, seeded by hand. `null` means no cycle ever ran. */
  pollOutcome: { status: string; jobId?: string | null } | null
  /** The `payload-jobs` rows that exist. An id that is absent makes `findByID` throw, as Payload does. */
  jobs?: Record<string, { completedAt?: string | null; hasError?: boolean }>
}) => {
  const itemQueries: Where[] = []
  const jobLookups: string[] = []

  const payload = {
    find: async (args: { collection: string; where?: Where }) => {
      switch (args.collection) {
        case 'subscriptions':
          // One unfloored subscription, so `feedScopeWithFloors` emits a plain
          // `feed: { in: [...] }` and the cycle clause is the only variable.
          return { docs: [{ id: 'sub-1', feed: { id: 'feed-1' }, folder: null, seededFrom: null }] }
        case 'refresh-outcomes':
          return { docs: [] }
        case 'poll-outcomes':
          return { docs: opts.pollOutcome ? [{ id: 'poll-row', ...opts.pollOutcome }] : [] }
        case 'items': {
          const where = args.where as Where
          itemQueries.push(where)
          return { docs: opts.items.filter((item) => matches(item, where)).slice(0, 1) }
        }
        default:
          throw new Error(`unexpected find on ${args.collection}`)
      }
    },
    findByID: async (args: { collection: string; id: string }) => {
      if (args.collection !== 'payload-jobs') throw new Error(`unexpected findByID on ${args.collection}`)
      jobLookups.push(args.id)
      const job = opts.jobs?.[args.id]
      // Payload's `findByID` THROWS on a missing document unless errors are
      // disabled, and this call deliberately does not disable them.
      if (!job) throw new Error('NotFound')
      return job
    },
  } as unknown as Payload

  return { payload, itemQueries, jobLookups }
}

const probe = (payload: Payload) =>
  probeNewItems({
    payload,
    req: {} as PayloadRequest,
    user: { id: 'user-1' },
    cursor: CURSOR,
  })

/** Does the built items query carry the exclusion, and for which job id? */
const exclusions = (where: Where): unknown[] =>
  ((where.and ?? []) as Where[]).filter((clause) => 'createdByJob' in clause).map((clause) => clause.createdByJob)

describe('probeNewItems during a scheduled poll cycle', () => {
  it('(a) reports NO new items while the live cycle is the only thing that wrote them', async () => {
    // AC 10. The dot stays down for the duration of the crawl instead of rising
    // per feed as the cycle walks the feed list.
    const { payload, itemQueries, jobLookups } = mkPayload({
      items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z', createdByJob: 'job-cycle' }],
      pollOutcome: { status: 'pending', jobId: 'job-cycle' },
      jobs: { 'job-cycle': { completedAt: null } },
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(false)
    expect(jobLookups).toEqual(['job-cycle'])
    expect(exclusions(itemQueries[0])).toEqual([{ not_equals: 'job-cycle' }])
  })

  it('(b) reports the SAME items as new once the cycle has written its terminal status', async () => {
    // AC 10, the other half. `ok` is what turns the crawl's whole batch into one
    // announcement, so the suppression must end the instant the status flips.
    const { payload, itemQueries, jobLookups } = mkPayload({
      items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z', createdByJob: 'job-cycle' }],
      pollOutcome: { status: 'ok', jobId: 'job-cycle' },
      jobs: { 'job-cycle': { completedAt: null } },
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(true)
    // A terminal status is answered from the singleton alone. No job row is read,
    // and none needs to exist: `deleteJobOnComplete` has usually removed it.
    expect(jobLookups).toEqual([])
    expect(exclusions(itemQueries[0])).toEqual([])
  })

  it('(c) still reports items the live cycle did NOT write', async () => {
    // AC 10a, and THIS is the scenario a blanket-false implementation fails.
    // Returning `hasNew: false` for the whole duration of a cycle would lower an
    // already-raised dot every time the cron fires, which is the flicker the
    // exclusion exists to remove rather than to reintroduce.
    const { payload, itemQueries } = mkPayload({
      items: [
        { id: 'untagged', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z' },
        { id: 'older-cycle', feed: 'feed-1', createdAt: '2026-08-23T10:06:00.000Z', createdByJob: 'job-earlier' },
      ],
      pollOutcome: { status: 'pending', jobId: 'job-other' },
      jobs: { 'job-other': { completedAt: null } },
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(true)
    expect(exclusions(itemQueries[0])).toEqual([{ not_equals: 'job-other' }])
  })

  it('(d) ignores a pending row whose job is GONE, and shows the items that dead cycle wrote', async () => {
    // AC 11, the liveness guard. `deleteJobOnComplete` means no job row survives
    // success either, and the singleton is upserted, so a container death
    // mid-cycle leaves `pending` on the row forever. Trusting the status alone
    // would hide the items that cycle had already persisted, permanently.
    const { payload, itemQueries, jobLookups } = mkPayload({
      items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z', createdByJob: 'job-dead' }],
      pollOutcome: { status: 'pending', jobId: 'job-dead' },
      jobs: {},
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(true)
    expect(jobLookups).toEqual(['job-dead'])
    expect(exclusions(itemQueries[0])).toEqual([])
  })

  it('(d2) ignores a pending row whose job COMPLETED or permanently FAILED', async () => {
    // The other two of `readPendingKick`'s three rules, mirrored here. A retry
    // that finished the job, and a `hasError` job the runner will never pick up
    // again, both leave residue that nothing will ever resolve.
    for (const job of [{ completedAt: '2026-08-23T10:07:00.000Z' }, { completedAt: null, hasError: true }]) {
      const { payload } = mkPayload({
        items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z', createdByJob: 'job-residue' }],
        pollOutcome: { status: 'pending', jobId: 'job-residue' },
        jobs: { 'job-residue': job },
      })
      expect((await probe(payload)).hasNew).toBe(true)
    }
  })

  it('(e) still reports the items a manual KICK wrote while a scheduled cycle is live', async () => {
    // AC 12, and THIS is the scenario a time-bound implementation fails. Anything
    // that suppressed "items created since the cycle started" would swallow the
    // kick's items too, and a successful kick's toast is SILENT: the dot is its
    // only success signal, with cycles running every ~15 minutes.
    const { payload, itemQueries } = mkPayload({
      items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z', createdByJob: 'job-kick' }],
      pollOutcome: { status: 'pending', jobId: 'job-cycle' },
      jobs: { 'job-cycle': { completedAt: null } },
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(true)
    expect(exclusions(itemQueries[0])).toEqual([{ not_equals: 'job-cycle' }])
  })

  it('runs the query completely unfiltered when no cycle has ever run', async () => {
    // The path every installation is on for most of its life. It must cost one
    // singleton read and change nothing else.
    const { payload, itemQueries, jobLookups } = mkPayload({
      items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z', createdByJob: 'job-cycle' }],
      pollOutcome: null,
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(true)
    expect(jobLookups).toEqual([])
    expect(exclusions(itemQueries[0])).toEqual([])
  })

  it('does not exclude anything for a pending row that carries NO job id', async () => {
    // There is no id to match against, so there is nothing to hold back. Building
    // `not_equals: undefined` instead would be a clause matching nothing.
    const { payload, itemQueries, jobLookups } = mkPayload({
      items: [{ id: 'i1', feed: 'feed-1', createdAt: '2026-08-23T10:05:00.000Z' }],
      pollOutcome: { status: 'pending', jobId: null },
    })

    const result = await probe(payload)

    expect(result.hasNew).toBe(true)
    expect(jobLookups).toEqual([])
    expect(exclusions(itemQueries[0])).toEqual([])
  })
})
