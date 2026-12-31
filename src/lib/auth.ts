import { betterAuth } from 'better-auth'
import { mongodbAdapter } from 'better-auth/adapters/mongodb'
import { createAuthMiddleware } from 'better-auth/api'
import { passkey } from '@better-auth/passkey'
import { emailOTP, magicLink } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { randomBytes } from 'node:crypto'
import { z } from 'zod'

import { cascadeDelete, resolvePayloadUserForDeletion, sweepAuthArtifacts } from './accountDelete'
import { sendAuthEmail } from './authEmail'
import { CLIENT_IP_HEADER, setClientIpHeader } from './clientIp'
import { createOrRecoverFromRace } from './createOrRecoverFromRace'
import { devTrustedOrigins } from './devTrustedOrigins'
import { appDb, countInWindow, ensureUniqueKeyIndex } from './ttlWindow'

// Better Auth is the credential + session layer ONLY. The Payload `users` doc
// stays the single identity record (phase-2 identity invariant): every Better
// Auth signup fans into a hook-firing payload.create below so
// assignRoleOnCreate keeps deciding admin/reader.

// Per-ACCOUNT OTP throttle (spec AC 8: 5 OTP requests / 15 min / account) in a
// Mongo TTL collection so counters survive restarts. IP-scoped limits are
// handled by Better Auth's database-backed rateLimit below.
const OTP_WINDOW_SECONDS = 15 * 60
const OTP_MAX_PER_ACCOUNT = 5
const SEND_CODE_PATH = '/email-otp/send-verification-otp'
const assertOtpAllowance = async (rawEmail: string): Promise<void> => {
  const requests = await countInWindow(
    appDb.collection('authOtpCounters'),
    'email',
    rawEmail.toLowerCase(),
    OTP_WINDOW_SECONDS,
  )
  if (requests > OTP_MAX_PER_ACCOUNT) {
    const { APIError } = await import('better-auth')
    throw new APIError('TOO_MANY_REQUESTS', {
      message: 'Too many codes requested for this address. Try again in a few minutes.',
    })
  }
}

// Ensure the Payload users doc exists for a Better Auth identity. The local
// strategy stays enabled for the admin panel, so the doc needs a password;
// it is random, never disclosed, and never usable from the app front-end.
export const ensurePayloadUser = async (user: { email: string; name?: string | null }): Promise<void> => {
  const email = user.email.toLowerCase()
  const { getPayload } = await import('payload')
  const config = (await import('@payload-config')).default
  const payload = await getPayload({ config })
  const existing = await payload.find({
    collection: 'users',
    where: { email: { equals: email } },
    limit: 1,
    overrideAccess: true,
  })
  if (existing.totalDocs === 0) {
    // Race-safe: a concurrent signup for the same address may create the doc
    // between our find and our create, and that outcome is success. Any other
    // failure is left to the strategy-side self-heal on next session.
    const { doc, error } = await createOrRecoverFromRace(payload, {
      collection: 'users',
      where: { email: { equals: email } },
      create: {
        email,
        name: user.name || email.split('@')[0],
        password: randomBytes(24).toString('hex'),
        // assignRoleOnCreate overrides this on create (first user becomes
        // admin); the literal only satisfies the required-field type.
        role: 'reader',
      },
      overrideAccess: true,
    })
    if (!doc) throw error
  }
}

// Better Auth deletes a rate-limit row once it is older than `rateLimit.window`, whatever
// window the row's own rule has. So that setting is the longest window of any rule here.
const LONGEST_LIMIT_WINDOW = 3600

const betterAuthServer = betterAuth({
  database: mongodbAdapter(appDb),
  baseURL: process.env.APP_URL || 'http://localhost:3000',
  trustedOrigins: devTrustedOrigins(),
  basePath: '/auth',
  disabledPaths: ['/email-otp/request-password-reset', '/forget-password/email-otp'],
  secret: (() => {
    if (process.env.BETTER_AUTH_SECRET) return process.env.BETTER_AUTH_SECRET
    if (process.env.NODE_ENV === 'production') {
      throw new Error('BETTER_AUTH_SECRET must be set in production (no PAYLOAD_SECRET reuse)')
    }
    return process.env.PAYLOAD_SECRET
  })(),
  emailAndPassword: { enabled: false },
  user: {
    // Account deletion (spec AC11-AC15). Both callbacks stay THIN: they
    // resolve handles and delegate to accountDelete.ts, which keeps the
    // deletion logic unit-addressable and gives AC11 a scoped audit target.
    deleteUser: {
      enabled: true,
      sendDeleteAccountVerification: async ({ user, url }) => {
        await sendAuthEmail(user.email, 'account-delete', url)
      },
      // Runs before Better Auth deletes the user/session/account rows, so the
      // owned Payload data goes first (spec D2's crash-biased ordering).
      beforeDelete: async (user) => {
        const { getPayload } = await import('payload')
        const config = (await import('@payload-config')).default
        const payload = await getPayload({ config })
        const actingUser = await resolvePayloadUserForDeletion(payload, user.email)
        if (actingUser) await cascadeDelete(payload, actingUser)
      },
      // The BA user row is already gone when this fires, so the sweep takes
      // the callback's user object whole (it still carries id and email).
      afterDelete: async (user) => {
        await sweepAuthArtifacts(appDb, user)
      },
    },
  },
  // IP-scoped limits, persisted in Mongo (restart-surviving). The magic-link
  // send path is signup-capable, so its 5/hour rule IS the spec's
  // "5 signups/hour/IP". The OTP send path gets a WIDER IP allowance (15/15min)
  // so the per-ACCOUNT counter above (5/15min, the spec's second clause) is the
  // binding limit for a single mailbox while the IP rule still caps volume.
  // Both signup-capable endpoints (magic-link send, OTP sign-in) sit at 5/hour
  // per IP, matching the spec's signups/IP clause exactly.
  rateLimit: {
    enabled: true,
    storage: 'database',
    window: LONGEST_LIMIT_WINDOW,
    customRules: {
      '/sign-in/magic-link': { window: 3600, max: 5 },
      '/email-otp/send-verification-otp': { window: 900, max: 15 },
      '/sign-in/email-otp': { window: 3600, max: 5 },
      // THIS ONE STAYS LAST: the first rule that matches a path is the one used. A route with
      // no rule of its own arrives here with the window above, and gets Better Auth's default
      // of 100 requests in 10 seconds. A route with a rule from Better Auth or a plugin keeps it.
      '/**': (_request, rule) => (rule.window === LONGEST_LIMIT_WINDOW ? { window: 10, max: 100 } : rule),
    },
  },
  // The one header an address is read from, for the limits above and for `session.ipAddress`.
  // The handler at the end of this file sets it for the limits, which are checked before the
  // hook below runs. The hook sets it for a call to `auth.api`, which skips the handler.
  advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
  // Better Auth logs an error thrown by `sendVerificationOTP` and answers 200, so
  // the sign-in page only hears about the limit when it is checked here.
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      const headers = ctx.headers ?? ctx.request?.headers
      if (headers) setClientIpHeader(headers)
      if (ctx.path !== SEND_CODE_PATH) return
      const email: unknown = ctx.body?.email
      if (typeof email !== 'string') return
      // The plugin's own check, on the lower-cased address as there: a malformed
      // address keeps its "Invalid email" answer and is not counted.
      if (z.email().safeParse(email.toLowerCase()).success) await assertOtpAllowance(email)
    }),
  },
  plugins: [
    passkey(),
    magicLink({
      sendMagicLink: async ({ email, url }) => {
        // disableSignUp blocks the VERIFY step for unknown addresses, but the
        // mail would still send; suppress it server-side so closed-mode
        // behavior matches the OTP path (uniform 200, no mail, no leak).
        if (process.env.REGISTRATION_OPEN === 'false') {
          const known = await appDb.collection('user').countDocuments({ email: email.toLowerCase() })
          if (known === 0) return
        }
        await sendAuthEmail(email, 'magic-link', url)
      },
      disableSignUp: process.env.REGISTRATION_OPEN === 'false',
    }),
    emailOTP({
      sendVerificationOTP: async ({ email, otp }, ctx) => {
        // The hook above has counted a request on its path. Every other route is counted here.
        if (ctx?.path !== SEND_CODE_PATH) await assertOtpAllowance(email)
        await sendAuthEmail(email, 'otp', otp)
      },
      disableSignUp: process.env.REGISTRATION_OPEN === 'false',
    }),
    // Last, always. Sends the cookie of a session that `auth.api.getSession` renews (riverbed#139).
    tanstackStartCookies(),
  ],
  databaseHooks: {
    user: {
      create: {
        after: async (user) => {
          await ensurePayloadUser(user)
        },
      },
    },
  },
})

export const auth = {
  ...betterAuthServer,
  handler: async (request: Request): Promise<Response> => {
    setClientIpHeader(request.headers)
    await ensureUniqueKeyIndex(appDb.collection('rateLimit'), 'key')
    return betterAuthServer.handler(request)
  },
}
