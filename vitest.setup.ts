// Test setup, applied to every file. It does two things, and only in the files
// that opted into a DOM: it re-exposes localStorage, and it gives jsdom the
// `ResizeObserver` it lacks. The second never reports: a test that needs a size
// change stubs its own (see `readerPage.test.tsx`).
//
// ⚠ WHY THIS EXISTS: under `environment: 'jsdom'`, `window.localStorage` is
// `undefined` in this project while jsdom's own `Storage` instance is alive and
// well on the same object as `window._localStorage`. jsdom defines
// `localStorage` as an ACCESSOR whose getter needs jsdom's internal slots, and
// the environment hands tests a global object those slots do not reach through,
// so the getter answers `undefined`. Measured rather than guessed: at the point
// of failure `window.location.href` was already `http://localhost/` (so this is
// NOT the opaque-origin case, which is the usual explanation for a missing
// localStorage), `Object.getOwnPropertyNames(window)` contained both
// `localStorage` and `_localStorage`, and `_localStorage` was a real `Storage`
// whose `setItem`/`getItem` round-tripped.
//
// So this re-exposes the instance that already works, rather than substituting a
// hand-rolled stand-in. A fake Storage would be free to diverge from the real
// one — over key coercion, over the `null` a missing key returns — and a test
// asserting against a fake is a test of the fake.
//
// GUARDED THREE WAYS so it can never mask a genuine regression: it is inert
// without a `window` (the node-environment files), inert when `localStorage`
// already works, and inert when jsdom's internal is not there to re-expose.
if (typeof window !== 'undefined' && !window.localStorage) {
  const internal = (window as unknown as Record<string, unknown>)._localStorage
  if (internal) {
    Object.defineProperty(window, 'localStorage', {
      value: internal,
      configurable: true,
      writable: false,
    })
  }
}

if (typeof window !== 'undefined' && !window.ResizeObserver) {
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}
