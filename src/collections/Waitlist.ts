import type { CollectionAfterChangeHook, CollectionBeforeValidateHook, CollectionConfig } from 'payload'

import { isAdmin } from '../access/roles'
import { trackRunningWork } from '../lib/runningWork'
import { notifyWaitlistSignup } from '../lib/waitlistEmail'

// Normalization happens on WRITE, not just at the route's check — a
// beforeValidate hook (matching forceOwnUser's shape in Saves.ts/
// CaptureTemplates.ts) mutates data.email to trim().toLowerCase() before it
// is ever persisted. Named explicitly because MarketingPages.ts's slug
// field already shows the trap in this repo: its validate() checks a
// normalized value but never mutates the stored one, so the raw casing is
// what actually persists under unique: true. That mistake here would
// silently break the AC 6 dedupe.
const normalizeEmail: CollectionBeforeValidateHook = ({ data }) => {
  if (data?.email) data.email = String(data.email).trim().toLowerCase()
  return data
}

// Create-only is the seam because the route's duplicate recovery RE-FINDS rather
// than re-creates, so this fires once per genuinely new signup and stays silent on
// a resubmit — the same distinction the route's `already` flag reports.
//
// NOT awaited. `notifyWaitlistSignup` already swallows its own send failures, and
// leaving the promise floating keeps two SMTP round trips off the visitor's
// response, which is the whole of what "non-blocking" buys here. It is tracked, so a
// server that is told to stop still sends it: nothing would send it again.
export const notifyOnSignup: CollectionAfterChangeHook = ({ doc, operation }) => {
  if (operation !== 'create') return doc
  // Not awaited: see above.
  void trackRunningWork(
    notifyWaitlistSignup({
      id: String(doc.id),
      email: String(doc.email),
      submittedAt: doc.submittedAt,
      sourcePage: doc.sourcePage,
    }),
  )
  return doc
}

// Public write goes through src/app/app-waitlist.ts, not this collection's
// own REST API — create: () => false closes the bypass an omitted access
// function (Payload's default is allow-all) would otherwise leave open,
// letting a client POST straight to /api/waitlist and skip the route's
// rate limit, normalization, and validation entirely.
export const Waitlist: CollectionConfig = {
  slug: 'waitlist',
  // The slug pluralizes to "Waitlists", which names the list rather than its
  // rows. A row is one signup.
  labels: { singular: 'Waitlist Signup', plural: 'Waitlist Signups' },
  access: {
    create: () => false,
    delete: isAdmin,
    read: isAdmin,
    update: isAdmin,
  },
  admin: {
    defaultColumns: ['email', 'sourcePage', 'submittedAt'],
    useAsTitle: 'email',
    group: 'Riverbed',
  },
  fields: [
    { name: 'email', type: 'text', required: true, unique: true, index: true },
    { name: 'submittedAt', type: 'date', required: true },
    { name: 'sourcePage', type: 'text' },
  ],
  hooks: {
    afterChange: [notifyOnSignup],
    beforeValidate: [normalizeEmail],
  },
  timestamps: true,
}
