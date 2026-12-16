import type { Payload, PayloadRequest } from 'payload'

// Keeps a `pollFeeds` job queued, so the cron-hit `/run` endpoint self-heals.
//
// WHAT USED TO LIVE HERE, AND WHY IT DOES NOT ANY MORE. Until Payload
// `4.0.0-canary.27` the queue had no lease. `runJobs` claimed a job by setting
// `processing: true`, nothing ever reset it, and the built server installed no
// SIGTERM handler — so a container killed mid-poll (every recreate redeploy) left
// its job at `processing: true` forever. The runner would not re-select it, and
// the pending count below still counted it, so polling stopped silently and
// permanently.
//
// This module used to break that deadlock itself: a rate-limited heartbeat
// threaded through every sequential phase of every long-running task, and an
// age-based reclaim that reset `processing` on jobs which had missed five
// consecutive beats. It worked, but it was ~300 lines, and a database hiccup
// long enough to drop five beats would free a LIVE job into a second concurrent
// run.
//
// Payload ships the mechanism now. The runner stamps `processingUntil` and
// `processingToken` when it claims a job, extends the lease from inside the runner
// while the process is alive, and treats an expired lease as selectable. The
// duration is configured in `payload.config.ts`, where the choice of 5 minutes is
// argued. The `processing` field no longer exists.
//
// So the only OTHER thing left here is the part that was never a workaround:
// deciding whether a `pollFeeds` job needs enqueuing at all.

/**
 * How long Payload's processing lease lasts, in milliseconds.
 *
 * Exported rather than written inline in `payload.config.ts` so the relationship
 * below can be TESTED rather than asserted in a comment. The deleted workaround
 * had exactly this constant (`STALE_AFTER_MS`) with exactly this test, and the
 * property it guards did not go away when the mechanism did.
 *
 * This does NOT bound how long a job may run. The runner extends the lease every
 * `duration / 3` while the process is alive, so a healthy long cycle is not
 * reclaimed however long it takes. What it bounds is how long a DEAD job stays
 * unselectable.
 *
 * UPPER BOUND. It must stay below the cron cadence (15 minutes), so a job whose
 * container died is recovered by the NEXT scheduled hit rather than outliving it.
 * Payload's own default is 20 minutes, which would fail that. **If the cadence is
 * ever tightened below ~10 minutes, re-derive this.**
 *
 * LOWER BOUND, and the cost of choosing 5 over 20, stated because it is NOT free.
 * The heartbeat does not extend a lease unconditionally: `sendHeartbeat` in
 * `payload/dist/queues/operations/runJobs/heartbeat.js` matches only rows whose
 * `processingUntil` is still greater than `now + safetyBuffer`, and it swallows a
 * failed write. So a run of consecutive FAILED beats loses the lease while the
 * process is still running, and the next `/run` can select a job that is still
 * executing. The window is roughly the duration itself: at 5 minutes the beats
 * fall at 100s, 200s and 300s, and the 300s beat can no longer match. Choosing 5
 * over Payload's 20 therefore shortens the tolerated database outage about 4x,
 * from roughly 20 minutes to roughly 5.
 *
 * That trade is accepted deliberately. A skipped poll costs one 15-minute cycle
 * and the next cron hit recovers it, whereas the wedge this replaced was
 * permanent, and a duplicated `pollFeeds` cycle is bounded because item inserts
 * are dedup-swallowed. It is a smaller version of the deleted workaround's own
 * accepted risk, not the absence of one.
 */
export const PROCESSING_LEASE_MS = 5 * 60_000

/**
 * Enqueue a `pollFeeds` job iff none is already pending.
 *
 * Extracted from `payload.config.ts` so it can be tested.
 *
 * A job whose process died is NOT replaced by a new one, and must not be: it still
 * has no `completedAt`, so it still counts as pending here and the enqueue is
 * correctly skipped. Payload's lease is what makes it selectable again, and the
 * existing doc then runs. Enqueuing a second one instead would give two jobs for
 * one cycle.
 *
 * No production importer: exported so its unit test drives it directly (#112).
 */
export const ensurePollJobQueued = async (payload: Payload, req?: PayloadRequest): Promise<void> => {
  const pending = await payload.count({
    collection: 'payload-jobs',
    where: {
      and: [
        // Scoped to `pollFeeds` specifically, and deliberately so. This counts
        // what is pending in order to decide whether to enqueue ANOTHER
        // pollFeeds job. Widening it to other task slugs would make a pending
        // OPML import suppress the poll enqueue — polling would stop for the
        // duration of every import, which is the opposite of what this is for.
        { taskSlug: { equals: 'pollFeeds' } },
        { completedAt: { exists: false } },
        { hasError: { not_equals: true } },
      ],
    },
    overrideAccess: true,
  })

  if (pending.totalDocs === 0) {
    await payload.jobs.queue({ task: 'pollFeeds', input: {}, req, overrideAccess: true } as never)
  }
}

/**
 * `ensurePollJobQueued`, but it CANNOT throw.
 *
 * Extracted from the `/run` wrapper in payload.config.ts so this guarantee has a
 * test rather than only a reading. An unguarded throw there would 500 the cron hit
 * and skip the poll entirely, which is the precise failure this module exists to
 * eliminate, reachable from a transient error inside this code itself. Because this
 * never rejects, the caller's fall-through to Payload's own runner is unconditional.
 */
export const recoverBeforeRun = async (payload: Payload, req?: PayloadRequest): Promise<void> => {
  try {
    await ensurePollJobQueued(payload, req)
  } catch (err) {
    payload.logger.error({ err }, 'run: poll job enqueue failed; running the queue anyway')
  }
}
