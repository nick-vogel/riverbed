import { DROPPED_REQUEST_MESSAGE } from './droppedRequest'

// The login form's one transport to the auth endpoints.
//
// Lives here rather than inside `login.tsx` for the reason `friendlyError`
// does: the dropped-request answer had a real defect and its regression test
// has to run in plain Node without mounting the route.
//
// NEVER REJECTS. Every caller sets `busy` before this call and clears it
// after, so a rejection out of here skips the clear and the form's buttons
// stay disabled with no error shown. A dropped request (network down, tab
// offline) answers as a status-0 refusal instead, and `friendlyError` renders
// the message as it renders any other refusal.
export const authPost = async (
  path: string,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; message?: string }> => {
  const res = await fetch(`/auth${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null)
  if (!res) return { ok: false, status: 0, message: DROPPED_REQUEST_MESSAGE }
  let json: { message?: string } | null = null
  try {
    json = await res.json()
  } catch {
    json = null
  }
  return { ok: res.ok, status: res.status, message: json?.message }
}
