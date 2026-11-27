import type { Access } from 'payload'

import { isAdminUser } from './roles'

// Public collection: anonymous visitors AND readers see only published
// pages; admins see everything (drafts included, needed to preview/edit in
// admin). No published-OR-_status-missing carve-out — this is a brand-new
// collection, every doc is created after drafts are already enabled, so
// `_status` is never actually missing on a real document.
export const canReadMarketingPage: Access = ({ req }) => {
  if (isAdminUser(req)) return true
  return { _status: { equals: 'published' } }
}
