// Resolve the app's MongoDB connection string. FAILS CLOSED: throws when
// `MONGODB_URL` is missing or empty, rather than guessing.
//
// WHY GUESSING IS UNSAFE (RVBD-70). `auth.ts`, `feedClaim.ts`, `refreshLimit.ts`
// and `waitlistLimit.ts` each used to build their own `MongoClient` from
// `process.env.MONGODB_URL || 'mongodb://localhost:27019/riverbed'` (`ttlWindow.ts`
// is the one place that builds it now). A lane
// worktree with no `.env` is the NORMAL state of a fresh worktree, and that
// fallback is also the exact address of the MAIN checkout's dev database
// (`docker-compose.dev.yml` binds Mongo on host port 27019). So starting a
// lane's dev server with `MONGODB_URL` unset did not fail: it silently wrote
// that lane's auth sessions, feed claims and rate-limit counters into the main
// checkout's database. The rate limiters made this worse than a stray row —
// the lane consumed the main checkout's limit budget, and the two counters
// interfered with each other in a way that read as a product bug rather than
// as a wiring mistake. `scripts/lib/mongo-url.mjs` closed the same hazard for
// the gate scripts; this module is the app-side equivalent for the modules
// gates do not cover.
//
// Deriving a per-worktree name here (as `scripts/lib/mongo-url.mjs` does for
// gates) is not the right fix for the running app: the app is long-lived and
// user-facing, so a silently-derived database is just a quieter version of the
// same bug. The app must be told explicitly which database it owns.
export const resolveMongoUrl = (): string => {
  const url = process.env.MONGODB_URL
  if (!url) {
    throw new Error(
      'MONGODB_URL is unset or empty. Set it to the database this process owns, e.g.:\n' +
        '  MONGODB_URL=mongodb://127.0.0.1:27019/riverbed pnpm dev\n' +
        'A worktree with no .env has no default: guessing one previously wrote a lane\'s ' +
        'auth sessions, feed claims and rate-limit counters into the main checkout\'s database.',
    )
  }
  return url
}
