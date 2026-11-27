/**
 * Extra origins Better Auth will accept, for DEVICE TESTING ONLY.
 *
 * Better Auth validates a request's `Origin` header against `baseURL` and
 * rejects the rest with `403 INVALID_ORIGIN` (its CSRF protection). Correct, and
 * it also makes the app unreachable from a phone on the LAN — which the attended
 * walkthrough gates in this project explicitly require ("desktop AND iPhone").
 * The login page loads and then "email me a code" fails.
 *
 * ⚠ THE CHECK ONLY FIRES WHEN THE REQUEST CARRIES A COOKIE.
 * `origin-check.mjs` returns early on `if (!(forceValidate || useCookies))`,
 * where `useCookies = headers.has("cookie")`. So a cookie-less curl or a fresh
 * browser context CANNOT reproduce the failure and CANNOT verify the fix — both
 * return 200 either way. Any check of this behaviour must send a cookie, or it
 * is a test that cannot fail. (Found the hard way: the first verification of
 * this fix compared 200 against 200 and proved nothing.)
 *
 * DOUBLE-GATED, exactly like `ALLOW_LOOPBACK_FETCH` in `feedFetcher.ts`: an
 * explicit env var AND an ALLOWLISTED `NODE_ENV`. A leaked env var in a
 * production config cannot widen the origin check on its own, and neither can a
 * `NODE_ENV` mistake.
 *
 * ⚠ THE ALLOWLIST IS THE POINT, AND THIS FILE GOT IT WRONG ONCE. It shipped as
 * `if (env.NODE_ENV === 'production') return []`, which is a DENYLIST: an unset
 * or misspelled `NODE_ENV` reads as non-production and the guard opens. That is
 * the identical defect `feedFetcher.ts` had removed ONE DAY EARLIER, with a
 * comment naming the exact scenario — a bare `node .output/server/index.mjs`
 * outside the Docker image, which is the only place `ENV NODE_ENV=production` is
 * baked. This file's comment claimed to copy that shape while doing the
 * opposite. Naming the environments that may open the hatch makes an
 * unrecognised or missing value fail CLOSED, which is the direction a security
 * guard has to fail in. Do not "simplify" this back to a `!== 'production'`.
 *
 * Comma-separated full origins, typically this machine's LAN address and its
 * Tailscale address (the two below are RFC 5737 documentation addresses):
 *   DEV_TRUSTED_ORIGINS=http://192.0.2.10:3000,http://198.51.100.20:3000
 *
 * Deliberately NOT a wildcard and NOT "any private range". Better Auth supports
 * patterns like `http://*.example.com`, but a rule broad enough to cover every
 * LAN address is one nobody can audit later. Naming the addresses this machine
 * actually has costs one env var and stays legible.
 */
/** The only environments that may widen Better Auth's origin check. Mirrors `LOOPBACK_FETCH_ENVS`. */
const DEV_ORIGIN_ENVS = ['development', 'test']

export const devTrustedOrigins = (env: Record<string, string | undefined> = process.env): string[] => {
  if (!DEV_ORIGIN_ENVS.includes(env.NODE_ENV ?? '')) return []
  return (env.DEV_TRUSTED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
}
