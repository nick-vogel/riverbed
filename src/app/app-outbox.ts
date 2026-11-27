import { createFileRoute } from '@tanstack/react-router'

import type { Feed, Item } from '../payload-types'
import { SAVES_RENDERED_MARKDOWN_MAX } from '../lib/captureLimits'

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
// EVERY entry in a response is rendered live, so this number is also the
// per-request conversion bound. Conversion is superlinear in article size and
// synchronous, and Node is single-threaded, so an unbounded cold page blocks
// every other request too: measured 2026-07-25 at ~9ms for a typical 120k
// article and ~127ms for a 1.34MB one, i.e. ~25s for a cold page of 200 versus
// ~6s at 50.
//
// An earlier revision kept a 200-entry page and live-rendered only the first
// 50, serving stored snapshots for the tail. That was wrong in a way worth
// recording: acked entries are never re-delivered, so a user who fixed their
// template and then drained 120 pending entries in one poll would have received
// entries 51-120 in the OLD format permanently. Making the page limit and the
// render limit the same number means an entry is never served stale — the tail
// is reached by acking and polling again, which is the drain model the API
// documents anyway.
const PAGE_LIMIT = 50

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
        finds += 1
        const pending = await payload.find({
          collection: 'saves',
          where: { and: [{ user: { equals: user.id } }, { ackedAt: { exists: false } }] },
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
          ...new Set(pending.docs.map((s) => idOf(s.item)).filter((id): id is string => id !== null)),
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
        if (itemIds.length > 0) {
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
        const { deriveExtractionState, renderCaptureBody } = await import('../lib/captureTemplate')

        const items = pending.docs.map((save) => {
          const stored = {
            id: save.id,
            renderedMarkdown: save.renderedMarkdown,
            suggestedFilename: save.suggestedFilename,
            createdAt: save.createdAt,
          }

          const itemId = idOf(save.item)
          const item = itemId ? itemsById.get(itemId) : undefined

          // The item genuinely could not be loaded — deleted, most likely
          // (items.delete is isAdmin). Serve the snapshot rather than erroring
          // or dropping the entry: a bridge client must still be able to drain
          // a capture whose source article is gone.
          if (!item) return stored

          // RECORDED DECISION, not an oversight. When the item loads but
          // carries no extracted HTML while the stored snapshot does contain
          // the article, the live render (header only) still wins. That is
          // reachable only if the save-time cache write failed for a reason
          // OTHER than length — a transient database error — since the length
          // case is now clamped rather than swallowed.
          //
          // Preferring the snapshot whenever live content is empty was
          // considered and rejected: it would pin every legitimately
          // unextractable capture (a paywalled or dead URL, where an empty body
          // is the honest answer) to its save-time snapshot forever, so a
          // template change could never reach exactly the entries most likely
          // to need re-rendering. The transient case self-heals on any later
          // save or open of the item.

          const feedId = idOf(item.feed)
          const feed = feedId ? feedsById.get(feedId) : undefined

          const html = item.extractionStatus === 'ok' ? item.extractedHtml ?? '' : ''
          const content = html
            ? getConvertedMarkdown(String(item.id), item.extractedAt, html)
            : ''

          const { markdown } = renderCaptureBody(templateDoc?.body, {
            title: item.title ?? '',
            url: item.url ?? '',
            source: feed?.title ?? '',
            published: item.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : '',
            why: save.why,
            // From the save's own createdAt, NEVER a fresh Date: `new Date()`
            // here would make two identical polls return different bytes for
            // any template naming {{savedAt}}.
            savedAt: save.createdAt,
            content,
            extraction: deriveExtractionState({
              extractionStatus: item.extractionStatus,
              hasUrl: Boolean(item.url),
              content,
            }),
          })

          // Re-applied at render, not inherited from the save. Read-time
          // rendering is what makes format changes retroactive, and it is also
          // what removes the save-time bound from the equation: an entry whose
          // snapshot was truncated under one template gets re-rendered here
          // under another. Bounding at the same cap is what keeps the snapshot
          // and the live render interchangeable for a bridge client.
          return {
            ...stored,
            renderedMarkdown: truncateRendered(markdown, SAVES_RENDERED_MARKDOWN_MAX, item.url ?? ''),
          }
        })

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
