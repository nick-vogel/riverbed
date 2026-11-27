// Add one feed through `POST /app-feeds/add` and WAIT for it to actually finish.
//
// WHY THIS EXISTS
//
// `/app-feeds/add` used to fetch the feed inside the request and answer with the
// whole result: `{ ok, feedId, feedTitle, subscriptionId, reused }`. It now
// creates a `feed-adds` doc, queues the `addFeed` job and answers
// `{ ok: true, addId }` the moment the row exists. `ok` therefore means ENQUEUED,
// not SUBSCRIBED, and every field the old callers read is gone.
//
// Thirteen gates read those fields. Left alone they break in two ways, and only
// the first one is visible:
//
//   1. LOUD. `added.subscriptionId` is `undefined`, so the next request goes to
//      `/api/subscriptions/undefined`, or `new ObjectId(undefined)` throws.
//   2. SILENT, and far worse. `addB.feedId === added.feedId` becomes
//      `undefined === undefined`, which is TRUE. The shared-feed dedupe property
//      those gates exist to hold is then not tested at all, and the gate reports
//      a pass forever. `gate-subs`, `gate-kick-refresh` and
//      `gate-reddit-subreddit-add` each carried one of these.
//
// So this helper restores the OLD SHAPE from the new mechanism: enqueue, poll the
// `feed-adds` doc to a terminal status the way `pollFeedAdd` does client-side,
// then read the real values back off the terminal doc. A caller keeps asserting
// on `feedId` / `subscriptionId` / `reused` and the assertion means what it meant
// before. Restoring the shape is the point: an assertion that reads a real id
// again is an assertion that can fail again.
//
// `feedId` IS NOT ON THE DOC. `feed-adds` stores `subscriptionId` and `reused`,
// not the feed, so the feed is read from the subscription. That extra hop is the
// only reason this is a module rather than four lines inlined per gate.

/**
 * The maximum a caller waits for the background add, in milliseconds.
 *
 * The job's worst case is three sequential outbound fetches at
 * `FETCH_TIMEOUT_MS = 10_000` for page-URL autodiscovery, plus queue latency,
 * which is what `pollFeedAdd` sizes its own 30 x 2s minute against. Gates poll
 * FASTER (twice a second) than the UI does, because a gate is not rendering
 * anything between ticks and a tighter loop keeps a suite's wall clock down.
 */
const DEFAULT_TRIES = 120
const DEFAULT_INTERVAL_MS = 500

/**
 * Add a feed and return once the background job has reached a terminal status.
 *
 * `call(method, path, body)` performs one authenticated request against the app
 * and resolves to the parsed JSON body (or null for a non-JSON answer). The
 * adapters below build one for the two shapes the gates use; a gate with its own
 * request plumbing can pass any function of that signature.
 *
 * Resolves to the pre-job response shape, plus the new fields:
 *
 *   { ok, addId, status, subscriptionId, reused, feedId, error, durationMs, polls }
 *
 * `ok` is true only for a doc that reached `done`, so it means SUBSCRIBED again,
 * exactly as it did before the job existed. A rejected enqueue, a `failed` doc
 * and a poll that runs out of tries are all `{ ok: false, error }`.
 */
export async function addFeedAndWait(
  call,
  url,
  { postLimit, tries = DEFAULT_TRIES, intervalMs = DEFAULT_INTERVAL_MS, resolveFeedId = true } = {},
) {
  const body = postLimit === undefined ? { url } : { url, postLimit }
  const enqueued = await call('POST', '/app-feeds/add', body)

  // A rejected enqueue (401, 400) never produces a doc, so there is nothing to
  // poll. Report it in the terminal shape rather than throwing: several callers
  // assert on `ok` being false for exactly these cases.
  if (!enqueued?.ok || !enqueued?.addId) {
    return {
      ok: false,
      addId: undefined,
      status: 'not-queued',
      error: enqueued?.error ?? 'the add was not enqueued',
      polls: 0,
    }
  }

  const addId = String(enqueued.addId)

  for (let i = 0; i < tries; i++) {
    // Payload's own REST endpoint on the collection, gated `ownerOnly`, which is
    // what `pollFeedAdd` reads. No custom route to keep in step with.
    const doc = await call('GET', `/api/feed-adds/${addId}`)

    if (doc?.status === 'done' || doc?.status === 'failed') {
      const subscriptionId = doc.subscriptionId != null ? String(doc.subscriptionId) : undefined

      // `timestamps: true` on the collection, and the job writes the terminal
      // status as its LAST act, so this is the job's own duration and does not
      // include this loop's polling granularity. That distinction is load-bearing
      // for `gate-reddit-subreddit-add`, which proves a subreddit add never
      // contacted Reddit by how long the add took: measured on the poll, the
      // number would be a property of `intervalMs` instead of the product.
      const createdAt = Date.parse(doc.createdAt ?? '')
      const updatedAt = Date.parse(doc.updatedAt ?? '')
      const durationMs = Number.isFinite(createdAt) && Number.isFinite(updatedAt) ? updatedAt - createdAt : undefined

      let feedId
      if (resolveFeedId && subscriptionId) {
        // `depth=0` keeps `feed` a bare id. At the default depth it comes back as
        // the whole populated Feed doc and `String(sub.feed)` would be
        // "[object Object]", which compares equal to itself and would reintroduce
        // the vacuous-comparison bug this module exists to remove.
        const sub = await call('GET', `/api/subscriptions/${subscriptionId}?depth=0`)
        if (sub?.feed != null) feedId = String(sub.feed)
      }

      return {
        ok: doc.status === 'done',
        addId,
        status: doc.status,
        subscriptionId,
        reused: Boolean(doc.reused),
        feedId,
        // The server's reason verbatim, as the UI renders it.
        error: doc.status === 'failed' ? doc.error : undefined,
        durationMs,
        polls: i + 1,
      }
    }

    await new Promise((r) => setTimeout(r, intervalMs))
  }

  return {
    ok: false,
    addId,
    status: 'timeout',
    error: `the add did not reach a terminal status within ${(tries * intervalMs) / 1000}s`,
    polls: tries,
  }
}

/** A `call` backed by a Playwright `APIRequestContext` (browser context cookies). */
export const playwrightCall =
  (requestCtx, base) =>
  async (method, path, body) => {
    const res =
      method === 'GET'
        ? await requestCtx.get(`${base}${path}`)
        : await requestCtx.post(`${base}${path}`, { data: body ?? {} })
    return res.json().catch(() => null)
  }

/**
 * A `call` backed by plain `fetch` with fixed headers.
 *
 * Covers both auth shapes the non-Playwright gates use: `{ Cookie }` from an OTP
 * login, and `{ Authorization: 'JWT …' }` from a token.
 */
export const headerCall =
  (base, headers) =>
  async (method, path, body) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    })
    return res.json().catch(() => null)
  }
