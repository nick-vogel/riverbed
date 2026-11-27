import { OpenPanel } from '@openpanel/web'

/**
 * The OpenPanel instance, created lazily and only in the browser.
 *
 * ⚠ This app server-renders every request, and `src/components/MarketingBlocks.tsx`
 * — one of the five event call sites — is the component that produces the homepage's
 * initial HTML. A module-scope `new OpenPanel(...)` would therefore run the
 * constructor during SSR. That constructor is NOT inert: it reads `document.referrer`
 * and `sessionStorage`, and with `trackScreenViews` it patches `history.pushState`
 * and `history.replaceState`. The SDK does guard those internally
 * (`isServer()` = `typeof document === 'undefined'`), but this repo's own convention
 * is an explicit guard at the boundary — see the `typeof window === 'undefined'`
 * checks in `reader.tsx`, `MarketingLayout.tsx` and `sonner.tsx` — so the module
 * never depends on someone else's guard staying correct.
 *
 * This is deliberately NOT the "analytics abstraction layer" AC 14 forbids. It
 * returns the SDK instance or null and nothing else; every event name still appears
 * as a string literal at its own `.track()` call site, and nothing sits between that
 * site and the SDK. What AC 14 rules out is indirection that hides which event fires
 * where — an event-named helper (`trackDemoSave()`) or a generic
 * `trackEvent(name, props)` funnel. `scripts/gate-analytics.mjs` checks that
 * distinction by parsing, not by grepping.
 */
let instance: OpenPanel | null = null

/**
 * Browser-only accessor. Returns null during SSR, so every call site is inert on the
 * server without each one needing its own guard.
 *
 * ⚠ This accessor reports NO page view by itself. `trackScreenViews` is off (see
 * below), so nothing here observes navigation — `src/app/_frontend.tsx` is the one
 * place that reports a view, and a surface not covered by that layout would be
 * silent. A page that fires only an event and never reports a view is a real
 * failure mode this phase already hit once, when a purely lazy accessor left
 * `/features`, `/faq`, `/privacy` and `/blog` reporting nothing at all.
 */
export function op(): OpenPanel | null {
  if (typeof window === 'undefined') return null
  if (instance) return instance

  const clientId = import.meta.env.VITE_OPENPANEL_CLIENT_ID

  instance = new OpenPanel({
    // `clientId` is a required string in the SDK's types. When the build arg never
    // reached the bundle this is empty, and `disabled` below is what makes that
    // state safe rather than a stream of rejected posts.
    clientId: clientId ?? '',
    apiUrl: import.meta.env.VITE_OPENPANEL_API_URL,
    // ⚠ OFF on purpose, and this is the option most likely to be "fixed" back to
    // `true` by someone reading the OpenPanel docs. Do not.
    //
    // Turning it on makes the SDK patch `history.pushState`/`replaceState` and
    // report every location change as `window.location.href`. `screenView` dedupes
    // on that full string, so `/reader?feed=A` and `/reader?feed=B` are two views —
    // and `reader.tsx` syncs the selected feed into the URL with
    // `navigate({ search, replace: true })`, so twenty filter clicks would report
    // twenty-one `/reader` views. The number would measure clicking, not visiting.
    // Nick's call, 2026-08-03: `/reader` must mean visits.
    //
    // `src/app/_frontend.tsx` reports page views instead, passing an explicit
    // PATHNAME, so `screenView` dedupes on the path and a search-only change is
    // correctly not a new view. The docs' double-count warning still holds and is
    // still respected: it is about TWO sources running at once, and switching this
    // off is what makes a single source structural rather than a convention the
    // next person can break by adding a tracker.
    trackScreenViews: false,
    // Both of these default to TRUE in the SDK. They are off on purpose: AC 14 fixes
    // the event set to five named events plus page views, and each of these emits
    // more (an outgoing-link event per external anchor click; a `data-track`
    // attribute scanner on every button and link click).
    trackOutgoingLinks: false,
    trackAttributes: false,
    // No client id means step 4's build-arg injection never reached this bundle.
    // ⚠ `disabled` in this SDK does NOT mean "do nothing" — it means events are
    // QUEUED until `ready()` is called. This app never calls `ready()`, so the net
    // effect is that nothing is ever posted, which is the intent: fail quiet rather
    // than beacon at an endpoint that will reject an empty client id. Read it as
    // "held forever", not as a kill switch. Step 4 is what keeps this branch from
    // ever being taken in production.
    disabled: !clientId,
  })

  return instance
}
