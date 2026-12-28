import type { Access } from 'payload'

import { isAdminUser } from './roles'

// The read rule of the public collections (posts and marketing pages):
// anonymous visitors AND readers see only published documents; admins see
// everything (drafts included, needed to preview and edit in admin). No
// carve-out for a missing `_status`: both collections were created with drafts
// already enabled, so it is never missing on a real document.
export const publishedOrAdmin: Access = ({ req }) => {
  if (isAdminUser(req)) return true
  return { _status: { equals: 'published' } }
}
