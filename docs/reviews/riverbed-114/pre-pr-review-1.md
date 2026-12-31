# Pre-PR review: riverbed#114 Adding a site by its address downloads the page twice

**Branch:** `riverbed-114-reuse-page` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, `Merge pull request #97 from nick-vogel/riverbed-96-staging-build`)
**Reviewed at:** HEAD `106cb40d14da179037da06b59d70d915b5bc984a` (`riverbed#114 Find the feed link in the page the add already has`), clean working tree (0 uncommitted files, 0 untracked files), 4 files total, +211 / -17
**Reviewed against:** issue `nick-vogel/riverbed#114` ("Adding a site by its address downloads the page twice"), `CLAUDE.md`, `.claude/rules/no-test-database.md`, and the global review rules (`comments-must-be-load-bearing`, `tests-state-a-rule`, `leave-the-code-better`, `tests-can-go-red`, `whole-surface-of-a-change`, `test-every-fallback-path`, `nearest-in-repo-precedent`). No prior `pre-pr-review-*.md` docs exist for `#114` (`--fresh` run).
**Date:** 2026-12-30
**Reviewer:** Gemini through Antigravity (Gemini Neon, high reasoning) + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Typecheck & typed lint | `pnpm typecheck` (`tsc --noEmit`) and `pnpm lint` (`eslint .`) | Pass (both exit 0; no new `void` or `eslint-disable` directives in diff) |
| Targeted unit suites | `pnpm exec vitest run src/lib/feedFetcher.test.ts src/lib/feedActionsDiscovery.test.ts src/lib/feedActions.test.ts` | Pass (3 files, 141/141 tests) |
| Full unit suite | `pnpm exec vitest run` | Pass (168 files, 2,357/2,357 tests) |
| Em-dash & copy hygiene | `node scripts/gate-emdash-oracle.mjs` + filtered diff scan (`git diff fbb8c4c \| grep -E '^\+' \| grep -vE '^\+\+\+' \| grep -n '—'`) | Pass (10/10 gate legs passed; 0 em-dashes in added lines) |
| Differential check against `$BASE` (`src/lib/feedFetcher.ts`) | Temp-dir Node 26 harness importing `$BASE:src/lib/feedFetcher.ts` (via `git show`) and `HEAD:src/lib/feedFetcher.ts` across 20 unaffected cases (RSS, Atom, ISO-8859-1, UTF-16LE BOM, 304, 404, 429 Retry-After, 503, empty 200, UTF-16LE BOM-only 200, 302 no Location, redirect chain, HTML without `discover`, >5 MB cap, `fetchAndDiscover` x4, `fetchPageHtml`, `fetchBinary`) | Pass (20/20 byte-identical JSON outputs; no scope leak) |
| Phase 4.5 Tautology audit (BASE oracle + shape read) | Copied `src/lib/feedActionsDiscovery.test.ts` and `src/lib/feedFetcher.test.ts` into a temp dir beside `git show "$BASE":src/lib/feedActions.ts` and `git show "$BASE":src/lib/feedFetcher.ts` and ran `vitest run` on all 7 new tests, plus manual read for removal tests and tautology shapes | Pass (7/7 new tests fail on real assertions against `$BASE`; 0 removal tests; 0 tautology shapes) |
| Caller & whole-surface audit | `git grep` for `fetchFeed`, `fetchAndDiscover`, `addFeedForUser`, `discovered`, `guardedFetch`, and `bodyMode` across `src/` and `scripts/` | Pass on callers (`pollFeeds.ts` omits `discover`; `feedActions.ts` passes `discover: true` only on the first probe; no other callers); flagged dead `'text'` `bodyMode` in `guardedFetch` (Finding 1) |
| Live CI run on HEAD `106cb40` | `gh run view 52816939101 --repo nick-vogel/riverbed` | Pass (all 10 jobs green: `typecheck`, `lint`, `unit (1..2)`, `build`, `app`, `request (1..3)` including `gate-poll.mjs`, `checks`) |
| Local live-server / Mongo gates (`pnpm gate:request`) | Not run locally | Do not start local database/dev-server infrastructure per Phase 3; covered by CI run `52816939101` (`request (1..3)` green on HEAD `106cb40`) |

**Overall:** Every acceptance criterion and constraint in issue `nick-vogel/riverbed#114` holds. `fetchFeed` decodes raw bytes as a feed first and, only when `discover: true` is passed and a whole `res.ok` body of 2 MB or less fails feed parsing, re-decodes those bytes as HTML and extracts the first feed link via the shared `findFeedLink` helper without ever putting the body on `FetchResult`. `addFeedForUser` reuses `fetched.discovered` when present, keeps the `fetchAndDiscover` fallback for every other case (non-2xx, empty, cut-off, >2 MB), and still fetches the discovered URL through `fetchFeed`. There are zero CRITICAL, HIGH, or MEDIUM defects, and two LOW cleanup items (a dead `'text'` `bodyMode` left behind in `guardedFetch` and two minor comment updates). The branch is ready to open a PR as-is.

## Confirmed Issues

### 1. Dead `'text'` `bodyMode` left behind in `guardedFetch` — LOW
- **Location:** `src/lib/feedFetcher.ts:570`, `src/lib/feedFetcher.ts:592`, `src/lib/feedFetcher.ts:732`
- **Attribution:** Introduced. At `$BASE` (`fbb8c4c`), `git show fbb8c4c:src/lib/feedFetcher.ts | sed -n '890,895p'` shows `fetchFeed` was the only caller omitting `opts` to select `bodyMode: 'text'`. Commit `106cb40` switched `fetchFeed` to `{ bodyMode: 'binary' }`, leaving `'text'` and the optional `opts` default with zero callers across the repo (`guardedFetch` is module-private; `git grep -n 'guardedFetch(' src/` shows all four callers pass `{ bodyMode: 'html' }` or `{ bodyMode: 'binary' }`).
- **Real-world trigger:** None — dead internal option with no runtime path; capped at LOW (walked-past refactor under `leave-the-code-better`).

**Evidence** — `src/lib/feedFetcher.ts:570,586-610,731-733`:
```ts
type GuardedFetchOpts = { bodyMode?: 'text' | 'html' | 'binary'; timeoutMs?: number }
...
async function guardedFetch(
  rawUrl: string,
  headers: Record<string, string>,
  cap: number,
  deps: FetchDeps,
  scope: FetchScope,
  opts?: { bodyMode?: 'text' | 'html'; timeoutMs?: number },
): Promise<{ res: Response; finalUrl: string; body?: string }>
...
      const bytes = await readCappedBuffer(res, cap)
      const body = binary ? bytes : decodeText(bytes, res.headers.get('content-type'), opts?.bodyMode === 'html')
```

**Failure mode** — No runtime failure. `bodyMode: 'text'` and the `opts?.bodyMode === 'html'` false branch inside `guardedFetch` are unreachable dead code because every remaining non-binary caller passes `bodyMode: 'html'`, while `fetchFeed` now calls `decodeText(bytes, contentType, false)` directly.

**Recommended fix** —
```diff
-type GuardedFetchOpts = { bodyMode?: 'text' | 'html' | 'binary'; timeoutMs?: number }
+type GuardedFetchOpts = { bodyMode: 'html' | 'binary'; timeoutMs?: number }
...
 async function guardedFetch(
   rawUrl: string,
   headers: Record<string, string>,
   cap: number,
   deps: FetchDeps,
   scope: FetchScope,
-  opts?: { bodyMode?: 'text' | 'html'; timeoutMs?: number },
+  opts: { bodyMode: 'html'; timeoutMs?: number },
 ): Promise<{ res: Response; finalUrl: string; body?: string }>
 async function guardedFetch(
   rawUrl: string,
   headers: Record<string, string>,
   cap: number,
   deps: FetchDeps,
   scope: FetchScope,
   opts: { bodyMode: 'binary'; timeoutMs?: number },
 ): Promise<{ res: Response; finalUrl: string; body?: Buffer }>
 async function guardedFetch(
   rawUrl: string,
   headers: Record<string, string>,
   cap: number,
   deps: FetchDeps,
   scope: FetchScope,
-  opts?: GuardedFetchOpts,
+  opts: GuardedFetchOpts,
 ): Promise<{ res: Response; finalUrl: string; body?: string | Buffer }> {
-  const binary = opts?.bodyMode === 'binary'
-  const timeoutMs = opts?.timeoutMs ?? FETCH_TIMEOUT_MS
+  const binary = opts.bodyMode === 'binary'
+  const timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS
...
       const bytes = await readCappedBuffer(res, cap)
-      const body = binary ? bytes : decodeText(bytes, res.headers.get('content-type'), opts?.bodyMode === 'html')
+      const body = binary ? bytes : decodeText(bytes, res.headers.get('content-type'), true)
```

**Remediation brief**
- **Design intent:** `guardedFetch` is the module-private fetch boundary in `src/lib/feedFetcher.ts`. Its callers either need decoded HTML (`fetchAndDiscover`, `fetchPageHtml`) or raw bytes (`fetchFeed`, `fetchBinary`). Requiring `opts.bodyMode` to be `'html' | 'binary'` removes the unused `'text'` mode and prevents an accidental un-typed call without a mode (mirroring the required `scope` parameter).
- **Full surface:** `src/lib/feedFetcher.ts:570`, `src/lib/feedFetcher.ts:572-575` (update the comment alongside the type change — see Finding 2), `src/lib/feedFetcher.ts:592`, `src/lib/feedFetcher.ts:608-611`, `src/lib/feedFetcher.ts:732`. Verified all four call sites in the file (`src/lib/feedFetcher.ts:898`, `:1036`, `:1057`, `:1091`) already pass explicit `'binary'` or `'html'`.
- **Must preserve:** `fetchFeed` (`src/lib/feedFetcher.ts:902`) still calls `decodeText(bytes, contentType, false)` so `<meta charset>` tags inside feed entries never influence feed decoding (pinned by `src/lib/feedFetcher.test.ts` "is taken from a meta tag for a page, and never for a feed"); `fetchAndDiscover`, `fetchPageHtml`, and `fetchBinary` keep their exact return types and runtime behaviour (pinned by `src/lib/feedFetcher.test.ts` and `src/lib/feedActionsDiscovery.test.ts`).
- **Do not touch:** `decodeText`'s `html: boolean` parameter (`src/lib/feedFetcher.ts:539`) — still needed because `fetchFeed` calls it with `false` on line 902 and `true` on line 952 (see Reviewed and Dismissed).
- **Proof:** `pnpm typecheck && pnpm exec vitest run src/lib/feedFetcher.test.ts src/lib/feedActionsDiscovery.test.ts`

### 2. Comment hygiene — LOW (aggregated)
- `src/lib/feedActionsDiscovery.test.ts:11-12` — `// WHAT THIS CANNOT OBSERVE. No real server, DNS or clock, so the time saved is not measured` / `// here. \`node scripts/gate-poll.mjs\` adds a page by its address on a running app.` → also state what the `payload` stand-in at `src/lib/feedActionsDiscovery.test.ts:72-80` cannot observe (no database, unique index, or hooks; `find` always returns empty), per `.claude/rules/no-test-database.md` (mirroring `src/lib/feedActions.test.ts:44-46`), keeping the existing `node scripts/gate-poll.mjs` pointer.
- `src/lib/feedFetcher.ts:572-575` — `// ('text' default → string body; 'html' → the same, and a meta tag may name the` / `// charset; 'binary' → raw Buffer, for image bytes)` → update `'binary'` to note feed bodies decoded twice as well as image bytes (and drop the `'text' default` clause when Finding 1 removes `'text'`), per `comments-must-be-load-bearing`.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- Calling `decodeText` twice on a page body in `fetchFeed` (`src/lib/feedFetcher.ts:902,952`) — deliberate and required by issue `#114`: the initial decode uses `html = false` so `<meta charset>` inside RSS/Atom item content never overrides feed encoding (pinned by `src/lib/feedFetcher.test.ts:1066-1079`), and `decodeText(bytes, contentType, true)` runs only on the `feed.discover && bytes.length <= HTML_BODY_CAP` failure path.
- Keeping the `fetchAndDiscover` fallback for non-2xx, empty, cut-off, and >2 MB responses (`src/lib/feedActions.ts:100`, `src/lib/feedFetcher.ts:905,951`) — explicitly required by issue `#114` ("When the first answer was successful, was no feed, and arrived whole at 2 MB or less, the feed link is looked for in that body. In every other case the second request stays.") and pinned by `src/lib/feedActionsDiscovery.test.ts:95-115,142-148`.
- `FetchResult.discovered` scoping and body containment (`src/lib/feedFetcher.ts:75,951-953`) — `discovered` is populated only when `feed.discover` is true, raw `bytes`/HTML never appear on `FetchResult`, `src/lib/pollFeeds.ts:179` omits `discover`, `src/lib/feedActions.ts:105` omits `discover` on the re-fetch of the discovered URL, and the 20-case differential harness confirmed byte-identical results against `$BASE` for all non-`discover` calls.
- `refuseLongDeclarations(body)` throwing inside the inner `try` (`src/lib/feedFetcher.ts:942`) — on a <=2 MB HTML page with long declarations, the `catch` still extracts a feed link with linear-time `findFeedLink` in one request and preserves `fetched.error` when no feed link exists.
- SSRF and non-feed loop safety on discovered URLs (`src/lib/feedActions.ts:104-108`) — the discovered URL is fetched through `fetchFeed({ url: feedUrl, scope: 'interactive' })` (no `discover: true`), keeping `assertSafeUrl`, redirect pinning, and politeness active and preventing a second discovery hop if the discovered target is itself HTML (verified by `src/lib/feedActionsDiscovery.test.ts:150-154`).
- Empty 200 and UTF-16 BOM-only 200 responses (`src/lib/feedFetcher.ts:902,905`) — `decodeText` returns `''`, `!body` enters the `HTTP 200` branch with `discovered` undefined, matching `$BASE` byte-for-byte in the differential harness.
- `test-every-fallback-path` on `src/lib/feedActions.ts:100` — `src/lib/feedActionsDiscovery.test.ts:142-148` (`large`: 3 MB page) drives the `fetchAndDiscover` fallback into failure (`exceeds cap`) and asserts that the original `fetched.error` (`NOT_XML`) still surfaces.
- `src/lib/feedFetcher.ts:491-492` comment (`Binary callers (favicons) MUST take the Buffer`) — still accurate; it explains why binary callers must not decode to text rather than claiming favicons are the only caller.
- Retaining `bytes` (`Buffer`, capped at 5 MB) across `new FeedParser().parseString(body)` (`src/lib/feedFetcher.ts:898-945`) — local to `fetchFeed`, released immediately on return, and never attached to `FetchResult`.

## Minor / nits

- `src/lib/feedFetcher.ts:1013` (`// The first feed link a page names, resolved against the address the page came from.`) is concise and accurate, though close to restating `findFeedLink(html, pageUrl)` (worth keeping as-is only because it states the "first link wins" rule).

## Test quality

- **Tests added:** 7 (1 in `src/lib/feedFetcher.test.ts`, 6 in `src/lib/feedActionsDiscovery.test.ts`)
- **Green against `$BASE` (assert nothing new):** 0 (7/7 fail on real assertions against `$BASE`: `discovered` absent on `fetchFeed`, and `pageRequests: 2` instead of `1` on every single-fetch case in `feedActionsDiscovery.test.ts`)
- **Tautology shapes / removal tests found:** 0 (every test asserts concrete returned URLs, exact errors, exact `FetchResult` shape, or request counts against real `fetchFeed`, `fetchAndDiscover`, and `addFeedForUser` with only the network transport and favicon resolver stubbed)
- **Note:** `src/lib/feedActionsDiscovery.test.ts:11-12` needs one sentence noting the `payload` stand-in's database limits (tracked in Finding 2).

## Before opening the PR

- **CI readiness:** `pnpm typecheck`, `pnpm lint`, `pnpm exec vitest run` (168 files, 2,357 tests), `node scripts/gate-emdash-oracle.mjs` (10/10), and full GitHub Actions CI run `52816939101` on HEAD `106cb40` (including `request (1..3)` / `gate-poll.mjs`) all pass.
- **Commit hygiene:** Working tree is clean aside from this review doc (`docs/reviews/riverbed-114/pre-pr-review-1.md`).
- **Likely reviewer asks:** None beyond the two optional LOW cleanup items above; the accepted trade-off from issue `#114` (a site returning 200 with a block page first and the real page second no longer recovers) is documented in the issue and matches the implementation.

## Verdict

**Ready to open a PR as-is.** Zero blocking defects (0 CRITICAL, 0 HIGH, 0 MEDIUM) and two optional LOW cleanup items (dead `'text'` `bodyMode` in `guardedFetch` and two minor comment updates) that can either be tidied in a follow-up or skipped without affecting behaviour.
