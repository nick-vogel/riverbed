import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// The one comment-stripping helper the convention scans share.
//
// Several test files sweep this repo's own sources for a hazard that has already
// been removed once: an inline `BASE_URL` default, an inline `MAILPIT_URL`
// default, an inline `SMTP_PORT` default, a `process.env` write in the Vite
// config. Those files are DENSE with prose about the very hazard they detect, so
// every one of them has to read code and not comments, and a third copy of the
// same six lines is the point at which the copies start to drift. A detector that
// disagrees with its twin is the failure these scans exist to catch.
//
// Deliberately in `scripts/lib/`, which the `scripts/` sweeps exclude, and
// imported by the TypeScript tests under `src/` too: one rule, one implementation,
// whichever language asks for it.

/** `source` with comment lines and block comments removed. */
export const codeOf = (source) =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

/**
 * Absolute paths of every `.ts` and `.tsx` file under `dir`, tests included. The
 * scans exempt different tests, so each one filters for itself.
 *
 * @param {string} dir
 * @returns {string[]}
 */
export const sourceFiles = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
