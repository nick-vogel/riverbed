import { createFileRoute } from '@tanstack/react-router'

import { SAVES_RENDERED_MARKDOWN_MAX } from '../lib/captureLimits'
import { createOrRecoverFromRace } from '../lib/createOrRecoverFromRace'
import { cacheExtractionResult, clampExtractedHtml } from '../lib/itemExtractionCache'

// POST /app-save { itemId, why } — save-with-required-why; the "keep"
// transition AC 16 leaves open for triage-mode items after Phase 4, but
// available for river-mode items too (AC 21 isn't mode-specific).
//
// Write order (binding, see the plan's "Access + reuse boundaries"):
// item-states first (via the shared applyItemStateAction, already race-safe),
// Saves second. If the Saves write fails after item-states succeeded, this
// returns a 500; the item is left read with no outbox entry — a low-risk,
// self-healing-on-retry window, safe to retry because Saves is idempotent
// (unique (user, item) index; a retry with no existing row is an ordinary
// first-time create, not a collision).
export const Route = createFileRoute('/app-save')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        let body: { itemId?: string; why?: string } = {}
        try {
          body = await request.json()
        } catch {
          /* fallthrough */
        }
        const itemId = body.itemId
        const why = body.why?.trim()
        if (!itemId || !why) {
          return Response.json({ ok: false, error: 'itemId and a non-empty why are required' }, { status: 400 })
        }

        // depth: 1 to populate `feed` for the source token — own read,
        // caller-scoped access, independent of applyItemStateAction's own
        // (depth: 0) access check below, matching this repo's per-route
        // pattern of each route confirming access on its own terms.
        const item = await payload.findByID({ collection: 'items', id: itemId, depth: 1, overrideAccess: false, req }).catch(() => null)
        if (!item) return Response.json({ ok: false, error: 'not found' }, { status: 404 })

        const { applyItemStateAction } = await import('./app-items.mark')
        const stateResult = await applyItemStateAction(payload, req, user, itemId, 'save')
        if (!stateResult.ok) return Response.json({ ok: false, error: stateResult.error }, { status: stateResult.status })

        const feed = typeof item.feed === 'object' && item.feed ? item.feed : null
        const savedAt = new Date()
        const published = item.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : ''

        const templateRes = await payload.find({
          collection: 'capture-templates',
          where: { user: { equals: user.id } },
          limit: 1,
          depth: 0,
          pagination: false,
          overrideAccess: false,
          req,
        })
        const templateDoc = templateRes.docs[0]
        const template = templateDoc ? { body: templateDoc.body, filenamePattern: templateDoc.filenamePattern } : null

        // Extraction on demand, so a capture carries the article rather than
        // just a link to it. Bounded on the WHOLE attempt (~5s): a save must
        // return promptly. When the server was too busy to try properly, the site
        // refused for now, or the article could not be stored on the item, the save is
        // marked and the outbox gets the article before it delivers.
        let extractedHtml = item.extractionStatus === 'ok' ? item.extractedHtml ?? null : null
        let extractionStatus: string | null | undefined = item.extractionStatus
        let articlePending = false
        let articleMarkdown: string | null = null
        let storedArticle: { extractedAt?: string | null } | undefined = extractedHtml ? item : undefined
        if (!extractedHtml && item.url) {
          const { extractArticleBounded } = await import('../lib/boundedExtraction')
          const result = await extractArticleBounded(item.url, String(user.id))
          extractionStatus = result.status === 'ok' ? 'ok' : 'failed'
          articlePending = result.status === 'failed' && result.retryable
          if (result.status === 'ok') {
            // Clamped to what the item field can actually hold, and the SAME
            // clamped string is used for this request's conversion. If the
            // snapshot were rendered from the full HTML while the item stored
            // a clamped copy, the save-time body and every later read-time
            // render would disagree — and the design depends on those two being
            // interchangeable for a bridge client.
            extractedHtml = clampExtractedHtml(result.html, item.url)
          }

          // Best-effort, and it MUST be. The length failure is now prevented by
          // the clamp rather than caught (an over-cap write used to be swallowed,
          // leaving the item with no HTML and costing every future poll its
          // article body); the guard covers everything else that can fail a
          // write. The outbox renders from the item, so a lost article marks the save.
          if (!articlePending) {
            const { cached, stored } = await cacheExtractionResult(
              payload,
              req,
              itemId,
              result.status === 'ok' && extractedHtml ? { status: 'ok', html: extractedHtml } : { status: 'failed' },
              item.url,
            )
            articlePending = result.status === 'ok' && !cached
            storedArticle = stored
          }
        }

        // On the worker, under the same limit as the extraction above and with a
        // budget of its own. The outbox shares the conversion of an article that is
        // stored; one that is not stored has no key for it. A conversion that is stopped
        // does not fail the save. The note says that the article is missing, and
        // `extractionStatus` changes for this snapshot only: the item stays `ok`, and a
        // later poll converts it again when the conversion got no fair try.
        const { conversionStoppedNote, truncateRendered } = await import('../lib/articleToMarkdown')
        const { withoutSpots } = await import('../lib/noteCheck')
        const { settleNote, settleValues } = await import('../lib/settleNote')
        const owner = String(user.id)
        let content = ''
        if (extractedHtml) {
          let converted: string | null | undefined
          if (storedArticle) {
            const { getConvertedMarkdown } = await import('../lib/conversionCache')
            converted = await getConvertedMarkdown(String(item.id), storedArticle.extractedAt, extractedHtml, owner)
          } else {
            const { runArticleJob } = await import('../lib/articleWorker')
            const { EXTRACTION_BUDGET_MS } = await import('../lib/boundedExtraction')
            const job = await runArticleJob({ kind: 'convert', html: extractedHtml }, { owner, budgetMs: EXTRACTION_BUDGET_MS })
            converted = job.status === 'ok' ? job.output : null
          }
          if (typeof converted === 'string') {
            content = converted
            if (!storedArticle && converted) {
              const cut = (article: string) => truncateRendered(article, SAVES_RENDERED_MARKDOWN_MAX, item.url ?? '')
              articleMarkdown = (await settleNote({ markdown: converted, html: extractedHtml, owner }, cut)) ?? cut(withoutSpots(converted))
              articlePending = false
            }
          } else {
            content = conversionStoppedNote(item.url ?? '')
            extractionStatus = 'failed'
          }
        }

        // Idempotency: unique (user, item) index on `saves`. A second save on
        // an already-saved item UPDATES rather than duplicates — re-render
        // with the new why, overwrite renderedMarkdown/why, leave ackedAt
        // untouched (an already-acked entry must not be resurrected to
        // "pending" by an edit — that would re-deliver an outbox entry a
        // bridge client already drained).
        const existingSave = await payload.find({
          collection: 'saves',
          where: { and: [{ user: { equals: user.id } }, { item: { equals: itemId } }] },
          limit: 1,
          depth: 0,
          pagination: false,
          overrideAccess: false,
          req,
        })
        const heldArticle = existingSave.docs[0]?.articleMarkdown
        if (heldArticle && (!content || extractionStatus === 'failed')) {
          content = heldArticle
          extractionStatus = 'ok'
          extractedHtml = null
        }

        const { deriveExtractionState, renderCapture } = await import('../lib/captureTemplate')
        const values = { title: item.title ?? '', url: item.url ?? '', source: feed?.title ?? '' }
        const capture = (article: string, written = values) =>
          renderCapture(
            template,
            {
              ...written,
              published,
              why,
              savedAt: savedAt.toISOString(),
              content: article,
              extraction: deriveExtractionState({
                extractionStatus,
                hasUrl: Boolean(item.url),
                content: article,
              }),
            },
            savedAt,
          )
        const { filename, usedFallback } = capture(content)

        // The stored snapshot has to fit the field it is stored in. Now that
        // the default template carries {{content}}, a long article renders past
        // the cap, and Payload's maxLength failure is a 500 ON THE SAVE — the
        // one outcome this route promises cannot happen. Same constant, same
        // function, as the read-time render in GET /app-outbox.
        const render = (article: string, written: typeof values) =>
          truncateRendered(capture(article, written).markdown, SAVES_RENDERED_MARKDOWN_MAX, item.url ?? '')
        // This snapshot waits for no worker: when none is free, its article goes in the safest form.
        const rendered =
          (await settleNote({ markdown: content, html: extractedHtml, owner, values }, render)) ??
          settleValues(values, withoutSpots(content), render)

        // `suggestedFilename` is FROZEN at the first save and is the one field
        // an edit must not touch. It is rendered from `new Date()`, so
        // recomputing it on a re-save moves it by however long elapsed — and a
        // bridge client that polled before the edit and after it would write
        // the SAME capture to two different files. The body is safe to
        // re-render precisely because it is re-rendered at read time anyway;
        // the filename is not, which is why it stays save-time and frozen.
        // Both the create and the update write `renderedMarkdown` from this one
        // object, so the single truncation above covers both writes.
        const keepFilename = (doc?: { suggestedFilename?: string | null; articleMarkdown?: string | null }) => ({
          why,
          renderedMarkdown: rendered,
          articlePending,
          refusedPolls: 0,
          articleMarkdown: articleMarkdown ?? doc?.articleMarkdown ?? null,
          suggestedFilename: doc?.suggestedFilename || filename,
        })
        const patch = keepFilename(existingSave.docs[0])
        let saveDoc
        if (existingSave.docs[0]) {
          try {
            saveDoc = await payload.update({ collection: 'saves', id: existingSave.docs[0].id, data: patch, depth: 0, overrideAccess: false, req })
          } catch {
            // NOT a race recovery, and deliberately not routed through one: an
            // update cannot collide with the unique (user, item) index, so
            // there is no winner to re-find and a second identical attempt
            // would fail identically. What this catches is the save being
            // deleted between the find above and this write, and the route's
            // answer to a failed Saves write is the JSON 500 its header
            // promises. The handler has no outer catch, so without this the
            // promise is broken by an exception escaping the route.
            return Response.json({ ok: false, error: 'save write failed' }, { status: 500 })
          }
        } else {
          const attempt = await createOrRecoverFromRace(payload, {
            collection: 'saves',
            where: { and: [{ user: { equals: user.id } }, { item: { equals: itemId } }] },
            create: { user: user.id, item: itemId, ...patch },
            depth: 0,
            overrideAccess: false,
            req,
          })
          if (!attempt.doc) return Response.json({ ok: false, error: 'save write failed' }, { status: 500 })
          // The row that won the race already has a filename; keep ITS one, not
          // the one this request rendered, or the loser of a double-submit
          // would rewrite the winner's filename.
          saveDoc = attempt.recovered
            ? await payload.update({
                collection: 'saves',
                id: attempt.doc.id,
                data: keepFilename(attempt.doc),
                depth: 0,
                overrideAccess: false,
                req,
              })
            : attempt.doc
        }

        return Response.json({
          ok: true,
          state: stateResult.doc,
          save: { id: saveDoc.id, suggestedFilename: saveDoc.suggestedFilename, usedFallbackTemplate: usedFallback },
        })
      },
    },
  },
})
