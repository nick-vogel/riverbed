import { withPayload } from '@payloadcms/tanstack-start'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import rsc from '@vitejs/plugin-rsc'
import { nitro } from 'nitro/vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, } from 'vite'

// ONE resolver, imported directly, rather than a `PORT` variable or a TypeScript
// twin of it. The gates derive this lane's app port from the worktree directory;
// if the dev server read its port from somewhere else, the two could disagree and
// every gate would grade a server that is not this lane's. A parallel `.ts` copy
// was rejected for the same reason: two copies of a guard can drift, and a guard
// that disagrees with itself is the failure being removed.
import { assertPortFree, laneName, lanePort, portFlagFrom } from './scripts/lib/lane.mjs'
import { workerSource } from './scripts/lib/worker-source-plugin'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig(
  withPayload(
    ({ env, pluginOptions }) =>
      ({
        // Build only: the dev server stops by itself, as it did before (riverbed#126).
        nitro: { plugins: env.command === 'build' ? ['./src/lib/cleanExitPlugin.ts'] : [] },
        plugins: [
          workerSource(),
          rsc(pluginOptions.rsc),
          tanstackStart(pluginOptions.tanstackStart),
          viteReact(pluginOptions.react),
          // ⚠ `traceDeps: ['tslib*']` IS LOAD-BEARING. It makes Nitro FULL-TRACE
          // tslib, so every file of the package, including `modules/index.js`, is
          // copied into `.output/server/node_modules`. @better-auth/passkey is
          // EXTERNALIZED rather than bundled, and it imports the tslib SUBPATH
          // `tslib/modules/index.js`, which is where tslib's `exports` map sends
          // the node import condition. Drop this argument and the built server
          // answers its FIRST REQUEST with ERR_MODULE_NOT_FOUND on that subpath.
          //
          // It guards a DIFFERENT failure from the bare `tslib` alias in
          // `resolve.alias` below, and the two are NOT redundant: an alias cannot
          // reach an externalized import, and tracing cannot decide which of two
          // installed tslib majors a BUNDLED import resolves to. #84 removed both
          // halves on the theory that they cancelled each other out. They do not,
          // and the resulting tree returned 500 on every request. Read the ⚠ note
          // in `resolve.alias` before touching either half.
          //
          // `compressPublicAssets` writes a Brotli copy of each public text file of
          // 1,024 bytes or more, and the server sends it to a client that accepts
          // Brotli. Quality 11 is the smallest and slowest; Nitro's default is 10.
          // It is Brotli only, so a client without it gets the plain file, which
          // Cloudflare compresses. `gate-production-boot.mjs` checks the built server.
          nitro({
            traceDeps: ['tslib*'],
            compressPublicAssets: { brotli: { quality: 11 } },
          }),
          {
            // The lane guard for the dev server, and the only place a port can be
            // checked before anything binds it.
            //
            // `apply: 'serve'` because a BUILD binds nothing and has no lane to
            // conflict with; running this there would fail a production image
            // build over a developer's occupied port.
            name: 'riverbed-lane-port',
            apply: 'serve',
            // ⚠ THE PORT IS SET HERE AND NOT IN `server.port` ABOVE, and the
            // difference is the production image.
            //
            // `lanePort()` walks up from the resolver for a `.git` entry, and
            // `.dockerignore` excludes `.git`, so inside the image there is no
            // checkout to derive from and the call THROWS. Written as a literal
            // `server: { port: lanePort() }` it is evaluated for `vite build` as
            // well as `vite dev`, which fails the release build. The spec puts
            // "retrofitting lane isolation onto the release image" out of scope
            // and says a build artifact must not read a developer's worktree
            // path; a config hook on an `apply: 'serve'` plugin is how both stay
            // true, because the whole plugin is filtered out of a build.
            config() {
              const want = lanePort()
              // ⚠ THE COMMAND-LINE PORT IS CHECKED HERE, NOT IN `configResolved`,
              // and the difference is a silent override.
              //
              // A plugin's `config()` result is merged OVER the config so far, so
              // returning `port` unconditionally makes `--port 3999` vanish: by
              // `configResolved` the port already reads as the lane's own and the
              // comparison passes while the operator's flag was discarded. That is
              // the same "one value quietly wins over another" failure this whole
              // module exists to remove, so the flag is read BEFORE it is
              // overwritten, and a disagreement is a startup error.
              //
              // ⚠ AND IT IS READ FROM `process.argv`, NOT FROM THE CONFIG VITE
              // HANDS THIS HOOK. That config is the one accumulated from earlier
              // plugins, and one of them injects `server.port: 3000`, so comparing
              // against it made EVERY worktree refuse to boot. See
              // `portFlagFrom` for the whole story.
              const asked = portFlagFrom()
              if (asked !== undefined && asked !== want) {
                throw new Error(
                  `lane ${laneName()} serves port ${want}, but this server was asked for ` +
                    `${asked}. Drop the --port flag, or run in the worktree whose lane you mean.`,
                )
              }
              // ⚠ `SMTP_PORT` IS NOT SET HERE, AND IT WAS TRIED. A lane's server
              // must send to that lane's Mailpit, so deriving it beside the port
              // looks obvious. It does not work and it is not wanted:
              //
              //   * IT DOES NOT REACH THE APP. Nitro's dev server evaluates
              //     `src/lib/mailer.ts` in a SEPARATE process from this config, and
              //     that process does not see a `process.env` mutation made here.
              //     Measured: the mailer logged `SMTP_PORT undefined` while this
              //     process held the derived value.
              //   * IT IS OUT OF SCOPE ANYWAY. The spec has the running app refuse
              //     to learn its lane (RVBD-70), because a long-lived user-facing
              //     process with a silently derived target is the same bug more
              //     quietly.
              //
              // So `SMTP_PORT` is passed in by whoever starts the server, and
              // since RVBD-64 that is `scripts/dev.mjs`, the `pnpm dev` launcher.
              // A launcher is an ANCESTOR of the mailer's process, which is the
              // one position where the value demonstrably propagates, and
              // `src/lib/mailer.ts` now refuses an unset port rather than falling
              // back to the main checkout's 1025.
              return {
                server: {
                  // Derived, never a literal. The main checkout still gets 3000.
                  port: want,
                  // Vite's default answer to a busy port is to pick the NEXT one,
                  // silently. That is precisely the failure this lane work exists
                  // to close: a moved port pairs a wrong server with a derived
                  // database, and nothing says so.
                  strictPort: true,
                },
              }
            },
            configResolved() {
              const want = lanePort()
              // A `BASE_URL` naming a DIFFERENT port is the same disagreement
              // arriving by another route: the gates would then measure one
              // server while this one served another.
              //
              // Read RAW, not through `baseUrl()`, and the all-or-none rule is
              // deliberately not applied here. That rule governs a guarded
              // SCRIPT, which pairs a server with a database it is about to
              // write to. This process is the server. Applying it here would
              // make `MONGODB_URL=... pnpm dev` — the documented way to start
              // the main checkout, and what a loaded `.env` produces — refuse
              // to boot over a variable the server never reads.
              const declared = process.env.BASE_URL ? new URL(process.env.BASE_URL).port : ''
              if (declared && Number(declared) !== want) {
                throw new Error(
                  `BASE_URL names port ${declared}, but lane ${laneName()} serves ${want}. ` +
                    'Unset BASE_URL and MONGODB_URL to derive both, or point BASE_URL at this lane.',
                )
              }
              assertPortFree()
            },
          },
        ],
        resolve: {
          alias: [
            // Project `@/` → `src/` alias.
            {
              find: /^@\//,
              replacement: path.resolve(__dirname, 'src') + '/',
            },
            // ⚠ THIS BARE `tslib` ALIAS IS LOAD-BEARING, AND SO IS
            // `traceDeps: ['tslib*']` ON THE `nitro()` CALL ABOVE. They are two
            // halves of ONE workaround, they guard TWO DIFFERENT failure modes, and
            // they are not redundant. Removing either half breaks a different path.
            // #84 deleted both, and the built server then returned 500 on every
            // request.
            //
            // THE MECHANISM. Two tslib majors are installed. tslib 2.8.1 is this
            // app's own direct dependency. tslib 1.14.1 arrives only through
            // tsyringe 4.10.0, which arrives only through @peculiar/x509 1.14.3, a
            // WebAuthn dependency on the @better-auth/passkey path. 1.14.1 ships NO
            // `tslib.es6.mjs`, and its `exports` map reads
            // `{ module: ./tslib.es6.js, import: ./modules/index.js, default: ./tslib.js }`,
            // where the `default` condition `tslib.js` is the UMD build.
            //
            //   * THIS ALIAS unifies every BUNDLED bare `tslib` specifier onto
            //     2.8.1's ESM file, so the 1.14.1 UMD branch is never taken. Remove
            //     it and the built server dies on its first request with
            //     `TypeError: Cannot destructure property '__extends' of
            //     '__toESM(...).default' as it is undefined`.
            //   * `traceDeps` covers the EXTERNALIZED import, which no alias can
            //     reach, by full-tracing tslib so `tslib/modules/index.js` is copied
            //     into `.output`. Remove it and the built server dies on its first
            //     request with ERR_MODULE_NOT_FOUND on that subpath.
            //
            // ⚠ THE `"tslib": "2.8.1"` ENTRY IN package.json IS PART OF THIS SAME
            // WORKAROUND. The `replacement` below is an absolute path into
            // `node_modules/tslib` at the project ROOT, and pnpm puts a package
            // there only while it is a DIRECT dependency. tslib looks like an
            // unimported dependency because nothing under `src/` imports it, so it
            // invites a standalone cleanup; that cleanup breaks this alias. The two
            // files change together or not at all.
            //
            // ⚠ `vite build` EXITS 0 IN BOTH FAILING CASES, so the build result
            // carries no information about any of this. The witness is
            // `node scripts/gate-production-boot.mjs`, which boots
            // `.output/server/index.mjs` and issues real requests. Both halves also
            // carry a source-text assertion in `scripts/lib/tslib-workaround.test.mjs`,
            // per the #77 Seam 1 rule that a surviving workaround is guarded.
            //
            // Re-measured over four combinations on 2026-09-14, on payload
            // 4.0.0-canary.27, nitro 3.0.260610-beta, vite 8, tslib 2.8.1 direct and
            // tslib 1.14.1 transitive:
            //
            //   alias + traceDeps + direct tslib    GREEN, and GREEN with --s3
            //   alias + direct tslib, no traceDeps  RED, ERR_MODULE_NOT_FOUND
            //   direct tslib only                   RED, `__extends` TypeError
            //   none of the three                   RED, `__extends` TypeError
            {
              find: /^tslib$/,
              replacement: path.resolve(__dirname, 'node_modules', 'tslib', 'tslib.es6.mjs'),
            },
          ],
        },
        server: {
          warmup: {
            clientFiles: [
              './src/app/__root.tsx',
              './src/app/_payload.tsx',
              './src/app/_payload/admin.index.tsx',
              './src/app/_payload/admin.$.tsx',
            ],
          },
        },
      }),
      { payloadConfigPath: path.resolve(__dirname, 'src', 'payload.config.ts') },
  ),
)