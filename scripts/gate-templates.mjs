// Phase 5 Step 1 gate: token rendering, the six-token filename grammar,
// broken-template fallback (AC 23), and the AC 22 exemplar diff.
//
// The AC 22 exemplar diff was SKIPPED from Phase 5 until 2026-07-26, waiting on
// a real vault link-capture from Nick — and, once the capture format changed,
// waiting so that it would certify the format he actually lives with rather than
// one already being replaced. Both are now settled: the plugin delivered a real
// capture into Knowsmore on 2026-07-26 under v1.1.0's format. That capture was a
// copied news article, so nick-vogel/riverbed#220 replaced it with a synthetic
// capture in the same shape, committed at src/lib/__fixtures__/. The diff itself lives in
// src/lib/captureTemplateExemplar.test.ts (it needs the TS constants) and this
// gate runs it. There is no skip path left: VAULT_EXEMPLAR_PATH now only
// OVERRIDES the committed exemplar, and a path that is set but missing fails.
import { execSync } from 'node:child_process'
import { runFromRepoRoot } from './lib/repo-root.mjs'

// Run in THIS checkout, whatever directory the caller is standing in. Must come
// before any relative path or spawned child. See lib/repo-root.mjs.
runFromRepoRoot()

let failures = 0
const assert = (cond, m) => {
  if (cond) console.log(`ok: ${m}`)
  else {
    failures += 1
    console.error(`FAIL: ${m}`)
  }
}

// Unit-style assertions (token substitution, filename grammar, fallback
// behavior) live in src/lib/captureTemplate.test.ts — run via vitest here
// so this gate is the single command Step 1's Execution log entry points
// to, matching the other steps' one-gate-per-step shape.
try {
  // Path-exact, not the bare `captureTemplate` substring: that also matched
  // captureTemplateExemplar.test.ts, so an AC 22 failure was reported twice and
  // the first report named the wrong file.
  execSync('pnpm vitest run src/lib/captureTemplate.test.ts --reporter=verbose', { stdio: 'inherit', cwd: process.cwd() })
  // No hardcoded assertion count here: the previous "(14 unit assertions)"
  // went stale the moment the suite grew (it is 30 now) and nothing could
  // catch that, since it was a log line rather than a check.
  console.log('ok: captureTemplate.test.ts — see the vitest summary above')
} catch {
  failures += 1
  console.error('FAIL: captureTemplate.test.ts had failing assertions')
}

// AC 22 exemplar diff. The render is compared BYTE-for-byte against the
// exemplar, not whitespace-normalized (the plan allowed normalizing as a
// fallback; it was not needed). CaptureVars are parsed back out of the exemplar
// itself, so the check cannot pass by echoing values the test supplies. See the
// test file's header for why that round trip is still not vacuous, and for what
// a synthetic exemplar leaves to a run with VAULT_EXEMPLAR_PATH.
try {
  execSync('pnpm vitest run src/lib/captureTemplateExemplar.test.ts --reporter=verbose', {
    stdio: 'inherit',
    cwd: process.cwd(),
  })
  console.log(
    `ok: AC 22 exemplar diff — default template renders byte-identically to ${
      process.env.VAULT_EXEMPLAR_PATH?.trim() || 'the committed exemplar capture'
    }`,
  )
} catch {
  failures += 1
  console.error('FAIL: AC 22 exemplar diff: the default template does not render the exemplar capture')
}

// `0 skipped` is a literal because there is no skip mechanism in this gate any
// more — the `skip()` helper and the AC 22 skip path were both removed. It
// cannot go stale without someone reintroducing one.
console.log(`\ngate-templates: ${failures} failure(s), 0 skipped`)
if (failures > 0) process.exit(1)
