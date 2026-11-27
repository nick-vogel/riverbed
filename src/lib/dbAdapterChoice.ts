// Choose which database adapter `payload.config.ts` builds. FAILS CLOSED: throws
// when neither `MONGODB_URL` nor a Postgres connection string is named, rather
// than constructing a pool from `undefined`.
//
// WHY THE OLD SHAPE WAS UNSAFE (#113). The config read
// `process.env.MONGODB_URL ? mongooseAdapter(...) : vercelPostgresAdapter({ pool:
// { connectionString: process.env.POSTGRES_URL || process.env.DATABASE_URL } })`.
// Neither Postgres variable appears in `.env.example`, in the Dockerfile, or in
// either CI workflow, so in every configured environment that arm was reached
// only by ACCIDENT: a worktree with no `.env`. It did not fail there. It built a
// Postgres adapter with an undefined connection string, which is enough for
// `payload generate:types` to run and rewrite `id: string` to `id: number` across
// every collection in `src/payload-types.ts`. The recovery is `git checkout
// src/payload-types.ts`, available only to someone who noticed. This is the same
// failure `smtpPort.ts` closes in the mail path: a fallback that WORKS is what
// makes the misconfiguration quiet.
//
// THE POSTGRES ARM IS DELIBERATE AND STAYS. `CLAUDE.md` names Payload 3 plus Next
// as the validated fallback if the v4 canary is blocked, so Postgres is a real
// escape route. What changes is that reaching it now requires NAMING a connection
// string. An operator taking the escape route sets `POSTGRES_URL`; nobody reaches
// it by forgetting a file.
type DbAdapterChoice =
  | { kind: 'mongo'; url: string }
  | { kind: 'postgres'; connectionString: string }

// The parameter is the narrow shape this function reads, NOT `NodeJS.ProcessEnv`.
// That type is augmented in this project with required keys, so a caller passing a
// one-key object to test the refusal cannot type-check against it. Same reason as
// `resolveSmtpPort`.
export const chooseDbAdapter = (
  env: { MONGODB_URL?: string; POSTGRES_URL?: string; DATABASE_URL?: string } = process.env,
): DbAdapterChoice => {
  const mongo = env.MONGODB_URL?.trim()
  if (mongo) return { kind: 'mongo', url: mongo }

  const postgres = env.POSTGRES_URL?.trim() || env.DATABASE_URL?.trim()
  if (postgres) return { kind: 'postgres', connectionString: postgres }

  throw new Error(
    'MONGODB_URL is unset, and no POSTGRES_URL or DATABASE_URL was named either, ' +
      'so there is no database to build an adapter for. A guessed one corrupts ' +
      'src/payload-types.ts, rewriting every `id: string` to `id: number`.\n' +
      'Name the database. For local work and for generating types:\n' +
      '  MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm generate:types\n' +
      "In a worktree, `pnpm lane` prints that worktree's own database.\n" +
      'Set POSTGRES_URL only to take the documented Payload 3 fallback deliberately.',
  )
}
