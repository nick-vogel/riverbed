import React, { useEffect, useRef, useState } from 'react'

import { authClient } from '../../lib/authClient'
import { asVoidHandler } from '../../lib/asVoidHandler'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { User } from '@/payload-types'
import type { UserPrefField } from './reader/mutationKeys'
import { fetchCurrentUser, sendUserPref } from './readerServerAdapter'
import { applyThemePref } from '@/providers/Theme/shared'

// Account panel: the passkey list/add/remove management UI, the OPML export
// control, and sign-out. Rendered TWO ways, following ManageFeedsPanel:
// `embedded` in the reader's main pane (the primary path — reached from the
// sidebar, Nick 2026-07-30) and standalone on the /account route, which stays
// for direct URLs and bookmarks.
//
// Auth-guarded either way — logged-out redirects to /login. Both reader and
// admin roles can reach it.

type Me = { id: string; email: string; role: string } & Pick<User, UserPrefField>

// The four reading preferences (AC17).
//
// ⚠ EVERY OPTION VALUE IS DERIVED FROM THE GENERATED `User` TYPE, never from a
// hand-copied union. `PrefValues` maps each preference field to the non-null
// half of its generated union, and `PREF_OPTION_LABELS` is a `Record` KEYED ON
// that union, so the map is exhaustive by construction: add `magazine` to the
// Users collection's `layout` options, regenerate the types, and the missing
// key is a `pnpm typecheck` failure here rather than an option silently absent
// from this panel. The runtime option list is `Object.keys` of the same map, so
// there is exactly ONE place that names the values.
//
// IT CATCHES A REMOVAL TOO, which is the same mechanism running backwards, and
// that is not hypothetical: the reading-experience epic retired the `article`
// layout from the Users collection while this panel was written in parallel
// against a union that still carried it, so merging the two left a surplus
// `article` key on this object literal. A key the generated union has dropped
// is a `pnpm typecheck` failure right here, which is why a retired option
// cannot survive as a dead button nobody remembered to delete.
//
// Labels are ours (the generated type carries values only) and follow the
// reader toolbar's wording, which is the surface these same preferences already
// have.
type PrefValues = { [F in UserPrefField]: NonNullable<User[F]> }

const PREF_OPTION_LABELS: { [F in UserPrefField]: Record<PrefValues[F], string> } = {
  layout: { list: 'List', grid: 'Grid' },
  density: { condensed: 'Condensed', comfortable: 'Comfortable', full: 'Full' },
  theme: { system: 'Match system', light: 'Light', dark: 'Dark' },
  defaultMode: { river: 'River', triage: 'Triage' },
}

// What a control shows before /api/users/me answers, and what it falls back to
// for a null value. These match the Users collection's `defaultValue`s, and the
// type keeps each one inside its own generated union.
const PREF_DEFAULTS: PrefValues = {
  layout: 'list',
  density: 'comfortable',
  theme: 'system',
  defaultMode: 'river',
}

// One preference, rendered as a labeled group of pressed/unpressed buttons.
// Generic over the field so `value` and `onChange` carry that field's own
// union: `<PrefControl field="theme" value="grid" />` does not compile.
function PrefControl<F extends UserPrefField>({
  field,
  title,
  description,
  value,
  busy,
  onChange,
}: {
  field: F
  title: string
  description: string
  value: PrefValues[F]
  busy: boolean
  onChange: (field: F, next: PrefValues[F]) => void
}) {
  const labels = PREF_OPTION_LABELS[field] as Record<PrefValues[F], string>
  const options = Object.keys(labels) as PrefValues[F][]
  return (
    <div data-testid={`pref-${field}`} className="flex flex-col gap-1">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="text-xs text-muted-foreground">{description}</p>
      <div className="mt-1 flex flex-wrap gap-1">
        {options.map((opt) => (
          <Button
            key={opt}
            type="button"
            size="sm"
            variant={opt === value ? 'default' : 'outline'}
            data-testid={`pref-${field}-${opt}`}
            aria-pressed={opt === value}
            disabled={busy}
            onClick={() => onChange(field, opt)}
          >
            {labels[opt]}
          </Button>
        ))}
      </div>
    </div>
  )
}

// Sub-requirement 5a (phase 2): the pre-click reassurance for a deletion that
// fails after the emailed link is spent. Rendered in the confirmation panel
// from the armed state onward, and nowhere else. Exported so the gate can
// assert the RENDERED text against this exact literal rather than a retyped
// copy; kept as ONE single-quoted string literal because the gate extracts it
// with a regex that assumes that shape.
export const DELETE_RETRY_NOTE =
  'If something goes wrong after you click the link, your account will still be here. You can delete it again from /account, and doing that is safe.'

export function AccountPanel({
  embedded = false,
  onThemeChange,
}: {
  embedded?: boolean
  /**
   * Told about every theme change this panel makes, INCLUDING a rollback.
   *
   * ⚠ THE EMBEDDED RENDERING NEEDS THIS OR THE THEME VISIBLY LAGS A RELOAD, and
   * that was a real defect, measured: `ReaderShell` stamps `data-theme` on its
   * OWN root (`reader/ReaderShell.tsx`, `ReaderShellProps.themeOverride`) from
   * state `reader.tsx` seeds once from its loader, and the shell's CSS keys off
   * that attribute. `applyThemePref` stamps `<html>`, which the shell's subtree
   * overrides, so pressing Dark inside the reader moved `<html>` and left the
   * shell on light until the next load. Pressing again was a no-op, because the
   * control was already on the value it had written.
   *
   * The host owns the theme state, so the panel reports to it rather than
   * reaching into the shell: same shape as `ManageFeedsPanel`'s `onChanged`.
   * Optional because the standalone /account route has no reader subtree to
   * keep in step; there `<html>` is the whole story.
   */
  onThemeChange?: (next: PrefValues['theme']) => void
}) {
  const [me, setMe] = useState<Me | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [passkeys, setPasskeys] = useState<{ id: string; name?: string | null }[] | null>(null)
  const [passkeyListFailed, setPasskeyListFailed] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  // The delete section's two-step armed confirmation, following the
  // tokenCloseArmed precedent in reader.tsx: the first press arms and reveals
  // the irreversibility, only the armed confirm talks to the server, and
  // dismissing the armed state does nothing server-side.
  const [deleteArmed, setDeleteArmed] = useState(false)
  const [deleteRequested, setDeleteRequested] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  // The four reading preferences, seeded from the /api/users/me response the
  // panel already fetches on mount (no second request). `prefBusy` names the
  // field whose write is in flight, so one control cannot be double-pressed
  // while the others stay live.
  const [prefs, setPrefs] = useState<PrefValues>(PREF_DEFAULTS)
  const [prefBusy, setPrefBusy] = useState<UserPrefField | null>(null)

  const latestPasskeyRead = useRef(0)
  // Reports its own failure and never rejects, so a passkey change is judged on its
  // own answer. A failed read keeps the list that is on screen.
  const refreshPasskeys = async () => {
    const read = ++latestPasskeyRead.current
    const res = await authClient.passkey.listUserPasskeys().catch(() => null)
    if (read !== latestPasskeyRead.current) return
    const failed = !res || Boolean(res.error)
    setPasskeyListFailed(failed)
    if (!failed) setPasskeys(res.data ?? [])
  }

  const loadAccount = async () => {
    setLoadFailed(false)
    try {
      // `fetchCurrentUser` rejects on every failed read. Only an answer that
      // carries no user means signed out.
      const user = (await fetchCurrentUser()).user as Me | null | undefined
      if (!user) {
        window.location.href = '/login'
        return
      }
      setMe(user)
      // Reflect the stored preferences on load from THIS response. A null
      // value (a user created before the field existed) falls back to the
      // collection's own default rather than rendering nothing pressed.
      setPrefs({
        layout: user.layout ?? PREF_DEFAULTS.layout,
        density: user.density ?? PREF_DEFAULTS.density,
        theme: user.theme ?? PREF_DEFAULTS.theme,
        defaultMode: user.defaultMode ?? PREF_DEFAULTS.defaultMode,
      })
      await refreshPasskeys()
    } catch {
      setLoadFailed(true)
    } finally {
      setLoaded(true)
    }
  }

  useEffect(() => {
    void loadAccount() // not awaited: an effect cannot wait, and this handles its own failure
  }, [])

  // EVERY AUTH-CLIENT CALL BELOW IS CAUGHT (#167). The client answers an HTTP
  // error as `res.error` and does not throw, but a dropped request (network
  // down, tab offline) is a rejection, and each of these runs from a click
  // nothing awaits. The catch gives the same notice the `res.error` branch
  // gives, because to the user they are one failure.
  const enroll = async () => {
    setNotice(null)
    const failed = 'Passkey setup did not complete. You can try again any time.'
    try {
      const res = await authClient.passkey.addPasskey()
      if (res?.error) {
        setNotice(failed)
        return
      }
      setNotice('Passkey added. Next time you can sign in without email.')
      await refreshPasskeys()
    } catch {
      setNotice(failed)
    }
  }

  const removing = useRef(new Set<string>())
  const removePasskey = async (id: string) => {
    if (removing.current.has(id)) return
    removing.current.add(id)
    const failed = 'Removal did not complete. Try again.'
    try {
      const res = await authClient.passkey.deletePasskey({ id }).finally(() => removing.current.delete(id))
      if (res?.error) setNotice(failed)
      else {
        // Off the list now, so a failed reload cannot leave a removed passkey on screen.
        setPasskeys((list) => list?.filter((p) => p.id !== id) ?? null)
        setNotice('Passkey removed. Email sign-in still works.')
      }
      await refreshPasskeys()
    } catch {
      setNotice(failed)
    }
  }

  // Persist one preference (AC17).
  //
  // ⚠ REUSES `sendUserPref`, the reader's existing transport, and there is no
  // second PATCH helper anywhere in this file. Two derivation sites for one
  // write is how the reader's own preference bugs started, and the endpoint is
  // deliberately the existing `PATCH /api/users/:id` rather than a new
  // preferences route (spec A2). `sendUserPref` reports the HTTP STATUS, not
  // the body, precisely so a refused write can be rolled back here.
  const changePref = async <F extends UserPrefField>(field: F, next: PrefValues[F]) => {
    if (!me) return
    const previous = prefs[field]
    if (previous === next) return
    setNotice(null)
    setPrefBusy(field)
    // Optimistic, then reverted on a refused or dropped write. The theme is the
    // one preference with an immediate local effect, and it takes TWO steps, not
    // one:
    //
    //  * `applyThemePref`, the canonical writer in providers/Theme/shared, which
    //    writes the shared `payload-theme` key and stamps `<html>`. That is the
    //    WHOLE story on the standalone /account route, and NOT the whole story
    //    inside the reader, where `ReaderShell` stamps its own root and the
    //    shell's CSS keys off that attribute instead of the one on `<html>`.
    //  * `onThemeChange`, which tells the host. Without it the embedded panel
    //    changed `<html>` and left the reader on its old theme until the next
    //    load; see the prop's own docblock for the measurement.
    //
    // Both run in BOTH directions, so a rollback restores the theme the user is
    // actually looking at, on either surface.
    const applyTheme = (value: PrefValues['theme']) => {
      applyThemePref(value)
      onThemeChange?.(value)
    }
    setPrefs((p) => ({ ...p, [field]: next }))
    if (field === 'theme') applyTheme(next as PrefValues['theme'])
    const revert = () => {
      setPrefs((p) => ({ ...p, [field]: previous }))
      if (field === 'theme') applyTheme(previous as PrefValues['theme'])
      setNotice('That preference did not save. Try again.')
    }
    try {
      const res = (await sendUserPref(me.id, { [field]: next })) as { ok?: boolean }
      if (!res?.ok) revert()
    } catch {
      revert()
    } finally {
      // Clears only THIS field's lock. A bare `setPrefBusy(null)` would clear
      // whichever field happened to be busy, so two quick presses on different
      // controls left the second one unlocked while its own write was still in
      // flight.
      setPrefBusy((b) => (b === field ? null : b))
    }
  }

  const signOut = async () => {
    // On a failure the session is still live, so the redirect must not pretend otherwise.
    const failed = 'Sign-out did not complete. Try again.'
    try {
      const res = await authClient.signOut()
      if (res.error) {
        setNotice(failed)
        return
      }
    } catch {
      setNotice(failed)
      return
    }
    window.location.href = '/login'
  }

  // Deletion is email-gated: this request only sends the confirmation link.
  // Nothing is deleted until that link is opened, in this browser, because the
  // callback requires the session cookie (Better Auth checks the session on
  // /auth/delete-user/callback).
  const confirmDelete = async () => {
    setNotice(null)
    setDeleteBusy(true)
    try {
      const res = await authClient.deleteUser({ callbackURL: '/' })
      if (res?.error) {
        setNotice('The deletion request did not complete. Try again.')
        return
      }
      setDeleteRequested(true)
      setDeleteArmed(false)
    } catch {
      setNotice('The deletion request did not complete. Try again.')
    } finally {
      setDeleteBusy(false)
    }
  }

  // A plain `<a download>` will not do: the route answers an expired session
  // with a JSON 401, and the browser would cheerfully save that error body as
  // `riverbed-subscriptions-….opml`. Fetching lets us branch on the STATUS
  // before touching the body.
  //
  // Note this is NOT the no-user check used above for /api/users/me. That
  // endpoint returns 200 with a null user; this route returns a real 401, and
  // its success body is XML — calling `.json()` on it would throw.
  const exportOpml = async () => {
    setNotice(null)
    setExporting(true)
    try {
      const res = await fetch('/app-feeds/export-opml', { credentials: 'include' })
      if (res.status === 401) {
        window.location.href = '/login'
        return
      }
      if (!res.ok) {
        setNotice('Export did not complete. Try again in a moment.')
        return
      }

      // Prefer the server's filename so the saved file carries the export's own
      // UTC date; fall back to the same rule client-side rather than letting the
      // browser name it after the route.
      const disposition = res.headers.get('Content-Disposition') ?? ''
      const filename =
        disposition.match(/filename="([^"]+)"/)?.[1] ??
        `riverbed-subscriptions-${new Date().toISOString().slice(0, 10)}.opml`

      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      // Revoking immediately can cancel the download in some browsers; one tick
      // is enough for the click to have been dispatched.
      setTimeout(() => URL.revokeObjectURL(url), 0)
      setNotice(`Downloaded ${filename}`)
    } catch {
      setNotice('Export did not complete. Try again in a moment.')
    } finally {
      setExporting(false)
    }
  }

  if (!loaded) return null

  // The sections, shared by both render modes. `me` gates them because the
  // redirect above is async — a logged-out render must not flash the UI.
  const sections = !me ? (
    loadFailed ? (
      <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
        <span>Could not load your account.</span>
        <Button type="button" variant="outline" size="sm" onClick={asVoidHandler(loadAccount)}>
          Try again
        </Button>
      </div>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    )
  ) : (
    <>
      <p data-testid="signed-in" className="text-sm text-muted-foreground">
        Signed in as <span className="text-foreground">{me.email}</span> ({me.role})
      </p>

      {/* Reading preferences (AC17). In the `sections` fragment, so BOTH
          renderings carry them: the in-reader main-pane entry (the primary
          path) and the standalone /account route. Each control writes the one
          field it owns through `sendUserPref`, one field group per request,
          exactly as the reader's toolbar does.

          KNOWN, AND NOT THIS STEP'S TO FIX: inside the reader, `reader.tsx`
          holds its own layout/density/mode state, seeded from its loader, so a
          change made here shows in the reading list after the next load of it
          rather than instantly. The stored value is the same one either way;
          only the live in-page reflection lags. */}
      <section data-testid="reading-preferences" className="flex flex-col gap-3">
        <p className="text-sm font-semibold text-foreground">Reading preferences</p>
        <PrefControl
          field="layout"
          title="Layout"
          description="How the reading list is arranged."
          value={prefs.layout}
          busy={prefBusy === 'layout'}
          onChange={asVoidHandler(changePref)}
        />
        <PrefControl
          field="density"
          title="Density"
          description="Row height in the list layout."
          value={prefs.density}
          busy={prefBusy === 'density'}
          onChange={asVoidHandler(changePref)}
        />
        <PrefControl
          field="theme"
          title="Theme"
          description="Match system follows your device setting."
          value={prefs.theme}
          busy={prefBusy === 'theme'}
          onChange={asVoidHandler(changePref)}
        />
        <PrefControl
          field="defaultMode"
          title="Reading mode"
          description="River marks items read as you scroll past. Triage leaves that to you."
          value={prefs.defaultMode}
          busy={prefBusy === 'defaultMode'}
          onChange={asVoidHandler(changePref)}
        />
      </section>

      <section data-testid="passkey-list" className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-foreground">Your passkeys</p>
        {passkeys?.length === 0 && !passkeyListFailed && <p className="text-sm text-muted-foreground">No passkeys yet.</p>}
        {passkeys?.map((p) => (
          <div key={p.id} className="flex items-center justify-between gap-2">
            <span className="text-sm text-foreground">{p.name || 'Passkey'}</span>
            <Button type="button" variant="ghost" size="sm" onClick={asVoidHandler(() => removePasskey(p.id))}>
              Remove
            </Button>
          </div>
        ))}
        {passkeyListFailed && (
          <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
            <span>Could not load your latest passkeys.</span>
            <Button type="button" variant="outline" size="sm" onClick={asVoidHandler(refreshPasskeys)}>
              Try again
            </Button>
          </div>
        )}
        <Button type="button" variant="outline" className="mt-1" onClick={asVoidHandler(enroll)}>
          Add passkey
        </Button>
      </section>

      <section data-testid="export-subscriptions" className="flex flex-col gap-2">
        <p className="text-sm font-semibold text-foreground">Export subscriptions</p>
        <p className="text-sm text-muted-foreground">
          Download everything you are subscribed to as an OPML file, keeping your folders. Most readers can import it
          directly.
        </p>
        <Button type="button" variant="outline" className="mt-1 self-start" disabled={exporting} onClick={asVoidHandler(exportOpml)}>
          {exporting ? 'Preparing…' : 'Download OPML'}
        </Button>
      </section>

      {notice && (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      )}

      <Button type="button" variant="ghost" className="self-start" onClick={asVoidHandler(signOut)}>
        Sign out
      </Button>

      <section data-testid="delete-account" className="flex flex-col gap-2 border-t border-border pt-4">
        <p className="text-sm font-semibold text-foreground">Delete account</p>
        {deleteRequested ? (
          <div data-testid="delete-account-requested" className="flex flex-col gap-2">
            <p className="text-sm text-foreground">
              Check your email for a confirmation link. Open it in this browser, the one you are signed in with, to
              finish deleting your account. It will not work anywhere else.
            </p>
            <p className="text-sm text-muted-foreground">{DELETE_RETRY_NOTE}</p>
          </div>
        ) : deleteArmed ? (
          <div data-testid="delete-account-armed" className="flex flex-col gap-2">
            <p className="text-sm text-destructive">
              This permanently deletes your account, your subscriptions, your saves and your reading history. It cannot
              be undone. We will email you a confirmation link; nothing is deleted until you open it.
            </p>
            <p className="text-sm text-muted-foreground">{DELETE_RETRY_NOTE}</p>
            <div className="flex gap-2">
              <Button
                type="button"
                data-testid="delete-account-confirm"
                variant="destructive"
                size="sm"
                disabled={deleteBusy}
                onClick={asVoidHandler(confirmDelete)}
              >
                {deleteBusy ? 'Sending…' : 'Yes, email me the deletion link'}
              </Button>
              <Button
                type="button"
                data-testid="delete-account-dismiss"
                variant="ghost"
                size="sm"
                disabled={deleteBusy}
                onClick={() => setDeleteArmed(false)}
              >
                Keep my account
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Permanently delete your account and everything saved to it.
            </p>
            <Button
              type="button"
              data-testid="delete-account-open"
              variant="outline"
              className="mt-1 self-start"
              onClick={() => setDeleteArmed(true)}
            >
              Delete account
            </Button>
          </>
        )}
      </section>
    </>
  )

  // Embedded: fills the reader's main pane — a fixed header + an internally
  // scrolling body, so it obeys the shell's single-scroll rule (no body scroll).
  if (embedded) {
    return (
      <div
        data-testid="account-panel"
        // AC 30: picking "Account" in the mobile drawer closes it and puts focus
        // HERE, on the pane that row just opened. `-1` makes this a focus
        // DESTINATION without making it a Tab stop, so the Tab order through the
        // sections below is unchanged. A container that is not programmatically
        // focusable swallows `.focus()` in silence, which is the whole reason
        // this attribute exists rather than the close alone being enough.
        //
        // ⚠ THE EMBEDDED FORM ONLY. The standalone `/account` `<main>` below
        // carries the same testid and gains nothing: no drawer exists on that
        // route, so making it focusable would change the Tab order with no
        // behaviour behind it. `ReaderHistoryView` and `ReaderOutboxView` carry
        // the same attribute for AC 19 and record the full argument, including
        // why `unread-list` stays a Tab stop instead of matching these.
        tabIndex={-1}
        className="flex min-h-0 flex-1 flex-col font-sans"
      >
        <div className="shrink-0 border-b border-border px-6 py-4">
          <h2 className="text-lg font-semibold text-foreground">Account</h2>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-6 pb-8 pt-4">
          <div className="flex max-w-sm flex-col gap-4">{sections}</div>
        </div>
      </div>
    )
  }

  // Standalone /account route: the centered card, unchanged from when this was
  // a page, plus a link back to the reader (the /feeds route does the same).
  return (
    <main data-testid="account-panel" className="flex min-h-screen flex-col items-center px-4 pt-[10vh] font-sans">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle className="text-xl">Account</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">{sections}</CardContent>
      </Card>
      <p className="mt-8 text-sm">
        <a href="/reader" className="text-primary hover:underline">
          Back to reader
        </a>
      </p>
    </main>
  )
}
