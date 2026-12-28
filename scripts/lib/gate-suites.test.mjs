import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  MANUAL_GATES,
  REQUEST_GATES,
  SITE_GATES,
  SUITES,
  demoMembers,
  gateFiles,
  gatesRunBy,
  pickOnly,
  pickShard,
  readerMembers,
  readerReasons,
} from './gate-suites.mjs'
import { REPO_ROOT } from './repo-root.mjs'

const files = gateFiles()
const ciGates = gatesRunBy(readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8'))
const suiteMembers = Object.values(SUITES).flatMap((members) => members())

describe('every gate has a home', () => {
  it('finds the gates, the suite members and the CI steps at all', () => {
    expect(files.length).toBeGreaterThanOrEqual(120)
    expect(readerMembers().length).toBeGreaterThanOrEqual(60)
    expect(demoMembers().length).toBeGreaterThanOrEqual(16)
    expect(ciGates.length).toBeGreaterThanOrEqual(8)
  })

  it('leaves no gate out of every suite, CI step and the manual list', () => {
    const homed = new Set([...Object.keys(SUITES), ...suiteMembers, ...ciGates, ...Object.keys(MANUAL_GATES)])
    // `gate-content.mjs` is run by `gate-content-restore.mjs`, which CI runs.
    homed.add('gate-content.mjs')
    const homeless = files.filter((f) => !homed.has(f))
    expect(
      homeless,
      `nothing runs ${homeless.join(', ')}. Add it to a suite in scripts/lib/gate-suites.mjs, or to MANUAL_GATES with the reason.`,
    ).toEqual([])
  })

  it('names no gate that does not exist', () => {
    const named = [...Object.keys(SUITES), ...suiteMembers, ...ciGates, ...Object.keys(MANUAL_GATES)]
    expect(named.filter((f) => !files.includes(f))).toEqual([])
  })

  it('gives a reason for each manual gate, and lists none that something runs', () => {
    for (const [file, reason] of Object.entries(MANUAL_GATES)) expect(reason.length, file).toBeGreaterThan(20)
    expect(Object.keys(MANUAL_GATES).filter((f) => suiteMembers.includes(f) || ciGates.includes(f))).toEqual([])
  })

  it('has CI run the request suite, whose gates are the only cover for what they check', () => {
    expect(ciGates).toContain('gate-request-suite.mjs')
  })

  it.each([
    ['a comment line', '  # run: node scripts/gate-a.mjs'],
    ['a comment after a command', '  run: echo ok # was: node scripts/gate-a.mjs'],
    ['a step name', '  - name: Stand-in for node scripts/gate-a.mjs'],
  ])('does not count a gate that a workflow only mentions in %s', (_where, mention) => {
    expect(gatesRunBy(`${mention}\n  run: node scripts/gate-b.mjs --flag`)).toEqual(['gate-b.mjs'])
  })
})

// The reader suite's members on 2026-12-28, without `gate-` and `.mjs`. A new gate needs no line
// here, because the suite finds it. Take a name out only when its gate is deleted, or no longer
// drives the reader.
const READER_GATES = `
  a-methods a11y account-delete account-prefs analytics article capture-consumers card-click
  chrome cold-arrival cursor-clock d-passkey demo-reading demo-shell density dot empty-states
  extraction favicons feed-health feeds-add fetch-status folder-kebab folder-nav folders-empty
  folders grid keyboard kick-failure kick-outcome-latency kick-quiet layout-coercion manage-feeds
  mark-all mobile mode module-boundary optimistic-feeds optimistic-mark optimistic-save
  optimistic-settings optimistic-sources outbox-doc outbox-render outbox-view pages-relocate
  probe-poll pwa-shell pwa-touch read-answers read-model reader-unread reading-first recently-read
  reddit-add-notice reddit-manage-state reddit-refresh-notice reddit-sidebar-clean
  reddit-subreddit-add refresh-read retirement ribbon save scope-persist sheet-hint sheet-loading
  sheet-readtime sheet-swipe sheet sidebar subs swipe-feedback toggle token-ux tokens
`
  .trim()
  .split(/\s+/)
  .map((name) => `gate-${name}.mjs`)

describe('the reader suite', () => {
  it('still holds every gate it held before, because one that drops out does so with no error', () => {
    const members = readerMembers().map((m) => m.file)
    expect(READER_GATES.filter((f) => !members.includes(f))).toEqual([])
  })

  // The start of a gate whose whole sign-in is shared: `/reader` is nowhere in it.
  const usingSetup = (names, use) => `import { chromium } from 'playwright'
import { assert, gateSetup } from './lib/gate-setup.mjs'
import { requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const { ${names} } = gateSetup({ base: BASE, mailpit: MAILPIT })
${use}`

  it.each([
    ['signs in through the shared module', usingSetup('signInToReader', 'await signInToReader(page, email)')],
    ['signs in through it under a name of its own', usingSetup('signInToReader: otpLogin', 'await otpLogin(page, email)')],
    ['waits for the page itself', 'await page.waitForURL(`${BASE}/reader`, { timeout: 10000 })'],
  ])('takes a gate that %s', (_how, source) => {
    expect(readerReasons(source)).toEqual({ navigates: true, readsSource: false })
  })

  it('takes a gate that names the source of the reader', () => {
    expect(readerReasons("const readerPath = 'src/app/_frontend/reader.tsx'")).toEqual({ navigates: false, readsSource: true })
  })

  it.each([
    ['uses the shared module for its checks and calls', usingSetup('api, adminLogin', "assert((await api('GET', '/feeds')).status === 200, 'ok')")],
    ['signs in with no browser', usingSetup('cookieLogin', 'const cookie = await cookieLogin(email)')],
    ['only mentions the reader sign-in in a comment', '// signInToReader is not for this gate\nassert(true)'],
  ])('leaves out a gate that %s', (_how, source) => {
    expect(readerReasons(source)).toEqual({ navigates: false, readsSource: false })
  })
})

describe('the request suite can run in CI', () => {
  const source = (file) => readFileSync(join(REPO_ROOT, 'scripts', file), 'utf8')

  it('holds no gate that opens a browser, and the site suite holds only those', () => {
    const opensBrowser = (file) => /from 'playwright'/.test(source(file))
    expect(REQUEST_GATES.filter(opensBrowser)).toEqual([])
    expect(SITE_GATES.filter((f) => !opensBrowser(f))).toEqual([])
  })
})

describe('GATE_ONLY', () => {
  const pick = (only) => pickOnly({ command: 'gate:reader', members: ['gate-ribbon.mjs', 'gate-save.mjs'], only })

  it('takes the members whose name holds the text, or all of them when it is unset', () => {
    expect(pick('ribbon')).toEqual(['gate-ribbon.mjs'])
    expect(pick(undefined)).toEqual(['gate-ribbon.mjs', 'gate-save.mjs'])
  })

  it('refuses a name that matches nothing, which used to run zero gates and print PASS', () => {
    expect(() => pick('gate-ribon')).toThrow(/matches no gate in scripts/)
  })

  it('says so when the gate is real and belongs to another suite', () => {
    expect(() => pick('gate-refresh.mjs')).toThrow(/matches no member of gate:reader. It does match gate-refresh.mjs/)
  })
})

describe('--shard', () => {
  const members = ['a', 'b', 'c', 'd', 'e']

  it('deals every member to exactly one shard', () => {
    const shards = [1, 2, 3].map((i) => pickShard({ members, argv: [`--shard=${i}/3`] }))
    expect(shards).toEqual([['a', 'd'], ['b', 'e'], ['c']])
  })

  it.each(['--shard=0/3', '--shard=4/3', '--shard=1', '--shard'])('refuses %s', (flag) => {
    expect(() => pickShard({ members, argv: [flag] })).toThrow(/is not a shard/)
  })
})

describe('runMembers', () => {
  // It ends its process, so it is driven as one. A module that only exports stands in
  // for a gate that passes, and a file that is not there for one that fails.
  const run = (members, { argv = [], only = '' } = {}) => {
    const code = `import { runMembers } from './scripts/lib/gate-suites.mjs'
      runMembers(${JSON.stringify({ command: 'gate:test', argv, only, members })})`
    const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    return { status, out: stdout + stderr }
  }

  it('fails, and names the red member, when one member fails', () => {
    const { status, out } = run(['gate-not-there.mjs', 'lib/repo-root.mjs'])
    expect(out).toContain('lib/repo-root.mjs: PASS')
    expect(out).toContain('gate:test: FAIL: 1 of 2: gate-not-there.mjs')
    expect(status).toBe(1)
  })

  it('fails on an empty member set rather than passing over nothing', () => {
    const { status, out } = run([])
    expect(out).toContain('no gate to run')
    expect(status).toBe(1)
  })

  it('lists a GATE_ONLY match from the shard that holds it', () => {
    const { status, out } = run(['gate-poll.mjs', 'gate-seo.mjs'], { argv: ['--list', '--shard=2/2'], only: 'gate-seo' })
    expect(out).toBe('  gate-seo.mjs\n')
    expect(status).toBe(0)
  })

  it('blames the shard, not the suite, when GATE_ONLY names a member of another shard', () => {
    const { status, out } = run(['gate-poll.mjs', 'gate-seo.mjs'], { argv: ['--list', '--shard=1/2'], only: 'gate-seo' })
    expect(out).toContain('GATE_ONLY names no gate in this shard')
    expect(out).not.toContain('does not run')
    expect(status).toBe(1)
  })
})
