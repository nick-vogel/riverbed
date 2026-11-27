import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'

import { databaseNameFrom, findWorktree, mongoUrl, resolveDatabaseName } from './mongo-url.mjs'

// WHY THIS FILE EXISTS AT ALL.
//
// This module decides which database ~90 scripts target, and several of them open
// with a prefix-wide destructive purge. A defect here does not fail a test run; it
// deletes rows from the wrong database and reports success.
//
// It shipped untested, and TWO successive versions then let a lane reach the shared
// database: the first read `process.cwd()`, the second shelled out to git and was
// redirected by an ambient `GIT_DIR`. Both are pinned below by reproducing the
// ambient condition, not by reading the code.
//
// NOTHING HERE MAY NAME A PATH ON ONE MACHINE. An earlier version of this file
// hardcoded `/Users/nick/...` for the main checkout and the lane. It passed here and
// would have failed on CI, which runs `pnpm test` on ubuntu where neither path
// exists, and it would have failed on the main checkout too once this lane was torn
// down. Every case is now either derived from this file's own location or built on
// disk in a temp directory.

/** The worktree this test file lives in, whatever machine that is. */
const THIS_DIR = dirname(fileURLToPath(import.meta.url))

const originalCwd = process.cwd()
afterEach(() => {
  process.chdir(originalCwd)
  delete process.env.GIT_DIR
  delete process.env.GIT_WORK_TREE
})

describe('the derived target ignores ambient state', () => {
  // REGRESSION 1: cwd. The first version anchored on `process.cwd()`, so running a
  // lane's gate by absolute path from a shell in the main checkout derived the
  // SHARED database. Standing somewhere with no repository above it is the sharpest
  // form of the test: a cwd-anchored version finds no checkout and throws, while an
  // anchored-on-itself version is unaffected.
  it('resolves the same database from an unrelated working directory', () => {
    const here = mongoUrl({ env: {} })

    process.chdir(tmpdir())
    expect(mongoUrl({ env: {} })).toBe(here)

    process.chdir('/')
    expect(mongoUrl({ env: {} })).toBe(here)
  })

  // REGRESSION 2: GIT_DIR. The second version asked git, anchored at this module's
  // directory, which looked safe. But `execFileSync` inherits the environment and an
  // ambient GIT_DIR overrides git's discovery, so the lane derived the shared
  // database again. Git exports GIT_DIR to hook subprocesses, so it was reachable
  // from any hook or wrapper.
  it('resolves the same database when GIT_DIR points somewhere else', () => {
    const here = mongoUrl({ env: {} })

    // Deliberately a path that exists on every machine and is not this checkout.
    process.env.GIT_DIR = join(tmpdir(), '.git')
    expect(mongoUrl({ env: {} })).toBe(here)

    process.env.GIT_WORK_TREE = tmpdir()
    expect(mongoUrl({ env: {} })).toBe(here)
  })

  it('derives a LOCAL url whose database name is legal', () => {
    const url = mongoUrl({ env: {} })
    expect(url.startsWith('mongodb://localhost:27019/')).toBe(true)
    expect(url.replace('mongodb://localhost:27019/', '')).toMatch(/^[a-z0-9][a-z0-9_-]*$/)
  })
})

describe('findWorktree', () => {
  it('finds the worktree containing this test, by walking up', () => {
    const found = findWorktree(THIS_DIR)
    expect(found).not.toBeNull()
    // `scripts/lib` is two levels down, so finding the root proves the walk.
    expect(THIS_DIR.startsWith(found.root)).toBe(true)
    expect(found.root).not.toBe(THIS_DIR)
    expect(found.projectName).toBe('riverbed')
  })

  it('returns null when no checkout contains the path', () => {
    expect(findWorktree('/')).toBeNull()
  })
})

// THIS BLOCK EXISTS BECAUSE A MUTATION SURVIVED. Replacing the file-type test with
// `basename(dir) === 'riverbed'` passed every case, because the real lane happens
// not to be called `riverbed` and the real main checkout happens to be. Both were
// right by accident of naming, which is not a guard.
//
// The distinguishing cases cannot be built from the real checkouts, so they are
// built on disk, which is also what makes them machine-independent.
describe('main is decided by the .git entry TYPE and the project identity', () => {
  let fixture = null
  afterEach(() => {
    if (fixture) rmSync(fixture, { recursive: true, force: true })
    fixture = null
  })

  const make = (dirName, gitEntry, packageName) => {
    fixture = mkdtempSync(join(tmpdir(), 'mongo-url-'))
    const root = join(fixture, dirName)
    mkdirSync(root)
    if (gitEntry === 'file') writeFileSync(join(root, '.git'), 'gitdir: /elsewhere/.git/worktrees/x\n')
    else mkdirSync(join(root, '.git'))
    if (packageName !== undefined) writeFileSync(join(root, 'package.json'), JSON.stringify({ name: packageName }))
    return root
  }

  it('a worktree NAMED riverbed with a .git FILE is not the main checkout', () => {
    const root = make('riverbed', 'file', 'riverbed')
    expect(findWorktree(root)).toMatchObject({ root, isMain: false })
    // And so it is refused the shared database rather than handed it.
    expect(() => resolveDatabaseName(findWorktree(root))).toThrow(/not the main checkout/)
  })

  it('a checkout NOT named riverbed with a .git DIRECTORY is the main checkout', () => {
    const root = make('some-other-name', 'dir', 'riverbed')
    expect(findWorktree(root)).toMatchObject({ root, isMain: true })
    expect(resolveDatabaseName(findWorktree(root))).toBe('riverbed')
  })

  // A `.git` DIRECTORY only proves "main worktree of SOME repository". A second
  // full clone of this project has one, and so does an unrelated repository sitting
  // above a copied `scripts/` tree. Either would take the shared database on the
  // file-type test alone.
  it('refuses the shared database to a main worktree of a DIFFERENT project', () => {
    const root = make('something-else', 'dir', 'not-riverbed')
    expect(findWorktree(root)).toMatchObject({ isMain: true, projectName: 'not-riverbed' })
    expect(() => resolveDatabaseName(findWorktree(root))).toThrow(/not this project's checkout/)
  })

  it('refuses the shared database to a main worktree with no package.json at all', () => {
    const root = make('no-package-json', 'dir')
    expect(findWorktree(root)).toMatchObject({ isMain: true, projectName: null })
    expect(() => resolveDatabaseName(findWorktree(root))).toThrow(/not this project's checkout/)
  })
})

describe('databaseNameFrom', () => {
  it('takes a usable directory name unchanged', () => {
    expect(databaseNameFrom('riverbed-rvbd-30')).toBe('riverbed-rvbd-30')
    expect(databaseNameFrom('riverbed_demo_parity')).toBe('riverbed_demo_parity')
  })

  // ACCEPT OR THROW, never repair. The lossy sanitizer this replaced mapped every
  // illegal character to `_`, so these collapsed to ONE database name and two lanes
  // could silently share a database.
  it('refuses rather than repairing a name, so two spellings cannot collide', () => {
    for (const name of ['riverbed.rvbd.30', 'Riverbed-RVBD-30', 'riverbed rvbd 30', '-riverbed']) {
      expect(() => databaseNameFrom(name), `${name} must be refused, not repaired`).toThrow(/not usable/)
    }
  })

  it('REFUSES the main checkout database name', () => {
    expect(() => databaseNameFrom('riverbed')).toThrow(/not the main checkout/)
  })

  it('refuses a name MongoDB reserves for itself', () => {
    for (const name of ['admin', 'local', 'config']) {
      expect(() => databaseNameFrom(name)).toThrow(/reserves/)
    }
  })

  it('refuses a name too long for MongoDB', () => {
    expect(() => databaseNameFrom('a'.repeat(64))).toThrow(/too long/)
    expect(databaseNameFrom('a'.repeat(63))).toHaveLength(63)
  })

  it('refuses an empty name', () => {
    expect(() => databaseNameFrom('')).toThrow(/not usable/)
  })
})

describe('resolveDatabaseName', () => {
  it('gives this project’s main worktree the canonical name', () => {
    expect(resolveDatabaseName({ isMain: true, root: '/anywhere/riverbed', projectName: 'riverbed' })).toBe(
      'riverbed',
    )
  })

  // Anti-vacuity: the canonical name is granted by the FLAGS, not by the path. A
  // second clone is also called `riverbed` (git's default clone directory name).
  it('does NOT give a non-main worktree the canonical name, whatever it is called', () => {
    expect(() =>
      resolveDatabaseName({ isMain: false, root: '/somewhere/else/riverbed', projectName: 'riverbed' }),
    ).toThrow(/not the main checkout/)
  })

  it('derives a distinct name for a lane', () => {
    expect(
      resolveDatabaseName({ isMain: false, root: '/anywhere/riverbed-rvbd-30', projectName: 'riverbed' }),
    ).toBe('riverbed-rvbd-30')
  })
})

describe('mongoUrl and MONGODB_URL', () => {
  it('returns an explicit value verbatim, without touching it', () => {
    const explicit = 'mongodb://user:pw@somewhere.example:27017/prod?retryWrites=true'
    expect(mongoUrl({ env: { MONGODB_URL: explicit } })).toBe(explicit)
  })

  // An empty value must NOT pass through as a connection string. It falls to the
  // derived path, which is local by construction.
  it('treats an empty value as unset rather than as a URL', () => {
    expect(mongoUrl({ env: { MONGODB_URL: '' } })).toMatch(/^mongodb:\/\/localhost:27019\//)
  })
})
