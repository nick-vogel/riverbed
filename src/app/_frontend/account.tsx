import { createFileRoute } from '@tanstack/react-router'

import { AccountPanel } from './AccountPanel'

// The standalone /account route. The PRIMARY entry is now the in-reader
// main-pane view reached from the sidebar (Nick 2026-07-30); this route stays
// for direct URLs/bookmarks and renders the same panel with a "Back to reader"
// link. Auth-guarded inside the panel — logged-out redirects to /login.
export const Route = createFileRoute('/_frontend/account')({
  component: () => <AccountPanel />,
})
