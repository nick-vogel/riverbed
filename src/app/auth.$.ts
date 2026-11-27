import { createFileRoute } from '@tanstack/react-router'

// Better Auth handler, mounted at /auth/* (Payload owns the /api/* catch-all).
const handle = async ({ request }: { request: Request }) => {
  const { auth } = await import('../lib/auth')
  return auth.handler(request)
}

export const Route = createFileRoute('/auth/$')({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
    },
  },
})
