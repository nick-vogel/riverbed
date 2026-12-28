# Pre-PR review: riverbed#32 Remove unused packages and correct setup comments (adversarial)

**Branch:** `riverbed-32-unused-packages` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`)
**Reviewed at:** HEAD `056c91a604871071207dee4bd9d147b2ef6c9b89` (riverbed#32 pre-PR review 1 finding 2: Say what really breaks without tslib and the test alias) + 0 files with uncommitted changes, 12 files total, +174 / −833
**Files:** `.env.example`, `.github/workflows/ci.yml`, `.gitignore`, `Dockerfile`, `docs/reviews/riverbed-32/pre-pr-review-1.md`, `docs/reviews/riverbed-32/repro/tslib-direct-dependency.sh`, `package.json`, `pnpm-lock.yaml`, `video/Walkthrough.tsx`, `video/palette.ts`, `vitest.config.ts`, `vitest.setup.ts`
**Reviewed against:** `nick-vogel/riverbed#32`, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The earlier review doc in this folder was not read.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort level not visible to the session), adversarial pass

## What was verified and how

Builds, installs and servers ran in `git archive` copies of HEAD and the merge-base in a `mktemp -d` folder. Local runs used Node v26.3.0, which is below the repo's `>=26.13.1` range. The image ran Node v24.24.0, which is inside it. The database was a throwaway `mongo:7` container.

| Check | Method | Result |
| --- | --- | --- |
| Setup: install | `pnpm install --ignore-workspace --frozen-lockfile` | Pass, the lockfile agrees with `package.json` |
| Setup: typecheck and lint | `pnpm typecheck`, `pnpm lint` | Pass |
| Setup: unit suite | `pnpm exec vitest run` | Pass, 122 files, 1738 tests |
| Attack 1: the `@/` alias comment, and tslib claims elsewhere | Preserved repro: the suite's render tests with the alias removed, plus a source check of `scripts/gate-production-boot.mjs` | **Broke**: finding 1 |
| Attack 2: "read at RUN time except the two `VITE_*` names" | Production build with a distinct marker in 21 names from `.env.example`, then a search of `.output` | Held |
| Attack 3: a production build starts and serves the pages | `docker build` of the real `Dockerfile`, boot, copy seeded, then HTTP requests | Held |
| Attack 4: the removed video props and colours change a frame | 12 stills in each theme, HEAD against merge-base, compared by hash | Held |
| Attack 5: the palette gate relied on a removed key | `node scripts/gate-video-palette.mjs` | Held |
| Attack 6: the new `tslib` dependency note | Install and build with only the `tslib` line removed | Held |
| Attack 7: the Dockerfile says the built server fails without the tslib workaround | Build and boot with the alias and `traceDeps` removed | Held |
| Attack 8: the CI comment says the `build` job's gates need no server, database or browser | The three gates run with none of them started for the gates | Held |
| Attack 9: the Payload commands needed a removed package | `payload generate:types`, `generate:importmap`, `migrate:status` | Held |
| Attack 10: storage, image handling and run-time URLs in the image | An image upload, then a second boot with S3 enabled and another public URL | Held |
| Attack 11: the dev server needed a removed package | `node scripts/dev.mjs` on HEAD and merge-base, then `/login` | Held |

**Overall:** The package removals hold. The real production image builds, reports healthy, and serves the home page, the sign-in page and the admin panel. One LOW break remains: two comments still do not match the code. It can follow the PR.

## Confirmed Issues

### 1. Comment hygiene — LOW (aggregated)

- **Location:** `vitest.config.ts:11`, `scripts/gate-production-boot.mjs:144`
- **Attribution:** `vitest.config.ts` is **introduced**: the sentence first appears in `14556b7` (riverbed#32 Correct setup comments that no longer match the code) and was reworded in `056c91a`. `scripts/gate-production-boot.mjs` is **pre-existing, untouched**: the text dates from `ef9dede` (Riverbed, the first public commit), and `git diff 2679983 -- scripts/gate-production-boot.mjs` is empty. It is the same false tslib claim this branch corrected in the `Dockerfile`.
- **Real-world trigger:** a maintainer reads either comment before changing the alias or the build workaround. No user meets it, so it is LOW. A wrong tslib removal is also caught by `scripts/lib/tslib-workaround.test.mjs`.

**Evidence**

- `vitest.config.ts:11`: "Any test that reaches a runtime `@/` import fails without it: the render tests through `ReaderShell.tsx`, and `useNewItemsProbe.test.ts` through `@/lib/asVoidHandler`."
- `scripts/gate-production-boot.mjs:146`: "Both workarounds are gone now". `vite.config.ts:43` still passes `traceDeps: ['tslib*']`, and `vite.config.ts:202` still holds the `/^tslib$/` alias.

**Failure mode**: with the alias removed, `AddFeedDialog.test.tsx` fails through `AddFeedDialog.tsx`, and `ManageFeedsPanel.test.tsx` fails through `ManageFeedsPanel.tsx`. Neither goes through `ReaderShell.tsx`. The boot gate's comment says the tslib workaround is gone, but a build without it exits 0 and then answers 500 on `/` and `/admin`.

**Recommended fix** (comment text only)

- `vitest.config.ts:11`: "the render tests through `ReaderShell.tsx`, and `useNewItemsProbe.test.ts` through `@/lib/asVoidHandler`." → "most render tests through the components they mount, and `useNewItemsProbe.test.ts` through `@/lib/asVoidHandler`."
- `scripts/gate-production-boot.mjs:144`: "`vite.config.ts` carried the tslib workaround" → "`vite.config.ts` carries the tslib workaround"
- `scripts/gate-production-boot.mjs:146`: "Both workarounds are gone now; the staleness check is not, because the next sweep on a later Payload version edits the same three files." → "The `@aws-sdk` one is gone and the tslib one is still here. The staleness check stays, because the next sweep on a later Payload version edits the same three files."

**Remediation brief**

- **Design intent:** Vitest loads `vitest.config.ts` in place of `vite.config.ts`, so the `@/` alias is restated there. The boot gate refuses a build older than its source, and its comment explains which root files count as source.
- **Full surface:** the two comments above. `Dockerfile:9` to `Dockerfile:18`, `vite.config.ts:153` to `vite.config.ts:200` and the `tslib` note in `package.json` already describe the workaround correctly.
- **Must preserve:** all code in both files, including the alias, the staleness check and its file list. The rest of each comment stays.
- **Do not touch:** the alias, `traceDeps` and the `tslib` dependency. Attacks 6 and 7 under Reviewed and Dismissed show that they are needed.
- **Proof:** `node docs/reviews/riverbed-32/repro/adversarial-comment-claims.mjs` from the repo root. It prints two `FAIL` lines and exits 1 now. It exited 0 with this fix applied in a scratch copy. It uses `docs/reviews/riverbed-32/repro/adversarial-comment-claims.vitest.config.ts`.

## Reviewed and Dismissed

- held: `.env.example` run-time claim. The build marked 21 names, and only the two `VITE_*` values appeared in `.output` outside `node_modules`.
- held: production build and boot. The Docker image reported healthy on Node v24.24.0. `/`, `/login`, `/admin`, `/reader`, `/demo`, `/privacy` and `/faq` answered 200, and an unknown path answered 404. `next`, `pino` and `dotenv` were absent from the top level of its `node_modules`.
- held: walkthrough video. All 24 stills were identical to the merge-base. The other frames were not compared.
- held: palette gate. `gate-video-palette.mjs` passed with the four colours removed.
- held: `tslib` note in `package.json`. Without that line the build fails with "Could not load node_modules/tslib/tslib.es6.mjs", as the note says.
- held: tslib text in the `Dockerfile`. With the alias and `traceDeps` removed, the build exits 0 and the server answers 500 with the `__extends` TypeError.
- held: CI comment on the `build` job. `gate-analytics-inlined.mjs`, `gate-module-boundary.mjs` and `gate-emdash-oracle.mjs` passed, and none of them opens a server, a database or a browser.
- held: Payload commands. `generate:types` and `generate:importmap` left `src/` unchanged, and `migrate:status` ran.
- held: storage and run-time URLs. An image upload answered 201. A second container with dummy S3 values served `/`, `/login` and `/admin`, and its canonical link followed the run-time `NEXT_PUBLIC_SERVER_URL`.
- held: dev server. `/login` answered 200 on HEAD and on the merge-base. Both print the same `@azure/storage-blob > events` warning, so it is not from this branch.
- cleared: a leftover import of a removed package. `git grep` finds no import of `pino`, `pino-pretty`, `dotenv`, `next` or `@payloadcms/next` in `src/`, `scripts/`, `video/` or the root config files.
- cleared: a caller of the removed `ii` and `reinstall` scripts. The only mention is a recorded listing at `docs/plans/riverbed-demo-parity/phase-1-componentize-and-seam.md:432`.
- cleared: a caller of the removed `Row` props. `video/Walkthrough.tsx:310` and `video/Walkthrough.tsx:311` are the only uses, and neither passes one.
- cleared: files exposed by the removed `.gitignore` lines. After an install, a build and the unit suite, no `.db` file existed outside `node_modules` and git reported nothing new. `scripts/gate-video-shared-fixture.mjs:63` only looks for `.vinxi` if it exists.
- cleared: the `graphql` note. The installed `payload` and `@payloadcms/tanstack-start` both list `graphql` as a required peer.
- cleared: the Node version in the `Dockerfile` health check comment. `Dockerfile:42` uses `node:24.24.0-bookworm-slim`.
- cleared: the `vitest.setup.ts` comment. Its guard at `vitest.setup.ts:24` tests `typeof window` first, so it does nothing in the node environment.
- cleared: concurrency, for every changed unit. The branch changes manifests, comments, ignore rules and a video that renders from a frame number, so there are no concurrent writers or retries.

## Verdict

No merge blocker. One LOW break, finding 1, is a follow-up. All three acceptance criteria were tested. The packages, scripts, ignore lines and video props are gone, and the production build serves the three named pages. The setup comments match the code except for the `vitest.config.ts` sentence in finding 1.
