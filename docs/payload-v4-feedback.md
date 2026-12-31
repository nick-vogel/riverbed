# Payload v4 / TanStack Start adapter — field feedback

Feedback from building a real app (an RSS reader / research-capture tool) on the
experimental TanStack Start adapter. Every item below was reproduced end-to-end;
repro steps and exact versions included so each one is independently verifiable.

**Environment (constant across all items):**

- `payload-tanstack-demo` @ commit `09dd3f3` ("bump pkgs and migrate")
- `payload@4.0.0-internal.7b031c8` (and all `@payloadcms/*` at the same internal build)
- `@tanstack/react-start@1.168.26`, `@tanstack/react-router@1.170.16`, `vite@8.1.5`
- Node v26.3.0, macOS 26.4.1 (Apple Silicon), pnpm 10.13.1
- DB: Postgres 15 (Postgres.app, `vercelPostgresAdapter` with local pool) and separately
  MongoDB 7 (Docker, `mongooseAdapter`) — see item 1

---

## Re-verification on `4.0.0-canary.27` (2026-08-12)

Every numbered item below was written against `4.0.0-internal.7b031c8`. This section records
what changed when the same app was moved onto `payload@4.0.0-canary.27` (published 2026-08-11)
and all twelve sibling `@payloadcms/*` packages at the same version. Nothing else moved:
`@tanstack/react-start@1.168.26`, `@tanstack/react-router@1.170.16`, `vite@8.1.5`, Node v26.3.0,
pnpm 10.13.1, MongoDB 7. Install was clean, with no resolution conflicts.

The canary track is reached with the starter's own command, `npx create-payload-app@canary my-app
-t blank-tanstack`, which is also how the reference template below was obtained.

### Fixed

- **Item 1 — `payload.config.ts` is now hot-reloaded.** The Vite dev server logs
  `payload config changed, reloading Payload (payload.config.ts)` and re-evaluates the module.
  Mutation-tested rather than observed once: a module-scope `console.log` was appended, seen in
  the log, then changed to a *different* string, and the new string appeared on the next request
  with a second reload notice. This was the top entry in this project's own CLAUDE.md gotchas.
- **Item 6 — the adapter's TypeScript glue passes `tsc --noEmit`.** Both halves are gone. This
  app carried five `@ts-expect-error` directives over vendored glue; on canary.27 `tsc` reports
  all five as `TS2578: Unused '@ts-expect-error' directive`, which is the strongest possible
  evidence the underlying errors no longer occur. Removing them leaves the typecheck clean. The
  one remaining cast is `handleServerFunctions`' result, which the shipped template also carries
  as `result as any` with a comment, so that third case is acknowledged rather than fixed.
- **Item 16 — the queue now has a real processing lease.** `payload/dist/queues/operations/runJobs/heartbeat.js`
  ships `startProcessingLeaseHeartbeat`, and the jobs config takes
  `processingLease: { duration, safetyBuffer }`, defaulting to 20 minutes and 30 seconds. The
  heartbeat fires at `duration / 3`. This is the lease shape the item asked for, and it lands
  with defaults on, so an integrator gets it without opting in.

  **Verified against the live database, not just read in the source.** With
  `processingLease: { duration: 5 * 60_000 }` configured, a real `pollFeeds` job was left running
  long (its feeds are rate-limited, so the cycle spans minutes) and its row sampled once a minute:

  ```
  updatedAt=17:44:10   processingUntil=17:49:10
  updatedAt=17:45:50   processingUntil=17:50:50
  updatedAt=17:47:30   processingUntil=17:52:30
  ```

  The lease is extended every 100 seconds, exactly `duration / 3`, and `processingUntil` tracks
  `updatedAt + duration` throughout. That also settles the sub-problem the original item spent
  most of its length on: `updatedAt` is no longer frozen for the duration of a run, so it now
  means "alive" rather than "started".

  This let roughly 300 lines of hand-rolled recovery be deleted from this app: a heartbeat
  threaded through every sequential phase of three long-running tasks, plus an age-based reclaim.

  **One caveat, because the obvious claim about the lease is wrong and we checked before making
  it.** The hand-rolled version had a known failure mode: five consecutive failed beats during a
  database outage would free a LIVE job into a second concurrent run. The lease narrows that
  window but does not close it. `sendHeartbeat` matches only rows whose `processingUntil` is still
  `greater_than: now + safetyBuffer`, and it swallows a failed `updateJobs` and logs. So once
  enough consecutive beats fail that `processingUntil` decays inside the safety buffer, no later
  beat can ever match, the lease is lost while the process is still running, and the next runner
  can select a job that is still executing.

  At the 5-minute duration configured here, beats fall at 100s, 200s and 300s, and the 300s beat
  can no longer match, so roughly two consecutive failed beats are enough. The window scales with
  the duration, so Payload's 20-minute default tolerates about four times as much database
  trouble as a shorter one.

  This is not an argument against the lease, which is a large improvement over a permanent wedge,
  and the `greater_than` guard is clearly deliberate: a heartbeat that resurrected a lease another
  runner had already taken would be worse. It is an argument for saying so in the docs. An
  integrator reading `processingLease` naturally assumes a running job cannot be reclaimed, and
  the one place that assumption breaks is also the place it is most expensive. Two things would
  help: document that a lease can be lost by a heartbeat that cannot write, and consider giving
  the task handler a way to learn it has lost its lease so it can abort itself rather than run on
  as a second copy.
- **Item 4 — the undici sourcemap ENOENT noise is gone.** Zero `Failed to load source map` lines
  across a full boot plus admin, frontend and server-route traffic.

### Still open

- **Item 10 — CJS dependencies still break server-route handlers in dev.** Re-tested with a
  throwaway route doing a bare `await import('rss-parser')`: the identical
  `TypeError: Cannot read properties of undefined (reading '__cjs_module_runner_transform')`,
  thrown from the Vite module runner. This is now the *third* distinct package to produce it
  (`rss-parser`, `jsdom` via `whatwg-url`, and this time `xmlbuilder`, which is `rss-parser`'s own
  transitive dependency), which settles that it is a class rather than a per-package fluke. The
  `createRequire` workaround remains mandatory.
- **Item 13 — `convertLexicalToHTMLAsync` still ships no `code` converter.** Zero `code:` entries
  in `dist/features/converters/lexicalToHtml/async/defaultConverters.js`. A fenced code block
  still vanishes silently.
- **Item 17 — still no drift check for the import map.** `generateImportMap(config, options?)`
  accepts only `force`, `ignoreResolveError` and `log`, and `dist/bin/index.js` calls it with no
  options at all, so there is still nothing to gate in CI. See the new item below, though: on
  canary.27 a stale map stopped being merely a warning.
- **Item 18 — `deleteJobOnComplete` is still queue-only.** It appears once, on the jobs config
  type. Zero occurrences in `taskTypes.d.ts` and zero in `workflowTypes.d.ts`.
- **Item 19 — the mongoose adapter still pluralizes the slug**, and there is still no exposed
  resolved name. `init.js` reads
  `this.autoPluralization === true && !collection.dbName ? undefined : modelName`, so the default
  path hands mongoose an undefined collection name and lets it pluralize. Verified against the
  live database: a collection declared `slug: 'dots-seen'` is stored as `dots-seens`.

  **New detail worth adding to the original report:** the pluralization is not applied
  consistently. The *versions* collection for that same slug is `_dots-seen_versions`, unpluralized.
  So one collection pair derived from one slug is stored under two different naming rules, and
  operational tooling has to know which rule applies to which half.
- **Item 21 — `@payloadcms/ui` still ships no font files**, and `dist/css/typography.css` still
  declares `--font-family-sans: 'Inter'` and `--font-family-mono: 'Roboto Mono'` with no generic
  fallback on either.

### Not re-testable in this app

- **Item 3** (RSC "inconsistently optimized" warnings) named `@payloadcms/plugin-seo` and
  `@payloadcms/plugin-search` components. Neither plugin is installed here any more, and no such
  warning appears on boot. That is an absence of the trigger, not evidence of a fix, so the item
  stands until someone re-runs it with those plugins registered.
  - **Closed as not applicable to this app on 2026-09-14**, so this heading now holds for it
    permanently rather than until someone gets around to it. The trigger's absence was re-verified
    against the installed tree, and the experiment that would supply the trigger was declined. See
    "Item 3, NOT APPLICABLE TO THIS APP" under "Workaround-removal sweep on `4.0.0-canary.27`"
    below.
- **Items 12, 14, 15 and 20** are still worked around in this codebase (`traceDeps: ['tslib*']`,
  the storage-aware `thumbnailURL` hook, the three re-declared `@aws-sdk/*` dependencies, and
  treating an upload URL as volatile). Each would have to have its workaround removed to be
  measured, which is a separate change.
  - **All four are now measured**, all on 2026-09-13, and this heading no longer applies to them.
    See "Workaround-removal sweep on `4.0.0-canary.27`" below. The sentence above is preserved as
    it was written; these four corrections supersede it rather than replace it. Items 12 and 15 are
    resolved by removal and their workarounds are gone. Item 14 still reproduces and its workaround
    is retained. Item 20 still reproduces upstream, but this app's workaround is REPLACED rather
    than retained, by `overwriteExistingFiles` on the one update that carries a file. Items 14 and
    20 were both answered by source inspection, so neither needed the removal this bullet assumed.
  - **Item 12's half of that correction is itself retracted on 2026-09-14**, and the sub-bullet
    above is preserved as it was written rather than edited. Item 12 is NOT resolved by removal:
    both halves of its workaround are load-bearing, against two different failure modes, and this
    app carries `traceDeps: ['tslib*']`, the `/^tslib$/` alias and the direct `tslib` dependency
    again. Items 14, 15 and 20 are unaffected, and item 15's removal verdict was re-proven on the
    same tree. See "Item 12 retraction on the merged 1.8 tree (2026-09-14)" below.

### New on canary.27 (migration cost, not defects to report)

These are the breaking changes the upgrade actually cost, recorded because anyone else moving
from the internal track to canary will pay them in the same order.

1. **The Node floor moved to `>=24.15.0`.** `payload@4.0.0-canary.27` declares it in `engines`.
   Anything pinned lower has to move: in this repo that is `FROM node:22-bookworm-slim` in the
   Dockerfile and `node-version: 22` in CI, neither of which fails at install time.
2. **The admin panel moved from SCSS to CSS.** `@payloadcms/ui` no longer exports
   `./scss/app.scss`; the entry is now `./css/app.css`. The failure is a Vite resolve error
   (`"./scss/app.scss" is not exported under the conditions [...]`) and `/admin` returns 500. The
   current template renames its own barrel to `payload-foundation.css` to match, and the
   underlying `dist/css/*.css` files it imports are unchanged.
3. **`@payloadcms/storage-s3` dropped its `./client` subpath and `S3ClientUploadHandler`
   entirely**, replaced by a server-side `generateUploadInstructions`. Its `exports` field is now
   just `"."`.

   **This is where item 17 stops being cosmetic.** A committed import map that still names
   `@payloadcms/storage-s3/client#S3ClientUploadHandler` no longer produces a per-render console
   warning; it fails the Vite dependency scan outright, from inside the adapter's own
   `withPayload/workarounds/clientModuleResolution.js`. `pnpm generate:importmap` fixes it in one
   command and the diff is exactly the two dead lines. So the drift that item 17 asked for a
   `--check` flag to catch has become a hard boot failure on at least one path, which strengthens
   the case for the flag rather than retiring it.
4. **The jobs collection replaced `processing` with `processingUntil` + `processingToken`.** This
   is the schema side of item 16 being fixed, and it breaks any hand-rolled recovery built on the
   old field. Here it surfaced as `QueryError: The following path cannot be queried: processing`,
   thrown from this app's own `reclaimStalePollJobs` at `onInit`.

   **Worth flagging as a migration-notes gap:** `processing` was a queryable field that
   integrators were effectively pushed toward using, because item 16 left recovery as their job.
   Removing it is right, but a release note naming the replacement fields, and the fact that
   `jobs.processingLease` now makes the hand-rolled version unnecessary, would save every affected
   integrator the same debugging.

**A note on how that last one was found, because the order of signals is the point.**

Immediately after the version bump, `tsc --noEmit` was clean, all 1073 unit tests passed, and
`vite build` exited 0. None of that meant anything: `src/payload-types.ts` was still the *old*
generated file, so the type system was still cheerfully asserting that `processing` exists.

The dev server regenerated `payload-types.ts` on boot. Only then did `tsc` report the change, and
it reported exactly two errors, both of them the `payload.update({ data: { processing: true } })`
writes. It did **not** report the third and worst call site,
`payload.find({ where: { processing: { equals: true } } })`, because a `where` clause is not
type-checked against the collection's fields. That one is invisible to every static signal and
throws `QueryError` at runtime.

The unit suite stayed green through all of it, because those tests assert against a mocked Local
API: they verify that a `{ processing: true }` write is *attempted*, never that a database would
accept it.

So the practical ordering for anyone doing this upgrade is: regenerate types *first*, before
trusting a single green check, and then still read the dev server's log, because the query path
will not appear anywhere else. Two suggestions fall out of that, both cheap:

- Type `where` clauses against the collection's fields, or at minimum validate unknown paths at
  build time rather than on first execution. `QueryError` already knows the path is unqueryable;
  it just learns it too late to help.
- Have the version bump itself invalidate the generated types, or warn when `payload-types.ts`
  was generated by a different Payload version than the installed one. A stale generated file
  that still type-checks is worse than no file, because it converts a compile error into a
  runtime one.

---

## Workaround-removal sweep on `4.0.0-canary.27` (2026-09-13)

The re-verification above could not answer items 12, 14, 15 and 20, because each one is still
worked around in this app and a workaround prevents its own bug from reproducing. This section
removes those workarounds one at a time and records what happened, one item per subsection. It
supersedes the "Not re-testable in this app" note for the items it carries a verdict for, and only
for those. An item with no subsection below has not been measured.

**Environment for this sweep:** `payload@4.0.0-canary.27` and all thirteen sibling `@payloadcms/*`
packages at the same version, `nitro@3.0.260610-beta`, `tslib@2.8.1`,
`@tanstack/react-start@1.168.26`, `vite@8.1.5`, Node v24.15+, pnpm 10.13.1, MongoDB 7,
Nitro `node-server` preset.

**Method, and why it is not a build.** Three of these workarounds fail at runtime on a green build:
`tsc --noEmit` passes, the unit suite passes, and `vite build` exits 0 in the failing case. The
witness is therefore a script that boots `.output/server/index.mjs`, which is the Dockerfile's own
CMD rather than `vite preview`, and issues real requests to `/` and `/admin`. A green build is reported below only
as context; it never decides a verdict.

### Item 12, RESOLVED IN THIS APP. The workaround was self-inflicted, and both halves are gone.

> **RETRACTED on 2026-09-14.** This verdict is falsified on the merged 1.8 tree. Both halves are
> load-bearing, against two different failure modes, and this app carries both of them again along
> with the direct `tslib` dependency the alias needs. The subsection is preserved exactly as it was
> written, and its measurements all reproduce; what was too wide is the conclusion drawn from them.
> See "Item 12 retraction on the merged 1.8 tree (2026-09-14)" below. Item 15's verdict in this same
> sweep is unaffected and was re-proven on that tree.

**Verdict:** the crash is real and still reproducible on `4.0.0-canary.27`, but it is caused by the
`resolve.alias` pin, not by Payload, Nitro or tslib. Removing the alias removes the crash and makes
`traceDeps` unnecessary. This app now carries neither half.

Item 12 above suggested the adapter either ship tslib fully traced by default or document the
`traceDeps` pairing. **That suggestion is withdrawn.** The correct advice is narrower and is the
opposite of a workaround: do not alias the bare `tslib` specifier at all.

> **The withdrawal is itself withdrawn on 2026-09-14, and item 12's original suggestion stands.**
> Do not alias the bare `tslib` specifier is the wrong advice where two tslib majors reach the same
> bundle: removing the alias moves the crash rather than removing it, from
> `ERR_MODULE_NOT_FOUND` on the externalized path to a `TypeError` on `__extends` from a bundled
> chunk. The pairing item 12 asked the adapter to ship or document is the configuration that boots.
> See "Item 12 retraction on the merged 1.8 tree (2026-09-14)" below.

The removal was run as three separate builds, each followed by a real boot and a real request. All
three builds exited 0, which is the whole point of the method.

| `resolve.alias` `/^tslib$/` | `nitro({ traceDeps: ['tslib*'] })` | copied into `.output/server/node_modules/tslib` | first request |
| --- | --- | --- | --- |
| present | present | full package | 200 (the committed state before this sweep) |
| present | **removed** | `package.json`, `tslib.es6.mjs` | **500, `ERR_MODULE_NOT_FOUND`** |
| **removed** | present | full package | 200 |
| **removed** | **removed** | `package.json`, `modules/`, `tslib.js` | 200 |

The failing request reports:

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
'.output/server/node_modules/tslib/modules/index.js' imported from
.output/server/_libs/@better-auth/passkey+[hash].mjs
```

The last row is the finding. With no alias, Nitro traces tslib through the package's own
`exports` map, copies `modules/` and `tslib.js`, and the externalized `@better-auth/passkey` chunk
resolves its subpath import normally. The alias was what narrowed the trace; `traceDeps: ['tslib*']`
existed only to widen it again. Two configuration entries were cancelling each other out, and the
cost of finding that was one extra build.

Row three is worth stating on its own, because it is the trap. With `traceDeps` present the alias is
inert, so an app in that state looks like it needs both and in fact needs neither. Removing the
alias first is what makes the `traceDeps` argument visibly redundant.

**What this app does now:** `nitro()` takes no `traceDeps` argument, `resolve.alias` has no `tslib`
entry, and `package.json` no longer declares `tslib` as a direct dependency. That declaration came
from the `payload-tanstack-demo` scaffold rather than from this workaround, and nothing under `src/`
imports tslib. Removing it was measured the same way as the other two halves: after the reinstall
tslib is no longer hoisted to `node_modules/tslib`, and the build, the boot, the unit suite and the
dev server are all unchanged. Every package that needs tslib declares it and resolves its own copy
out of the pnpm store. `vite.config.ts` carries a ⚠ note in the alias array against re-adding one, because a
bare `^tslib$` alias is a common answer to tslib's UMD-versus-ESM interop question and would
reintroduce this crash silently. The deleted alias was commented "pin tslib to its ESM build; the
UMD one breaks CJS interop at boot", so the dev server was checked on the final configuration as
well, and it serves with no tslib error in its log.

**Still worth reporting upstream,** because the diagnosis cost is the defect: a build that exits 0
and a server that dies on its first request is a bad pairing, and nothing in the build output names
the partially traced package. Nitro could warn when an aliased package is also imported by subpath
from an externalized chunk.

### Item 15, FIXED ON `4.0.0-canary.27`. The adapter half is gone; the packaging half is not.

**Verdict:** the build no longer fails. The three `@aws-sdk/*` re-declarations have been deleted
from this app's `package.json` and both the production build and the production boot are green
without them. `@payloadcms/storage-s3@4.0.0-canary.27` still declares all three as its own
`dependencies` rather than `peerDependencies`, so the packaging half of item 15 is unchanged; it has
simply stopped mattering to a bundled build.

The item had two halves and only one of them moved:

| half | state on `4.0.0-canary.27` | method |
| --- | --- | --- |
| Rolldown cannot resolve `@aws-sdk/*` from the generated `payload.config` chunk | **fixed** | removal, real build, real boot |
| `storage-s3` declares the three packages as `dependencies` | **unchanged** | source inspection of the installed package |

**The measurement.** The workaround is invisible to dev, to `tsc --noEmit` and to the unit suite, and
the original failure was a build error, so the build is a real signal here rather than context. The
boot is still run, because a resolve failure can also move from build time to first request:

1. Committed state, all three declarations present: `vite build` exits 0, and
   `.output/server/index.mjs` answers `/` and `/admin` with the S3 adapter enabled.
2. All three lines deleted, then `pnpm --ignore-workspace install`: the reinstall removes nine
   lines from `pnpm-lock.yaml` and nothing else, and `node_modules/@aws-sdk/` no longer exists at
   the project root. That absence is the precondition of the original failure, restored exactly.
3. `vite build` exits 0, with no `Rolldown failed to resolve import` line for any of the three
   packages.
4. `.output/server/index.mjs` answers `/` and `/admin` again, with the S3 adapter enabled.

**The adapter is genuinely initialised during that boot, which is the part a green build cannot
show.** This app registers the adapter with `enabled: isCloudStorageEnabled`, which reads
`S3_BUCKET`, so a boot with no bucket configured leaves the adapter inert and never reaches the code
that imports the SDK. The boot above therefore supplies dummy `S3_BUCKET`, `S3_ENDPOINT`,
`S3_REGION` and credentials. No bucket is contacted and no upload is attempted; the question is
module resolution, not object storage.

**What actually changed.** The generated chunk is still written to the same place,
`node_modules/.nitro/vite/services/{ssr,rsc}/assets/payload.config-<hash>.js`, so the packaging
condition that produced the original error is still present. What is different is that the specifier
now resolves against the scope of the package that declared it rather than against the emitted
chunk's path, and the SDK is bundled into the chunk instead of being left as an external import.
Both `payload.config` chunks in `.output/server/_ssr/` contain `S3Client` and the `SignatureV4`
signer inline, and `.output/server/node_modules/@aws-sdk/` does not exist, which is what "bundled,
not external" looks like from the output side.

**The suggestion attached to item 15 still stands,** because it was never about the AWS SDK. Any
transitive dependency of any storage adapter or plugin registered in `payload.config` is a candidate
for the same failure whenever that chunk's imports are resolved from the project root under a
strict pnpm layout. This instance is fixed; the class is only fixed if the resolution base is now
the declaring package everywhere, which one green build in one app cannot establish.

**No guard test is added for this item.** The workaround is gone, so there is nothing to protect.

### Item 14, STILL REPRODUCING on `4.0.0-canary.27`. Nothing in the adapter touches `thumbnailURL`.

**Verdict:** unchanged. The storage adapter still rewrites `url` and every `sizes[].url` and still
leaves `thumbnailURL` on `/api/[collection]/file`. The workaround stays in this app.

**Method: source inspection of the installed packages, not a live experiment.** A removal experiment
here would buy confirmation rather than information, and it cannot be run cheaply: the workaround is
one branch of a hook that also carries an unrelated fix, and observing the bug needs a real bucket,
a real upload and the admin list view. The inspection is decisive on its own, because the rewrite
would have to name the field somewhere in order to rewrite it.

The exact packages inspected, so the finding reproduces without this app:

| package at `4.0.0-canary.27` | occurrences of `thumbnailURL` in `dist/` |
| --- | --- |
| `@payloadcms/plugin-cloud-storage` | 0 |
| `@payloadcms/storage-s3` | 0 |

Both are the versions this app has installed. **`plugin-cloud-storage` is transitive here**, so
under pnpm's strict layout it has no `node_modules/@payloadcms/plugin-cloud-storage` directory to
grep; it is reachable only under `node_modules/.pnpm/@payloadcms+plugin-cloud-storage@<suffix>/`,
and the obvious grep returns a directory-not-found that reads as a false zero. It is also the
package that owns the `afterRead` URL rewriting, so a genuine zero count there is the whole answer:
the field is not referenced, therefore it is not rewritten.

**The workaround is retained and is now version-stamped.** It is the `isCloudStorageEnabled` branch
of `rewriteMediaURLs` in `src/hooks/rewriteMediaURLs.ts`, registered at `hooks.afterRead` on the
Media collection. Nothing is deleted.

**No guard test is added for this item.** The workaround is a branch inside a hook that is already
exercised by the suite, not a configuration line a dependency cleanup could delete by accident, so
a presence assertion would restate the source rather than protect it.

**The suggestion attached to item 14 above still stands, unchanged.**

### Item 20, STILL REPRODUCING on `4.0.0-canary.27`. The rename still matches the doc itself.

**Verdict:** the upstream defect is unchanged. A same-name replacement on update still gets a `-1`
suffix by default, and every URL already handed out still 404s. What changed is this app's answer to
it: the volatile-URL workaround is gone, replaced by `overwriteExistingFiles: true` on the one
operation that replaces a favicon's bytes.

**Method: source inspection of the installed `payload` package, not a live experiment.** The update
path is short enough to read end to end, and the defect is visible as a missing condition rather
than as an emergent behaviour.

The exact files inspected, so the finding reproduces without this app:

- `payload/dist/uploads/generateFileData.js` still calls `getSafeFileName` on the update path, gated
  only by `if (!overwriteExistingFiles)`. Nothing in that gate distinguishes create from update.
- `payload/dist/uploads/getSafeFilename.js` still loops `incrementName` while
  `docWithFilenameExists` returns true.
- `payload/dist/uploads/docWithFilenameExists.js` still queries `filename equals <name>` with an
  optional `prefix` narrowing and **no exclusion of the document being updated**. It receives no
  document id, so it cannot exclude one.

That missing exclusion is the defect. On update the only matching document is the one being written,
so the collision being avoided is with itself, and the increment always fires.

**The workaround is replaced rather than retained, and `overwriteExistingFiles` is where it moved.**
`revalidateDomain` in `src/lib/faviconResolver.ts` now passes `overwriteExistingFiles: true` on the
one `payload.update` that replaces a favicon's bytes, so the filename and the URL are stable across a
refetch. Overwriting in place is safe at that one call site and is not adopted generally: the
filename is derived from the domain, `domain` is `unique`, and one document owns one domain, so there
is no second document whose file this could clobber. The `payload.create` path in the same file keeps
the default, because there the collision the rename avoids is a real one.

**Correction to the option's shape, because the earlier note in this repo had it wrong.**
`overwriteExistingFiles` is **not** a collection `upload` config key. `UploadConfig` does not declare
it, and putting it there fails `tsc --noEmit` with `TS2353`. It is a per-operation argument on the
Local API's `create` and `update`, declared in
`payload/dist/collections/operations/local/{create,update}.d.ts`, defaulting to `false`. Payload also
forces it to `true` internally for a local-file or remote-URL upload
(`generateFileData.js`), which is why the rename is only observable on the byte-carrying path.

**The `Cache-Control` header on `src/app/app-favicons.ts` stays, and its reason changed.** It is no
longer covering a URL that disappears; it covers the bytes behind a stable URL changing when a site
changes its icon. Its comment now says so, and says not to remove the flag on the assumption the
header still covers the defect.

**A guard test is added for this item, because nothing else fails when the flag is deleted.**
`src/lib/faviconResolverReddit.test.ts` calls `revalidateDomain` with a Payload stand-in and a
stubbed fetch, and asserts that the one `payload.update` carrying a `file` also carries
`overwriteExistingFiles: true`. It was proven by removing the flag and watching it fail. The reader
gate suite does not cover this on its own, and the earlier note in this section claiming it did was
wrong: leg (e) of `scripts/gate-favicons.mjs` re-read the replacement's URL from a fresh
`GET /domains/<id>` before fetching the bytes, so it followed a rename instead of failing on one,
and its only other assertion was that the bytes changed. That leg now also asserts the URL is
unchanged across the replacement, which is the end-to-end witness the claim assumed already existed.

**The suggestion attached to item 20 above gains one correction.** Its closing clause, "there is no
way to ask for the filename to be reused", is wrong: `overwriteExistingFiles` is exactly that ask.
The rest stands. The default is still `false`, the rename on update is still undocumented, and a
caller still cannot predict from the API shape that replacing the bytes moves the URL.

### Item 3, NOT APPLICABLE TO THIS APP. The trigger is absent, and installing it was declined.

**Verdict:** unmeasured here, and it stays unmeasured on purpose. Item 3 names client components
that ship inside `@payloadcms/plugin-seo` and `@payloadcms/plugin-search`. This app installs
neither, so the warning has nothing to fire on. That is an absence of the trigger, not evidence of a
fix, and nothing in this subsection should be read as one.

**Method: a decision, plus a source check of the installed tree. This is not a measurement.** No dev
server was booted for this item and no warning was counted. The check establishes only that the
trigger is genuinely absent, so that the decision rests on the installed tree rather than on the
wording of the issue that raised it.

The checks, run on 2026-09-14, and what they returned:

- `package.json` declares nine Payload packages (`payload` plus eight `@payloadcms/*`). Neither
  plugin is among them.
- `node_modules/@payloadcms/` holds eight directories. Neither plugin is one of them.
- `node_modules/.pnpm/` holds eleven `@payloadcms+*` entries, transitive ones included
  (`@payloadcms+plugin-cloud-storage`, `@payloadcms+drizzle`, `@payloadcms+graphql`). Neither plugin
  appears. pnpm's strict layout keeps an undeclared transitive dependency out of the top level, so
  this is the check that makes the two zeros above trustworthy.
- `pnpm-lock.yaml` contains zero occurrences of either package name.
- `node -e "require.resolve('@payloadcms/plugin-seo')"` throws `MODULE_NOT_FOUND`, and the same call
  for `@payloadcms/plugin-search` throws it too.
- `src/payload.config.ts` has no `plugins` array. The word occurs once in the whole file, inside a
  comment recording that storage adapters register on the top-level `storage` field instead.

**No workaround for item 3 exists in this codebase, so there is nothing to remove and nothing to
retain.** The other four subsections above each record what happened to a line of configuration this
app was carrying. This one records that no such line was ever written, which is why "remove the
workaround and retest" has no meaning for item 3.

**The experiment was declined because its cost falls on this app and its benefit accrues upstream.**
Measuring the warning means installing two plugins this app deliberately does not use, registering
them in the config, booting dev, loading `/admin`, counting the `rsc:use-client` warnings, and then
reverting the config, the manifest and the lockfile. The result would describe the adapter's Vite
plugin and would say nothing about this application, so the work was not done.

**The suggestion attached to item 3 above still stands, and it is still untested on
`4.0.0-canary.27`.** Excluding a plugin's client components from `optimizeDeps`, or documenting the
`vite.config.ts` entries that do it, is unaffected by anything measured here. Whoever re-runs item 3
needs an app that uses those plugins for its own reasons.

---

## Item 12 retraction on the merged 1.8 tree (2026-09-14)

**This section retracts the item 12 verdict recorded in the sweep above.** Item 12's workaround is
load-bearing, both halves of it, and this app carries both halves again. The sweep's measurement was
honest and every number in it reproduces. Its scope was one path, and its conclusion was drawn for
two. Nothing else in the sweep changes, and item 15 in particular is re-proven below.

**Environment:** the merged 1.8 tree, `payload@4.0.0-canary.27` and all thirteen sibling
`@payloadcms/*` packages at the same version, `nitro@3.0.260610-beta`,
`@tanstack/react-start@1.168.26`, `vite@8.1.5`, Node v24.15+, pnpm 10.13.1, MongoDB 7, Nitro
`node-server` preset. Two tslib majors are installed: `tslib@1.14.1` and `tslib@2.8.1`.

**The witness is the boot, never the build.** `vite build` exits 0 in BOTH failing configurations
below, so the build result carries no information about this defect at all. Every verdict here comes
from `node scripts/gate-production-boot.mjs`, which boots `.output/server/index.mjs`, the
Dockerfile's own CMD, and issues real requests.

**The workaround has two halves, and each one answers a DIFFERENT failure mode.**

- **Half A, `traceDeps: ['tslib*']` on the `nitro()` plugin call.** It makes Nitro full-trace tslib,
  so `modules/index.js` is copied into `.output`. The EXTERNALIZED `@better-auth/passkey` import
  needs that file. This is the trace question, and it is the question the sweep measured.
- **Half B, a `resolve.alias` entry mapping the bare specifier `/^tslib$/` to
  `node_modules/tslib/tslib.es6.mjs`.** It unifies every BUNDLED bare `tslib` specifier onto tslib
  2.8.1's ESM file. This is the interop question, and the sweep did not reach it.

**Four production builds on the merged tree, all run on 2026-09-14:**

| half A (`traceDeps`) | half B (alias) | direct `tslib` dependency | boot |
| --- | --- | --- | --- |
| absent | absent | absent (the state after `80003c1` dropped the direct dependency) | **RED**, `TypeError` on `__extends` |
| absent | absent | present (the state `de47f14` shipped) | **RED**, the identical `TypeError` |
| absent | present | present | **RED**, `ERR_MODULE_NOT_FOUND` |
| present | present | present | **GREEN**, every assertion, and again with `--s3` |

The two red modes are different errors from different places. Rows one and two report

```
TypeError: Cannot destructure property '__extends' of '__toESM(...).default' as it is undefined.
```

thrown from a BUNDLED chunk, `.output/server/_ssr/modules-*.mjs`. Row three reports the sweep's own
error, `ERR_MODULE_NOT_FOUND` on `tslib/modules/index.js`, imported from the EXTERNALIZED
`.output/server/_libs/@better-auth/passkey+*.mjs`.

**The mechanism, which is the part worth reporting upstream.** Two tslib majors sit on one
dependency path, and which of the two reaches the bundler decides which of the two boot failures
you get.

- `tslib@1.14.1` is pulled by exactly one package, `tsyringe@4.10.0`, which is pulled by exactly one
  package, `@peculiar/x509@1.14.3`, a WebAuthn dependency. That places tslib 1 on the
  `@better-auth/passkey` path, beside tslib 2.
- `tslib@1.14.1` ships no `tslib.es6.mjs`. Its `exports` map is
  `{ module: ./tslib.es6.js, import: ./modules/index.js, default: ./tslib.js }`, and `tslib.js` is
  the UMD build.
- Without half B, the x509/tsyringe path resolves its OWN `tslib@1.14.1`, a bundler takes the
  `default` branch and therefore the UMD file, `__toESM` yields no `.default`, and destructuring
  `__extends` off it throws.
- Half B removes that choice, by pointing every bare `tslib` specifier at tslib 2.8.1's ESM file.

**The `tslib` entry in `package.json` is PART of the workaround, not a scaffold leftover.** The
alias replacement is an absolute path into `node_modules/tslib` at the project ROOT, and that
directory exists only while tslib is a DIRECT dependency. Removing the declaration on its own
therefore disarms the alias silently, on a green build.

**The sweep's four-cell table is INCOMPLETE rather than wrong, and the difference matters.** Every
row of it reproduces and its numbers stand as written. It varies the alias against `traceDeps` over
the EXTERNALIZED consumer only, which is `@better-auth/passkey`'s subpath import, and
`ERR_MODULE_NOT_FOUND` is the only failure mode that consumer can express. No cell of it observed
the interop mode, and the reason is NOT that the second tslib major was absent. `tslib@1.14.1` is
present in the lockfile at every commit in this history, before the sweep and after it.

The sweep's bottom row, no alias and no `traceDeps` with the direct `tslib` dependency still
declared, is the SAME configuration as row two of the table above. It booted GREEN on the pre-merge
tree on 2026-09-13 and RED on the merged tree on 2026-09-14. An unchanged specifier resolved to
tslib 2.8.1's ESM file on one tree and to tslib 1.14.1's UMD file on the other.

Why the bundler's branch changed is not established, which is why no trigger is named above. What
follows from it is narrower and firmer: this failure is a property of the MERGED dependency graph,
so no single lane could have observed it, and the production build had to run on the merged tree to
catch it at all.

The fourth configuration in the table above, both halves plus the direct dependency, is the one that
settles the question, and it is the one the sweep never occupied. The supportable conclusion from
the sweep's own numbers is therefore narrower than the one drawn from them: neither half is needed
FOR THE TRACE QUESTION.

**Item 15 is NOT implicated, and its removal verdict stands.** It was re-proven on this same tree:
the `--s3` boot in the green configuration passed with all three `@aws-sdk/*` declarations still
absent from `package.json`. A reader who sees item 12 retracted should infer nothing about item 15.

**No trigger is named for why this surfaced now.** Two candidates exist, a dependency added by
another lane, and item 15 turning the AWS SDK from externalized to chunk-bundled. Neither is
established, and asserting either would be a guess, so this section asserts neither.

**Item 12's suggestion for the adapter is REINSTATED** in the form it originally had: ship tslib
fully traced by default, or document that a bare `^tslib$` alias must be paired with
`traceDeps: ['tslib*']` when an externalized dependency imports the tslib subpath. The withdrawal
recorded in the sweep is itself withdrawn. One line is worth adding to the original suggestion: when
two tslib majors are present on one path, the alias is also what keeps a bundled chunk off the UMD
build, so the pairing is not redundant configuration and neither half can be simplified away.

---

## What works (verified end-to-end)

Tested 2026-07-17, fresh clone, fresh databases:

1. **Boot + schema**: `pnpm dev` boots clean on Postgres; drizzle schema push runs on first boot.
2. **Admin panel in a real browser** (Playwright Chromium, zero `pageerror` events across every
   flow): `/admin` → create-first-user form → user created → dashboard; login form;
   collection list views (Posts with folders, filters, group-by, columns); document edit view
   with Lexical content, both on direct URL load (SSR path) and client-side navigation
   from the list view.
3. **REST API**: `POST /api/users/first-register`, `POST /api/users/login` (JWT),
   authenticated collection reads.
4. **Local API + custom endpoints**: the demo's `POST /api/seed` (uses `createLocalReq` +
   `payload.create`/`delete` across collections, uploads, relationships) completes in ~2s.
5. **Jobs queue**: added a task to `jobs.tasks`, queued it from a custom endpoint via
   `payload.jobs.queue(...)`, ran it with `payload.jobs.run()` → status `success`,
   `deleteJobOnComplete` behaves as documented. The REST runner `GET /api/payload-jobs/run`
   also works (the Vercel-cron access pattern in the demo config is a good template for any
   external cron).
6. **`mongooseAdapter@4.0.0-internal.7b031c8` under the TanStack adapter**: swapped the db
   block, pointed at a standalone MongoDB 7 (no replica set), fresh boot → first-register,
   full seed, jobs queue, admin list + edit views all pass. Nothing in the framework adapter
   appears Postgres-coupled.
7. **Plugins**: seo, search, form-builder, redirects, nested-docs all boot and mount their
   admin components (search results + redirects visible in nav; SEO fields render in the
   posts edit view).

This is a substantially working admin + framework adapter. The items below are the friction
we hit, roughly ordered by impact.

---

## Issues / friction

### 1. `payload.config.ts` changes are not picked up without a full dev-server restart

**Repro:** with `pnpm dev` running, edit the body of a custom endpoint handler in
`payload.config.ts` (we changed a `findByID` call to a `find`). Hit the endpoint again.

**Expected:** new handler behavior (Next.js dev restarts/reloads when the Payload config
changes), or at minimum a console notice that a restart is required.

**Actual:** the old handler keeps running with no indication anything is stale. Vite logs
nothing on the config edit. We verified by adding a distinctive log line: it never appeared
until a manual `pnpm dev` restart, after which the same request returned the new behavior.

**Impact:** high for DX — config-heavy work (endpoints, tasks, hooks) turns into an
edit/restart loop, and the silence makes you think your change is broken rather than stale.

### 2. `.env.example` / README mismatch

**Repro:** `cat .env.example` → contains only `POSTGRES_URL=`. README says
"configure `DATABASE_URI`, `PAYLOAD_SECRET`, etc."

**Actual config reads:** `process.env.POSTGRES_URL || process.env.DATABASE_URL` (not
`DATABASE_URI`), and `PAYLOAD_SECRET` (falls back to `'supersecretkey'`) — so a reader
following the README sets a variable nothing reads.

**Fix suggestion:** `.env.example` should list `POSTGRES_URL=` and `PAYLOAD_SECRET=`;
README should name the same two.

### 3. Vite RSC warning spam: "client component dependency is inconsistently optimized"

**Repro:** boot `pnpm dev`, load `/admin`. Six warnings from `rsc:use-client` for
`@payloadcms/plugin-seo` (MetaTitle/MetaDescription/MetaImage/Overview/Preview components)
and `@payloadcms/plugin-search` (LinkToDoc, ReindexButton).

> **Re-checked 2026-09-14 on `4.0.0-canary.27`: not measured here, and closed as not applicable to
> this app.** Neither plugin is declared, installed, locked or resolvable in this codebase, so the
> warning has no trigger to fire on, and supplying one means installing two plugins this app does
> not use. The suggestion below is untouched and untested at that version. See
> "Workaround-removal sweep on `4.0.0-canary.27`" above.

**Suggestion:** the adapter's Vite plugin could add plugin client components to
`optimizeDeps.exclude` (the warning's own recommendation), or document the needed
`vite.config.ts` entries. Cosmetic, but it's the first thing a new user sees.

### 4. Dev-log noise: undici sourcemap ENOENT stack traces

**Repro:** boot dev, exercise any server route. Repeated multi-line
`Failed to load source map ... undici/lib/llhttp/*.js.map` errors with full stacks.

**Impact:** cosmetic, but the stacks are long enough to bury real log lines (we nearly
missed a jobs-run INFO line between two of them). Likely fixable with
`server.sourcemapIgnoreList` or dependency exclusion in the adapter's Vite setup.

### 5. Demo nit: `/api/server-info` still assumes a SQLite file

`src/payload.config.ts` `server-info` endpoint computes `dbSize` from
`process.env.DATABASE_URL?.replace('file:', '')` with a `./payload-tanstack.db` fallback —
a libsql leftover that reports "file not found" on Postgres/Mongo. (`libsql` is also still
in `package.json` dependencies.) Trivial, but it confuses anyone using the endpoint to
sanity-check their DB wiring.

---

### 6. TypeScript: adapter glue fails `tsc --noEmit` out of the box

**Repro:** add a `typecheck: tsc --noEmit` script to the demo (it ships without one) and run it.

**Actual:** two classes of errors in the adapter's own glue, with zero app code involved:
(a) `createServerFn(...).handler()` wrapping `loadAdminPage`/`loadLayoutData` fails TanStack
Start's serializable-output validation because the RSC payload is typed `ReactNode`
(`server.functions.ts`); (b) `payloadLayoutRoute`/`payloadAdminSplatRoute`/`payloadAdminIndexRoute`
return `staleReloadMode: string` where `createFileRoute` expects the `LoaderStaleReloadMode`
literal union. Runtime behavior is fine in both cases.

**Impact:** any consumer who adds a standard typecheck step must sprinkle `@ts-expect-error`
over vendored glue they didn't write. **Fix suggestion:** type the RSC payload as the
serializable flight type (or opt the handler out of serialization validation), and tighten
`staleReloadMode` to the literal union in the route helpers.

### 7. Positive: dev-mode Mongo index enforcement works

The "Migrations workflow on Mongo (dev push only)" open question below has a first data
point: collection-level `unique: true` fields AND compound `indexes: [{ fields, unique }]`
are created by `mongooseAdapter` on dev boot and enforced (duplicate inserts rejected with
E11000, verified via direct driver writes bypassing Payload). `4.0.0-internal.7b031c8`,
MongoDB 7 standalone.

**Second data point (reader-v2 Phase 2):** a net-new `Folders` collection with a compound
`indexes: [{ fields: ['user', 'name'], unique: true }]` was added to a running project, and
the app relies on that index alone for per-user folder-name dedup (no `beforeValidate` dedup
hook). On dev boot the index was created and enforced end-to-end (the migration + gate that
back-fill existing text folders into Folder docs are idempotent precisely because a duplicate
`(user, name)` upsert is rejected). Same internal build, MongoDB 7.

### 8. Positive: production build + preview serve works

`vite build` + `vite preview` on `4.0.0-internal.7b031c8` with the Mongo adapter: builds
clean, serves the frontend and the full admin (login, list views) with zero browser page
errors. The "Production build/serve" line below can move to tested.

### 9. Positive: custom auth strategies compose under the TanStack adapter

A custom strategy in `users.auth.strategies` (resolving an external session store —
Better Auth 1.6.23 — to the users doc) works alongside the retained local strategy:
`req.user` resolves with custom fields through REST `/api/users/me`, admin panel login
unaffected. `4.0.0-internal.7b031c8`.

### 10. CJS dependencies break server-route handlers in dev

**Repro:** import a CJS package (`rss-parser@3`) transitively into a TanStack file-route
`server.handlers` handler; call the route in `pnpm dev`.

**Actual:** 500 with `TypeError: Cannot read properties of undefined (reading
'__cjs_module_runner_transform')` from the Vite module runner. The same import works
under vitest and in Payload-side code. The template itself carries a workaround for the
same class of issue (the tslib ESM pin in `vite.config.ts`).

**Workaround:** load the CJS module natively via `createRequire(import.meta.url)` in
server-only modules. **Fix suggestion:** document CJS-in-server-route limitations for
the adapter, or wire the runner's CJS interop.

**Confirmed as a general class, not an `rss-parser`-specific fluke (Phase 4):** `jsdom`
hit the identical `__cjs_module_runner_transform` crash via its own transitive
dependency `whatwg-url`, in a completely unrelated server route
(`src/app/app-items.$id.open.ts`, extraction). Same workaround (native
`createRequire`) fixed it identically. Any CJS package pulled in — directly or
transitively — by a TanStack server-route handler hits this; budget for the
`createRequire` workaround by default rather than discovering it per-dependency.

### 11. Positive: `generate:types` round-trip after adding a collection works

**Repro (reader-v2 Phase 2):** added a net-new `Folders` collection to a running project,
changed a sibling field's type (`Subscriptions.folder` text → relationship), and removed a
field (`Subscriptions.mode`), then ran `pnpm generate:types` and `pnpm typecheck`.

**Actual:** `generate:types` regenerated `src/payload-types.ts` cleanly and `typecheck`
passed once the app-side consumers of the changed/removed fields were updated (the type
errors it then surfaced were correct, real, and app-side, not adapter glue). The
config-not-hot-reloaded caveat (item 1) still applies: restart `pnpm dev` after the
collection change. `4.0.0-internal.7b031c8`, MongoDB 7. Moves this line off "Not yet
tested."

### 12. Built server crashes at boot on an externalized dep's tslib SUBPATH import

**Repro:** add a dependency whose compiled output imports the tslib ESM subpath (in our case
`@better-auth/passkey`, via `better-auth`), `vite build`, then `vite preview`.

**Actual:** `vite build` exits 0, but the Nitro `node-server` output 500s on the first request
with `ERR_MODULE_NOT_FOUND: Cannot find module
'.output/server/node_modules/tslib/modules/index.js' imported from
.output/server/_libs/@better-auth/passkey+[hash].mjs`. The externalized lib imports the tslib
subpath because tslib's `package.json` `exports["."].import.node` resolves to `./modules/index.js`,
but only a PARTIAL tslib (`tslib.es6.mjs` + `package.json`) was copied into the server output.

**Root cause / interaction:** a `resolve.alias` pin of the form `{ find: /^tslib$/, replacement:
'…/tslib.es6.mjs' }` (a common fix for tslib's UMD-vs-ESM boot issue) only rewrites the BARE
specifier. It does not affect an externalized package's own subpath import, and it narrows what
Nitro traces for tslib, so `modules/index.js` never gets copied. Silent until runtime — the build
is green.

**Fix (Nitro v3, the `nitro/vite` plugin):** `nitro({ traceDeps: ['tslib*'] })` — the `*` full-traces
tslib (copies every package file, incl. `modules/index.js`). `noExternals: ['tslib']` (bundle it)
also works. `traceDeps` was the surgical choice.

> **Superseded on 2026-09-13.** The real fix is to delete the `resolve.alias` pin and add nothing:
> the alias is what narrows the trace, and with it gone `traceDeps` is unnecessary. See
> "Workaround-removal sweep on `4.0.0-canary.27`" above for the four-cell measurement.

> **That supersession is itself RETRACTED on 2026-09-14.** Deleting the `resolve.alias` pin does not
> remove the crash, it changes which crash you get: the build still exits 0 and the server dies on
> its first request with
> `TypeError: Cannot destructure property '__extends' of '__toESM(...).default' as it is undefined.`
> from a BUNDLED chunk. A second tslib major, `1.14.1` via `tsyringe` and `@peculiar/x509`, sits on
> the same dependency path and ships no `tslib.es6.mjs`, so without the alias a bundled bare `tslib`
> specifier lands on its UMD build. The four-cell measurement covered the externalized path only.
> Both halves are load-bearing, the fix above stands, and so does the suggestion below. See
> "Item 12 retraction on the merged 1.8 tree (2026-09-14)" above.

**Suggestion for the adapter:** either ship tslib fully traced by default, or document that a bare
`^tslib$` alias must be paired with `traceDeps: ['tslib*']` when an externalized dependency imports
the tslib subpath. Nitro `3.0.260610-beta`, node-server preset.

### 13. `convertLexicalToHTMLAsync` default converters silently drop code blocks

**Setup:** rendering a `richText` (lexical) field to HTML on a public server route via
`convertLexicalToHTMLAsync` from `@payloadcms/richtext-lexical/html-async` (dynamic-imported inside
the handler to sidestep item 10's CJS-in-server-route crash — the adapter interaction is why this
lives in the route path at all).

**Actual:** the default converters render paragraph / heading / list / quote / link, but a `code`
node renders to nothing. It fails silently: no error, no warning, the block just vanishes from the
output. A blog post with a fenced code sample loses it with a green build and no signal.

**Root cause / interaction:** `defaultHTMLConvertersAsync` has no `code` entry (confirmed in
`dist/features/converters/lexicalToHtml/async/defaultConverters.js`). Two compounding sharp edges:
(a) the node types the CONVERTER must handle are not bounded by the editor's enabled `features` —
Payload's REST create still stores heading/list/quote/code nodes you send even when `defaultLexical`
only enables Paragraph/Bold/Italic/Underline/Link; (b) a lexical code block stores its lines as text
nodes separated by `linebreak` nodes (no `.text`), so a naive converter that reads only `child.text`
collapses a multi-line snippet to one line.

**Fix:** pass the function form and add the missing converter:
`converters: ({ defaultConverters }) => ({ ...defaultConverters, code: ({ node }) => ... })`, mapping
`linebreak` children to `\n` and escaping `&`/`<`/`>` yourself (the converter does not).

**Suggestion for Payload:** ship a default `code` converter (even a plain escaped `<pre><code>`), or
document that `html-async`'s defaults intentionally omit feature-specific nodes so integrators know a
`code`/upload/etc. node needs a custom converter. Silent drop is the worst failure mode here.

### 14. `@payloadcms/storage-s3` leaves `thumbnailURL` on the unrewritten `/api/[collection]/file` route

**Setup:** `@payloadcms/storage-s3@4.0.0-internal.7b031c8` registered on the internal build's new
top-level `storage:` config field (NOT `plugins:` — the internal build moved storage adapters off the
plugin array; `plugins` rejects the returned `StorageAdapter` type at compile time, and there is a
`migrate-storage-adapters-to-config` codemod referenced in the config types). Adapter configured with
`disablePayloadAccessControl: true` + a `generateFileURL` returning the bucket's public base, on a
`media` collection that has `imageSizes` and `adminThumbnail`. Backend: Cloudflare R2 over the
S3-compatible endpoint (`region: 'auto'`, `forcePathStyle: true`).

**Actual:** on read the adapter rewrites `doc.url` and every `doc.sizes[].url` to the public bucket
URL, but `doc.thumbnailURL` is left as `/api/media/file/<name>-300x225.png`. On a normal Next deploy
Payload serves that route so it still resolves; in the TanStack Start adapter that route 404s (same
root cause as the media/domains afterRead rewrite hooks this repo already carries), so the admin-list
thumbnail is broken in prod even though the file itself uploaded to the bucket fine (create returns
201, `url` + `sizes[].url` are correct bucket URLs).

**Root cause / interaction:** the adapter's URL rewriting covers `url` and `sizes[].url` but not the
derived `thumbnailURL`. It is latent on any platform where `/api/[collection]/file` works, and only
observable where that route is broken — which is exactly this Vite/Nitro/TanStack setup.

**Fix (workaround):** the collection's existing dev-only afterRead hook (which rewrote the api-file
route to a static `/media/` path) was made storage-aware: when the adapter is active it points
`thumbnailURL` at the already-rewritten `sizes.thumbnail.url` (falling back to `doc.url`).

> **Re-tested 2026-09-13 on `4.0.0-canary.27`: still reproducing, workaround retained.** Neither
> `@payloadcms/plugin-cloud-storage` nor `@payloadcms/storage-s3` mentions `thumbnailURL`
> anywhere in its `dist/` at that version. See "Workaround-removal sweep on `4.0.0-canary.27`" above for the
> method.

**Suggestion for Payload:** have the storage adapter rewrite `thumbnailURL` alongside `url` /
`sizes[].url` under `disablePayloadAccessControl`, so a cloud-stored upload never points its thumbnail
back at Payload's own file route.

### 15. `@payloadcms/storage-s3`'s AWS SDK dependencies are unresolvable from a bundled production build under pnpm

**Setup:** `@payloadcms/storage-s3@4.0.0-internal.7b031c8` on the TanStack Start adapter, installed
with pnpm 10 (`pnpm install --ignore-workspace`, default strict/isolated `node_modules` layout —
no hoisting, no `shamefully-hoist`). Registered on the internal build's top-level `storage:` field
as in item 14. Vite 8 / Rolldown 1.1.5 / Nitro `3.0.260610-beta`, `node-server` preset.

**Actual:** `pnpm dev` works perfectly — uploads succeed, objects land in the bucket. `pnpm build`
fails:

```
Rolldown failed to resolve import "@aws-sdk/client-s3" from
  "node_modules/.nitro/vite/services/ssr/assets/payload.config-<hash>.js"
```

**Root cause / interaction:** `storage-s3` declares `@aws-sdk/client-s3`, `@aws-sdk/lib-storage`,
and `@aws-sdk/s3-request-presigner` as its own `dependencies`, so pnpm places them under
`.pnpm/...`, reachable from inside `storage-s3` but **not** present at the consuming project's
`node_modules/@aws-sdk/`. Node's runtime resolution walks from the importing package and finds
them, which is why dev is green. The production build first hoists `payload.config` into a
generated chunk under the project root, and the bundler then resolves that chunk's imports
**from the root**, where the packages are invisible.

So the failure is specific to (a) a bundled build, (b) a strict/isolated `node_modules`, and
(c) a config-hoisting adapter. Any one of those absent and it passes — npm/yarn's flat layout
hides it entirely, which is likely why it has not surfaced upstream.

**The dangerous part is the timing, not the error.** It cannot be caught by dev testing, by
typecheck, or by unit tests. It only appears at `pnpm build`, so a storage change can be written,
reviewed, and verified end-to-end against a live bucket while the production build is broken the
whole time. That is exactly what happened here: the R2 work was verified in dev and approved,
and the breakage was found later, from a red CI run, by which point the last green local build
predated the change by two hours.

**Fix (workaround):** declare the three `@aws-sdk/*` packages as direct `dependencies` of the
consuming app at the versions the lockfile already resolved, so they exist at the project root
for both build and runtime. No version pinning conflict, no duplicate install (pnpm reuses the
same store entries — `added 0`).

> **Superseded on 2026-09-13.** No workaround is needed on `4.0.0-canary.27`: the build resolves
> the three packages with no declaration at the project root, and bundles them into the generated
> chunk. This app now declares none of them. See "Workaround-removal sweep on `4.0.0-canary.27`"
> above for the measurement. The packaging half is unchanged: `storage-s3` still declares all
> three as its own `dependencies`.

**Suggestion for Payload — the class, not this package.** The AWS SDK is incidental. The
underlying issue is that the adapter emits `payload.config` as a generated chunk under
`node_modules/.nitro/…`, so that chunk's imports resolve from the PROJECT ROOT rather than from
the scope of the package that actually declared them. Under a strict/isolated `node_modules`,
every transitive dependency of every storage adapter or plugin registered in the config is
therefore a candidate for the same failure — `storage-s3` is just the first one this project
happened to register. Two other symptoms of the same family are already worked around in this
repo: `traceDeps: ['tslib*']` (item 12) and a `vite.config.ts` alias stubbing
`@payloadcms/storage-vercel-blob/client` out of the client bundle.

So the durable fix is on the adapter side: make the generated config chunk resolve against the
original `payload.config.ts` location (or mark config-registered adapter dependencies external
and trace them), so integrators are not required to re-declare other packages' dependencies as
their own.

Narrower alternatives, in case that is not feasible: move the AWS SDK packages to
`peerDependencies`, so the requirement surfaces at install time as a missing-peer warning rather
than as a build failure three steps later — at the cost of install burden on every consumer; or
document that bundled-build integrators on pnpm must declare them directly. Either beats the
status quo, where the error names a package the integrator never installed, from a generated
chunk path they did not write, at a build step that dev testing cannot reach.

### 16. A job whose process dies mid-run deadlocks the queue permanently

The queue ships no stale-job recovery of any kind, and `processing` has no owner and no
heartbeat. Any host that can lose a process mid-job — every container platform — inherits a
silent, permanent deadlock.

The mechanism, in the installed build:

- `runJobs` claims a job by setting `processing: true`
  (`dist/queues/operations/runJobs/index.js`) and only ever selects candidates matching
  `processing: {equals: false}`.
- Nothing resets `processing` for a process that never comes back. There is no lease, no
  expiry, no owner id, and the built server installs no `SIGTERM` handler that would mark the
  job abandoned.
- So after a kill mid-run the doc sits at `processing: true, completedAt: null` forever. The
  runner will never select it again, and it is not visibly failed either — `hasError` is false,
  so it reads as "in progress" indefinitely.

What makes this worse than one lost job: any application-level "is one already pending?" check
will naturally count `completedAt: {exists:false}`, which the stuck doc still satisfies. So the
app declines to enqueue a replacement while the runner declines to select the original. The
queue is wedged, and re-hitting `/run` does not recover it.

**`updatedAt` cannot serve as the liveness signal as-is.** The obvious fix — reclaim jobs whose
`updatedAt` is old — does not work, because `updatedAt` is frozen for the whole run:
`getRunTaskFunction` writes its log entry with `updatedAt: null`, which `updateJob` reads as a
sentinel meaning "skip the main row update" (a deliberate Postgres round-trip optimisation). A
job's age is therefore time-since-START, not time-since-alive, so a long-but-healthy job is
indistinguishable from a dead one, and any fixed threshold eventually reclaims live work. That
failure is worse than the original bug, because two runners then execute the same job
concurrently.

Worked around here by heartbeating the row from inside our own task (rate-limited to once a
minute, threaded through every sequential phase of the handler) and reclaiming only jobs that
have missed five consecutive beats. It works, but every integrator has to invent it
independently, and getting it subtly wrong produces duplicate concurrent execution rather than
an obvious error.

**Suggestion.** A lease is the standard shape: stamp a `lockedUntil` when claiming, give task
handlers a documented heartbeat helper that extends it, and have `runJobs` treat an expired
lease as selectable. Failing that, at minimum (a) touch `updatedAt` on a real interval during a
run so it means "alive" rather than "started", and (b) document that `processing` is never
reset, so integrators know recovery is their job. Nothing in the docs today suggests a redeploy
can stop a queue permanently.

### 17. The import map goes stale silently, and nothing can catch it

A config-registered plugin that injects an admin component does not update `src/importMap.js`,
and nothing anywhere fails when the map is out of date — not the build, not boot, not
`typecheck`, not the test suite. The only signal is a runtime console line, repeated on every
admin render:

```
getFromImportMap: PayloadComponent not found in importMap {
  key: '@payloadcms/storage-s3/client#S3ClientUploadHandler',
  ...
} You may need to run the `payload generate:importmap` command to generate the importMap
```

Ours was stale for weeks. The storage adapter was registered long after the map was last
generated, and CI was green the whole time. It surfaced only because we read a container's logs
line by line during a deployment dry run — on a screen nobody watches, it would have shipped.
`generate:importmap` fixed it in one command and the diff was exactly the two missing lines,
which is what makes the silence the whole problem: a trivially detectable drift that nothing
detects.

Two gaps:

- **No drift check.** There is no `generate:importmap --check` (or equivalent) that exits
  non-zero when the committed map does not match what the config would generate, so there is no
  way to gate it in CI the way you would a generated-types check.
- **It is a warning, not an error**, even though the component genuinely is not there. In our
  case the adapter was `enabled: false` in that environment, so it was inert and nothing broke.
  We have not yet exercised the enabled path with a stale map, so we cannot say whether it
  degrades or fails outright — but the map is equally stale either way, and production is where
  the adapter IS enabled.

**Suggestion.** Ship the `--check` flag so this is a one-line CI gate; it costs nothing and
turns an invisible runtime warning into a build failure at the moment the config changes.
Failing that, escalate the message from a per-render console warning to a single loud
config-build error naming the exact command to run.

### 18. `deleteJobOnComplete` is global-only, so a job's OUTCOME is unobservable after it finishes

`@payloadcms/payload@4.0.0-internal.7b031c8`.

A job's result is written to the row and the row is then deleted, so there is no supported way
to learn how a job ended once it has ended. The flag that controls this is queue-wide, not
per-task, so an app that needs one task's outcome must retain every task's rows.

**Mechanism, in the installed build:**

- `deleteJobOnComplete` defaults to `true` (`dist/config/defaults.js:54`).
- It is read off the queue config, not the task: `if (jobsConfig.deleteJobOnComplete && …)` at
  `dist/queues/operations/runJobs/index.js:393`, which then `deleteMany`s every successfully
  completed job in the batch.
- It appears only on the jobs-config type (`dist/queues/config/types/index.d.ts:131`). Neither
  `TaskConfig` (`taskTypes.d.ts`) nor `WorkflowConfig` (`workflowTypes.d.ts`) carries it — zero
  occurrences in either.

**Repro (2 minutes):** register any task, queue it, run it, then query the jobs collection. The
row is gone. There is no `status`, `completedAt`, or error to read, because the document that
held them no longer exists.

**Expected vs actual.** Expected: some supported way to answer "how did job X end?" — either
per-task retention, or a terminal record the queue keeps. Actual: the only observable states are
`pending` and `processing`. Success is indistinguishable from "never existed", and both look
identical to a caller polling for a result.

**Why the obvious workarounds are bad.** Setting `deleteJobOnComplete: false` is queue-wide, so
retaining one user-triggered task's outcome also retains every scheduled task's row forever — in
this app a 15-minute cron, so ~96 rows a day, unbounded, needing a sweep the framework does not
provide. Inferring success from the row's ABSENCE is worse: a row is equally absent if it was
never enqueued, if it was deleted by a sweep, or if the enqueue silently failed, and it cannot
distinguish the several terminal states an app usually needs (we needed four: succeeded,
succeeded-but-did-nothing, failed, still-running).

**Worked around here** by having the task write its own outcome to a small application
collection as its last act, and reading that instead of the job row. That works, but it means
the queue's own result bookkeeping is unusable by design, and every integrator who needs a job
result reinvents a parallel one.

**Suggestion.** Allow `deleteJobOnComplete` on `TaskConfig`/`WorkflowConfig`, overriding the
queue default — the natural shape, since retention is a property of what the job is FOR, not of
the queue. A `retainFor`/TTL variant would be better still, since the common need is "keep the
outcome long enough for a client to poll it, then reclaim the space", which is what the
per-task flag would end up being used to hand-roll anyway. Related to #16: both come from the
job row being treated as scratch space rather than as a record.

### 19. The mongoose adapter PLURALIZES the collection slug, and nothing surfaces it

**Setup:** `@payloadcms/db-mongodb@4.0.0-internal.7b031c8`, a collection declared
`{ slug: 'dots-seen' }`. Any tooling that talks to Mongo directly — gate cleanup scripts, a residue
sweep, an ad-hoc `mongosh` check — has to name the collection.

**Actual:** the underlying collection is **`dots-seens`**. The slug is pluralized by the adapter, so
`db.collection('dots-seen')` is a different, non-existent collection. Mongo does not error on reading
or deleting from a collection that does not exist; it returns zero. Verified against the live dev
database: `db.getCollectionNames()` contains `dots-seens`, never `dots-seen`.

**Root cause / interaction:** the pluralization is invisible from the config. Nothing in the collection
definition, the generated types, or the Local API mentions it — those all use the slug. It only
appears at the raw driver layer, which is exactly where the developer has the least feedback.

**Why it is worth reporting rather than just knowing:** the failure is silent in both directions. A
cleanup keyed on the slug deletes nothing and reports success; a count keyed on the slug returns 0 and
reads as "already clean". On 2026-08-03 this hid a fixture leak in two test gates for a full session,
with new comments in those gates claiming the leak was fixed while it continued. It was found by an
independent reviewer listing collections, not by any test.

**Fix (workaround):** resolve names from `db.getCollectionNames()` and make an unknown name throw
rather than skip. Never pair a hardcoded slug with an `if (collectionExists)` guard: that converts a
typo into a no-op.

**Suggestion for Payload:** expose the resolved collection name on the adapter (something like
`payload.db.collections[slug].collectionName`), and say the pluralization explicitly in the
mongodb adapter docs. Alternatively make it opt-in. Anyone writing operational tooling against a
Payload Mongo database will hit this, and the current failure mode gives them nothing to go on.

### 20. Replacing an upload's file silently orphans every URL already handed out

**Setup:** an `upload` collection with a local `staticDir` (no `imageSizes`). A doc exists whose file
is `example.com.ico`. `payload.update({ collection, id, file: { ... }, overrideAccess: true })` is
called with new bytes and the SAME filename — the normal "the remote favicon changed, store the new
one" path.

**Actual:** Payload writes the new bytes to **`example.com-1.ico`**, deletes `example.com.ico`, and
updates the doc to point at the new filename. The doc and disk stay consistent, so a fresh read is
fine. Every URL already handed to a client — in our case a favicon URL rendered into a sidebar — now
points at a file that no longer exists and 404s until that client re-reads.

**Root cause / interaction:** the de-duplicating rename appears intended for CREATE, where two docs
must not collide on a filename. On UPDATE the old file belongs to the same doc and is about to be
removed, so the collision it is avoiding is with itself.

**Fix (workaround):** treat the URL as volatile — re-read the owning doc rather than caching its
`url`, and keep any HTTP cache lifetime short. There is no way to ask for the filename to be reused.

> **Re-tested 2026-09-13 on `4.0.0-canary.27`: still reproducing, workaround retained.**
> `docWithFilenameExists` still queries `filename equals <name>` without excluding the document
> being updated, so the update path still collides with itself. The "no way to ask for the filename to be
> reused" clause is now wrong: passing `overwriteExistingFiles: true` to the Local API's `update` is
> exactly that ask, at the cost of overwriting in place. It is a per-operation argument and NOT a
> collection `upload` config key. See "Workaround-removal sweep on `4.0.0-canary.27`" above.

**2026-12-26: the overwrite workaround no longer keeps local URLs stable on
`payload@4.0.0-beta.15` with `@payloadcms/db-mongodb@4.0.0-beta.15` and Node 24.22.3.**
In an isolated test lane with Mongo, Mailpit and the dev server running, run
`pnpm gate gate-favicons`. This gate clears the lane's favicon state and needs network
access. It stores the Ars Technica icon, points the same domain document at a different
ICO, ages `fetchedAt` and refreshes the feed. `revalidateDomain` passes
`overwriteExistingFiles: true` with the new bytes and the same filename.

Expected: the bytes change at `/app-favicons?f=arstechnica.com.ico`. Actual on two runs:
the bytes changed, but the returned URL ended in `arstechnica.com-1.ico`. Assertion (e)
still checks both properties. In this beta, `dist/uploads/generateFileData/output/buildUploadOutput.js`
calls `getSafeFileName` whenever local storage is enabled, even with overwrite requested.
`dist/uploads/getSafeFilename.js` excludes the document ID from the database check, but
the existing local file independently triggers the suffix. Re-read the current document's
URL after replacement; no stable-filename workaround verified for this beta.

**2026-12-28: confirmed by calling that function directly, with one correction.** The paragraph
above says `getSafeFilename.js` excludes the document ID from the database check. It does that only
when its caller passes an ID, and `buildUploadOutput` passes one only for managed cloud storage. So a
local document still collides with itself, and the database check alone is enough to rename the file.
From the repo root, as an `.mjs` file:

```js
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const path = 'node_modules/payload/dist/uploads/generateFileData/output/buildUploadOutput.js'
const { buildUploadOutput } = await import(pathToFileURL(join(process.cwd(), path)).href)

// Document d1 owns a.ico. A query that excluded d1 would find nothing.
const findOne = async ({ where }) => {
  const query = JSON.stringify(where)
  return query.includes('"a.ico"') && !query.includes('not_equals') ? { id: 'd1' } : null
}
for (const disableLocalStorage of [false, true]) {
  const upload = { disableLocalStorage, staticDir: mkdtempSync(join(tmpdir(), 'a-ico-')) }
  const collections = { domains: { config: { fields: [], upload } } }
  const { fileData } = await buildUploadOutput({
    collection: { slug: 'domains', upload },
    currentFileData: { filename: 'a.ico' },
    documentID: 'd1',
    file: { data: Buffer.from('new'), mimetype: 'image/x-icon', name: 'a.ico', size: 3 },
    focalPoint: {},
    req: { payload: { collections, config: { upload: {} }, db: { findOne } } },
    shouldOverwriteExistingFiles: true,
    storage: {},
  })
  console.log({ disableLocalStorage, filename: fileData.filename })
}
```

It prints `a-1.ico` when `disableLocalStorage` is false and `a.ico` when it is true. The folder is
empty in both runs, so no file on disk causes the suffix. The gate is right to fail. With cloud
storage the URL looks set to change too: `buildUploadOutput` gives each new version its own
`_objectKey` folder, and `plugin-cloud-storage/dist/hooks/afterRead.js` puts that folder in the URL
when files are served directly (`generateFileURL`, as here, or `disablePayloadAccessControl`). That
half is read from the source, not run. No page draws a favicon today (nick-vogel/riverbed#8), so no
reader sees a broken image.

**Suggestion for Payload:** on update, reuse the existing filename when the incoming file has the same
name as the doc's current one, so a replacement is stable from a consumer's point of view. Failing
that, document the rename, because "the URL changes when you replace the bytes" is not something a
caller would predict from the API shape.

### 21. `@payloadcms/ui`'s font tokens name families it does not ship, and the heading token has no generic fallback

`@payloadcms/ui/dist/css/typography.css` opens with

```css
@layer payload-default {
  :root {
    --font-family-sans: 'Inter';
    --font-family-mono: 'Roboto Mono';
  }
}
```

Every `--text-heading-*-font-family` token derives from `--font-family-sans`, and the package
ships no font files for either family. So the admin panel asks for two fonts the package does not
provide, and the consumer is expected to supply them without anything saying so.

The demo satisfies this with a Google Fonts `<link>` in `src/app/__root.tsx`. Nothing marks that
link as load-bearing, so it reads as scaffolding. We removed it as unused, which is the failure
this item is about.

**Expected:** removing an apparently-unrelated `<link>` from the app shell either keeps the admin
panel legible, or fails loudly.

**Actual:** the panel renders with SANS body text and SERIF headings, which looks like a broken
stylesheet rather than a missing font. The split is the interesting part, and it comes from the
tokens themselves. `app.scss` gives `--font-body` a generic tail:

```css
--font-body: var(--font-family-sans), sans-serif;
```

so body text lands on the browser's default sans. The heading tokens inline the raw token with no
tail, so they resolve to a bare `Inter`, and an unmatched bare family falls to the browser's
DEFAULT font, which is a serif. One missing file therefore produces two different fallbacks in the
same panel.

**Repro (versions in the environment block above):**

1. `pnpm create` the demo, boot it, open `/admin`, note headings are sans.
2. Delete the Google Fonts `<link>` from `src/app/__root.tsx`.
3. Reload `/admin`. Headings and card labels are now serif; body text is still sans.
4. `document.fonts` is empty, and `getComputedStyle(h1).fontFamily` is `Inter` with no fallback.

**Workaround:** point the two tokens at a self-hosted family from a stylesheet that reaches
`/admin`, each WITH a generic fallback, and declare the `@font-face` rules there too. It must be
unlayered: Payload declares its tokens inside `@layer payload-default`, and an unlayered
declaration outranks any layered one regardless of source order. See `src/payload-overrides.css`.

**Suggestions for Payload:**

1. Give every font token a generic fallback, so a missing file degrades to the right generic
   instead of to a serif. `--font-family-sans: 'Inter', sans-serif` costs nothing and removes the
   confusing half-broken state entirely.
2. Say in the docs that `@payloadcms/ui` expects the consumer to serve Inter and Roboto Mono. The
   requirement is currently only discoverable by reading the package's CSS.

**Note on catching this:** it is invisible to a unit test. Three rounds of static assertions over
our own stylesheet each passed while the panel was broken, because judging whether a declaration
wins means reimplementing the cascade. `scripts/gate-admin-fonts.mjs` measures the rendered result
in a browser instead.

### 22. A versions sidecar collection materializes and grows without a cap for a collection that declares no `versions` key

**Repro (`4.0.0-canary.27`, `@payloadcms/db-mongodb`):**

1. Define any collection with no `versions` key in its config (e.g. `RefreshOutcomes`,
   `PollOutcomes` in this repo).
2. Write to it repeatedly via `payload.update`.
3. `mongosh` the database: `db['_<slug>_versions'].countDocuments()`.

**Expected:** no sidecar collection at all, since the collection opts out of versioning by
omitting the key.

**Actual:** the sidecar collection exists and gains a row on every `payload.update`, with no cap.
Measured on this repo's dev database: `refresh-outcomes` holds 2 live parent rows against 65 rows
in `_refresh-outcomes_versions`, and every other collection we checked (`_feeds_versions`,
`_items_versions`, `_dots-seen_versions`) shows the same pattern. `node_modules/payload/dist/
collections/config/sanitize.js` sets `maxPerDoc = 100` and trims older versions down to it, but
only inside the branch gated on `if (sanitized.versions)` — a falsy `versions` key skips both the
row-writing decision AND the cap, yet the row still gets written elsewhere in the write path. So
the collection is versioned in effect (the sidecar fills up) without being versioned in the config
(no cap ever applies, and no `/api/<slug>/versions` endpoint is registered, so nothing can be read
or pruned through the API either).

**Impact:** low correctness/security risk (the sidecar carries a superset of the same data, no new
exposure), but unbounded growth on a collection written at a fixed cadence is a real storage
concern over time — a singleton row like `PollOutcomes`, written every ~15 minutes, accrues
roughly 2 sidecar rows per write with no ceiling and no API-level way to trim it.

**Workaround:** none found via the public API (no `versions` endpoint exists to prune from). A
direct Mongo `deleteMany` against the sidecar collection, scoped to a retention window, is the
only lever we found.

**Suggestion for Payload:** either skip creating/writing the sidecar entirely when `versions` is
omitted or `false`, or apply the same `maxPerDoc` cap unconditionally regardless of the `versions`
key's truthiness, so "no `versions` key" reliably means "no versioning overhead" rather than
"versioning overhead with no cap and no accessor".

### 23. `@payloadcms/drizzle` imports `pg` but declares only `@types/pg`, so the app has to provide it

**Found 2026-09-11 on `4.0.0-canary.27`**, while removing dependencies no application code
imports (RVBD #112 part 5). Reproduces on a real production build only: `tsc --noEmit`, the unit
suite and `pnpm dev` all stay green with the dependency removed.

**Versions:** `payload@4.0.0-canary.27` and all twelve sibling `@payloadcms/*` packages at the same
version, `@payloadcms/db-vercel-postgres@4.0.0-canary.27`, `@payloadcms/drizzle@4.0.0-canary.27`,
`rolldown@1.1.5`, `vite@8.1.5`, Node v26.3.0, pnpm 10.13.1, macOS 26.4.1 (Apple Silicon).

**Repro:**

1. Start from an app whose `payload.config.ts` imports `vercelPostgresAdapter` at the top level.
   Riverbed does, because it keeps the Postgres arm as a documented fallback; the import is static,
   so the adapter is bundled on every build whichever database the environment names.
2. Delete `"pg"` from the app's `package.json`. Nothing under `src/` or `scripts/` imports it.
3. `pnpm --ignore-workspace install`
4. `pnpm build`

**Expected:** a green build. The app imports `pg` nowhere, and `@payloadcms/db-vercel-postgres`
declares `pg` in its own `dependencies`, so a naive reading says the adapter brings its own.

**Actual:** the build fails in Rolldown.

```
Error: [vite]: Rolldown failed to resolve import "pg" from
  "node_modules/.pnpm/@payloadcms+drizzle@4.0.0-canary.27_.../node_modules/@payloadcms/drizzle/dist/postgres/createDatabase.js".
```

**Cause.** `@payloadcms/drizzle/dist/postgres/createDatabase.js` imports `pg` at runtime, but
`@payloadcms/drizzle`'s own `package.json` declares only `@types/pg`, the TYPES package, and does
not declare `pg` itself in `dependencies` or in `peerDependencies`. Under pnpm's strict layout a
package can only resolve what it declares, so the import resolves solely because the APPLICATION
happens to hoist `pg` at its own root. That makes `pg` an undeclared peer of
`@payloadcms/drizzle`, and the requirement is invisible until a bundler walks the file.

**The shape is the same as item 15's `@aws-sdk/*` case** (`@payloadcms/storage-s3` declaring
packages the consumer must hoist), which suggests one packaging review across the `@payloadcms/*`
family rather than three separate fixes.

**Fix upstream:** declare `pg` in `@payloadcms/drizzle`'s `peerDependencies` beside `@types/pg`,
marked optional if the Postgres path is meant to be tree-shakeable, so pnpm resolves it for the
package that actually imports it.

**Workaround:** keep `pg` declared in the application's `package.json` even though no application
file imports it. Recorded in this repo's `package.json` under `dependencyNotes` so it does not get
removed again by the next dead-dependency pass.

### 24. The production build externalizes `zod`, and pnpm does not hoist Payload's copy

**Versions:** `payload@4.0.0-beta.15` (declares `zod` `^4.6.0`), `better-auth@1.6.23` (declares
`zod` `^4.3.6`), `nitro@3.0.260610-beta`, `vite@8.1.5`, `rolldown@1.1.5`, Node v24.24.0, pnpm 10.33.4.

**Repro:**

1. Start from this app on `4.0.0-beta.15` with no direct `zod` dependency.
2. `pnpm --ignore-workspace install`
3. `pnpm build`

**Expected:** a green build. `payload` lists `zod` in its own `dependencies`, and pnpm installs
`zod@4.6.7` next to that package.

**Actual:** Rolldown fails while building the Nitro SSR service:

```
Error: [vite]: Rolldown failed to resolve import "zod" from
  "node_modules/.nitro/vite/services/ssr/assets/auth-w2cFdjSF.js".
```

That generated file contains `import * as z from "zod"`. Resolution starts there and walks up to
the project root. pnpm does not hoist a transitive dependency, so `node_modules/zod` does not
exist and the import does not resolve.

**Workaround:** declare `zod` `^4.6.0` in the application's `package.json`, recorded under
`dependencyNotes`. That is the same hoist the `pg` workaround uses (item 23), for a package
Payload does declare.

### 25. `folders: true` turns the collection INTO the folder tree, takes it out of the nav and renames it "Folders"

**Found 2026-12-26 on `4.0.0-beta.15`** (nick-vogel/riverbed#6), after Media disappeared from the
`/admin` nav in the beta.15 upgrade. The nav half is deliberate. The documentation is what is wrong.

**Versions:** `payload@4.0.0-beta.15` and `@payloadcms/ui@4.0.0-beta.15`, `vite@8.1.5`, Node v26.3.0,
pnpm 10.13.1, MongoDB 7, macOS (Apple Silicon).

**Repro:**

1. Take an upload collection with the slug `media`, `folders: true`, no `labels` and no `admin.group`.
   `src/collections/Media.ts` is one.
2. Start the dev server, sign in as an admin, upload one file and open `/admin`.

**Expected,** from Payload's own `docs/folders/overview.mdx` at the `v4.0.0-beta.15` tag: the
collection keeps its nav entry and gains a hidden relationship field that puts each document in a
folder.

**Actual:** no nav link points at `/admin/collections/media`. The sidebar has two tabs, "Collections"
and "Folders". The "Folders" tab opens a tree that lists the uploaded file as if it were a folder, so
Media is reachable there. `/admin/collections/media` still opens by URL, under the heading "Folders".

**Controls,** each on the same database with one edit to the collection, reverted afterwards:

| Media config | Nav link to Media | "Folders" sidebar tab |
|---|---|---|
| `folders: true` | none | yes |
| no `folders` | "Media" | none |
| `folders: true` and `admin: { group: 'Riverbed' }` | "Folders", in that group | yes |

Collections with no `folders` flag, such as Posts and Feeds, do show in the nav.

**Cause, by file:**

- `payload/dist/collections/config/sanitize.js` converts `folders` to a `hierarchy` on the collection
  itself, defaults its labels to "Folder" and "Folders", and sets `admin.group` to `false` when the
  sidebar tab is on and no group was named. The comment there reads "folders accessed via tab".
- `payload/dist/hierarchy/resolveHierarchyCollections.js` adds the sidebar tab `hierarchy-<slug>`.
- `@payloadcms/ui/dist/utilities/isNavEntityVisible.js` leaves out any entity whose `admin.group` is
  `false`.

So in v4 the flag means "this collection is a folder tree", where the published page still describes
the older meaning, "documents in this collection can be put in folders". The generated types show it:
`Media` carries `_h_media`, a parent field that points at another Media document.

**Fix upstream:** correct `docs/folders/overview.mdx`, and name the changed meaning of
`folders: true` in the v4 migration guide, which does not mention it at beta.15. A docs pull request
is open upstream (payloadcms/payload#19296).

**In this app:** nothing changed. Media is under the "Folders" sidebar tab, not to be confused with
the reader's own Folders collection, which stays in the nav under "Riverbed".

### 26. The TanStack Start template's admin CSS imports load on every page of the app

**Versions:** `@payloadcms/ui@4.0.0-beta.15`, `@payloadcms/tanstack-start@4.0.0-beta.15`,
`@tanstack/react-start@1.169.2`, Vite 8.
**Found:** 2026-12-30, riverbed#98.

**Expected:** a page outside `/admin` does not load the admin stylesheet. The adapter already
lazy-loads the admin JavaScript for that reason.

**Actual:** the scaffold imports the admin sheets as side effects in `src/app/_payload.tsx`
(`import '@payloadcms/ui/css/app.css'`). TanStack Start keeps the route files in the client's entry
chunk, so the build puts the CSS there too and its start manifest lists it under `__root__`. Every
page then blocks its first paint on it: 415 KB raw, 58 KB gzipped on our build.

**Repro:** build an app from the template with one page outside `/admin`, start it, and read the
stylesheet links of that page. Or read `routes.__root__.css` in
`.output/server/_tanstack-start-manifest_v-*.mjs`.

**Workaround:** import each sheet with `?url` and return it from the `/_payload` route's `head()`.

**A second, smaller gap:** `app.css` holds about 60 lines of global element rules and also imports the
whole component bundle, and `preflight.css` is not in the package's `exports`. An app that wants
Payload's base styles without its components has to copy the first and reach into `dist` for the
second. An exported base sheet would remove both.

### 27. Selecting an upload's `url` without its `filename` answers `url: null`, with no warning

Seen on `payload@4.0.0-beta.15`, MongoDB 7, over REST, on 2026-12-31.

**Repro**, on an upload collection `domains` with one stored file, and a `feeds` document whose
`domain` points at it:

1. `GET /api/domains/<id>?select[url]=true` answers `{ "url": null, "id": "..." }`.
2. `GET /api/feeds?depth=1&select[domain]=true&populate[domains][url]=true` answers the same null
   inside `domain`.
3. Add `&populate[domains][filename]=true` and `url` is the file's address.

**Expected:** a selected field has its value, or the select brings what the field needs.

**Cause, from the source:** `payload/dist/uploads/getBaseFields.js` computes `url` in an `afterRead`
hook from `data?.filename`, and `generateFilePathOrURL` returns null with no filename.
`payload/dist/utilities/appendUploadSelectFields.js` adds `filename` to a select, but nothing in
`payload/dist` calls it on the read path.

**Workaround:** ask for `filename` beside `url`. The generated types do not catch it, and neither
does a unit test with a stubbed server. `scripts/gate-favicons.mjs` does.

## Not yet tested (flagging so silence isn't read as "works")

- Containerized production deploy on a real host. The image half is now verified: a multi-stage
  build on `node:22-bookworm-slim` (glibc, not Alpine) that builds in-image and ships full
  `node_modules` alongside `.output`, run with `CMD node .output/server/index.mjs`, serves the
  frontend, the admin UI and a custom `config.endpoints` health route, with `sharp`/libvips
  loading and executing correctly inside the container. What remains untested is a real host
  and a real registry, not the image itself
- `generate:importmap` round-trip after adding a collection (the `generate:types` half is
  now verified, item 11; the importmap half has not been exercised on a fresh collection —
  and see item 17 for what happens when it is not run at all)
- Jobs `autorun`/cron scheduling in-process (we only exercised queue → run and the REST runner)
- Migrations workflow on Mongo (dev push only)

## A dev-server config reload can be announced and never happen, permanently

**Versions:** `payload@4.0.0-canary.27`, `@payloadcms/tanstack-start`, Vite 8.1.5, Node 24, mongooseAdapter.
**Found:** 2026-08-21, on the RVBD-2 branch, while removing an option from a `select` field.

**Expected:** when the dev server logs `payload config changed, reloading Payload`, the config reloads.

**Actual:** the notice is logged unconditionally, before the broadcaster knows whether any subscriber
is listening. If the event lands while the module graph holding the listener has been discarded, the
reload never runs and the server keeps validating against the OLD config indefinitely. There is no
later reconciliation: nothing ever compares the cached config to the current one, so a missed event
is permanent for the life of the process.

**Repro:**

1. Warm the dev server.
2. Edit any file in the Payload config's import graph so Vite emits `(ssr) page reload`.
3. Issue no request for about a minute.
4. Edit a collection file, for example remove an option from a `select`.
5. The server logs `payload config changed, reloading Payload`, but `reload()` never runs.

**The tell:** `reload()` calls `generateImportMap(..., { log: true })`, so an executed reload always
prints `INFO: Generating import map`. In our 63-minute window that line appeared exactly once, and
not after the 18:22:18 `payload config changed` notice. The server served the stale option set for
over an hour across many requests.

**Mechanism, by file:**

- `@payloadcms/tanstack-start/dist/withPayload/devConfigReload.js` → `payloadDevConfigReload`
  broadcasts `PAYLOAD_CONFIG_CHANGED_EVENT` on `hotUpdate` and logs the notice unconditionally.
- `@payloadcms/tanstack-start/dist/utilities/devConfigReload.server.js` subscribes via
  `import.meta.hot.on(...)` at module evaluation, inside the app's SSR graph.
- `payload/dist/index.js` → `connectDevReload` / `getPayload`: the listener only sets
  `cached.reload = true`, and `getPayload` rebuilds on its next call. A missed event is never recovered.

**Why it matters more than an ordinary stale cache:** the failure is silent and it looks exactly like
an application bug. It cost us most of a session. A removed `select` option was still being accepted
with HTTP 200, which we read as "Payload does not validate untouched fields on the REST path", and
we retracted a correct finding on that basis.

**The control that exposed it, and the reusable lesson:** send a value that was NEVER valid. We sent
`{"layout":"zzz-never-an-option"}` and got HTTP 400, while `{"layout":"article"}` (valid until an
uncommitted edit) got HTTP 200 in the same conditions. A validator cannot be simultaneously lenient
and strict, so the only explanation was that the process held the old option set. A metadata-only
`touch` on the collection file then made both return 400.

**Workaround:** re-save any file in the config graph while the server is warm, and confirm the reload
actually executed by looking for `Generating import map` rather than trusting the notice.

**Related, same investigation:** `payload/dist/index.js` → `reload()` runs
`payload.bin(['generate:types'])` on every hot reload unless `typescript.autoGenerate === false`,
which this project does not set. So the dev server rewrites `src/payload-types.ts` on config reload.
Harmless while the server has `MONGODB_URL`, but it is the same command this repo's CLAUDE.md warns
corrupts every id when that variable is unset.
