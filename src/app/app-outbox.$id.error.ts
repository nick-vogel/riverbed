import { createFileRoute } from '@tanstack/react-router'

// POST /app-outbox/:id/error — Token-authenticated (mirrors app-outbox.$id.ack).
// A bridge client that pulled a pending save but could NOT complete it (e.g. it
// failed to write the file to the vault) reports the failure here with a
// reason; this sets `Saves.syncError` so the reader can surface an error state
// with a Retry affordance. This is the ONLY origin of an error in Riverbed's
// pull-based model — the server never attempts delivery itself, so it can't
// observe a failure. Setting an error does NOT remove the entry from the
// pending list (`GET /app-outbox` excludes only acked entries), so the client
// naturally retries it on its next poll; the reason is purely informational for
// the reader. Idempotent: reporting again just overwrites the reason. Reporting
// on an already-acked entry is a no-op (a completed save can't be in error).
// That rule and the ownership 404 live in `updateUnackedSave`.
export const Route = createFileRoute('/app-outbox/$id/error')({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { id: string } }) => {
        const { authenticateOutboxToken } = await import('../lib/outboxAuth')
        const auth = await authenticateOutboxToken(request)
        if (auth instanceof Response) return auth
        const { payload, req } = auth

        let body: { reason?: unknown } = {}
        try {
          body = await request.json()
        } catch {
          /* fallthrough */
        }
        const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1_000) : ''
        if (!reason) return Response.json({ ok: false, error: 'reason required' }, { status: 400 })

        const { updateUnackedSave } = await import('../lib/updateUnackedSave')
        const found = await updateUnackedSave(payload, req, params.id, { syncError: reason })
        if (!found) return Response.json({ ok: false, error: 'not found' }, { status: 404 })

        return Response.json({ ok: true })
      },
    },
  },
})
