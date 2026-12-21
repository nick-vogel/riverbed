import type { Payload, TaskHandlerArgs, TypedJobs } from 'payload'

import type { User } from '../payload-types'

// Both ends of the jobs queue: `triggerJobNow`, which is how a request enqueues
// a task and starts it, and the task HANDLERS that run on the other side.
//
// The handlers are here rather than in `payload.config.ts` so they can be
// TESTED, and that reason is not cosmetic. Inline
// in the config these handlers were unreachable from vitest — importing
// `payload.config.ts` pulls in the entire Payload config (and fails on the
// `@/*` alias, which tsconfig declares and vitest does not).
//
// These handlers used to build a heartbeat and thread it into every long task,
// because Payload's queue had no lease and a job whose process died wedged
// forever. Payload `4.0.0-canary.27` ships the lease and heartbeats it from
// inside the runner, so that threading is gone. See `pollJobRecovery.ts`.
//
// The dynamic imports are kept exactly as they were in the config, so the
// module graph loaded at config-build time is unchanged.

/**
 * Enqueue `task` and start THAT job in this process, without waiting for it.
 *
 * `runByID`, NOT a bare `run()`. `payload.jobs.run()` defaults to
 * `queue: 'default', limit: 10` and `pollFeeds` lives on `default`, so a bare
 * trigger would let an add, an OPML upload or a Refresh tap execute an uncapped
 * `runPollCycle` — plus its favicon phases — inline inside a user request and
 * concurrently with the cron (AC 14). `runByID` resolves this one job by id and
 * bypasses the queue filter entirely.
 *
 * Fire-and-forget: awaiting the run would put the whole fetch back on the
 * request path, which is the thing all three callers exist to avoid.
 */
export const triggerJobNow = async <TTask extends keyof TypedJobs['tasks']>(
  payload: Payload,
  task: TTask,
  input: TypedJobs['tasks'][TTask]['input'],
  // A write that must LAND before the job may execute, and the reason it is a
  // callback here rather than a line at the one caller that passes it.
  // `app-feeds.kick-refresh.ts` seeds its `pending` outcome row with the job id,
  // so the seed cannot be written before `queue` returns that id, and it cannot
  // be written after `runByID` either: a job that finishes first writes the
  // terminal outcome and the later seed would drag the row back to `pending`.
  // The window between the two calls is the only place the write is correct,
  // and that window exists only inside this function.
  beforeRun?: (jobId: string) => Promise<void>,
): Promise<string> => {
  // `queue` declares `task` as `TTask extends keyof TypedJobs['tasks'] ? TTask
  // : never`, and tsc cannot see that an unresolved `TTask` already satisfies
  // its own constraint, so it widens the conditional to include `'inline'` and
  // rejects it. The cast is the price of the derived slug union; the caller's
  // `task` and `input` are still checked against each other on the way in.
  // `overrideAccess` now defaults to false. This collection's create/update
  // rules are closed, and `jobs.access.run` rejects a request with no user and
  // no CRON_SECRET, so a caller that omits the flag queues nothing and runs
  // nothing. These are internal callers.
  const job = await payload.jobs.queue({ task, input, overrideAccess: true } as never)
  const jobId = String(job.id)
  await beforeRun?.(jobId)
  // Fire-and-forget: awaiting the run would hold the request open for the job,
  // and a failed job must not fail the request that queued it.
  void payload.jobs.runByID({ id: job.id, overrideAccess: true }).catch(() => {})
  return jobId
}

/**
 * The shape Payload hands a task handler, narrowed to the three fields these
 * handlers read — but DERIVED from Payload's own `TaskHandlerArgs` rather than
 * hand-written.
 *
 * The slug union is DERIVED for the same reason, and adding a slug here without
 * adding it to the generated `payload-types.ts` is a compile error rather than a
 * silent `any`.
 *
 * Hand-written, only `job` and `req` were actually checked: `TaskConfig` infers
 * `TaskHandler<any, string>`, so `input` degraded to `any` and a hand-declared
 * `{ importId: string }` agreed with anything. Renaming the `inputSchema` field
 * in `payload.config.ts` would then leave `tsc` green while `input.importId`
 * came back `undefined` at runtime, and every import would throw. Deriving it
 * also stops this duplicating the generated `TaskImportOpml` input, per the
 * repo's rule that types come from `payload-types.ts`.
 */
type TaskArgs<TSlug extends 'pollFeeds' | 'importOpml' | 'scopeRefresh' | 'addFeed'> = Pick<
  TaskHandlerArgs<TSlug>,
  'input' | 'job' | 'req'
>

export const pollFeedsHandler = async ({ job, req }: TaskArgs<'pollFeeds'>) => {
  const { runPollCycle } = await import('./pollFeeds')
  const { writePollOutcome } = await import('./pollOutcome')

  const payload = req.payload
  // ONE id for both uses. The same string tags every item this cycle persists
  // and identifies the cycle on the singleton, so the probe's exclusion key and
  // the item tag can never diverge.
  const jobId = String(job.id)

  /**
   * Does THIS invocation still own the claim its terminal write would report on?
   *
   * ANY JOB CAN BE EXECUTED TWICE, and `addFeedHandler` below states that premise
   * in full. `src/lib/pollJobRecovery.ts` quantifies the live route for it:
   * `sendHeartbeat` extends the lease only for rows whose `processingUntil` still
   * exceeds `now + safetyBuffer`, and it swallows a failed write, so a run of
   * consecutive FAILED beats loses the lease while the process is still running
   * and the next `/run` claims a job that is still executing. Both copies then
   * carry the same `job.id`. Unguarded, the first copy to finish flips the
   * singleton to `ok` while the second is still persisting items tagged with that
   * same id, which un-suppresses the dot mid-cycle: exactly the flicker this
   * signal exists to remove.
   *
   * The mechanism is Payload's own claim token, not a lock built here. The runner
   * mints one `processingToken` per claim (`uuid()` in
   * `payload/dist/queues/operations/runJobs/index.js`) and stamps it on every row
   * that claim covers, and `getUpdateJobFunction` in the same package reads
   * `job.processingToken` straight off the handler's job object, so the token this
   * invocation was claimed under is already in hand.
   *
   * FAIL-OPEN IS DELIBERATE. A false skip leaves the singleton `pending` against a
   * jobId whose row is eventually deleted, and the probe's liveness guard would be
   * the only thing between the user and a permanently suppressed dot. A false
   * write costs one premature un-suppression. So anything short of a positive
   * token mismatch writes: an absent `job.processingToken`, a `null` read and a
   * matching row token all return `true`.
   *
   * An absent `job.processingToken` reads NOTHING. There is no token to compare a
   * row against, so the read would buy nothing.
   */
  const stillOwnsTheClaim = async (): Promise<boolean> => {
    const claimToken = job.processingToken
    if (!claimToken) return true

    // `disableErrors: true` IS LOAD-BEARING, and the missing row is the ROUTINE
    // case here rather than an edge. `findByID` THROWS on a document that does not
    // exist unless errors are disabled
    // (`node_modules/payload/dist/collections/operations/findByID.js`:
    // `if (!docWithLocales && !args.data) { if (!disableErrors) { throw new NotFound(req.t) } return null }`).
    // And a missing row is exactly what this guard's own scenario produces:
    // `deleteJobOnComplete` defaults to true, as `RefreshOutcomes.ts`'s 2026-07-27
    // incident note records, so when the OWNER copy of a double-fired job finishes
    // normally its `payload-jobs` row is deleted and the zombie's read lands on
    // nothing. Without the flag that read throws INSIDE the cycle's own `try`, and
    // the catch below then records `failed` for a cycle that actually succeeded.
    //
    // A `try/catch` around the read would work too, but it would nest inside the
    // cycle-failure catch and a reader would have to hold two catches apart.
    // `disableErrors: true` turns "row is gone" into a `null` return handled as
    // data, so no second catch exists to confuse with the cycle-failure one.
    const row = await payload.findByID({
      collection: 'payload-jobs',
      id: job.id,
      overrideAccess: true,
      depth: 0,
      disableErrors: true,
    })
    if (!row) return true

    const rowToken = row.processingToken
    if (!rowToken) return true

    // A row whose token DIFFERS means another runner re-claimed it, so this
    // invocation is the zombie: it writes no terminal status at all, and the
    // owning invocation writes one when it finishes.
    return rowToken === claimToken
  }

  // THE `pending` WRITE IS DELIBERATELY NOT GUARDED. A zombie is claimed strictly
  // EARLIER than its owner, so its `pending` write lands before the owner exists
  // and can never overwrite an owner's terminal. Guarding it would spend a read to
  // check a token that was just handed over.
  await writePollOutcome(payload, { status: 'pending', jobId, startedAt: new Date().toISOString() })

  try {
    const summary = await runPollCycle(payload, jobId)
    // "Resolved" means every due feed reached one of its five outcomes and the
    // favicon passes at the end of `runPollCycle` have run. A cycle with per-feed
    // failures is still a COMPLETED cycle; the counts carry that detail.
    if (await stillOwnsTheClaim()) {
      await writePollOutcome(payload, { status: 'ok', jobId, ...summary })
    }
    return { output: summary }
  } catch (err) {
    payload.logger.error(`pollFeeds: job ${job.id} threw (${String(err)})`)
    // NO COUNTS on the failure path. Absent is the honest answer when no summary
    // exists, and zeros would read as a finished-empty cycle.
    if (await stillOwnsTheClaim()) {
      await writePollOutcome(payload, { status: 'failed', jobId })
    }
    throw err
  }
}

export const importOpmlHandler = async ({ input, req }: TaskArgs<'importOpml'>) => {
  const { runOpmlImport } = await import('./opml')
  await runOpmlImport(req.payload, input.importId)
  return { output: {} }
}

export const scopeRefreshHandler = async ({ input, job, req }: TaskArgs<'scopeRefresh'>) => {
  const { runScopeRefresh, writeRefreshOutcome } = await import('./scopeRefresh')

  // The outcome is written as the LAST act, and it is written on the failure
  // path too. A job that threw must not leave the row at `pending` forever —
  // that is the state the user sees as a refresh that never finished.
  try {
    const result = await runScopeRefresh(
      req.payload,
      {
        userId: input.userId,
        feed: input.feed,
        folder: input.folder,
      },
      // Provenance only. See `runScopeRefresh` for why this tag is observably
      // inert for the probe's exclusion clause.
      String(job.id),
    )
    await writeRefreshOutcome(req.payload, input.userId, result.status, String(job.id))
    return { output: { status: result.status, feeds: result.feeds, newItems: result.newItems } }
  } catch (err) {
    req.payload.logger.error(`scopeRefresh: job ${job.id} threw (${String(err)})`)
    await writeRefreshOutcome(req.payload, input.userId, 'failed', String(job.id))
    throw err
  }
}

export const addFeedHandler = async ({ input, job, req }: TaskArgs<'addFeed'>) => {
  const { addFeedForUser } = await import('./feedActions')
  const { coercePostLimit } = await import('./feedSeedLimit')
  const { createPayloadRequest } = await import('payload')

  const payload = req.payload
  const addId = input.addId

  const doc = await payload.findByID({ collection: 'feed-adds', id: addId, overrideAccess: true, depth: 0 })

  // REPLAY GUARD. An add that already finished is never re-run, and this is
  // load-bearing rather than dead defensiveness, because ANY JOB CAN BE EXECUTED
  // TWICE. `runOpmlImport` in `src/lib/opml.ts` carries the same guard against
  // the same premise; this is a copy of it, not an invention.
  //
  // The window: this handler resolves and writes `status: 'done'`, and the
  // container dies before Payload records `completedAt` on the `payload-jobs`
  // row. That row is then claimed-but-uncompleted, which is indistinguishable
  // from a job that died MIDWAY, so once its processing lease expires the runner
  // selects it again.
  //
  // `src/lib/pollJobRecovery.ts` argues a SECOND, currently-live route and
  // quantifies it: `sendHeartbeat` extends the lease only for rows whose
  // `processingUntil` still exceeds `now + safetyBuffer`, and it swallows a
  // failed write, so a run of consecutive FAILED beats loses the lease while the
  // process is still running and a later `/run` can select a job that is still
  // executing. The window there is roughly the lease duration.
  //
  // Without this guard the replay re-runs `addFeedForUser` and overwrites the
  // terminal status with whatever the SECOND run produced. A transient re-fetch
  // failure on that second run flips a genuinely successful add to
  // `{ status: 'failed', error }`, and the UI then renders a trustworthy-looking
  // reason for a feed that is actually subscribed. A false failure with a
  // specific server-supplied cause is worse than a generic one, because the user
  // acts on it.
  //
  // THE LEASE DOES NOT COVER THIS, and neither did the heartbeat this repo used
  // to run: both prove a RUNNING job is alive, and say nothing about one that
  // finished its work before its row was marked complete. `status` on our own
  // doc is the only record of that, which is why the guard reads the doc rather
  // than the job row.
  //
  // ⚠ Do not reach for `src/collections/RefreshOutcomes.ts`'s 2026-07-27
  // incident note as evidence here. That comment documents a DIFFERENT hazard in
  // the same subsystem: `deleteJobOnComplete` defaults to true, so the job row is
  // deleted the instant the job finishes and its outcome is unreadable from that
  // row. It is a row-readability problem, not this replay race.
  //
  // `done` ONLY, deliberately not `!== 'queued'`, matching `runOpmlImport`: a
  // replay of a `failed` doc can only flip it to `done`, which is strictly
  // better than the outcome already recorded. Re-submitting the same URL is
  // unaffected, because that creates a NEW `feed-adds` doc.
  if (doc.status === 'done') return { output: {} }

  // The terminal status is written as the LAST act, and it is written on the
  // throw path too, exactly as `scopeRefreshHandler` above does. A crashed add
  // must read `failed`, never `queued` forever: the client's poll bounds out on
  // `queued` and leaves the user with a toast that says nothing useful.
  try {
    const userId = typeof doc.user === 'object' && doc.user ? doc.user.id : doc.user
    const user = (await payload.findByID({ collection: 'users', id: userId, overrideAccess: true })) as User
    const localReq = await createPayloadRequest({ payload, user })

    // `postLimit` is coerced rather than trusted: `defaultValue` applies at row
    // creation only, so a doc written before that field existed carries none.
    // The fetch scope inside `addFeedForUser` stays `interactive` and is not
    // parameterised here — a user is watching the toast, and the 60-second
    // Reddit budget stays scheduled-only.
    const result = await addFeedForUser(payload, localReq, user, doc.url, coercePostLimit(doc.postLimit))

    if (!result.ok) {
      // The server's reason VERBATIM. The UI renders this string, so a generic
      // substitution here would cost the user the only actionable detail.
      await payload.update({
        collection: 'feed-adds',
        id: addId,
        data: { status: 'failed', error: result.error },
        overrideAccess: true,
      })
      return { output: { ok: false, error: result.error } }
    }

    await payload.update({
      collection: 'feed-adds',
      id: addId,
      data: { status: 'done', subscriptionId: result.subscriptionId, reused: result.reused },
      overrideAccess: true,
    })
    return { output: { ok: true, subscriptionId: result.subscriptionId, reused: result.reused } }
  } catch (err) {
    payload.logger.error(`addFeed: job ${job.id} threw (${String(err)})`)
    await payload.update({
      collection: 'feed-adds',
      id: addId,
      data: { status: 'failed', error: err instanceof Error ? err.message : 'unknown error' },
      overrideAccess: true,
    })
    throw err
  }
}
