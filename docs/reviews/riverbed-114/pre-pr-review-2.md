# Pre-PR review: riverbed#114 reuse fetched page for feed discovery (adversarial)

**Branch:** `riverbed-114-reuse-page` vs `origin/main` (merge-base `fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077`, "Merge pull request #97 from nick-vogel/riverbed-96-staging-build")
**Reviewed at:** HEAD `265e401f97d6db841a7e40a679ac03b8a656a940` ("riverbed#114 pre-PR review 1") + 0 files with uncommitted changes, 0 untracked, 5 files total, +349 / -17 (4 code/test files: `src/lib/feedActions.ts`, `src/lib/feedFetcher.ts`, `src/lib/feedActionsDiscovery.test.ts`, `src/lib/feedFetcher.test.ts`, +211 / -17; 1 prior review doc: `docs/reviews/riverbed-114/pre-pr-review-1.md`, +138 / -0, skipped per adversarial pass rules)
**Reviewed against:** issue `nick-vogel/riverbed#114`, `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-30
**Reviewer:** Gemini Neon (high reasoning effort), adversarial pass

## What was verified and how

Twelve adversarial attacks were executed in ephemeral `mktemp -d` harnesses under Vitest 4.1.10 on Node v26.3.0, importing both `HEAD` and `$BASE` (`git show fbb8c4cfe0e599f2ccd58ab9b2abbf75535ad077:...`) modules directly and driving real loopback `http.createServer` and `net.createServer` fixtures through `undici` (`defaultFetchDeps`) as well as mock transports.

| Check | Method | Result |
| --- | --- | --- |
| 1. Differential parity with `$BASE` on unaffected `fetchFeed` and `fetchAndDiscover` paths | Ephemeral Vitest harness comparing `$BASE` and `HEAD` `feedFetcher.ts` across 21 cases (RSS 2.0, Atom, ISO-8859-1, ISO-2022-JP, UTF-16LE/BE BOM, 304, 429 Retry-After, 503 Retry-After, 204, 200 empty, UTF-16LE BOM-only, 302 no Location, HTML without `discover`, HTML with `discover: false`, >5 MB cap, `fetchAndDiscover` x4, RSS with `<meta charset>` in CDATA) | Held |
| 2. Real HTTP/undici transport (gzip 2 MB vs 2 MB + 1, chunked 2 MB, mid-stream TCP reset, 503->200, 301->302 chain) | Local `http.createServer` with `ALLOW_LOOPBACK_FETCH=1 NODE_ENV=test` and `defaultFetchDeps` (`undiciFetch` + real DNS) against `HEAD` `fetchFeed(..., discover: true)` and `fetchAndDiscover` | Held |
| 3. Charset and `<meta>` re-decoding parity plus multi-byte UTF-8 2 MB byte-cap | Executed `ISO-2022-JP`, `Shift_JIS` (`<meta http-equiv>`), `windows-1252`, `EUC-JP`, UTF-16LE/BE BOM, UTF-8 BOM + wrong `Content-Type`, and a 3-byte-per-char UTF-8 body with string length < 2 MB and byte length == 2 MB + 1 | Held |
| 4. SSRF, dangerous schemes, and self-referencing loop prevention | Discovered `169.254.169.254`, `[::ffff:169.254.169.254]`, `[64:ff9b::10.0.0.1]`, `127.0.0.1`, `file:///etc/passwd`, `javascript:alert(1)`, private DNS rebind (`10.0.0.1`), 302 redirect to `169.254.169.254`, and self-referencing HTML page through `fetchFeed` | Held |
| 5. Unusual 2xx/3xx, whitespace/BOM-only, broken RSS, XHTML, giant `<!...>` declarations, and redirect cap vs `$BASE` | Differential test of 12 edge XML/HTML/HTTP responses plus >5 redirect hops comparing error text, `discovered`, and reuse flag between `$BASE` and `HEAD` | Held |
| 6. Exact `HTML_BODY_CAP` / `FEED_BODY_CAP` boundaries and ReDoS resilience | Tested 2 MB exact (link at end), 2 MB + 1, 5 MB exact, 5 MB + 1, and 50,000 unclosed `<link ` tags inside `fetchFeed({ discover: true })` | Held |
| 7. Body and `discovered` isolation on background polls, interactive adds, and valid feeds | Embedded a unique body sentinel and verified absence of sentinel and `discovered` keys across background poll, interactive discover, and valid RSS responses | Held |
| 8. Concurrency on shared host and regex/slot isolation | 10 concurrent `fetchFeed({ discover: true })` calls against distinct paths on one host with virtual clock asserting zero cross-bleed and 9 x 2s politeness waits | Held |
| 9. `discover: true` combined with conditional headers (`etag`) | Executed `fetchFeed` with `discover: true` and `etag` against 304 (no `discovered`) and 200 HTML (discovers link) | Held |
| 10. End-to-end `addFeedForUser` over real loopback HTTP (`HEAD` vs `$BASE`, real `politeWait`, DB/log leak check) | Local `http.createServer` exercising `HEAD` and `$BASE` `addFeedForUser` on normal page, no-link page, and self-loop page while capturing DB writes, logger output, and HTTP request counts | Held |
| 11. Premature TCP FIN before `Content-Length` reached | Raw `net.createServer` advertising `Content-Length: 10000`, flushing full `<link>` tag (~100 bytes), and closing with `socket.end()` before retry with complete response | Held |
| 12. Large valid feed (>2 MB, <=5 MB) with `discover: true` and tricky URL/href resolution parity with `$BASE` | Tested 3 MB valid RSS feed with `discover: true` and 7 tricky page URL / `href` shapes (no trailing slash, query/fragment, `?feed=rss2`, protocol-relative, percent-encoded, `&amp;`, broken `http://&#91;` stopping loop) | Held |
| 13. Callers and single-parser constraint (`pollFeeds.ts`, `jobTasks.ts`, `opml.ts`, `feedActions.ts`) | `git grep` across `src/` for `fetchFeed`, `fetchAndDiscover`, `addFeedForUser`, and `.discovered` | Cleared |
| 14. Subreddit add zero-request invariant (AC 17) | Inspected `src/lib/feedActions.ts:95-110` (`if (!subreddit)` guard) | Cleared |
| 15. Live `node scripts/gate-poll.mjs` against running app and MongoDB | Not run: requires running dev server, MongoDB, and Mailpit infrastructure, which is not started during an adversarial unit pass | Not run |
| Setup: TypeScript typecheck | `pnpm exec tsc --noEmit` | Pass (0 errors) |
| Setup: Typed ESLint | `pnpm lint` | Pass (0 errors) |
| Setup: Full Vitest suite | `pnpm exec vitest run` | Pass (168 files, 2357 tests) |

**Overall:** Twelve attacks were executed against both `HEAD` and `$BASE`, including real `undici` TCP/HTTP transport tests (gzip, chunked transfer, premature TCP FIN, mid-stream socket reset, redirects, and live politeness spacing), charset re-decoding, exact byte boundaries, SSRF targets, concurrency, and body-isolation checks, and two more angles were cleared by caller inspection. Every attack held with zero proven breaks.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: differential parity with `$BASE` on unaffected `fetchFeed` and `fetchAndDiscover` paths. Across all 21 cases, `HEAD` and `$BASE` produced identical objects and identical key sets, confirming that switching `fetchFeed` to `bodyMode: 'binary'` followed by `decodeText(bytes, contentType, false)` leaks neither `discovered` nor changed decoding onto non-discover callers or valid feeds.
- held: real HTTP/undici transport (gzip, chunked, TCP reset, 503->200, 301->302). Against a real loopback `http.createServer` with `defaultFetchDeps`, gzip-decompressed 2 MB exact reused the page in 1 request while 2 MB + 1 fell back to `fetchAndDiscover` in 2 requests; a chunked stream killed mid-body with `socket.destroy()` after flushing `<link>` returned `status: 0` with `discovered: undefined` and recovered on request 2; 503->200 recovered in 2 requests; 301->relative 302 resolved the relative `<link>` against `finalUrl` in 1 chain; and a 2 MB chunked page with `<link>` at the end succeeded in 1 request.
- held: charset and `<meta>` re-decoding parity plus multi-byte UTF-8 2 MB byte-cap. Across `ISO-2022-JP`, `Shift_JIS` (`<meta http-equiv>`), `windows-1252`, `EUC-JP`, UTF-16LE/BE BOM, and UTF-8 BOM with a conflicting `Content-Type`, `fetchFeed({ discover: true }).discovered` matched `fetchAndDiscover` verbatim. A 3-byte-per-character UTF-8 page whose string `.length` was under 2 MB but whose raw byte length was 2 MB + 1 omitted `discovered`, confirming the cap is enforced in bytes.
- held: SSRF, dangerous schemes, and self-referencing loop prevention. All 8 dangerous targets discovered from the reused body (IPv4/IPv6 metadata, NAT64, loopback, `file:`, `javascript:`, private DNS rebind, and redirect to `169.254.169.254`) were rejected by the subsequent guarded `fetchFeed` with zero requests to the forbidden target; a self-referencing HTML page terminated without looping because the second `fetchFeed` omits `discover`.
- held: unusual 2xx/3xx, whitespace/BOM-only, broken RSS, XHTML, giant `<!...>` declarations, and redirect cap vs `$BASE`. Across 12 edge shapes (204, 200 empty, UTF-16LE BOM-only, whitespace-only, UTF-8 BOM-only, unconditional 304, 302 without Location, `<rss version="2.0"></rss>`, XHTML with `<!DOCTYPE html>` and `<?xml?>`, and giant `<!...>` declarations with and without a feed link) plus >5 redirect hops, `HEAD` matched `$BASE` on both error text and discovery outcome while reusing the body only on complete 2xx non-empty responses <= 2 MB.
- held: exact `HTML_BODY_CAP` / `FEED_BODY_CAP` boundaries and ReDoS resilience. A 2 MB exact page with `<link>` at the end discovered in 1 request; 2 MB + 1 and 5 MB exact returned `status: 200` with `discovered: undefined` (falling back to `fetchAndDiscover`); 5 MB + 1 aborted with `exceeds cap` and `discovered: undefined`; and 50,000 unclosed `<link ` tags after a valid `<link>` completed in one pass well under the timeout.
- held: body and `discovered` isolation. A unique body sentinel never appeared in `FetchResult` for background polls or interactive discovery, `'discovered' in result` was `false` for background polls and for valid RSS feeds even with `discover: true`, and page bodies never leave `fetchFeed`.
- held: concurrency on shared host and regex/slot isolation. Ten parallel `fetchFeed({ discover: true })` calls to distinct paths on one host each resolved their own feed URL with zero cross-bleed through `findFeedLink` / `ATTRIBUTE` and queued 9 x 2,000 ms politeness waits cleanly.
- held: `discover: true` combined with conditional headers (`etag`). A `304 Not Modified` response returned `{ status: 304, notModified: true, resolvedUrl }` with no `discovered` key, while a `200` HTML response still populated `discovered`.
- held: end-to-end `addFeedForUser` over real loopback HTTP (`HEAD` vs `$BASE`, real `politeWait`, DB/log leak check). On a normal page, `HEAD` hit `/page` once and `/feed.xml` once (versus twice on `/page` for `$BASE`) with identical `AddFeedResult`; on a no-link page, `HEAD` hit `/no-link` once (versus twice for `$BASE`) with the exact same error string; on a self-loop page, `HEAD` hit `/self-loop` twice (versus three times for `$BASE`) with the exact same error string; and the page body sentinel never appeared in DB writes, logger calls, or return values.
- held: premature TCP FIN before `Content-Length` reached. When a raw TCP server advertised `Content-Length: 10000`, sent the complete `<link>` tag (~100 bytes), and closed the socket cleanly with `socket.end()`, `undici` failed the stream so `fetchFeed` returned `status: 0` with `discovered: undefined` and `fetchAndDiscover` recovered on the second request.
- held: large valid feed (>2 MB, <=5 MB) with `discover: true` and tricky URL/href resolution parity with `$BASE`. A 3 MB valid RSS feed succeeded with `discover: true` and omitted `discovered`, and all 7 tricky page URL / `href` shapes matched `$BASE` `fetchAndDiscover` exactly.
- cleared: `src/lib/pollFeeds.ts:179`, `src/lib/feedActions.ts:97,100,105`, `src/lib/jobTasks.ts:295`, `src/lib/opml.ts:187`, `src/lib/feedFetcher.ts:1014-1042` (`git grep` confirmed `pollFeeds.ts` never passes `discover`, `feedActions.ts` passes `discover: true` only on the initial probe and not on the discovered feed fetch, `jobTasks.ts` and `opml.ts` consume only `AddFeedResult`, and `findFeedLink` is the single parser shared by `fetchFeed` and `fetchAndDiscover`).
- cleared: `src/lib/feedActions.ts:95-110`, subreddit adds guard the entire fetch and discovery block behind `if (!subreddit)`, leaving AC 17's zero-request rule untouched.
- not run: live `node scripts/gate-poll.mjs` against a running app server and MongoDB, because the adversarial pass does not start external server or database infrastructure.

## Verdict

No proven break. Nothing here blocks the PR.
