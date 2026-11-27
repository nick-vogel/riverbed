import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  PROFILES,
  childEnv,
  localEnvFile,
  localEnvSource,
  missingNames,
  outerSpawn,
  profileArgv,
  secretsDir,
  shadowedNames,
} from './with-env.mjs'

// eng-pipeline#53. Riverbed's encrypted env files left this repo for the private
// secrets repo, cloned at `~/.config/sops/envs`. `node scripts/with-env.mjs
// <profile>` replaces every direct `sops exec-env secrets/local.env '...'`: it
// finds `riverbed/local.env` there from the `name` in package.json, lays the
// file over `.env` over the shell, checks the names `.env.example` sets, and runs
// one fixed command per profile. These tests cover the half that decrypts
// nothing.

const HOME = '/Users/someone'
const NODE = '/opt/node/bin/node'

/** A throwaway checkout holding one gate, `scripts/gate-poll.mjs`. */
function checkout() {
  const root = mkdtempSync(join(tmpdir(), 'with-env-'))
  mkdirSync(join(root, 'scripts'))
  writeFileSync(join(root, 'scripts', 'gate-poll.mjs'), '')
  return root
}

describe('secretsDir', () => {
  it('is ~/.config/sops/envs by default', () => {
    expect(secretsDir({ env: {}, home: HOME })).toBe(join(HOME, '.config', 'sops', 'envs'))
  })

  it('is SOPS_ENV_DIR when it is set', () => {
    expect(secretsDir({ env: { SOPS_ENV_DIR: '/srv/envs' }, home: HOME })).toBe('/srv/envs')
  })

  it('ignores an empty SOPS_ENV_DIR', () => {
    expect(secretsDir({ env: { SOPS_ENV_DIR: '' }, home: HOME })).toBe(join(HOME, '.config', 'sops', 'envs'))
  })
})

describe('localEnvFile', () => {
  // The package name, not the folder, so every lane worktree (riverbed-73,
  // riverbed-integration) reads the same file.
  it('names the project folder from package.json, not from the worktree', () => {
    expect(localEnvFile({ dir: '/srv/envs', pkgName: 'riverbed' })).toBe('/srv/envs/riverbed/local.env')
  })

  it('refuses a package name that is not a bare folder name', () => {
    for (const bad of ['', '../riverbed', '@scope/riverbed', 'River Bed']) {
      expect(() => localEnvFile({ dir: '/srv/envs', pkgName: bad })).toThrow(/package name/)
    }
  })
})

describe('childEnv', () => {
  // The SOPS file is laid on top by `sops exec-env` itself, which sets the
  // decrypted values after the inherited ones. So the wrapper builds only the
  // two lower layers: `.env` over the shell.
  it('lays .env over the shell', () => {
    expect(childEnv({ env: { A: 'shell', B: 'shell' }, dotenv: { B: 'dotenv', C: 'dotenv' }, sopsFile: false })).toEqual({
      env: { A: 'shell', B: 'dotenv', C: 'dotenv' },
      dropped: [],
    })
  })

  it('is the shell alone when there is no .env', () => {
    expect(childEnv({ env: { A: 'shell' }, dotenv: null, sopsFile: true })).toEqual({ env: { A: 'shell' }, dropped: [] })
  })

  // The SOPS file never holds a per-lane name, so with it in use a per-lane name
  // in `.env` can only be a stray one, and it would beat the derived per-worktree
  // value in every lane: `.env.example` sets `MONGODB_URL` to the main database.
  it('drops the per-lane names from .env when the SOPS file is in use, and names them', () => {
    const dotenv = { MONGODB_URL: 'mongodb://127.0.0.1:27019/riverbed', APP_URL: 'http://localhost:3000', A: '1' }
    expect(childEnv({ env: { PATH: '/bin' }, dotenv, sopsFile: true })).toEqual({
      env: { PATH: '/bin', A: '1' },
      dropped: ['MONGODB_URL', 'APP_URL'],
    })
  })

  // A per-lane name typed in the shell is a choice, and still reaches the child.
  it('keeps a per-lane name typed in the shell', () => {
    expect(childEnv({ env: { MONGODB_URL: 'typed' }, dotenv: { MONGODB_URL: 'stray' }, sopsFile: true }).env).toEqual({
      MONGODB_URL: 'typed',
    })
  })

  // An outside clone has one checkout and no secrets repo, and its `.env` is its
  // only source, so every name in it counts.
  it('keeps every .env name when there is no SOPS file', () => {
    expect(childEnv({ env: {}, dotenv: { MONGODB_URL: 'mine' }, sopsFile: false }).env).toEqual({ MONGODB_URL: 'mine' })
  })
})

describe('localEnvSource', () => {
  /** A checkout whose package.json names `riverbed`, and a secrets repo that may hold its file. */
  function setup({ withFile }) {
    const root = mkdtempSync(join(tmpdir(), 'with-env-root-'))
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'riverbed' }))
    const dir = mkdtempSync(join(tmpdir(), 'with-env-envs-'))
    if (withFile) {
      mkdirSync(join(dir, 'riverbed'))
      writeFileSync(join(dir, 'riverbed', 'local.env'), '')
    }
    return { root, env: { SOPS_ENV_DIR: dir }, dir }
  }

  it("names the project's file in the secrets repo when it exists", () => {
    const { root, env, dir } = setup({ withFile: true })
    expect(localEnvSource({ root, env, home: HOME })).toEqual({
      file: join(dir, 'riverbed', 'local.env'),
      exists: true,
    })
  })

  it('says the file is absent when the secrets repo does not hold it', () => {
    const { root, env, dir } = setup({ withFile: false })
    expect(localEnvSource({ root, env, home: HOME })).toEqual({ file: join(dir, 'riverbed', 'local.env'), exists: false })
  })
})

describe('outerSpawn', () => {
  const base = { execPath: NODE, self: '/repo/scripts/with-env.mjs', profile: 'test', args: ['src/a.test.ts'] }

  // `sops exec-env` takes one file and one command string for `/bin/sh -c`. The
  // wrapper builds the string itself, so an argument pnpm appends survives.
  it('runs the inner step inside sops exec-env when the secrets repo has the file', () => {
    expect(outerSpawn({ ...base, envFile: '/srv/envs/riverbed/local.env' })).toEqual({
      command: 'sops',
      args: [
        'exec-env',
        '/srv/envs/riverbed/local.env',
        `'${NODE}' '/repo/scripts/with-env.mjs' '--inner' 'test' 'src/a.test.ts'`,
      ],
    })
  })

  // An outside clone has no secrets repo and no SOPS, and runs from `.env`.
  it('runs the inner step directly, with no sops, when there is no file', () => {
    expect(outerSpawn({ ...base, envFile: null })).toEqual({
      command: NODE,
      args: ['/repo/scripts/with-env.mjs', '--inner', 'test', 'src/a.test.ts'],
    })
  })

  it('quotes an argument so a quote inside it cannot end the shell string', () => {
    const { args } = outerSpawn({ ...base, envFile: '/f', args: ["a'; env; '"] })
    expect(args[2]).toMatch(/'a'\\''; env; '\\'''$/)
  })
})

describe('profileArgv', () => {
  const root = checkout()

  // By name, as the `pnpm` scripts always ran them: pnpm puts `node_modules/.bin`
  // on the PATH of every script it runs.
  it('runs the test suite, with the arguments pnpm appends', () => {
    expect(profileArgv({ root, execPath: NODE, profile: 'test', args: ['src/a.test.ts'] })).toEqual([
      'vitest',
      'run',
      'src/a.test.ts',
    ])
  })

  it('runs the lane-aware dev launcher, which builds the per-lane names on top', () => {
    expect(profileArgv({ root, execPath: NODE, profile: 'dev', args: [] })).toEqual([
      NODE,
      join(root, 'scripts', 'dev.mjs'),
    ])
  })

  it('runs a gate by its bare name, with its own flags', () => {
    expect(profileArgv({ root, execPath: NODE, profile: 'gate', args: ['gate-poll', '--fast'] })).toEqual([
      NODE,
      join(root, 'scripts', 'gate-poll.mjs'),
      '--fast',
    ])
  })

  // The child holds every decrypted value, so a gate is a `scripts/gate-*.mjs`
  // file or nothing, as in eng-pipeline#51.
  it('refuses a gate that is not a scripts/gate-*.mjs file', () => {
    expect(() => profileArgv({ root, execPath: NODE, profile: 'gate', args: ['env'] })).toThrow(/not a gate/)
  })

  // The wrapper runs a fixed command per profile. A command of the caller's
  // choosing, such as `env`, would print every decrypted value.
  it('refuses a profile it does not know', () => {
    expect(() => profileArgv({ root, execPath: NODE, profile: 'env', args: [] })).toThrow(/not a profile/)
  })
})

describe('missingNames', () => {
  it('lists the expected names the environment lacks', () => {
    expect(missingNames({ expected: ['A', 'B', 'C'], env: { A: '1', C: '' } })).toEqual(['B'])
  })

  // `S3_BUCKET=` is how dev says "write uploads to local disk".
  it('counts an empty value as present', () => {
    expect(missingNames({ expected: ['S3_BUCKET'], env: { S3_BUCKET: '' } })).toEqual([])
  })
})

describe('shadowedNames', () => {
  // A stray `.env` in Nick's checkout never wins over the SOPS file, and the
  // wrapper says so by name when the two disagree.
  it('names each .env value the environment no longer holds', () => {
    expect(shadowedNames({ dotenv: { A: 'old', B: 'same' }, env: { A: 'new', B: 'same' } })).toEqual(['A'])
  })

  it('is empty with no .env', () => {
    expect(shadowedNames({ dotenv: null, env: { A: '1' } })).toEqual([])
  })

  // The outer step already left the per-lane names out and said so; the SOPS
  // file never holds them, so they were not shadowed by it.
  it('leaves out the per-lane names, which the outer step dropped', () => {
    expect(shadowedNames({ dotenv: { MONGODB_URL: 'stray', A: 'old' }, env: { A: 'new' } })).toEqual(['A'])
  })
})

describe('package.json', () => {
  const scripts = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8')).scripts

  // The encrypted files left this repo, so a script that still names `sops` or
  // `secrets/` would fail in every checkout.
  it('runs no script through sops directly', () => {
    expect(Object.entries(scripts).filter(([, line]) => /\bsops\b|secrets\//.test(line))).toEqual([])
  })

  // Anti-vacuity: the wrapped scripts exist, and each names a profile the wrapper knows.
  it('names a known profile in every script that runs the wrapper', () => {
    const wrapped = Object.values(scripts)
      .map((line) => /^node scripts\/with-env\.mjs (\S+)/.exec(line))
      .filter(Boolean)
    expect(wrapped.length).toBeGreaterThanOrEqual(9)
    for (const [, profile] of wrapped) expect(Object.keys(PROFILES)).toContain(profile)
  })
})
