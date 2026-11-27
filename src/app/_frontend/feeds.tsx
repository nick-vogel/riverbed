import { createFileRoute } from '@tanstack/react-router'

import { ManageFeedsPanel } from './ManageFeedsPanel'

// The standalone /feeds route. The PRIMARY entry is now the in-reader main-pane
// view (sidebar stays); this route stays for direct URLs/bookmarks and renders
// the same panel with a "Back to reader" link.
export const Route = createFileRoute('/_frontend/feeds')({
  component: () => <ManageFeedsPanel />,
})
