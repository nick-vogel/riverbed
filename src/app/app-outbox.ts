import { createFileRoute } from '@tanstack/react-router'
import type { Where } from 'payload'

import type { Feed, Item, Save } from '../payload-types'
import { SAVES_RENDERED_MARKDOWN_MAX } from '../lib/captureLimits'
import { FEED_URL_MAX } from '../lib/feedUrlLimit'

// GET /app-outbox — Token-authenticated (see src/lib/outboxAuth.ts). Lists this
// token's user's pending (ackedAt not set) saves as the shape docs/outbox-api.md
// documents: id, renderedMarkdown, suggestedFilename, createdAt.
//
// The BODY is rendered HERE, at read time, not at save time. That is the whole
// point of the capture-format work: `saves.renderedMarkdown` is a snapshot
// frozen when the save was made, so before this a template change — or a
// format change we ship — could never reach an already-pending capture. Now a
// bridge client polls and gets the current format.
//
// `suggestedFilename` deliberately stays SAVE-TIME and frozen. It is served
// straight from the stored column and never recomputed, because a filename
// that changed between polls would make a bridge client write the same capture
// to two different files.

// Page size. Was `pagination: false` (unbounded) — a user with thousands of
// pending saves would have had the lot rendered into one response.
//
// Every entry in a response is rendered live, apart from the snapshot cases in
// `renderEntry`, so this number is also the per-request conversion bound. Conversion
// runs on a worker thread (`articleWorker.ts`), but the response waits for all of it,
// which is why the page is small.
//
// An earlier revision kept a 200-entry page and live-rendered only the first
// 50, serving stored snapshots for the tail. That was wrong in a way worth
// recording: acked entries are never re-delivered, so a user who fixed their
// template and then drained 120 pending entries in one poll would have received
// entries 51-120 in the OLD format permanently. Making the page limit and the
// render limit the same number means an entry is never served stale for its place
// in the list — the tail is reached by acking and polling again, which is the drain
// model the API documents anyway. The exceptions are in `renderEntry`: an article
// that is gone or cannot be converted in time comes from its snapshot.
const PAGE_LIMIT = 50

// A site that answers 429 or 503 may answer with the page later, so the entry waits. A
// site that is gone for good can answer the same way, so it does not wait for ever.
const REFUSED_POLLS_MAX = 5

export const Route = createFileRoute('/app-outbox')({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const { authenticateOutboxToken } = await import('../lib/outboxAuth')
        const auth = await authenticateOutboxToken(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        // Counted so a gate can assert the fan-out is CONSTANT rather than
        // per-entry. An N+1 returns byte-identical output to a batched read,
        // so no assertion on the response body can tell them apart.
        let finds = 0

        // 1 — the caller's own pending saves, through their own access.
        const readPending = async (...only: Where[]) => {
          finds += 1
          const { docs } = await payload.find({
            collection: 'saves',
            where: { and: [{ user: { equals: user.id } }, { ackedAt: { exists: false } }, ...only] },
            depth: 0,
            limit: PAGE_LIMIT,
            // Oldest first: drain order. The sibling reader route sorts
            // '-createdAt' for display; copying that here would silently reverse
            // the order a bridge client writes captures in.
            //
            // `id` is a tiebreaker, not decoration: MongoDB's sort is not stable
            // on equal keys, so two saves created in the same millisecond would
            // otherwise have unspecified relative order between polls — making
            // "two unchanged polls are byte-identical" true by observation rather
            // than by construction, and only at the page boundary would it bite.
            sort: ['createdAt', 'id'],
            overrideAccess: false,
            req,
          })
          return docs
        }
        let pending = await readPending()

        // 2 — the caller's template, once for the whole page.
        finds += 1
        const templateRes = await payload.find({
          collection: 'capture-templates',
          where: { user: { equals: user.id } },
          limit: 1,
          depth: 0,
          overrideAccess: false,
          req,
        })
        const templateDoc = templateRes.docs[0]

        const idOf = (value: unknown): string | null => {
          if (value === null || value === undefined) return null
          if (typeof value === 'object') {
            const nested = (value as { id?: unknown }).id
            return nested === undefined || nested === null ? null : String(nested)
          }
          return String(value)
        }

        const itemIds = [
          ...new Set(pending.map((s) => idOf(s.item)).filter((id): id is string => id !== null)),
        ]

        // 3 — the items, BY ID ONLY, with ids sourced from the caller's own
        // saves rows.
        //
        // THE ACCESS EXCEPTION. `overrideAccess: true` is justified by "owning
        // the save authorizes reading what it points at" — which holds only
        // because writing `saves.item` is itself constrained (the
        // constrainSaveItem hook on the collection). Without that hook this
        // read would be an information-disclosure hole, so the two ship
        // together and must stay together.
        //
        // `canReadItem` is deliberately NOT widened. Widening it would satisfy
        // a naive version of this requirement while silently changing what
        // /api/items returns for the reader's own views — which is exactly why
        // the gate asserts an unsubscribed item DISAPPEARS from /api/items
        // while still rendering here.
        const itemsById = new Map<string, Item>()
        const readItems = async () => {
          if (itemIds.length === 0) return
          finds += 1
          const items = await payload.find({
            collection: 'items',
            where: { id: { in: itemIds } },
            depth: 0,
            limit: itemIds.length,
            overrideAccess: true,
            req,
          })
          for (const item of items.docs as Item[]) itemsById.set(String(item.id), item)
        }
        await readItems()

        // 4 — the feeds those items belong to, same exception, same reasoning.
        // This half matters as much as the item half: `{{source}}` is the feed
        // title, so covering only items renders a capture with an empty source
        // line while still looking like it worked.
        const feedIds = [
          ...new Set(
            [...itemsById.values()].map((item) => idOf(item.feed)).filter((id): id is string => id !== null),
          ),
        ]
        const feedsById = new Map<string, Feed>()
        if (feedIds.length > 0) {
          finds += 1
          const feeds = await payload.find({
            collection: 'feeds',
            where: { id: { in: feedIds } },
            depth: 0,
            limit: feedIds.length,
            overrideAccess: true,
            req,
          })
          for (const feed of feeds.docs as Feed[]) feedsById.set(String(feed.id), feed)
        }

        const { truncateRendered } = await import('../lib/articleToMarkdown')
        const { getConvertedMarkdown } = await import('../lib/conversionCache')
        const { settleNote, settleStoredNote, settleValues } = await import('../lib/settleNote')
        const { deriveExtractionState, renderCaptureBody } = await import('../lib/captureTemplate')
        const { EXTRACTION_BUDGET_MS } = await import('../lib/boundedExtraction')
        const { extractArticle } = await import('../lib/extraction')
        const { hostGroupOf } = await import('../lib/feedFetcher')
        const { cacheExtractionResult, clampExtractedHtml } = await import('../lib/itemExtractionCache')
        const { getDomain } = await import('tldts')

        let busy = false
        const refusedSites = new Set<string>()
        const crowdedSites = new Set<string>()
        const siteOf = (url: string) => (url.length <= FEED_URL_MAX && URL.canParse(url) ? hostGroupOf(new URL(url).hostname) : url)
        const markRefused = (site: string, refusedBy: string | undefined) => {
          const refuser = refusedBy ? siteOf(refusedBy) : site
          refusedSites.add(refuser)
          const domain = getDomain(refuser)
          if (domain && domain === getDomain(site)) refusedSites.add(site)
        }

        const itemOf = (save: Save) => itemsById.get(idOf(save.item) ?? '')

        // `articlePending` means that the server was too busy to extract the article, the
        // site refused for now, or the article could not be stored. That article is
        // extracted here, before the entry is delivered.
        const waitsForArticle = (save: Save, item: Item) =>
          Boolean(save.articlePending && !save.articleMarkdown && item.extractionStatus !== 'ok' && item.url)

        const tried = new Set<string>()
        const notStored = new Map<string, Pick<Item, 'extractionStatus' | 'extractedHtml' | 'extractedAt'>>()
        let asked = false

        const getArticle = async (save: Save) => {
          const item = itemOf(save)
          // One busy answer is enough: each further try could wait a whole budget.
          if (busy || !item?.url || !waitsForArticle(save, item)) return
          const site = siteOf(item.url)
          const refusedPolls = (save.refusedPolls ?? 0) + 1
          const lastTry = refusedPolls >= REFUSED_POLLS_MAX
          const countRefusal = () =>
            payload
              .update({ collection: 'saves', id: save.id, data: { refusedPolls }, overrideAccess: false, req })
              .catch(() => null)
          if (refusedSites.has(site) && !lastTry) {
            await countRefusal()
            return
          }
          if (crowdedSites.has(site)) return
          asked = true
          const result = await extractArticle(item.url, String(user.id), AbortSignal.timeout(EXTRACTION_BUDGET_MS))
          if (result.status === 'failed' && result.refused) {
            markRefused(site, result.refusedBy)
            if (!lastTry) {
              await countRefusal()
              return
            }
          } else if (result.status === 'failed' && result.retryable) {
            if (result.queued) crowdedSites.add(site)
            else busy = true
            return
          }

          tried.add(String(save.id))
          const { cached, stored: written } = await cacheExtractionResult(payload, req, String(item.id), result, item.url)
          if (written) itemsById.set(String(item.id), { ...item, ...written })
          if (cached) {
            // A mark that could not be cleared costs one more try on the next poll.
            await payload
              .update({ collection: 'saves', id: save.id, data: { articlePending: false }, overrideAccess: false, req })
              .catch(() => null)
          } else {
            notStored.set(String(item.id), {
              extractionStatus: result.status,
              extractedHtml: result.status === 'ok' ? clampExtractedHtml(result.html, item.url) : null,
              extractedAt: new Date().toISOString(),
            })
          }
        }

        const renderEntry = async (save: Save) => {
          const stored = {
            id: save.id,
            renderedMarkdown: save.renderedMarkdown,
            suggestedFilename: save.suggestedFilename,
            createdAt: save.createdAt,
          }

          const item = itemOf(save)
          const feedId = idOf(item?.feed)
          const feed = feedId ? feedsById.get(feedId) : undefined

          const values = { title: item?.title ?? '', url: item?.url ?? '', source: feed?.title ?? '' }
          const render = (content: string, written: typeof values, extractionStatus: Item['extractionStatus']) => {
            const { markdown } = renderCaptureBody(templateDoc?.body, {
              ...written,
              published: item?.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : '',
              why: save.why,
              // From the save's own createdAt, NEVER a fresh Date: `new Date()`
              // here would make two identical polls return different bytes for
              // any template naming {{savedAt}}.
              savedAt: save.createdAt,
              content,
              extraction: deriveExtractionState({ extractionStatus, hasUrl: Boolean(item?.url), content }),
            })
            // Re-applied at render, not inherited from the save. Read-time
            // rendering is what makes format changes retroactive, and it is also
            // what removes the save-time bound from the equation: an entry whose
            // snapshot was truncated under one template gets re-rendered here
            // under another. Bounding at the same cap is what keeps the snapshot
            // and the live render interchangeable for a bridge client.
            return truncateRendered(markdown, SAVES_RENDERED_MARKDOWN_MAX, item?.url ?? '')
          }
          // A snapshot can be older than the check, and there is no article to render it from.
          // While the check gets no fair try, the entry waits, as it does for a conversion.
          const asStored = async () => {
            const bare = settleValues(values, '', (content, written) => render(content, written, 'none'))
            const settled = await settleStoredNote(save.renderedMarkdown ?? '', bare, String(user.id))
            return settled === undefined ? null : { ...stored, renderedMarkdown: settled || stored.renderedMarkdown }
          }

          // The item genuinely could not be loaded — deleted, most likely
          // (items.delete is isAdmin). Serve the snapshot rather than erroring
          // or dropping the entry: a bridge client must still be able to drain
          // a capture whose source article is gone.
          if (!item) return asStored()

          // RECORDED DECISION, not an oversight. When the item loads but
          // carries no extracted HTML while the stored snapshot does contain
          // the article, the live render (header only) still wins.
          //
          // Preferring the snapshot whenever live content is empty was
          // considered and rejected: it would pin every legitimately
          // unextractable capture (a paywalled or dead URL, where an empty body
          // is the honest answer) to its save-time snapshot forever, so a
          // template change could never reach exactly the entries most likely
          // to need re-rendering.
          //
          // A save whose article could still be had is another case. It waits.
          if (waitsForArticle(save, item) && !tried.has(String(save.id))) return null

          const html = item.extractionStatus === 'ok' ? item.extractedHtml ?? '' : ''
          const converted = html
            ? await getConvertedMarkdown(String(item.id), item.extractedAt, html, String(user.id))
            : ''

          // The conversion never got a fair try, because the server was busy. A client
          // acks what it is given and an acked entry never comes back, so a body
          // without its article would be permanent. The entry is left out of this
          // response instead, and stays pending for the next poll.
          if (converted === undefined) return null

          const heldArticle = converted ? null : save.articleMarkdown
          const content = heldArticle || converted

          // The article is there and its conversion was stopped, so a live render
          // would drop a body the snapshot may well hold. This is not the case the
          // decision above is about: there, an empty body is the honest answer.
          if (content === null) return asStored()

          const renderedMarkdown = await settleNote(
            { markdown: content, html: heldArticle ? null : html, owner: String(user.id), values },
            (article, written) => render(article, written, heldArticle ? 'ok' : item.extractionStatus),
          )
          return renderedMarkdown === undefined ? null : { ...stored, renderedMarkdown }
        }

        // One at a time. All at once, they would wait for each other, because an owner
        // has one job running at a time, and the last ones would run out of time.
        for (const save of pending) await getArticle(save)

        // The pages can take minutes, and the client acks what it gets. Read once, an
        // article or a why that was stored in that time would never arrive.
        if (asked) {
          pending = await readPending({ id: { in: pending.map((save) => save.id) } })
          await readItems()
          for (const [id, extraction] of notStored) {
            const item = itemsById.get(id)
            if (item && item.extractionStatus !== 'ok') itemsById.set(id, { ...item, ...extraction })
          }
        }

        const items = []
        for (const save of pending) {
          // Where every answer is kept, no await below gives way, and the page would hold the server.
          await new Promise((resolve) => setImmediate(resolve))
          const entry = await renderEntry(save)
          if (entry) items.push(entry)
        }

        return Response.json(
          { ok: true, items },
          // Diagnostic only, and the only way to prove the fan-out is bounded:
          // a per-entry find returns exactly the same bytes as a batched one.
          { headers: { 'X-Riverbed-Finds': String(finds) } },
        )
      },
    },
  },
})
