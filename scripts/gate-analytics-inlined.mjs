// v1.5 Phase 5 Step 4 gate (AC 14, the half a local gate cannot reach): the
// OpenPanel client id actually reached the SHIPPED CLIENT BUNDLE.
//
// ⚠ THIS IS THE ONE GATE IN THIS REPO THAT RUNS IN CI, and the exception is
// deliberate. Every other `gate-*.mjs` here is a Playwright gate needing a seeded
// database and a running server, which CI is not the place for (see CLAUDE.md's
// commit-stage rule). This one is a grep over `.output/` riding a `pnpm build` that
// the `checks` job already performs, so it costs seconds — and it earns its place
// because the failure it detects is SILENT.
//
// The failure, stated plainly: Vite inlines `VITE_*` at `pnpm build`. The production
// image is built once in `release.yml` by `docker/build-push-action`, and Dokploy
// never builds — it redeploys an image already built in CI. So a value set on the
// Dokploy application reaches `process.env` at RUN time and never reaches the
// already-baked client bundle. Miss it and the site deploys, looks completely
// correct, and reports nothing at all. No human is a good detector for that, which
// is why it is a gate and not a checklist item.
//
// A second silent shape this catches: `@openpanel/sdk`'s Api constructor is
// `baseUrl: e.apiUrl || 'https://api.openpanel.dev'`. A missing API URL does not
// error, it retargets every beacon at OpenPanel CLOUD, where a self-hosted client id
// means nothing.
//
// `scripts/gate-analytics.mjs` proves the events and counts are right. It proves
// NOTHING about production: it runs against a dev server that reads `.env` from
// disk. These two gates are not redundant, they cover different halves of AC 14.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

const CLIENT_ID = process.env.VITE_OPENPANEL_CLIENT_ID
const API_URL = process.env.VITE_OPENPANEL_API_URL

// The environment this gate is judging. Both are checked BEFORE the bundle is
// searched, because "the id is not in the build" and "there was no id to put in
// the build" are different failures with different fixes, and a single combined
// message would send the reader to the wrong one.
assert(
  Boolean(CLIENT_ID),
  `VITE_OPENPANEL_CLIENT_ID is set for the build (unset means the repository VARIABLE is missing: https://github.com/nick-vogel/riverbed/settings/variables/actions)`,
)
assert(
  Boolean(API_URL),
  `VITE_OPENPANEL_API_URL is set for the build (unset silently retargets every beacon at OpenPanel Cloud)`,
)

// A short or empty id would make the substring search below match trivially — the
// empty string is a substring of every file. Guard the guard.
assert(
  !CLIENT_ID || CLIENT_ID.length >= 8,
  `the client id is long enough to search for without matching everything (${CLIENT_ID?.length ?? 0} chars)`,
)

if (!CLIENT_ID || CLIENT_ID.length < 8) {
  console.error('\ngate-analytics-inlined: cannot search the bundle without a usable client id')
  process.exit(1)
}

// The CLIENT bundle specifically.
//
// ⚠ `.output/public` and not `.output` as a whole. This app server-renders, so
// `op.ts` is compiled into the SERVER bundle too and the id would appear there
// whatever happened to the browser assets. Searching everything would let a build
// that inlined the id server-side only — the exact shape that reports nothing from
// a visitor's browser — pass this gate.
const CLIENT_DIR = '.output/public'
assert(existsSync(CLIENT_DIR), `the client build output exists at ${CLIENT_DIR} (run pnpm build first)`)

if (!existsSync(CLIENT_DIR)) {
  console.error('\ngate-analytics-inlined: no client build output to search')
  process.exit(1)
}

const jsFiles = []
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p)
    else if (/\.(js|mjs)$/.test(entry)) jsFiles.push(p)
  }
}
walk(CLIENT_DIR)
assert(jsFiles.length > 0, `the client build has JavaScript assets to search (${jsFiles.length} files)`)

const idHits = jsFiles.filter((f) => readFileSync(f, 'utf8').includes(CLIENT_ID))
assert(
  idHits.length > 0,
  `the OpenPanel client id is INLINED into the client bundle (searched ${jsFiles.length} files under ${CLIENT_DIR})`,
)

if (API_URL) {
  const urlHits = jsFiles.filter((f) => readFileSync(f, 'utf8').includes(API_URL))
  assert(
    urlHits.length > 0,
    `the OpenPanel API URL is INLINED into the client bundle (searched ${jsFiles.length} files under ${CLIENT_DIR})`,
  )
}

// The other half of the same fact, and not a restatement of it: `op.ts` passes
// `disabled: !clientId`, so a build that missed the injection ships an instance that
// QUEUES every event forever and posts nothing. Asserting the id is present says the
// build was fed; asserting no `disabled:!0` sits beside the constructor says the code
// took the enabled branch. A build could in principle carry the id in an unrelated
// string and still construct disabled.
//
// ⚠ It is scoped to files containing the client id, which means it CANNOT SPEAK when
// the id is missing entirely. That case is already caught above, but reporting `ok:`
// for a check that never ran is the shape this repo keeps getting burned by — a green
// line that proves nothing. So say so instead.
if (idHits.length === 0) {
  console.log('skip: the constructed-disabled check needs a bundle containing the client id; see the failure above')
} else {
  const disabledHits = idHits.filter((f) => {
    // Minified `true` is `!0`. Unminified builds keep the word.
    return /disabled:\s*(!0|true)\b/.test(readFileSync(f, 'utf8'))
  })
  assert(
    disabledHits.length === 0,
    `the shipped instance is NOT constructed disabled (${JSON.stringify(disabledHits)})`,
  )
}

console.log(
  failures === 0 ? '\ngate-analytics-inlined: PASS' : `\ngate-analytics-inlined: ${failures} FAILURE(S)`,
)
process.exit(failures === 0 ? 0 : 1)
