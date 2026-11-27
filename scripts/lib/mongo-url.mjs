// Resolve the MongoDB URL a gate should use, deriving a per-worktree database
// when the environment does not name one.
//
// WHY THIS EXISTS
//
// 88 gate scripts carried `process.env.MONGODB_URL || 'mongodb://localhost:27019/riverbed'`.
// That fallback means a gate run in a worktree with no .env does not fail. It
// silently targets the MAIN development database, so a lane's seeded fixtures
// land in, and delete from, the database the main checkout is using. Nothing
// warns, because from the gate's point of view everything worked.
//
// `stagger-next-due.ts` already refused to have a default, for the same reason,
// in its own words: "an inferred target is how the wrong database gets written".
// This module generalises that position instead of repeating the hazard 88 times.
//
// THE RULE
//
//   1. MONGODB_URL set        -> use it verbatim, unchanged. Explicit beats derived.
//   2. MONGODB_URL unset      -> derive a LOCAL url whose database name identifies
//                                THIS worktree. The main checkout keeps the name it
//                                has today; every lane diverges from it automatically
//                                and cannot collide.
//   3. Cannot derive safely   -> throw. Never fall back to a shared name.
//
// The derived host is hardcoded to localhost, so a derived URL can never reach a
// remote database no matter what the directory is called. That is deliberate: the
// guard is the host, not NODE_ENV, because NODE_ENV is a variable a caller can get
// wrong and the host is not.
//
// WHY THIS ASKS THE FILESYSTEM AND NOT GIT. Read this before "simplifying" it.
//
// Two rewrites of this module shipped the SAME defect in different clothes, and
// both let a lane reach the shared database, which is the one thing it exists to
// prevent:
//
//   1. It derived the worktree from `process.cwd()`. That is the INVOKING SHELL's
//      directory, not the script's, so running a lane's gate by absolute path from
//      a shell sitting in the main checkout derived `riverbed`.
//   2. It then asked git instead (`rev-parse --show-toplevel`, `--git-common-dir`),
//      anchored at this module's own directory. But `execFileSync` inherits the
//      caller's environment, and an ambient `GIT_DIR` overrides git's cwd-based
//      discovery entirely: with `GIT_DIR` pointing at the main checkout, a lane
//      gate derived `riverbed` again. Git EXPORTS `GIT_DIR` to hook subprocesses,
//      so this is reachable from any hook or wrapper, not just a hand-set variable.
//
// The pattern is the point: every version asked a question whose answer depends on
// AMBIENT STATE, then plugged whichever channel the last review found. cwd, then
// GIT_DIR, and `GIT_WORK_TREE` and `GIT_COMMON_DIR` were queued behind it.
//
// So it stopped asking. The worktree is now read from the filesystem, walking up
// from this module's own absolute path, and "main or lane" is a FILE TYPE rather
// than a comparison: git gives the main worktree a `.git` DIRECTORY and every
// linked worktree a `.git` FILE containing `gitdir: <path>`. No subprocess, no
// environment, nothing a caller can set. That is a fact about the checkout on disk.

import { readFileSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const LOCAL_HOST = 'mongodb://localhost:27019'

/**
 * The database name the MAIN checkout uses.
 *
 * Granted only to the main worktree OF THIS PROJECT. `.git` being a directory
 * proves "main worktree of SOME repository", which is not the same claim: a second
 * full clone has one too, and so does an unrelated repository that happens to sit
 * above a copied `scripts/` tree. Either would otherwise be handed this name. The
 * project identity below is what closes that gap.
 */
const CANONICAL = 'riverbed'

/** `package.json` name that entitles a main worktree to CANONICAL. */
const PROJECT = 'riverbed'

/**
 * Database names MongoDB reserves. A worktree named after one of these would not
 * merely collide, it would write into the server's own bookkeeping.
 */
const RESERVED = new Set(['admin', 'local', 'config'])

/**
 * The directory this file lives in.
 *
 * The anchor for everything below, and the reason a caller cannot redirect a run:
 * a lane's copy of this module is inside that lane's worktree, whatever directory
 * the caller stands in and whatever it has in its environment.
 */
const MODULE_DIR = dirname(fileURLToPath(import.meta.url))

/**
 * Walk up from `from` to the worktree that contains it.
 *
 * Returns `{ root, isMain, projectName }`, or null when no checkout contains this
 * path. `isMain` comes from the TYPE of the `.git` entry: a directory in the main
 * worktree, a file in every linked one. `projectName` is the `name` from the
 * root's `package.json`, or null, and is what tells this project's main checkout
 * apart from any other repository's.
 *
 * TWO THINGS SYMLINKS CAN STILL BEND, stated because the docblock above claims
 * nothing a CALLER can set changes the answer, and that claim is about the
 * environment rather than about the disk:
 *
 *   * Node's ESM loader realpaths `import.meta.url`, so a module imported through a
 *     symlink anchors at the file's REAL location. A symlink farm whose files live
 *     in another checkout resolves to that checkout.
 *   * `statSync` follows symlinks, so a `.git` SYMLINK pointing at a directory
 *     reads as a main worktree.
 *
 * Neither is reachable through the supacode workflow, and neither is settable from
 * outside the process, but both are worth knowing before building a symlinked tree.
 */
export function findWorktree(from) {
  let dir = resolve(from)
  for (;;) {
    let entry = null
    try {
      entry = statSync(join(dir, '.git'))
    } catch (err) {
      // Absence is the only error that means "keep looking". A permission or I/O
      // error here is NOT absence, and swallowing it would walk past the real
      // worktree into whatever lies above it.
      if (err?.code !== 'ENOENT' && err?.code !== 'ENOTDIR') throw err
      entry = null
    }
    if (entry) return { root: dir, isMain: entry.isDirectory(), projectName: readProjectName(dir) }

    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

/** The `name` field of a directory's package.json, or null when there is not one. */
function readProjectName(dir) {
  try {
    const parsed = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    return typeof parsed?.name === 'string' ? parsed.name : null
  } catch {
    return null
  }
}

/**
 * The database name for a lane, taken from its directory name.
 *
 * ACCEPT OR THROW, never repair. An earlier version mapped every illegal character
 * to `_`, which was lossy and therefore collision-prone: `riverbed-rvbd-30`,
 * `riverbed_rvbd_30` and `riverbed.rvbd.30` all cleaned to one name, so two lanes
 * could silently share a database. That was patched with a scan of sibling
 * worktrees, which then had a false-positive of its own.
 *
 * Refusing instead makes the NAME-to-NAME mapping injective, so no two spellings of
 * one directory name can share a database. The cost is that an oddly-named worktree
 * fails loudly, which is the correct direction for a module whose failure mode is
 * deleting from the wrong database.
 *
 * WHAT THAT DOES NOT COVER, because the deleted scan did and this does not. Two
 * worktrees with the SAME basename under DIFFERENT parents still derive one name:
 * `git worktree add ~/tmp/riverbed-rvbd-30` alongside the supacode lane of that
 * name gives both `riverbed-rvbd-30`. The scan enumerated `git worktree list` and
 * caught exactly that; injectivity does not, because the two inputs are genuinely
 * identical strings. Supacode puts every lane under one parent, where the
 * filesystem enforces uniqueness, so this needs a hand-made worktree to reach.
 */
export function databaseNameFrom(dirName) {
  const name = String(dirName)

  if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
    throw new Error(
      `the directory name ${JSON.stringify(dirName)} is not usable as a database name. ` +
        'Use lowercase letters, digits, hyphens and underscores, or set MONGODB_URL explicitly.',
    )
  }
  // Mongo caps a database name at 64 bytes; the characters allowed above are all
  // single-byte, so length is the byte count.
  if (name.length > 63) {
    throw new Error(
      `the directory name ${JSON.stringify(dirName)} is too long for a database name (63 characters max). ` +
        'Set MONGODB_URL explicitly.',
    )
  }
  if (name === CANONICAL) {
    throw new Error(
      `the directory name ${JSON.stringify(dirName)} is the main checkout's database ` +
        `${JSON.stringify(CANONICAL)}, but this is not the main checkout. Rename the worktree ` +
        'or set MONGODB_URL explicitly.',
    )
  }
  if (RESERVED.has(name)) {
    throw new Error(
      `${JSON.stringify(dirName)} is a database name MongoDB reserves. Rename the worktree ` +
        'or set MONGODB_URL explicitly.',
    )
  }
  return name
}

/**
 * The whole decision, as a pure function of facts about the checkout.
 *
 * Split from the lookup so every branch is testable. The LOOKUP is deliberately
 * uninjectable, because an injectable location is what made the first version
 * unsafe; the DECISION is pure, so a test reaches every case without giving any
 * caller a way to redirect a real run.
 */
export function resolveDatabaseName({ isMain, root, projectName = null }) {
  // BOTH conditions, not just `isMain`. A `.git` DIRECTORY proves this is the main
  // worktree of some repository, which a second clone of this project also has, and
  // so does an unrelated repository sitting above a copied `scripts/` tree. Either
  // would take the shared database on `isMain` alone.
  if (isMain && projectName === PROJECT) return CANONICAL

  if (isMain) {
    throw new Error(
      `${JSON.stringify(root)} is a main worktree, but its package.json name is ` +
        `${JSON.stringify(projectName)} rather than ${JSON.stringify(PROJECT)}, so it is not this ` +
        `project's checkout and must not use the ${JSON.stringify(CANONICAL)} database. ` +
        'Set MONGODB_URL explicitly.',
    )
  }

  return databaseNameFrom(basename(root))
}

/**
 * The MongoDB URL for this worktree.
 *
 * Throws rather than guessing when no checkout contains this module, because the
 * only available guess is the shared database, which is the failure this exists to
 * stop.
 *
 * `env` is injectable so the explicit-wins rule can be tested. The DIRECTORY is
 * not: a caller who needs a different target sets MONGODB_URL, which is the
 * supported and explicit route.
 */
export function mongoUrl({ env = process.env } = {}) {
  if (env.MONGODB_URL) return env.MONGODB_URL

  const worktree = findWorktree(MODULE_DIR)
  if (!worktree) {
    throw new Error(
      'MONGODB_URL is not set and this file is not inside a git checkout, so there is no safe ' +
        'database to derive. Set MONGODB_URL explicitly.',
    )
  }

  return `${LOCAL_HOST}/${resolveDatabaseName(worktree)}`
}
