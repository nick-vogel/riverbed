import { createFileRoute } from '@tanstack/react-router'
import React, { useEffect, useRef, useState } from 'react'

import { MarketingLayout } from '../../components/MarketingLayout'
import { authClient } from '../../lib/authClient'
import { friendlyError, signInLinkError } from '../../lib/authErrors'
import { authPost } from '../../lib/authPost'
import { asVoidHandler } from '../../lib/asVoidHandler'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useEarlyText } from '@/hooks/use-early-text'

// RVBD-106: `/login` is reachable by a crawler (robots.txt allows `/`, and
// disallows only `/admin`, `/reader`, `/feeds` and `/account`), so it needs an
// explicit decision, not silence. A login form has no search value and should
// not compete with the marketing pages for ranking, so it gets a robots
// noindex meta tag rather than a canonical: there is exactly one correct
// address for this page already, and a canonical would imply it is content
// worth indexing under some URL.
export const Route = createFileRoute('/_frontend/login')({
  head: () => ({
    meta: [{ name: 'robots', content: 'noindex' }],
  }),
  component: Login,
})

type Stage = 'email' | 'link-sent' | 'code-entry' | 'done'

// Where a signed-in user lands. This used to be `/`, which made every sign-in
// route through the marketing homepage: `/` renders its content for everyone
// (the no-JS SSR gate depends on that), then a client-side effect notices the
// session and bounces to `/reader`. The result was a visible flash of
// marketing copy on the way in. Going straight to `/reader` skips the hop;
// that route runs its own unauthenticated-visitor check, so it stays the
// single authority on whether the session is good.
const POST_AUTH_DESTINATION = '/reader'

function Login() {
  const [email, setEmail] = useState('')
  const emailField = useEarlyText(setEmail)
  const [otp, setOtp] = useState('')
  const [stage, setStage] = useState<Stage>('email')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const acted = useRef(false)
  const [registrationOpen, setRegistrationOpen] = useState(true)

  useEffect(() => {
    fetch('/auth-meta')
      .then((r) => r.json())
      .then((j) => setRegistrationOpen(Boolean(j.registrationOpen)))
      .catch(() => {})
  }, [])

  // A sign-in link that did not work comes back here with `?error=`. The value
  // leaves the address once it is read, so a reload does not repeat the message.
  useEffect(() => {
    const address = new URL(window.location.href)
    const linkError = address.searchParams.get('error')
    if (!linkError) return
    address.searchParams.delete('error')
    window.history.replaceState(window.history.state, '', address)
    const explain = () => {
      if (!acted.current) setError(signInLinkError(linkError))
    }
    // Somebody who is signed in does not need the link. No answer counts as signed out.
    fetch('/api/users/me', { credentials: 'include' })
      .then((r) => r.json())
      .then((j) => {
        if (j?.user) window.location.href = POST_AUTH_DESTINATION
        else explain()
      })
      .catch(explain)
  }, [])

  const sendMagicLink = async () => {
    acted.current = true
    setBusy(true)
    setError(null)
    const r = await authPost('/sign-in/magic-link', {
      email,
      callbackURL: POST_AUTH_DESTINATION,
      errorCallbackURL: '/login',
    })
    setBusy(false)
    if (r.ok) setStage('link-sent')
    else setError(friendlyError(r.status, r.message))
  }

  const sendCode = async () => {
    acted.current = true
    setBusy(true)
    setError(null)
    const r = await authPost('/email-otp/send-verification-otp', { email, type: 'sign-in' })
    setBusy(false)
    if (r.ok) setStage('code-entry')
    else setError(friendlyError(r.status, r.message))
  }

  const submitCode = async () => {
    setBusy(true)
    setError(null)
    const r = await authPost('/sign-in/email-otp', { email, otp })
    setBusy(false)
    if (r.ok) {
      setStage('done')
      window.location.href = POST_AUTH_DESTINATION
    } else setError(friendlyError(r.status, r.message))
  }

  /** A submit that stays on the page, once at a time. */
  const submitWith = (send: () => Promise<void>) =>
    asVoidHandler(async (e: React.FormEvent) => {
      e.preventDefault()
      if (!busy) await send()
    })

  const backToEmail = () => {
    setOtp('')
    setError(null)
    setStage('email')
  }
  // The address is kept, and both ways to send are on the email step.
  const sendAgain = (
    <Button type="button" variant="ghost" disabled={busy} onClick={backToEmail}>
      Send again or change email
    </Button>
  )

  return (
    // Wrapped in `MarketingLayout` so the site nav and footer persist through
    // sign-in, instead of the page dropping the visitor onto a bare card with
    // no way back to the marketing site. The layout renders the page's one
    // `<main>`, so this route must NOT render its own: `gate-registration-closed`
    // reads `page.locator('main')`, which throws in strict mode on two matches.
    <MarketingLayout>
      <div className="flex flex-col items-center justify-center px-4 py-12">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="text-xl">Sign in to Riverbed</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {!registrationOpen && (
              <p role="status" className="text-sm text-muted-foreground">
                Registration is currently closed. Existing account holders can still sign in.
              </p>
            )}

            {stage === 'email' && (
              <>
                {/* Before the page is ready the first button is off, so Enter does
                    nothing and the email stays for `useEarlyText`. The field has no
                    `name`, so no submit can put the email in the address. */}
                <form className="flex flex-col gap-4" onSubmit={submitWith(sendMagicLink)}>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="email">Email</Label>
                    <Input
                      ref={emailField}
                      id="email"
                      type="email"
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Button
                      type="submit"
                      disabled={busy || !email}
                      // Stops Firefox restoring an enabled button on Back. A spread, because React's button type has no autoComplete.
                      {...{ autoComplete: 'off' }}
                    >
                      Email me a sign-in link
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy || !email}
                      onClick={asVoidHandler(sendCode)}
                    >
                      Email me a code
                    </Button>
                  </div>
                </form>

                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={asVoidHandler(async () => {
                    acted.current = true
                    setError(null)
                    // CAUGHT: the auth client answers an HTTP error as
                    // `res.error`, and a dropped request as a rejection. Both
                    // are the same failure to the user.
                    const res = await authClient.signIn.passkey().catch(() => ({ error: true }))
                    if (res?.error) setError('Passkey sign-in did not complete. Use email instead.')
                    else window.location.href = POST_AUTH_DESTINATION
                  })}
                >
                  Sign in with a passkey
                </Button>
              </>
            )}

            {stage === 'link-sent' && (
              <>
                <p className="text-sm text-foreground">Check your email for the sign-in link.</p>
                {sendAgain}
              </>
            )}

            {stage === 'code-entry' && (
              <>
                <form className="flex flex-col gap-4" onSubmit={submitWith(submitCode)}>
                  <p className="text-sm text-foreground">Enter the code we emailed to {email}.</p>
                  <Input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={otp}
                    onChange={(e) => setOtp(e.target.value)}
                    className="text-center tracking-[0.4em]"
                  />
                  <Button type="submit" disabled={busy || otp.length < 4}>
                    Sign in
                  </Button>
                </form>
                {sendAgain}
              </>
            )}

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </MarketingLayout>
  )
}
