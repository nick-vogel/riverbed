import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A STAND-IN FOR THE SDK THAT BEHAVES LIKE IT, not a recorder of constructor
// arguments.
//
// Each option below is modelled by the effect the real `@openpanel/web` has for
// it, as documented in `src/lib/op.ts`'s own comments: `trackScreenViews`
// patches the History API and reports a view per location change,
// `trackOutgoingLinks` and `trackAttributes` install click listeners that emit
// extra events, `disabled` QUEUES events until `ready()` instead of posting
// them, and `apiUrl`/`clientId` are where a posted beacon goes and who it says
// it is from. Every assertion in this file is therefore about what an observer
// of the beacons and of `window` would SEE, not about the options object.
//
// A module factory rather than a spy on the real export, because ES module
// namespace objects are read-only and `vi.spyOn` cannot redefine a binding.
//
// WHAT THIS CANNOT OBSERVE. This is a MODEL of the SDK. If the model and the
// real `@openpanel/web` disagree about what an option does, this file is green
// and production is wrong. `scripts/gate-analytics.mjs` is the end-to-end proof:
// it drives a real browser against the real SDK and intercepts the `/track`
// route.
type Beacon = { apiUrl: unknown; clientId: unknown; event: Record<string, unknown> }

const constructed: Record<string, unknown>[] = []
const posted: Beacon[] = []
const held: Record<string, unknown>[] = []

vi.mock('@openpanel/web', () => ({
  OpenPanel: class {
    options: Record<string, unknown>

    constructor(options: Record<string, unknown>) {
      constructed.push(options)
      this.options = options

      const host = globalThis.window as unknown as Record<string, unknown> | undefined
      if (options.trackScreenViews && host) {
        // The real SDK patches `history.pushState`/`replaceState` here and
        // reports the initial view as `window.location.href`.
        host.historyPatchedByTheSdk = true
        this.emit({ type: 'screen_view', href: String(host.locationHref ?? '') })
      }
      if (options.trackOutgoingLinks && host) host.outgoingLinkListener = true
      if (options.trackAttributes && host) host.attributeClickScanner = true
    }

    /** The app's own page-view report, from `src/app/_frontend.tsx`. */
    screenView(path: string) {
      this.emit({ type: 'screen_view', path })
    }

    track(name: string, properties?: Record<string, unknown>) {
      this.emit({ type: 'track', name, properties })
    }

    emit(event: Record<string, unknown>) {
      // `disabled` in this SDK means "queue until ready()", not "off". This app
      // never calls `ready()`, so a held event is never posted.
      if (this.options.disabled) {
        held.push(event)
        return
      }
      posted.push({ apiUrl: this.options.apiUrl, clientId: this.options.clientId, event })
    }
  },
}))

beforeEach(() => {
  constructed.length = 0
  posted.length = 0
  held.length = 0
  // op.ts caches its instance at module scope, so each case needs a fresh module
  // registry or the second one silently reuses the first one's instance and
  // asserts nothing.
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

// The SSR guard in src/lib/op.ts, tested where it actually matters.
//
// ⚠ This file is the real detector for that guard, and the reason it exists as a
// unit test rather than only as a browser assertion in scripts/gate-analytics.mjs
// is worth reading before anyone decides it is redundant.
//
// A browser gate can only observe the guard INDIRECTLY: load a page with
// JavaScript disabled and check that no beacon appeared. That assertion passes
// whether or not the guard is there, because with JS off no client code runs at
// all — it is the vacuous shape this repo has been bitten by four separate times,
// where the assertion written to close a gap could not fail. It also cannot see
// the server posting a beacon of its own, which is the failure that actually
// costs something.
//
// vitest runs with `environment: 'node'` (vitest.config.ts), so `window` is
// genuinely undefined here. That is a real SSR simulation rather than a mock of
// one, and deleting the `typeof window === 'undefined'` line in op.ts turns this
// file red immediately.
describe('op() under SSR', () => {
  it('returns null when there is no window, and never constructs the SDK', async () => {
    expect(typeof window).toBe('undefined')

    const { op } = await import('./op')

    expect(op()).toBeNull()
    // Called twice, because the accessor caches its instance: a guard that held
    // only on the first call would still leave every later render able to
    // construct, and a single call could not tell the two apart.
    expect(op()).toBeNull()
    // The return value and the construction are separate failures. A guard moved
    // to the wrong side of `new OpenPanel(...)` would still return null while
    // having already patched the History API and read `document.referrer`.
    // CONSTRUCTION IS THE OBSERVABLE HERE and it has no return value: the rule is
    // that nothing happens at all.
    expect(constructed).toHaveLength(0)
  })
})

describe('op() in the browser', () => {
  const inBrowser = (clientId: string, apiUrl = 'https://analytics.example.test/api') => {
    vi.stubGlobal('window', { locationHref: 'https://riverbed.test/reader?feed=A' })
    vi.stubEnv('VITE_OPENPANEL_CLIENT_ID', clientId)
    vi.stubEnv('VITE_OPENPANEL_API_URL', apiUrl)
  }

  it('sends a tracked event to the configured endpoint, identified by the configured client id', async () => {
    inBrowser('test-client-id')

    const { op } = await import('./op')
    await op()?.track('demo_save', { source: 'demo' })

    expect(posted).toEqual([
      {
        apiUrl: 'https://analytics.example.test/api',
        clientId: 'test-client-id',
        event: { type: 'track', name: 'demo_save', properties: { source: 'demo' } },
      },
    ])
  })

  it('reports NO page view of its own, so a filter click cannot count as a visit', async () => {
    // ⚠ `trackScreenViews` FALSE. The SDK's own listener reports
    // `window.location.href` and dedupes on it, so with this on, `reader.tsx`'s
    // filter sync (`navigate({ search, replace: true })`) makes every sidebar
    // click a new page view and the `/reader` number counts clicks instead of
    // visits. `_frontend.tsx` reports an explicit pathname instead, which is a
    // single source, so the double counting the OpenPanel docs warn about is
    // structurally impossible rather than merely avoided by convention. Nick's
    // call, 2026-08-03.
    inBrowser('test-client-id')

    const { op } = await import('./op')
    op()

    expect(posted).toEqual([])
    expect((globalThis.window as unknown as Record<string, unknown>).historyPatchedByTheSdk).toBeUndefined()
  })

  it('installs no click trackers, so the event set stays the five named events', async () => {
    // Both `trackOutgoingLinks` and `trackAttributes` default to TRUE in the SDK,
    // and each widens the event set past the five names AC 14 fixes: an
    // outgoing-link event per external anchor click, and a `data-track` scanner
    // on every button and link click.
    inBrowser('test-client-id')

    const { op } = await import('./op')
    op()

    const host = globalThis.window as unknown as Record<string, unknown>
    expect(host.outgoingLinkListener).toBeUndefined()
    expect(host.attributeClickScanner).toBeUndefined()
  })

  it('POSTS NOTHING when the client id never reached the bundle', async () => {
    // ⚠ `disabled` in this SDK means "queue until ready()", not "off". This app
    // never calls `ready()`, so the queue is never flushed and nothing is posted.
    // That is the intended fail-quiet behaviour for a build whose analytics build
    // arg went missing: a bundle that beaconed with an empty client id would be
    // rejected and retried three times per event with backoff.
    inBrowser('')

    const { op } = await import('./op')
    await op()?.track('demo_save')

    expect(posted).toEqual([])
    expect(held).toEqual([{ type: 'track', name: 'demo_save', properties: undefined }])
  })

  it('caches its instance, so page-view tracking is never started twice', async () => {
    inBrowser('test-client-id')

    const { op } = await import('./op')
    const first = op()

    // A second construction would re-patch the History API and queue a second
    // initial screen_view, double counting every page.
    expect(op()).toBe(first)
  })
})
