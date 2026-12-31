import { createFileRoute } from '@tanstack/react-router'

import { createOrRecoverFromRace } from '../lib/createOrRecoverFromRace'

// POST /app-waitlist { email, sourcePage? } — public, no auth. Writes via
// overrideAccess: true (the collection's own create access is `() => false`
// — this route is the only path in). Email normalization happens in the
// collection's beforeValidate hook, not here, so the create/re-find below
// both see the same normalized value regardless of entry point.
//
// The address needs a dot inside its domain. The pattern takes the first one that is not at the
// start, so an address of many dots is not tried once for each.
const EMAIL_RE = /^[^\s@]+@[^\s@][^\s@.]*\.[^\s@]+$/
const EMAIL_MAX = 254

export const Route = createFileRoute('/app-waitlist')({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        let body: { email?: string; sourcePage?: string } = {}
        try {
          body = await request.json()
        } catch {
          /* fallthrough */
        }
        const rawEmail = body.email?.trim()
        if (!rawEmail || rawEmail.length > EMAIL_MAX || !EMAIL_RE.test(rawEmail)) {
          return Response.json({ ok: false, error: 'A valid email address is required' }, { status: 400 })
        }

        const { clientIp } = await import('../lib/clientIp')
        const { assertWaitlistAllowance } = await import('../lib/waitlistLimit')
        const allowed = await assertWaitlistAllowance(clientIp(request.headers))
        if (!allowed) return Response.json({ ok: false, error: 'Too many submissions, try again later' }, { status: 429 })

        const { getPayload } = await import('payload')
        const config = (await import('@payload-config')).default
        const payload = await getPayload({ config })

        const normalized = rawEmail.trim().toLowerCase()
        const submittedAt = new Date().toISOString()
        // A recovery here is a genuine RESUBMIT at least as often as it is a
        // race, and the two are indistinguishable from the outside. Either way
        // the row exists and nothing is duplicated.
        const attempt = await createOrRecoverFromRace(payload, {
          collection: 'waitlist',
          where: { email: { equals: normalized } },
          create: { email: normalized, submittedAt, sourcePage: body.sourcePage },
          overrideAccess: true,
        })
        if (!attempt.doc) return Response.json({ ok: false, error: 'Submission failed' }, { status: 500 })
        const already = attempt.recovered

        // `already` distinguishes a resubmit from a new signup so the form can
        // say so instead of replaying the success state. It stays a 200: a
        // resubmit is not an error, and a 4xx would trip the form's error
        // branch. The concurrent-create race also lands here and will report a
        // first-time signup as already-joined, which is the harmless direction
        // to be wrong in.
        return Response.json({ ok: true, already })
      },
    },
  },
})
