import { createFileRoute } from '@tanstack/react-router'

// POST /app-outbox/:id/ack — Token-authenticated. Idempotent: acking an
// already-acked entry is a no-op 200, not an error, since a bridge client
// retrying a dropped ack response must not fail. Both that rule and the
// ownership 404 live in `updateUnackedSave`.
export const Route = createFileRoute('/app-outbox/$id/ack')({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { id: string } }) => {
        const { authenticateOutboxToken } = await import('../lib/outboxAuth')
        const auth = await authenticateOutboxToken(request)
        if (auth instanceof Response) return auth
        const { payload, req } = auth

        const { updateUnackedSave } = await import('../lib/updateUnackedSave')
        const found = await updateUnackedSave(payload, req, params.id, { ackedAt: new Date().toISOString() })
        if (!found) return Response.json({ ok: false, error: 'not found' }, { status: 404 })

        return Response.json({ ok: true })
      },
    },
  },
})
