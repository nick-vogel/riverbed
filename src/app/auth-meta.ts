import { createFileRoute } from '@tanstack/react-router'

// Public, non-sensitive flag surface for the login UI (registration posture is
// not a secret; per-account existence IS, which is why refusals stay silent).
export const Route = createFileRoute('/auth-meta')({
  server: {
    handlers: {
      GET: async () =>
        Response.json({ registrationOpen: process.env.REGISTRATION_OPEN !== 'false' }),
    },
  },
})
