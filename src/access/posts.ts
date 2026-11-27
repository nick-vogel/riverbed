import type { Access } from 'payload'

import { isAdminUser } from './roles'

// Blog posts are a public collection with the same read contract as
// marketing-pages (src/access/marketingPages.ts): anonymous visitors and
// readers see only published posts; admins see everything (drafts included, so
// they can preview before publishing). No published-OR-_status-missing
// carve-out: this is a brand-new collection created after drafts are enabled,
// so `_status` is never actually missing on a real document.
export const canReadPost: Access = ({ req }) => {
  if (isAdminUser(req)) return true
  return { _status: { equals: 'published' } }
}
