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
// one missing character in an env var. Only the response's own message may
// claim that state now; everything else surfaces what the server actually
// said, because a wrong explanation costs more than no explanation.
const SIGNUP_DISABLED_RE = /sign.?up.*disabled|not allowed/i

export const friendlyError = (status: number, message?: string): string => {
  if (status === 429) return message || 'Too many attempts. Wait a few minutes and try again.'
  if (SIGNUP_DISABLED_RE.test(message || ''))
    return 'Registration is closed right now. If you already have an account, use the email you registered with.'
  return message || 'Something went wrong. Try again.'
}
