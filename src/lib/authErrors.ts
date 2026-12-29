// Maps an auth endpoint's HTTP status + message into the copy shown on the
// login form.
//
// Lives here rather than inside `login.tsx` so it can be tested without
// mounting the route: this function had a real production defect and the fix
// needs a regression test that runs in plain Node.
//
// The defect: a bare 403 used to be treated as proof that registration was
// closed. During the v1.0.0 launch `APP_URL` was set with http:// instead of
// https://, so Better Auth rejected the browser's origin with a 403, and this
// function reported it as closed registration. That sent debugging toward the
// registration flag and the user store for an hour, while the actual cause was
// one missing character in an env var. This function never claims that state
// now: it shows what the server said, because a wrong explanation costs more
// than no explanation. The server does not report closed registration on these
// routes. The login page shows it from /auth-meta.
export const friendlyError = (status: number, message?: string): string => {
  if (status === 429) return message || 'Too many attempts. Wait a few minutes and try again.'
  return message || 'Something went wrong. Try again.'
}

// The copy for a sign-in link that did not work. Better Auth's magic-link plugin
// sends the visitor to `/login?error=<value>` (`errorCallbackURL` in `login.tsx`).
// INVALID_TOKEN is its one answer for a link that is expired, used or unknown. Its
// other values are a user or a session it could not create, and a new address while
// registration is closed. Anybody can put a value in an address, so the value picks
// a sentence here and is never shown.
export const signInLinkError = (value: string): string =>
  value === 'INVALID_TOKEN'
    ? 'This sign-in link has expired or was already used. Enter your email to get a new one.'
    : 'This sign-in link did not work. Enter your email to get a new one.'
