// Which suite runs which gate, and the loop that runs one.
//
// EVERY `scripts/gate-*.mjs` FILE HAS ONE OF THREE HOMES: a suite below, a step in
// `.github/workflows/ci.yml`, or `MANUAL_GATES` with the reason nothing runs it.
// `gate-suites.test.mjs` fails the build on a file with none. About twenty gates had
// none until riverbed#40, and a break in any of them was silent.
//
// To add a gate:
//   - it drives `/reader` or `/demo`: nothing to do, those two suites pick it up;
//   - it needs the server, Mongo or Mailpit and no browser: add it to REQUEST_GATES;
//   - it drives another page in a browser: add it to SITE_GATES.
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { REPO_ROOT, runFromRepoRoot } from './repo-root.mjs'
import { codeOf } from './source-scan.mjs'

const SCRIPTS_DIR = join(REPO_ROOT, 'scripts')

/**
 * `pnpm gate:request`: a server, Mongo and Mailpit, and no browser. CI runs these on
 * every pull request, so none of them may read a live site.
 *
 * ⚠ THE ORDER CARRIES TWO FACTS. The slow ones come first and `opml` fifth, so that
 * `--shard=i/3` deals them out evenly. `gate-c-limits` is last because it spends the
 * hour's magic-link allowance for this machine.
 */
export const REQUEST_GATES = [
  'gate-poll.mjs',
  'gate-post-limit.mjs',
  'gate-kick-refresh.mjs',
  'gate-pages.mjs',
  'gate-opml.mjs',
  'gate-opml-export.mjs',
  'gate-pages-render.mjs',
  'gate-canonical.mjs',
  'gate-refresh.mjs',
  'gate-blog-rss.mjs',
  'gate-seo.mjs',
  'gate-feed-cascade.mjs',
  'gate-waitlist.mjs',
  'gate-probe.mjs',
  'gate-session-renewal.mjs',
  'gate-visitor-limits.mjs',
  'gate-c-limits.mjs',
]

/** `pnpm gate:site`: a browser, on pages that are neither `/reader` nor `/demo`. */
export const SITE_GATES = ['gate-admin-fonts.mjs', 'gate-blog.mjs', 'gate-features.mjs', 'gate-video-embed.mjs']

/** Gates that nothing runs, and why. Run one by hand with `pnpm gate <name>`. */
export const MANUAL_GATES = {
  'gate-b-flag.mjs':
    'Needs the server started twice, with REGISTRATION_OPEN=false and then true, and EXISTING_EMAIL set for the closed run.',
  'gate-registration-closed.mjs': 'Needs a server started with REGISTRATION_OPEN=false, and every other gate needs it open.',
  'gate-probe-index.mjs':
    'Flaky on a small database: Mongo sometimes answers from the {createdAt: 1} index, and two assertions want a feed-prefixed one.',
  'gate-production-boot.mjs': 'Needs a full production build first, and serves on the port the dev server uses.',
  'gate-templates.mjs':
    'Runs two unit test files that `pnpm test` already runs. It is here to check a real capture, named in VAULT_EXEMPLAR_PATH.',
  'gate-video-bundle.mjs': 'Bundles the walkthrough video with Remotion. Run it before `pnpm video:render`.',
}

/** Every gate file in `scripts/`, the suite runners included. */
export const gateFiles = () =>
  readdirSync(SCRIPTS_DIR)
    .filter((f) => f.startsWith('gate-') && f.endsWith('.mjs'))
    .sort()

// A literal, matched as text against each gate's SOURCE for the membership rule.
// It is never opened, so it stays relative on purpose: it is a string to search
// for, not a path to read.
const READER_SOURCE = 'src/app/_frontend/reader.tsx'
const NAVIGATES = /(goto|waitForURL)\([^)]*\/reader/
const NAMES_READER_SOURCE = new RegExp(READER_SOURCE.replace(/[./]/g, (c) => `\\${c}`))
// The browser sign-in of `gate-setup.mjs`, which ends on `/reader` without the gate
// writing that address. A comment on its own line does not count. One after code on the
// same line does.
const SIGNS_IN_TO_READER = /\bsignInToReader\b/

/** Why a gate with this source belongs to the reader suite. Two `false`s mean it does not. */
export const readerReasons = (source) => ({
  navigates: NAVIGATES.test(source) || SIGNS_IN_TO_READER.test(codeOf(source)),
  readsSource: NAMES_READER_SOURCE.test(source),
})

/**
 * The reader suite's members, derived from each gate's source. The rule and its
 * reasons are in the header of `gate-reader-suite.mjs`.
 *
 * THE RUNNERS ARE LEFT OUT. The reader runner's own header names the path that
 * clause (2) looks for, so without this the suite would spawn itself.
 */
export const readerMembers = () =>
  gateFiles()
    .filter((file) => !Object.hasOwn(SUITES, file))
    .map((file) => ({ file, ...readerReasons(readFileSync(join(SCRIPTS_DIR, file), 'utf8')) }))
    .filter((m) => m.navigates || m.readsSource)

/** The demo suite's members. The reasons are in the header of `gate-demo-suite.mjs`. */
export const demoMembers = () =>
  gateFiles()
    .filter((f) => !Object.hasOwn(SUITES, f))
    .filter((f) => f.startsWith('gate-demo') || f === 'gate-waitlist-anchor.mjs')

/** Each suite runner, and the files it runs. */
export const SUITES = {
  'gate-reader-suite.mjs': () => readerMembers().map((m) => m.file),
  'gate-demo-suite.mjs': demoMembers,
  'gate-request-suite.mjs': () => REQUEST_GATES,
  'gate-site-suite.mjs': () => SITE_GATES,
}

/** The gates a workflow file runs. A gate named in a comment is not one it runs. */
export const gatesRunBy = (workflow) =>
  workflow
    .split('\n')
    .flatMap((line) => /^\s*(?:- )?(?:run: )?node scripts\/(gate-[a-z0-9-]+\.mjs)/.exec(line)?.[1] ?? [])

/**
 * The members whose name contains `only` (the `GATE_ONLY` variable), or all of them
 * when it is unset. THROWS when it matches none: running no gate and printing PASS
 * is how a typo used to look like a green run.
 */
export const pickOnly = ({ command, members, only }) => {
  if (!only) return members
  const picked = members.filter((f) => f.includes(only))
  if (picked.length > 0) return picked
  const elsewhere = gateFiles().filter((f) => f.includes(only))
  throw new Error(
    elsewhere.length > 0
      ? `GATE_ONLY=${only} matches no member of ${command}. It does match ${elsewhere.join(', ')}, which this suite does not run.`
      : `GATE_ONLY=${only} matches no gate in scripts/. Check the spelling.`,
  )
}

/** The members of `--shard=i/n`: every n-th one, starting at the i-th. All of them with no flag. */
export const pickShard = ({ members, argv }) => {
  const flag = argv.find((a) => a.startsWith('--shard'))
  if (!flag) return members
  const [, index, count] = /^--shard=(\d+)\/(\d+)$/.exec(flag) ?? []
  if (!(Number(index) >= 1 && Number(index) <= Number(count))) {
    throw new Error(`${flag} is not a shard. Write --shard=1/3 for the first of three.`)
  }
  return members.filter((_, i) => i % Number(count) === Number(index) - 1)
}

/**
 * Run `members` one after the other and exit: 0 when every one passed, 1 otherwise.
 * One after the other because they share a database, a mailbox and the rate limits.
 * `--list` prints the members and runs nothing.
 */
export const runMembers = ({ command, members, argv = process.argv.slice(2), only = process.env.GATE_ONLY }) => {
  runFromRepoRoot()
  let selected
  try {
    const inShard = pickShard({ members, argv })
    selected = pickOnly({ command, members, only }).filter((f) => inShard.includes(f))
  } catch (err) {
    console.error(`${command}: FAIL: ${err.message}`)
    process.exit(1)
  }
  if (selected.length === 0) {
    const why = only ? 'GATE_ONLY names no gate in this shard' : 'no gate to run'
    console.error(`${command}: FAIL: ${why}, so a PASS here would mean nothing.`)
    process.exit(1)
  }
  if (argv.includes('--list')) {
    for (const m of selected) console.log(`  ${m}`)
    process.exit(0)
  }

  const failed = []
  for (const m of selected) {
    const started = Date.now()
    const { status } = spawnSync(process.execPath, [join(SCRIPTS_DIR, m)], { stdio: 'inherit', cwd: REPO_ROOT })
    const line = `\n── ${m}: ${status === 0 ? 'PASS' : 'FAIL'} (${((Date.now() - started) / 1000).toFixed(1)}s)\n`
    if (status === 0) console.log(line)
    else {
      failed.push(m)
      console.error(line)
    }
  }

  console.log('='.repeat(60))
  if (failed.length === 0) {
    console.log(`${command}: PASS: ${selected.length} of ${selected.length}`)
    process.exit(0)
  }
  console.error(`${command}: FAIL: ${failed.length} of ${selected.length}: ${failed.join(', ')}`)
  process.exit(1)
}
