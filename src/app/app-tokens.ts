import { createFileRoute } from '@tanstack/react-router'

// POST /app-tokens { label } — creates an outbox-scoped API token. `label` is
// required and trimmed; a missing or blank one is a 400. The raw
// token is generated server-side and returned exactly once in this response;
// only its sha256 hash is persisted (src/collections/ApiTokens.ts). Revoking
// a token is a plain field update (PATCH /api/api-tokens/:id { revokedAt })
// through Payload's own generated REST endpoint — ownerOnly + forceOwnUser
// already scope it, so no custom revoke route is needed.
export const Route = createFileRoute('/app-tokens')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const { authenticateAppRoute } = await import('../lib/appRouteAuth')
        const auth = await authenticateAppRoute(request)
        if (auth instanceof Response) return auth
        const { payload, user, req } = auth

        // `unknown`, not `{ label?: string }`. A JSON body is whatever the
        // caller sent: `null`, a bare string and an array all parse fine, and
        // the old annotation asserted a shape the parser never checked.
        let body: unknown = {}
        try {
          body = await request.json()
        } catch {
          /* fallthrough */
        }

        // The label is REQUIRED, and enforced here rather than only in the UI.
        // A token is identified solely by its label once it is in the list, so
        // an unlabeled one makes revocation guesswork. A rule that lives only
        // in the dialog is not a rule, it is a suggestion that a direct POST
        // (or the next client) ignores. Trimmed, so whitespace is not a name.
        //
        // Read through an optional chain: a literal `null` body parses to
        // `null`, and `null.label` THROWS, turning a malformed request into a
        // 500 instead of the 400 it deserves.
        const raw = (body as { label?: unknown } | null)?.label
        const label = typeof raw === 'string' ? raw.trim() : ''
        if (!label) return Response.json({ ok: false, error: 'label is required' }, { status: 400 })

        const { randomBytes, createHash } = await import('node:crypto')
        const rawToken = `rvbd_${randomBytes(32).toString('hex')}`
        const tokenHash = createHash('sha256').update(rawToken).digest('hex')

        const doc = await payload.create({
          collection: 'api-tokens',
          data: { user: user.id, tokenHash, label },
          overrideAccess: false,
          req,
        })

        return Response.json({ ok: true, token: rawToken, id: doc.id, label: doc.label })
      },
    },
  },
})
