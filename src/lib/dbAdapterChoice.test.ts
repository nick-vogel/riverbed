import { describe, expect, it } from 'vitest'

import { chooseDbAdapter } from './dbAdapterChoice'

// WHY THIS FILE EXISTS (#113). An unnamed database has to be a refusal, because a
// guessed one corrupts every id in `src/payload-types.ts`. The full account of the
// hazard is the module header of `src/lib/dbAdapterChoice.ts`.
//
// LIMIT OF THIS FILE. It states which adapter the config SHOULD build, not that
// the config builds it. `payload.config.ts` calls `buildConfig` at module scope
// and reaches a live database, so no unit test in this repository can observe the
// constructed adapter. The end-to-end proof is `MONGODB_URL= pnpm generate:types`
// exiting non-zero with `src/payload-types.ts` unchanged, recorded in the pull
// request for this issue.

describe('chooseDbAdapter', () => {
  it('chooses Mongo, and carries the url it was given', () => {
    expect(chooseDbAdapter({ MONGODB_URL: 'mongodb://127.0.0.1:27019/riverbed' })).toEqual({
      kind: 'mongo',
      url: 'mongodb://127.0.0.1:27019/riverbed',
    })
  })

  // The rule the whole module exists for.
  it('refuses an environment that names no database at all', () => {
    expect(() => chooseDbAdapter({})).toThrow(/MONGODB_URL is unset/)
  })

  // The refusal has to name the recovery, because the person hitting it is in a
  // fresh worktree and the command they need carries a value they cannot guess.
  it('names the command that works in its refusal', () => {
    expect(() => chooseDbAdapter({})).toThrow(/pnpm generate:types/)
  })

  // Both shapes occur for real: `''` is what a `.env` line with nothing after the
  // `=` produces, and whitespace is what a value pasted from a wrapped line
  // produces. An unchecked read treats either as a named database and hands it to
  // mongoose.
  it('treats an empty or whitespace-only MONGODB_URL as unset rather than as a database', () => {
    expect(() => chooseDbAdapter({ MONGODB_URL: '' })).toThrow(/MONGODB_URL is unset/)
    expect(() => chooseDbAdapter({ MONGODB_URL: '   ' })).toThrow(/MONGODB_URL is unset/)
  })

  // The escape route `CLAUDE.md` documents: Payload 3 plus Next, on Postgres. It
  // stays reachable, and it now requires being asked for.
  it('takes the Postgres escape route when POSTGRES_URL names one', () => {
    expect(chooseDbAdapter({ POSTGRES_URL: 'postgres://localhost/riverbed' })).toEqual({
      kind: 'postgres',
      connectionString: 'postgres://localhost/riverbed',
    })
  })

  it('accepts DATABASE_URL as the Postgres connection string', () => {
    expect(chooseDbAdapter({ DATABASE_URL: 'postgres://localhost/other' })).toEqual({
      kind: 'postgres',
      connectionString: 'postgres://localhost/other',
    })
  })

  // Mongo is what this project deploys on, so a Postgres string left behind in an
  // environment must not outrank it.
  it('prefers Mongo when both are named', () => {
    expect(
      chooseDbAdapter({
        MONGODB_URL: 'mongodb://127.0.0.1:27019/riverbed',
        POSTGRES_URL: 'postgres://localhost/riverbed',
      }),
    ).toEqual({ kind: 'mongo', url: 'mongodb://127.0.0.1:27019/riverbed' })
  })
})
