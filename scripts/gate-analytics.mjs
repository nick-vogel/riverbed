// v1.5 Phase 5 Step 3 gate (AC 14): OpenPanel on every surface, with a FIXED
// event set that can actually be trusted.
//
// ⚠ Every assertion here is a COUNT, never a presence check. "A demo_save event
// was seen" passes against a build that fires it twice, and against a build that
// fires save_created alongside it. This repo has been bitten four separate times
// by an assertion written to close a gap that could not fail, so the shape is:
// snapshot the event log, drive one action, wait for the expected event, wait
// again for a settle window so a DUPLICATE has time to arrive, then assert the
// exact number — including zero of the event that must not have fired.
//
// Beacons are intercepted and fulfilled locally, never allowed out. Two reasons,
// and the second is the important one:
//   1. The dev server reads a REAL client id from .env, so an un-intercepted run
//      would post gate traffic into the production OpenPanel project and corrupt
//      the very dashboard this phase exists to make trustworthy.
//   2. The SDK retries a failed post up to three times (@openpanel/sdk's Api.post,
//      maxRetries 3), so aborting would inflate counts and make "exactly one"
//      unprovable. Fulfilling with a 200 is what keeps the count honest.
//
// ⚠ `serviceWorkers: 'block'` on every context is load-bearing, not hygiene. The
// reader registers a service worker, a service worker proxies the page's fetch,
// and Phase 4 lost a whole gate to interception that never fired — it went green
// against a build known to be broken. Without this flag the beacon log here could
// silently stay empty and every "exactly one" assertion would fail loudly, or
// worse, every "exactly zero" assertion would pass for the wrong reason.
//
// The SSR guard in src/lib/op.ts is NOT provable from here and is deliberately
// delegated: see src/lib/op.test.ts, which this gate runs as case 6. A
// JavaScript-disabled page load cannot distinguish a guarded accessor from an
// unguarded one, because with JS off no client code runs either way.
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { MongoClient } from 'mongodb'
import { chromium } from 'playwright'
import ts from 'typescript'
import { emptyCrossRunState } from './_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const MONGO = mongoUrl()
const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const FIXTURE_PORT = 39291

/**
 * Fallback reader for the beacon target: process env first, then `.env`.
 *
 * ⚠ This is a PROXY for what the running app was built with, not the thing itself,
 * and the difference bites in this repo specifically. Vite inlines `VITE_*` at
 * dev-server START, this project's Vite watcher is known not to reliably serve
 * edits, and Vite also reads `.env.local` / `.env.[mode].local` at HIGHER
 * precedence than `.env`. So editing `.env` without restarting, or adding a
 * `.env.local`, would make this expect one host while the app targets another.
 * It fails in the safe direction (a false red, never a false green), but it is
 * still a guess, and it is worth knowing WHY it stays a guess: asking the running
 * page is not available. `import.meta` is only legal inside a module, so
 * `page.evaluate(() => import.meta.env…)` is a syntax error in the page's global
 * scope, and an injected module script is not processed by Vite so its
 * `import.meta.env` is undefined. Tried both; neither reads the app's real value.
 * If the gate ever reports the wrong expected host, restart the dev server before
 * suspecting the app.
 */
// From the environment only: run it as `pnpm gate gate-analytics`, which delivers
// the local env to it through `scripts/with-env.mjs` (eng-pipeline#51, #53). This
// script reads no `.env` itself.
const readEnvVar = (key) => process.env[key] || null
const CONFIGURED_API_URL = readEnvVar('VITE_OPENPANEL_API_URL')

/** `new URL()` throws on a path-only value such as `/api/op`, which is a real shape
 * for a same-origin proxy that dodges ad blockers. A throw here would end the run
 * with a stack trace instead of a FAIL line, and leak the browser, the fixture
 * server and the Mongo client with it. */
const originOf = (value) => {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

// How long to keep listening AFTER the expected event arrives, so a duplicate has
// time to show up and fail the count. Sized above the SDK's own 50ms screen-view
// debounce and its 500ms initial retry delay.
const SETTLE_MS = 1200

// The whole contract, in one place. Both halves are asserted: no event outside
// this set may fire, and each listed call site must fire its own event and only
// its own event.
const EXPECTED_EVENTS = ['demo_save', 'demo_start', 'feed_added', 'save_created', 'waitlist_submit']
const EXPECTED_CALL_SITES = [
  'src/app/_frontend/DemoPage.tsx',
  'src/app/_frontend/reader.tsx',
  'src/components/MarketingBlocks.tsx',
  // `feed_added` MOVED HERE from `AddFeedDialog.tsx` when the add became a
  // background job: the dialog closes on the enqueue and no longer knows whether
  // the add succeeded, so the only place that can still fire a success-only
  // event is the poller that reads the terminal status. The event SET is
  // unchanged, and there is deliberately no `feed_add_failed`.
  'src/lib/addFeedActions.ts',
]

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const api = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `JWT ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  let json = null
  try {
    json = await res.json()
  } catch {
    /* non-JSON */
  }
  return { status: res.status, json }
}

// Case 4 — NO ABSTRACTION LAYER, established by PARSING, not by grepping.
//
// A regex over the source cannot tell a call from the same characters inside a
// comment or a string, and op.ts's own header documents `.track()` in prose. It
// also cannot see through a prettier line break. So this walks the real TypeScript
// AST of every source file and asks four structural questions.
//
// The distinction AC 14 draws: an accessor returning the SDK instance or null is
// FINE, because the event name still appears literally at its own call site and
// nothing sits between that site and `.track`. What is forbidden is indirection
// that hides which event fires where — `trackDemoSave()`, or a generic
// `trackEvent(name, props)` funnel. Question 2 (string literal, never a variable)
// and question 3 (the exact set of files allowed to contain a call) are what make
// both of those shapes fail.
const sourceFiles = []
const walkDir = (dir) => {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walkDir(p)
    else if (/\.tsx?$/.test(entry)) sourceFiles.push(p)
  }
}
walkDir('src')
assert(sourceFiles.length > 50, `parsed a real source tree (${sourceFiles.length} files under src/)`)

/** A unit test that exercises `op()` is not an analytics call site, so the four
 * rules below judge production files only. PR #102 rewrote 16 unit tests to
 * assert on the row rather than on the call, which put two real `op()?.track()`
 * calls in `src/lib/op.test.ts`, and the call-site rule read them as a fifth
 * funnel. Blessing that file in EXPECTED_CALL_SITES was the other way out and is
 * the wrong one: it would let any later test hold a `.track()` the rule no longer
 * looks at, which is the hiding this case exists to prevent. Every test file under
 * `src/` is named `*.test.ts` or `*.test.tsx`; there is no second convention.
 *
 * The SDK-import rule keeps the whole tree on purpose. A test importing
 * `@openpanel/web` is still a second instance and a second configuration. */
const isTestFile = (file) => /\.test\.tsx?$/.test(file)

const trackCalls = []
const trackRefs = []
const openpanelImporters = []

for (const file of sourceFiles) {
  const text = readFileSync(file, 'utf8')
  const sf = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ true,
    file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  )

  const visit = (node) => {
    // Any import of the SDK, from anywhere. `op.ts` is meant to be the only one:
    // a second importer is a second instance and a second configuration.
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.moduleSpecifier.text.startsWith('@openpanel/')) openpanelImporters.push(file)
    }

    // ⚠ A DYNAMIC `import('@openpanel/web')` is a CallExpression with an
    // ImportKeyword, not an ImportDeclaration, so the check above is blind to it.
    // This is not a contrived evasion: OpenPanel's own Remix guide — cited in this
    // phase's plan — keeps the instance in a client-only module loaded exactly that
    // way, so it is the shape a developer following the docs would reach for.
    if (node.kind === ts.SyntaxKind.CallExpression && node.expression?.kind === ts.SyntaxKind.ImportKeyword) {
      const spec = node.arguments[0]
      if (spec && ts.isStringLiteral(spec) && spec.text.startsWith('@openpanel/')) openpanelImporters.push(file)
    }

    // `x.track(...)` and `x?.track(...)` are the same node shape; the optional
    // chain only adds a questionDotToken, so both are caught here.
    //
    // ⚠ `x['track'](...)` is NOT — it is an ElementAccessExpression, and reading
    // only PropertyAccessExpression let it escape the literal-name, on-op(),
    // call-site-file and event-set assertions all at once. Both forms are collected
    // now, so computed access is judged by the same four rules.
    const isTrackAccess =
      (ts.isPropertyAccessExpression(node.expression ?? {}) && node.expression.name?.text === 'track') ||
      (node.expression &&
        ts.isElementAccessExpression(node.expression) &&
        node.expression.argumentExpression &&
        ts.isStringLiteral(node.expression.argumentExpression) &&
        node.expression.argumentExpression.text === 'track')

    if (ts.isCallExpression(node) && isTrackAccess && !isTestFile(file)) {
      const receiver = node.expression.expression
      const firstArg = node.arguments[0]
      trackCalls.push({
        file,
        line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        // The receiver must be a bare `op()` call — not a stored instance, not a
        // member of some analytics object, which are the shapes a funnel takes.
        // Computed access never satisfies this, so `op()?.['track']` is reported.
        onOpAccessor:
          ts.isPropertyAccessExpression(node.expression) &&
          ts.isCallExpression(receiver) &&
          ts.isIdentifier(receiver.expression) &&
          receiver.expression.text === 'op' &&
          receiver.arguments.length === 0,
        // A NoSubstitutionTemplateLiteral (`` `demo_save` ``) is excluded on
        // purpose as well as a variable: it is one edit away from an interpolated
        // name, which is exactly the hiding this case exists to prevent.
        literalName: firstArg && ts.isStringLiteral(firstArg) ? firstArg.text : null,
      })
    }

    // ⚠ A BOUND method escapes everything above: `const send = op()?.track.bind(op())`
    // is not a call on `.track`, so a `send(name)` funnel would be invisible. Any
    // reference to `.track` that is not itself being called is reported here.
    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'track' &&
      !isTestFile(file) &&
      !(node.parent && ts.isCallExpression(node.parent) && node.parent.expression === node)
    ) {
      trackRefs.push({ file, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1 })
    }

    ts.forEachChild(node, visit)
  }
  visit(sf)
}

const nonLiteral = trackCalls.filter((c) => c.literalName === null)
assert(
  nonLiteral.length === 0,
  `every .track() call names its event as a string literal (${nonLiteral.length} did not${nonLiteral.length ? `: ${nonLiteral.map((c) => `${c.file}:${c.line}`).join(', ')}` : ''})`,
)

const notOnAccessor = trackCalls.filter((c) => !c.onOpAccessor)
assert(
  notOnAccessor.length === 0,
  `every .track() call is made directly on op() (${notOnAccessor.length} were not${notOnAccessor.length ? `: ${notOnAccessor.map((c) => `${c.file}:${c.line}`).join(', ')}` : ''})`,
)

const callSiteFiles = [...new Set(trackCalls.map((c) => c.file))].sort()
assert(
  JSON.stringify(callSiteFiles) === JSON.stringify(EXPECTED_CALL_SITES),
  `.track() appears in exactly the four expected files (got ${JSON.stringify(callSiteFiles)})`,
)

const trackedNames = [...new Set(trackCalls.map((c) => c.literalName).filter(Boolean))].sort()
assert(
  JSON.stringify(trackedNames) === JSON.stringify(EXPECTED_EVENTS),
  `the tracked event set is exactly the five named events (got ${JSON.stringify(trackedNames)})`,
)

assert(
  trackRefs.length === 0,
  `.track is never referenced without being called — no bound or aliased tracker (${trackRefs.length} found${trackRefs.length ? `: ${trackRefs.map((c) => `${c.file}:${c.line}`).join(', ')}` : ''})`,
)

const importers = [...new Set(openpanelImporters)]
assert(
  JSON.stringify(importers) === JSON.stringify(['src/lib/op.ts']),
  `only src/lib/op.ts imports the OpenPanel SDK, statically or dynamically (got ${JSON.stringify(importers)})`,
)

// The two options that default to TRUE in the SDK and would each widen the event
// set past AC 14. Read off the AST so a commented-out line cannot satisfy it.
{
  const opSrc = readFileSync('src/lib/op.ts', 'utf8')
  const sf = ts.createSourceFile('src/lib/op.ts', opSrc, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const flags = {}
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      const n = node.name.text
      if (['trackOutgoingLinks', 'trackAttributes', 'trackScreenViews'].includes(n)) {
        flags[n] = node.initializer.kind === ts.SyntaxKind.TrueKeyword
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  // ⚠ FALSE, and this assertion is the guard against it being helpfully switched
  // back on by someone reading the OpenPanel docs. With it on, the SDK reports every
  // location change as the full href, `reader.tsx`'s filter sync rewrites the search
  // on every sidebar click, and the `/reader` number silently starts counting clicks
  // instead of visits. Nick's call, 2026-08-03.
  assert(flags.trackScreenViews === false, `op.ts sets trackScreenViews: false (got ${flags.trackScreenViews})`)
  assert(flags.trackOutgoingLinks === false, `op.ts sets trackOutgoingLinks: false (got ${flags.trackOutgoingLinks})`)
  assert(flags.trackAttributes === false, `op.ts sets trackAttributes: false (got ${flags.trackAttributes})`)
}

// Case 6 — the SSR guard. Delegated to a unit test, on purpose: see this file's
// header. vitest runs with environment: 'node', so `window` is genuinely
// undefined there and the test is a real SSR simulation rather than a mock of
// one. Removing the guard from op.ts turns it red.
// ⚠ The signal is the child's EXIT CODE plus its parsed counts, never "the call
// did not throw". vitest writes its reporter summary to STDERR, so both streams
// are read. A run that reports zero passing tests is a failure here too: an
// empty or fully-skipped file exits 0 and would otherwise report green for a
// guard nothing exercised.
{
  const vitest = spawnSync('npx', ['vitest', 'run', 'src/lib/op.test.ts'], { stdio: 'pipe', encoding: 'utf8' })
  const output = (vitest.stdout || '') + (vitest.stderr || '')
  const summary = output.match(/^\s*Tests\s+(.+)$/m)?.[1] || ''
  const passed = Number(summary.match(/(\d+)\s+passed/)?.[1] || 0)
  const failed = Number(summary.match(/(\d+)\s+failed/)?.[1] || 0)
  const ssrGuardHolds = vitest.status === 0 && failed === 0 && passed > 0
  assert(ssrGuardHolds, 'src/lib/op.test.ts passes: op() returns null and never constructs the SDK without a window')
  if (!ssrGuardHolds) {
    console.error(
      `src/lib/op.test.ts FAILED — the SSR guard is gone or broken (exit ${vitest.status}, ${passed} passed, ${failed} failed)\n${output}`,
    )
  }
}

const fixtureAtom = () => `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Analytics Gate Fixture</title>
  <link href="http://127.0.0.1:${FIXTURE_PORT}/"/>
  <id>urn:riverbed:gate-analytics</id>
  <updated>2026-08-03T00:00:00.000Z</updated>
  <entry>
    <title>A fixture entry for the analytics gate</title>
    <link href="http://127.0.0.1:${FIXTURE_PORT}/entry-1"/>
    <id>urn:riverbed:gate-analytics:1</id>
    <updated>2026-08-03T00:00:00.000Z</updated>
    <summary>Nothing here matters except that the feed parses.</summary>
  </entry>
</feed>`

const fixture = createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/atom+xml; charset=utf-8' })
  res.end(fixtureAtom())
})
try {
  await new Promise((resolve, reject) => {
    fixture.once('error', reject)
    fixture.listen(FIXTURE_PORT, '127.0.0.1', resolve)
  })
} catch (err) {
  console.error(`gate-analytics: could not bind 127.0.0.1:${FIXTURE_PORT} (${err.code || err.message})`)
  process.exit(1)
}
const FIXTURE_URL = `http://127.0.0.1:${FIXTURE_PORT}/atom.xml`

const adminLogin = async (creds) => (await api('POST', '/users/login', { body: creds })).json?.token ?? null
let adminToken = await adminLogin(ADMIN)
if (!adminToken) {
  const first = await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })
  adminToken = first.json?.token ?? (await adminLogin(ADMIN))
}
if (!adminToken) {
  console.error('gate-analytics: cannot bootstrap admin')
  fixture.close()
  process.exit(1)
}

const mongo = new MongoClient(MONGO)
await mongo.connect()
await mongo.db().collection('rateLimit').deleteMany({})
await mongo.db().collection('authOtpCounters').deleteMany({})
// ⚠ **THE WAITLIST LIMITER IS THE ONE NOBODY REMEMBERS.** src/lib/waitlistLimit.ts
// allows FIVE submits per IP per HOUR in its own `waitlistLimits` collection, not
// in `rateLimit`, which is what the two lines above clear. This gate spends two of
// those five on every run (a new signup and a resubmit), so the third run inside
// an hour is rejected, the form shows an error instead of the already-joined
// state, and the gate reports a phantom product failure. Found on the M4 mutation
// run, after the baseline had quietly used up the allowance.
//
// That collection is one of the four the taxonomy marks `crossRun`, and the sweep
// empties all four. The rule lives in the taxonomy, so no gate has to carry its
// own copy of it. (riverbed#152.)
await emptyCrossRunState()

const stamp = Date.now()

// A feed + item the reader can save, seeded as admin. ASSERT EVERY FIXTURE: a
// silently-missing item would make "exactly one save_created" fail as a product
// defect when the real cause is that there was nothing to save.
const feedId = (
  await api('POST', '/feeds', {
    token: adminToken,
    body: {
      canonicalUrl: `gate-analytics-${stamp}.invalid/feed`,
      url: `https://gate-analytics-${stamp}.invalid/feed`,
      title: 'Analytics Gate Outlet',
    },
  })
).json?.doc?.id
const itemId = (
  await api('POST', '/items', {
    token: adminToken,
    body: {
      feed: feedId,
      guidHash: `gate-analytics-${stamp}`,
      title: 'The Analytics Gate Article',
      url: 'https://gate-analytics.invalid/article',
      summary: 'A fixture article for the analytics gate.',
      publishedAt: '2026-01-02T00:00:00.000Z',
    },
  })
).json?.doc?.id
assert(Boolean(feedId) && Boolean(itemId), 'admin fixture feed + item created')

// A real published post slug, discovered rather than hardcoded — case 2 needs a
// /blog/$slug page and a hardcoded slug would rot into a false failure.
const blogHtml = await fetch(`${BASE}/blog`).then((r) => r.text())
const blogSlug = [...blogHtml.matchAll(/href="\/blog\/([^"/.]+)"/g)].map((m) => m[1])[0] ?? null
assert(Boolean(blogSlug), `a published blog post exists to page-view (${blogSlug})`)

const browser = await chromium.launch()

/**
 * Intercepts every OpenPanel beacon in a context and returns the growing log.
 * Route registration is on the CONTEXT, not the page, so a popup or a second page
 * cannot slip a beacon past it.
 */
const captureBeacons = async (ctx) => {
  const events = []
  await ctx.route(
    (url) => url.pathname.endsWith('/track'),
    async (route) => {
      let body = null
      try {
        body = route.request().postDataJSON()
      } catch {
        /* a beacon we cannot parse is still recorded, with a null name */
      }
      events.push({
        name: body?.payload?.name ?? null,
        path: body?.payload?.properties?.__path ?? null,
        origin: new URL(route.request().url()).origin,
      })
      // 200 with a session, so the SDK treats it as delivered and never retries.
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ deviceId: 'gate-device', sessionId: 'gate-session' }),
      })
    },
  )
  // Count what a visitor's build sends. TanStack Start's client entry wraps the app
  // in <StrictMode>, and in a dev build React runs every mount effect twice there, so
  // one `demo_start` call reported two. A production build runs it once. The entry is
  // served with a Fragment in its place. If a later version moves the entry, this
  // stops matching and the count goes back to two.
  await ctx.route(
    (url) => url.pathname.endsWith('/default-entry/client.tsx'),
    async (route) => {
      const response = await route.fetch()
      const source = await response.text()
      await route.fulfill({ response, body: source.replace('["StrictMode"]', '["Fragment"]') })
    },
  )
  return events
}

/**
 * The reported path of a page-view beacon.
 *
 * `_frontend.tsx` reports a bare pathname (`/features`), so the common case is not
 * a parseable absolute URL. The absolute branch is kept deliberately: if anyone
 * switches back to the SDK's own `trackScreenViews`, its beacons carry a full href,
 * and without this they would parse to `null`, match no route, and every page-view
 * assertion would fail as a mystery rather than as the regression it is.
 */
const pathOf = (e) => {
  if (typeof e.path !== 'string' || e.path === '') return null
  try {
    return new URL(e.path).pathname
  } catch {
    return e.path.startsWith('/') ? e.path.split(/[?#]/)[0] : null
  }
}

/** The reported path VERBATIM, before any stripping. `pathOf` above would hide a
 * search string by normalising it away, and the search string is exactly what the
 * no-`?` assertion exists to catch. */
const rawPathOf = (e) => (typeof e.path === 'string' ? e.path : '')
const countSince = (events, from, name) => events.slice(from).filter((e) => e.name === name).length
const viewsSince = (events, from, pathname) =>
  events.slice(from).filter((e) => e.name === 'screen_view' && pathOf(e) === pathname).length

const waitFor = async (pred, timeout = 15_000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if (pred()) return true
    await sleep(100)
  }
  return false
}

/**
 * The core count assertion. Waits for the event, then keeps listening through the
 * settle window so a DUPLICATE is caught, then asserts the exact number. A
 * presence check would pass on two; this does not.
 */
const expectExactlyOne = async (events, from, name, label) => {
  await waitFor(() => countSince(events, from, name) >= 1)
  await sleep(SETTLE_MS)
  const n = countSince(events, from, name)
  assert(n === 1, `${label}: exactly one ${name} (got ${n})`)
}

const expectNone = (events, from, name, label) => {
  const n = countSince(events, from, name)
  assert(n === 0, `${label}: zero ${name} (got ${n})`)
}

/**
 * A page view is asserted TWICE, and the second half is not redundant.
 *
 * The path-matched count answers "did this route report a view". The TOTAL
 * screen_view count answers "and nothing else reported one" — which the first
 * check cannot see, because it keys on `properties.__path` and an event with a
 * blank or missing `__path` matches no route and is silently skipped.
 *
 * That is not hypothetical. The M2b mutation (a manual `track('screen_view', …)`
 * added alongside `trackScreenViews`) emits its duplicate with `__path: ""`, so
 * every per-route count stayed at exactly one and the double-count went
 * undetected — the gate reported nine green page-view assertions against a build
 * emitting two beacons per page. The total is what kills it.
 */
const expectExactlyOnePageView = async (events, from, pathname, label) => {
  await waitFor(() => viewsSince(events, from, pathname) >= 1)
  await sleep(SETTLE_MS)
  const onRoute = viewsSince(events, from, pathname)
  const total = countSince(events, from, 'screen_view')
  assert(onRoute === 1, `${label}: exactly one page view for ${pathname} (got ${onRoute})`)
  assert(total === 1, `${label}: exactly one page view beacon in total, whatever its path (got ${total})`)
}

// Case 6 (browser half) — the server renders with analytics configured.
//
// op.test.ts above carries the SSR guard itself. This proves the two
// server-rendered routes do not 500, which is the OTHER way an SSR-unsafe
// analytics module shows up.
{
  const noJsCtx = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: 'block' })
  const page = await noJsCtx.newPage()
  for (const route of ['/', '/demo']) {
    const res = await page.goto(`${BASE}${route}`, { waitUntil: 'load' })
    assert(res?.status() === 200, `SSR: ${route} renders without JavaScript (status ${res?.status()})`)
  }
  await noJsCtx.close()
}

// Cases 1, 2, 3, 5 — the public surfaces, logged out.
const pubCtx = await browser.newContext({ serviceWorkers: 'block' })
const pub = await captureBeacons(pubCtx)
const page = await pubCtx.newPage()

// Case 5 — a page view on every public surface, each exactly once.
const publicRoutes = ['/', '/features', '/faq', '/privacy', '/blog', `/blog/${blogSlug}`, '/demo']
for (const route of publicRoutes) {
  const from = pub.length
  const res = await page.goto(`${BASE}${route}`, { waitUntil: 'load' })
  assert(res?.status() === 200, `fixture: ${route} returns 200 (got ${res?.status()})`)
  await expectExactlyOnePageView(pub, from, route, `page view on ${route}`)
}

// The beacons reached the CONFIGURED analytics host — compared against the value
// the app was actually built with, not merely against "not the app's own origin".
//
// ⚠ That weaker form was the original assertion here and it could not fail.
// `@openpanel/sdk`'s Api constructor is `baseUrl: e.apiUrl || 'https://api.openpanel.dev'`,
// so dropping or misspelling VITE_OPENPANEL_API_URL does not error — it silently
// retargets every beacon at OpenPanel CLOUD, where a self-hosted client id means
// nothing and nothing is recorded. Cloud is one origin and is not the app's origin,
// so the old check passed and all 57 counts stayed green against a build whose
// analytics landed nowhere. That is precisely the silent-failure class Step 4
// exists for, reproduced inside the gate meant to catch it.
{
  assert(Boolean(CONFIGURED_API_URL), `fixture: VITE_OPENPANEL_API_URL is configured (got ${CONFIGURED_API_URL})`)
  const expected = CONFIGURED_API_URL ? originOf(CONFIGURED_API_URL) : null
  assert(
    expected !== null || !CONFIGURED_API_URL,
    `fixture: VITE_OPENPANEL_API_URL is absolute, so it has an origin to compare (got ${CONFIGURED_API_URL})`,
  )
  const origins = [...new Set(pub.filter((e) => e.origin).map((e) => e.origin))]
  assert(
    origins.length === 1 && origins[0] === expected,
    `beacons post to the configured analytics origin ${expected} (got ${JSON.stringify(origins)})`,
  )
}

// ⚠ WHAT IS NOT COVERED HERE, stated rather than faked.
//
// `_frontend.tsx` reads the path from the router (`useRouterState`), so it keeps
// reporting if this app ever gains client-side navigation. It has none today:
// `src/` holds exactly ONE `navigate()` call and it changes only the search, and
// there is no `<Link>` from `@tanstack/react-router` anywhere, so every page
// transition is a document load. The gate therefore has nothing to drive that
// branch with, and it ships unexercised.
//
// An earlier version of this file drove `history.pushState` directly and called
// that coverage. It is not: the SDK's history patch is switched off now
// (`trackScreenViews: false`), and the router does not react to a raw pushState
// either, so such a drive proves only that nothing listens. Before that, an
// assertion here claimed a blog-link click was a client-side navigation and that
// the previous page was not replayed — which could not fail, because a document
// load starts with an empty `lastPath`. Two rounds of dressing this up as coverage
// is enough; the honest record is this comment.

// A link click still gets its own assertion, but labelled for what it is today: a
// document load. Kept because it is how a reader actually moves through the blog,
// and because it starts covering the History path for free if these ever become
// router links.
{
  await page.goto(`${BASE}/blog`, { waitUntil: 'load' })
  await sleep(SETTLE_MS)
  const from = pub.length
  await page.click(`a[href="/blog/${blogSlug}"]`)
  await page.waitForURL(`${BASE}/blog/${blogSlug}`, { timeout: 10_000 })
  await expectExactlyOnePageView(pub, from, `/blog/${blogSlug}`, `clicking through to /blog/${blogSlug}`)
}

// Case 1 — waitlist_submit, on a genuinely new signup only. Guarded: an unguarded
// wait here threw on the M4 mutation run and killed everything after it, which is
// how the `waitlistLimits` residue above stayed invisible.
try {
  await page.goto(`${BASE}/`, { waitUntil: 'load' })
  await sleep(SETTLE_MS)
  const email = `gate-analytics-${stamp}@riverbed.test`
  const from = pub.length
  await page.fill('[data-testid="waitlist-email"]', email)
  await page.click('[data-testid="waitlist-submit"]')
  await page.waitForSelector('[data-testid="waitlist-success"]', { timeout: 10_000 })
  await expectExactlyOne(pub, from, 'waitlist_submit', 'new waitlist signup')

  // A RESUBMIT is not a join. The `already` branch returns before the event, and
  // this is the assertion that keeps it that way — the data layer always deduped,
  // so nothing else would notice the event being moved above the branch.
  await page.goto(`${BASE}/`, { waitUntil: 'load' })
  await sleep(SETTLE_MS)
  const fromResubmit = pub.length
  await page.fill('[data-testid="waitlist-email"]', email)
  await page.click('[data-testid="waitlist-submit"]')
  await page.waitForSelector('[data-testid="waitlist-already"]', { timeout: 10_000 })
  await sleep(SETTLE_MS)
  expectNone(pub, fromResubmit, 'waitlist_submit', 'waitlist resubmit')
} catch (err) {
  // Name the residue explicitly: this is the failure mode the cleanup above
  // prevents, and reading "waitlist-already never appeared" without it sends the
  // next person hunting a product bug that is not there.
  assert(
    false,
    `waitlist: could not drive the form (${err.message.split('\n')[0]}) — if the page showed an error instead of the already-joined state, check the waitlistLimits allowance`,
  )
}

// Case 1 — demo_start, once per arrival at /demo.
{
  const from = pub.length
  await page.goto(`${BASE}/demo`, { waitUntil: 'load' })
  await expectExactlyOne(pub, from, 'demo_start', 'arriving at /demo')
}

// Cases 1 + 3 — demo_save fires, and save_created does NOT. /demo and the reader
// render through the same SavePrompt, so this pair is the only thing standing
// between the marketing demo and the real save metric.
//
// ⚠ REWRITTEN BY DEMO-PARITY PHASE 2 (AC 15), because that phase is what breaks
// it. This block used to wait on `[data-testid="demo-capture"]`, the inline
// `<pre>` the hand-built demo rendered its capture into. `/demo` is the real
// reader now: the save is TERMINAL, so the row leaves the unread list and the
// capture lands in the Outbox. The completion signal is therefore the row's
// DISAPPEARANCE, not the appearance of a block that no longer exists.
//
// This gate is an AC 2 suite member and its `/demo` cases run BEFORE its reader
// cases, so leaving the rewrite to a later phase would abort the file before its
// reader coverage ran and land this phase on a red suite.
{
  await sleep(SETTLE_MS)
  const from = pub.length
  // The row actions are hover-revealed; a bare click is intercepted by the
  // summary paragraph beneath them.
  await page.locator('[data-item-id="river-1"]').hover()
  await page.click('[data-item-id="river-1"] [data-testid="save"]')
  await page.waitForSelector('[data-item-id="river-1"] [data-testid="why-input"]', { timeout: 5_000 })
  await page.fill('[data-item-id="river-1"] [data-testid="why-input"]', 'Saved by the analytics gate.')
  await page.click('[data-item-id="river-1"] [data-testid="confirm-save"]')
  // The save is terminal: the row goes.
  await page.waitForSelector('[data-item-id="river-1"]', { state: 'detached', timeout: 5_000 })
  await expectExactlyOne(pub, from, 'demo_save', 'saving on /demo')
  expectNone(pub, from, 'save_created', 'saving on /demo')
}

await pubCtx.close()

// Cases 1, 3, 5 — the authenticated reader.
const appCtx = await browser.newContext({ serviceWorkers: 'block' })
const app = await captureBeacons(appCtx)
const appPage = await appCtx.newPage()

const otpLogin = async (p, email) => {
  await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await p.fill('input[type="email"]', email)
  await p.click('button:text-is("Email me a code")')
  await p.waitForSelector('input[inputmode="numeric"]')
  let otp = null
  for (let i = 0; i < 20 && !otp; i += 1) {
    const j = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (j.messages || []).find((x) => /sign-in code/i.test(x.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(400)
  }
  if (!otp) throw new Error('gate-analytics: no OTP arrived in Mailpit')
  await p.fill('input[inputmode="numeric"]', otp)
  await p.click('button:text-is("Sign in")')
  await p.waitForURL(`${BASE}/reader`, { timeout: 20_000 })
}

await otpLogin(appPage, `gate-analytics-reader-${stamp}@riverbed.test`)
await appCtx.request.post(`${BASE}/api/subscriptions`, { data: { feed: feedId } })

// Case 5 — the authenticated reader is a surface too, and it is the one route the
// public sweep above cannot reach.
{
  const from = app.length
  await appPage.goto(`${BASE}/reader`, { waitUntil: 'load' })
  await expectExactlyOnePageView(app, from, '/reader', 'page view on /reader')
}

// ⚠ A FILTER CLICK IS NOT A PAGE VIEW (Nick, 2026-08-03). The `/reader` number has
// to mean visits.
//
// `reader.tsx` syncs the selected feed into the URL with
// `navigate({ search, replace: true })`. With the SDK's own `trackScreenViews`
// switched on, that rewrite is a location change reported as the full href, and
// `screenView` dedupes on the href — so `/reader?feed=A` and `/reader?feed=B` are
// two views and twenty filter clicks report twenty-one. `_frontend.tsx` passes an
// explicit pathname instead, which is what makes a search-only change correctly not
// a view.
//
// ⚠ The URL is checked to have ACTUALLY CHANGED before the zero is asserted. Without
// that, this passes when the clicks did nothing at all — a hidden row, a renamed
// testid, a filter that silently stopped syncing — which is the shape that makes a
// zero-count assertion worthless.
try {
  await appPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(SETTLE_MS)
  const from = app.length
  const urlsSeen = new Set([new URL(appPage.url()).search])

  const feedRows = appPage.locator('[data-testid="feed-row"]')
  const rowCount = await feedRows.count()
  assert(rowCount > 0, `fixture: the reader sidebar has a feed row to filter by (got ${rowCount})`)

  // Click back and forth so the search string genuinely changes more than once.
  for (let i = 0; i < 3; i += 1) {
    await feedRows.nth(i % rowCount).click({ position: { x: 8, y: 8 } })
    await sleep(400)
    urlsSeen.add(new URL(appPage.url()).search)
    await appPage.locator('[data-testid="feed-row-all"]').click({ position: { x: 8, y: 8 } })
    await sleep(400)
    urlsSeen.add(new URL(appPage.url()).search)
  }

  assert(urlsSeen.size > 1, `fixture: the filter clicks actually rewrote the URL search (saw ${JSON.stringify([...urlsSeen])})`)
  await sleep(SETTLE_MS)
  expectNone(app, from, 'screen_view', 'filtering the reader by feed')
} catch (err) {
  assert(false, `filtering the reader: could not drive the sidebar (${err.message.split('\n')[0]})`)
}

// Cases 1 + 3 — save_created fires in the real reader, and demo_save does NOT.
//
// ⚠ Wrapped, because an unguarded Playwright wait THROWS and ends the run, leaving
// every later case unexercised while the output reads like a pass. Three gate
// crashes in this project came from exactly that, and this gate hit a fourth on its
// first run. A driving failure must be reported as a failure, not as an exception.
try {
  const item = appPage.locator(`[data-testid="unread-item"][data-item-id="${itemId}"]`)
  await item.waitFor({ timeout: 15_000 })
  // The per-row actions are revealed on hover (the Feedly/Gmail pattern), so the
  // row's summary paragraph sits over the save button until the pointer is on the
  // row. Hovering is what a user does; clicking through with `force` would skip the
  // reveal and stop the gate from noticing if the reveal ever broke.
  await item.hover()
  const from = app.length
  await item.locator('[data-testid="save"]').click()
  await item.locator('[data-testid="why-input"]').waitFor({ timeout: 5_000 })
  await item.locator('[data-testid="why-input"]').fill('Saved by the analytics gate.')
  await item.locator('[data-testid="confirm-save"]').click()
  await expectExactlyOne(app, from, 'save_created', 'saving in the reader')
  expectNone(app, from, 'demo_save', 'saving in the reader')
} catch (err) {
  assert(false, `saving in the reader: could not drive the save (${err.message.split('\n')[0]})`)
}

// Case 1 — feed_added, once per accepted feed. Guarded for the same reason as the
// save above: a throw here would take the whole-run event-set check with it.
try {
  await appPage.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
  await sleep(SETTLE_MS)
  const from = app.length
  await appPage.click('[data-testid="add-feed-button"]')
  await appPage.waitForSelector('[data-testid="add-feed-dialog"]')
  await appPage.fill('[data-testid="add-url"]', FIXTURE_URL)
  await appPage.click('[data-testid="add-button"]')
  await appPage.waitForFunction(
    () => !document.querySelector('[data-testid="add-feed-dialog"]') || Boolean(document.querySelector('[data-testid="add-error"]')),
    undefined,
    { timeout: 30_000 },
  )
  assert((await appPage.locator('[data-testid="add-error"]').count()) === 0, 'fixture: the gate feed was accepted, not rejected')
  await expectExactlyOne(app, from, 'feed_added', 'adding a feed')
} catch (err) {
  assert(false, `adding a feed: could not drive the dialog (${err.message.split('\n')[0]})`)
}

// The event set across the WHOLE run, both contexts. This is what catches an
// option like trackOutgoingLinks being switched back on: the source check above
// reads the config, this reads what actually left the page.
{
  const seen = [...new Set([...pub, ...app].map((e) => e.name))].sort()
  const allowed = [...EXPECTED_EVENTS, 'screen_view'].sort()
  const extra = seen.filter((n) => !allowed.includes(n))
  assert(extra.length === 0, `no event outside the fixed set was emitted (saw extra: ${JSON.stringify(extra)})`)
  for (const name of EXPECTED_EVENTS) {
    assert(seen.includes(name), `${name} was emitted at least once across the run`)
  }
}

// No reported path carries a search string, anywhere in the run.
//
// This is the whole-run backstop for the filter-click decision, and it is
// deliberately a different shape from the per-window count above: that one proves
// the reader's own filter clicks add nothing, this one proves NO surface anywhere
// ever reports a `?`. A future page that starts syncing state into its URL would
// slip past the first check and be caught by this one.
//
// Read from the RAW reported path, not through `pathOf`, which normalises a search
// string away and would make this pass against exactly what it is looking for.
{
  const views = [...pub, ...app].filter((e) => e.name === 'screen_view')
  const withQuery = [...new Set(views.map(rawPathOf).filter((p) => p.includes('?')))]
  assert(views.length > 0, `fixture: page views were captured to check (got ${views.length})`)
  assert(
    withQuery.length === 0,
    `no page view reports a search string, so the numbers mean visits (got ${JSON.stringify(withQuery)})`,
  )
  // And the paths really are bare paths, not full hrefs — the shape that would come
  // back if the SDK's own trackScreenViews were switched on again.
  const absolute = [...new Set(views.map(rawPathOf).filter((p) => /^https?:\/\//.test(p)))]
  assert(
    absolute.length === 0,
    `page views report a bare pathname, not a full URL (got ${JSON.stringify(absolute)})`,
  )
}

await appCtx.close()
await browser.close()
await mongo.close()
fixture.close()

console.log(failures === 0 ? '\ngate-analytics: PASS' : `\ngate-analytics: ${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
