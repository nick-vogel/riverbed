# Pre-PR review: riverbed#32 Remove unused packages and correct setup comments

**Branch:** `riverbed-32-unused-packages` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`, "Merge pull request #24 from nick-vogel/riverbed-22-derived-state-effects")
**Reviewed at:** HEAD `14556b7eb90c28fe83815f250b5ae60f1bd6cb6e` ("riverbed#32 Correct setup comments that no longer match the code") + 0 files with uncommitted changes, 0 untracked files, 10 files total, +33 / -831
**Reviewed against:** `nick-vogel/riverbed#32`, `CLAUDE.md`, `.claude/rules/no-test-database.md`, the global rules and reviewer rubric, and the seven commit messages. No plan or spec names this issue, and it has no prior review doc.
**Date:** 2026-12-28
**Reviewer:** 1 code-review agent + verify pass (`--fresh`)

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Clean install | `pnpm install --ignore-workspace --frozen-lockfile` in a scratch worktree at HEAD | Pass. `next`, `pino`, `dotenv` and `@payloadcms/next` are absent from the root `node_modules` |
| Lockfile | Package keys compared with the base, and a second install with `--no-frozen-lockfile` at HEAD | 61 package keys removed, 0 added. The second install changes nothing |
| Production build | `pnpm build` in the scratch worktree | Pass, exit 0 |
| Production boot | `node scripts/gate-production-boot.mjs`, plain and with `--s3`, in the scratch worktree | Pass both ways |
| Issue's third criterion | Booted `.output/server/index.mjs` on a scratch database, seeded the home page, requested the pages | `/` 200 with the seeded headline, `/login` 200, `/admin` 200 (lands on `/admin/login`), `/demo` 200 |
| Typecheck and lint | `pnpm typecheck`, `pnpm lint` | Pass |
| Unit suite | `pnpm exec vitest run` | Pass, 122 files, 1,738 tests |
| Static gates | `gate-video-palette.mjs`, `gate-emdash-oracle.mjs`, `gate-module-boundary.mjs` | Pass |
| References to removed things | `git grep` for each package, script, ignore pattern, prop and palette key | No live import or call. Leftover text is in finding 2 and in Minor |
| `.env.example` "read at RUN time" claim | The finder agent built with a unique marker in each named variable except `SMTP_PORT`, then searched `.output` | Only the two `VITE_OPENPANEL_*` values appear |
| New `tslib` note | Removed only the direct dependency in a scratch worktree, then built | The note is false: `pnpm build` exits 1. See finding 2 |
| Edited `vitest.config.ts` comment | Ran two unit test files with the `@/` alias removed | The comment is false for `useNewItemsProbe.test.ts`. See finding 2 |
| Video frames | Read both `Row` call sites at the base | Neither passed a removed prop, so each removed branch was off. Frames were not rendered |
| Node version | Local Node is 26.3.0, below the `engines` range (`^24.22.3 \|\| >=26.13.1`) | Every result above is from 26.3.0. Node 24 was not available here. CI covers it |
| Docker image build | Not run | A long image build. The install, build and entry point it uses were run directly |
| Browser and database gates | Not run | They need a running lane. The diff changes no application source |

**Overall:** The removals are clean, and a production build serves all three pages the issue names. The issue's second criterion, "the setup comments match the code", is not met yet: this branch wrote one note that a build disproves and edited one comment that a test run disproves. An older copy of the Dockerfile's stale claim also remains in the boot gate. All are text fixes.

## Approach decisions

- **tslib facts:** state the two failures separately everywhere. Removing the alias or `traceDeps` gives a green build and a server that fails on its first request. Removing the direct dependency alone fails the build.
- **Dead pnpm entries:** delete them, as commit `8a4a6af` ("riverbed#32 Remove the unused @payloadcms/next and next packages") did for the `@payloadcms/next` override.

## Confirmed Issues

### 1. Three pnpm settings name packages that are not in the tree (LOW)

- **Location:** `package.json:128`, `package.json:129`, `package.json:134`
- **Attribution:** Pre-existing, untouched. The lockfile has no package entry for any of the three at the base or at HEAD. The branch edits the same block and walks past them (`leave-the-code-better`).
- **Real-world trigger:** None at run time. A reader of `package.json` takes them for live pins. LOW.

**Evidence**
```json
"@payloadcms/sdk": "4.0.0-beta.15",
"@payloadcms/live-preview": "4.0.0-beta.15"
...
"unrs-resolver"
```

**Failure mode:** the two overrides and the build-script permission match nothing. This is the state the issue set out to remove for packages.

**Recommended fix**
```diff
-      "@payloadcms/plugin-cloud-storage": "4.0.0-beta.15",
-      "@payloadcms/sdk": "4.0.0-beta.15",
-      "@payloadcms/live-preview": "4.0.0-beta.15"
+      "@payloadcms/plugin-cloud-storage": "4.0.0-beta.15"
     },
     "onlyBuiltDependencies": [
       "sharp",
-      "esbuild",
-      "unrs-resolver"
+      "esbuild"
     ]
```
In `pnpm-lock.yaml`, delete lines 20 and 21, the matching two entries of the `overrides` block.

**Remediation brief**
- **Design intent:** `pnpm.overrides` holds every Payload package at one version, transitive ones included. `onlyBuiltDependencies` lists the packages allowed to run install scripts. An entry earns its place while its package is in the tree.
- **Full surface:** `package.json:127-129`, `package.json:132-134`, `pnpm-lock.yaml:20-21`.
- **Must preserve:** every other override. The `libc:` lines in `pnpm-lock.yaml`: when this review removed a dependency and let local pnpm 10.13.1 rewrite the file, it dropped 54 of them. Edit the two lockfile lines by hand, and check that `git diff pnpm-lock.yaml` shows only those two.
- **Do not touch:** the `sharp` and `esbuild` entries, and the `@payloadcms/translations` override (see Needs Further Investigation A).
- **Proof:** `grep -nE '@payloadcms/(sdk|live-preview)|unrs-resolver' package.json pnpm-lock.yaml` prints five lines now and none after. Then `pnpm install --ignore-workspace --frozen-lockfile` and `pnpm typecheck` pass.

### 2. Comment hygiene: LOW (aggregated)

The first two entries are text this branch wrote or edited, so they are what keeps the issue's second criterion open. One batch commit covers the list.

- `package.json:107` (introduced by `14556b7`): "Without it the build still passes and the built server fails on its first request." → "Without it the build fails with 'Could not load node_modules/tslib/tslib.es6.mjs'." Proof: `bash docs/reviews/riverbed-32/repro/tslib-direct-dependency.sh` prints `pnpm build exited 1` and `UNLOADABLE_DEPENDENCY`. It takes about 30 seconds and needs no database.
- `vitest.config.ts:11-14` (stale at the base, re-edited by `14556b7`): "The pure-unit test files never noticed, because every one of them imports by relative path; the render tests mount real components, and `ReaderShell.tsx` imports `@/components/ui/sidebar`, which failed to resolve." → "Any test that reaches a runtime `@/` import fails without it: the render tests through `ReaderShell.tsx`, and `useNewItemsProbe.test.ts` through `@/lib/asVoidHandler`." With the alias removed, `useNewItemsProbe.test.ts` fails with "Cannot find package '@/lib/asVoidHandler'".
- `scripts/gate-production-boot.mjs:143-147` (pre-existing, the same claim the branch corrected in the Dockerfile): "`vite.config.ts` carried the tslib workaround and the two package files carried the `@aws-sdk` one, [...] Both workarounds are gone now; the staleness check is not, because the next sweep on a later Payload version edits the same three files." → "`vite.config.ts` and `package.json` carry the tslib workaround, and the two package files carried the `@aws-sdk` one until it was removed, [...] The next sweep on a later Payload version edits the same three files." Keep the middle clause as it is.
- `scripts/lib/tslib-workaround.test.mjs:108-109` (pre-existing, failure message only): "cleanup breaks the alias and the built server dies on its first request with the `__extends` TypeError." → "cleanup breaks the alias, and the build fails with 'Could not load node_modules/tslib/tslib.es6.mjs'." Keep the assertion and the rest of the message.
- `docs/payload-v4-feedback.md:560-561` (pre-existing): "Removing the declaration on its own therefore disarms the alias silently, on a green build." → "Removing the declaration on its own fails the build with `UNLOADABLE_DEPENDENCY` on that path (measured 2026-12-28 on `4.0.0-beta.15`)." The table above that line never measured this case.
- `package.json:103` (pre-existing, line edited here): the summary of packages that must stay omits tslib, which now has its own note → after "zod is pinned because the production build externalizes it." add "tslib is part of a build workaround."
- `.github/workflows/ci.yml:138` (pre-existing): "the gates that read source or build output only" → "the gates that read source, git or build output only", to match the comment at line 161.
- `scripts/gate-lane-mismatch.mjs:25-26` (pre-existing, the same stale count the branch removed from `ci.yml`): "so it runs in CI on every pull request beside the two gates already there." → "so it runs in CI's `app` job on every pull request."

## Needs Further Investigation

### A. `@payloadcms/translations` may be a sixth unused package

`package.json:38` declares it, nothing in the repo imports it, and `dependencyNotes` gives no reason to keep it. With it removed in a scratch worktree, the build, the plain boot gate (`/admin` included), the typecheck and all 1,738 unit tests pass. The dev server was not tried, and `@payloadcms/tanstack-start` names the package in its externals list (`dist/withPayload/config/external.js:81`). To settle it, remove it, run `pnpm dev` and load `/admin`. If that works, remove the dependency and keep its override, since `@payloadcms/ui` still brings it in. If not, add a note saying why it stays. The issue does not name it, so it does not block this PR.

## Reviewed and Dismissed

- **Nitro now pairs with `dotenv` 17.3.1 in place of 16.4.7:** an optional peer already installed through `@remotion/cli`. Nitro uses it only when Node's own `parseEnv` is missing, and every allowed Node has it.
- **`pino` and `pino-pretty` could go missing at run time:** `payload` declares both itself, at the same versions, and the built server boots.
- **`NEXT_PUBLIC_SERVER_URL` could be inlined at build time:** the marker build shows it is not. The `.env.example` text is right.
- **Dockerfile, "the built server fails without it":** true of the workaround as a whole, meaning the alias and `traceDeps`. Do not change it.
- **Removing `overflow: visible` from `Row`:** no call site set `captureProgress`, so the value was already `hidden`. Keep `overflow: 'hidden'`, which clips the fixed-height row.
- **`dist/` in `.gitignore`:** kept on purpose. A Vite build without the Nitro plugin writes there.
- **`ii` and `reinstall` in `docs/plans/`:** a dated log, not a live reference.

## Minor / nits

- `scripts/gate-video-shared-fixture.mjs:63-64` still looks for a `.vinxi` build folder, which the branch dropped from `.gitignore` as never written.
- `video/Walkthrough.tsx:156`: `position: 'relative'` on `Row` anchored the removed overlays, and no child is absolutely positioned now. Compare rendered frames before removing it.

## Test quality

The branch adds and changes no tests, so the audit does not apply. `vitest.setup.ts` changes only a comment.

## Before opening the PR

- **CI readiness:** typecheck, lint, unit suite, build and the static gates pass locally on Node 26.3.0. CI runs Node 24.
- **Commit hygiene:** the seven commits are one change each. Commit this doc and `repro/` with the fixes.
- **Likely reviewer asks:** why `tslib` stays, which the corrected note answers.

## Verdict

**Ready with follow-ups, after one small text fix.** No CRITICAL, HIGH or MEDIUM finding. Before the PR opens, correct the first two entries of finding 2 (`package.json:107` and `vitest.config.ts:11-14`), because the issue's second criterion is not met while text this branch wrote is false. The other entries of finding 2 belong in the same commit. Finding 1, item A and the nits can ship later.
