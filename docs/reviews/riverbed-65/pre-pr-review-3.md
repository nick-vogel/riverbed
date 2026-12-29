# Pre-PR review: riverbed#65 small bugs on /demo and in the seed and cleanup scripts (adversarial)

**Branch:** `riverbed-65-demo-and-scripts` vs `origin/main` (merge-base `323b64ddd9c1158583a4898c2acfda10ab1bcd81`, `Merge pull request #64 from nick-vogel/riverbed-63-page-feed-links`)
**Reviewed at:** HEAD `c77edb7c4acf10275cef1e6119a7f7a42aede0a8` (`riverbed#65 pre-PR review 2`), no uncommitted changes and no untracked files at the start, 19 files total, +936 / −26
**Reviewed against:** issue riverbed#65, `CLAUDE.md` and `.claude/rules/`
**Date:** 2026-12-29
**Reviewer:** Claude Opus 5.6, adversarial pass

## What was verified and how

The live runs used this lane's own server and database, plus a second lane database that was dropped at the end.

| Check | Method | Result |
| --- | --- | --- |
| Setup: the changed test files | `vitest run` on the four changed test files and `demoData.test.ts` | 106 of 106 pass |
| Setup: the guard tests on lint, gates and lanes | `vitest run` on `eslint-config`, `gate-suites` and `lane` | 168 of 168 pass |
| 1. Generator, fixture changed by hand | A value on its own line, `$$` and `$&` in an article, a deleted line | **Broke** (finding 1). The deleted line comes back right |
| 2. Generator, other places | From `/`, in a path with spaces, on Node 24.22.1 and 26.3.0 | Held |
| 3. Purge, dry run against `--apply` | A second database with broken, missing and doubly reachable rows, compared with what was left | Held |
| 4. Purge gate, database changes between its two runs | Articles arrive for a real feed while the gate runs, on the branch and on `origin/main` | **Broke** (finding 2) |
| 5. Blog seed, states of a post | Newer draft, unpublished, renamed, slug with capitals | Held |
| 6. The same name twice | Both seeds | Held |
| 7. Session lost during a run | Both seeds, through a proxy that drops the sign-in | Held |
| 8. Seeds at the same time | Blog and marketing together, then two blog seeds with no post there | Held |
| 9. Waitlist rule | Addresses sent through the real sign-up route, and more put in the database | Held |
| 10. `/demo` keys during a change of view | Chromium: a click and keys with no wait, a held `j`, the way back to the list, Escape on an open note | Held |
| 11. `/demo` article open from Recently read | Chromium: arrows, `s`, text in the note, Escape, `m` | Held |
| 12. `/demo` at phone width | Chromium: keys in Outbox with the drawer open and closed | Held |

The installed Node versions are both a little older than the range in `package.json`. No version inside the range was on the machine.

**Overall:** the six promises of the issue hold. Two things broke, both LOW and both in local tools: the generator can write a broken fixture after a change by hand, and the purge gate can fail for no good reason when articles arrive while it runs.

## Confirmed Issues

### 1. The generator writes a broken fixture after two kinds of change by hand — LOW

- **Location:** `scripts/gen-demo-markdown.mjs:71-72`
- **Attribution:** pre-existing, exposed. `origin/main` has the same two lines, but there the script stops on its first import and never reaches them. `cdfe963` (`riverbed#65 Make the demo markdown generator run with plain node`) makes them run.
- **Real-world trigger:** someone formats the fixture with the repo's Prettier settings, or writes an article with `$$` in it, and then runs the generator as the fixture's comment says. LOW, because a check goes red in both cases before the fixture can ship. A single `$`, as in `$5`, is safe.

**Evidence**

```js
  if (/^ {4}articleBodyMarkdown: .*$/m.test(block)) {
    next = block.replace(/^ {4}articleBodyMarkdown: .*$/m, line)
```

**Failure mode:** in both cases the script says "rewrote" and exits 0.

- Prettier puts a long value on the line below its name. The pattern wants a space after the colon, so it does not match, and the script adds a second `articleBodyMarkdown` to the item. The typecheck then refuses the double name. Prettier's own output on today's fixture gives this on all 6 items.
- `replace` reads `$$` and `$&` in the new text as commands. `It took $$5` is written as `It took $5`, and `$&` is replaced by the old line, which breaks the string. `demoData.test.ts` fails on the `$$` case. Running the generator again does not repair it.

**Recommended fix:** `docs/reviews/riverbed-65/repro/review-3-finding-1-fix.patch`:

```diff
-  if (/^ {4}articleBodyMarkdown: .*$/m.test(block)) {
-    next = block.replace(/^ {4}articleBodyMarkdown: .*$/m, line)
+  const existing = /^ {4}articleBodyMarkdown:\s.*$/m
+  if (existing.test(block)) {
+    next = block.replace(existing, () => line)
```

**Remediation brief**

- **Design intent:** each item has one `articleBodyMarkdown`, equal to what the real converter makes of its `articleBody`. The generator owns that value and writes it on one line.
- **Full surface:** those two lines. `src/fixtures/demoData.test.ts` compares the values, and `scripts/lib/gen-demo-markdown.test.mjs` runs the script and is the place for both new cases.
- **Must preserve:** today's fixture comes out byte for byte the same, with "already current, no change". An item with no value still gets one before `publishedAt`. Both were run on the fixed script or are in the test.
- **Not covered:** a value that is split over several lines with `+`. Nothing in the repo writes that.
- **Do not touch:** how the script finds its own folder, and the import through Vite.
- **Proof:** `node docs/reviews/riverbed-65/repro/review-3-finding-1-generator.mjs` works in a scratch copy. Now: two lines with WRONG, exit 1. With the patch: two lines with ok, exit 0.

### 2. The purge gate fails when an article arrives between its two runs — LOW

- **Location:** `scripts/gate-version-orphans.mjs:102` and `:106`
- **Attribution:** introduced by `e54c69f` (`riverbed#65 pre-PR review 1 finding 1: Compare what remains in the purge gate`). In the same run the gate on `origin/main` passes. It was not safe from every change before: rows that arrive in the job queue make both versions fail.
- **Real-world trigger:** the gate is run on a lane while that lane's server still fetches feeds. LOW, because both runs take about half a second together, the app starts no fetch by itself, the failure is loud, and a second run passes. In CI the gate is one of the last steps, with nothing else at work.

**Evidence**

```js
      else section = heading
...
    if (m) out[`${section}/${m[1]}`] = Number(m[2])
```

**Failure mode:** the gate now compares every count under "what remains", also those of rows that no purge touches. With articles arriving for a real feed, the dry run printed 57 items and the `--apply` run 61. The gate then says that the dry run does not match, although the purge did nothing wrong.

**Recommended fix:** compare that section only for the collections in which the gate puts a row of its own. `docs/reviews/riverbed-65/repro/review-3-finding-2-fix.patch`:

```diff
-    if (m) out[`${section}/${m[1]}`] = Number(m[2])
+    if (m && (section !== 'what remains' || SEEDED.includes(m[1]))) out[`${section}/${m[1]}`] = Number(m[2])
```

**Remediation brief**

- **Design intent:** the gate holds that a dry run describes the same work as `--apply`. One loop prints all counts under "what remains", so a wrong count for users or feeds shows a fault in that loop for all of them.
- **Full surface:** that one line. `SEEDED` is defined further down in the file, and is set before the function is called.
- **Must preserve:** the gate still fails when the purge goes back to a live read there. With the patch and the old purge script, the counts and the names of the users both fail.
- **Given up on purpose:** the counts of items, pages, waitlist, subscriptions, saves and item states under "what remains". What is deleted from them is still compared in the other sections.
- **Not covered:** rows in the job queue, a new feed or a new user between the two runs. The first is the same on `origin/main`.
- **Do not touch:** the summary in `scripts/purge-gate-residue.mjs`. It is right.
- **Proof:** `node docs/reviews/riverbed-65/repro/review-3-finding-2-gate.mjs`, on a lane whose database exists. It works on a copy of that database and drops the copy. Now: `GATE FAILED (1)`, exit 1. With the patch: `GATE PASSED`, exit 0. With `--jobs` it shows the case that is on `origin/main` too.

## Reviewed and Dismissed

- held: the generator from `/` and in a path with spaces, on both installed Node versions. It gives today's fixture byte for byte.
- held: the purge on a messy database. Items with no feed, a feed that is gone, `null`, text or an object as the feed, saves reachable through the user and the item, users with no address, `null`, capitals or a text id. Both modes print the same, every count matches what is left, the names match, and a second dry run finds nothing more to delete.
- held: the blog seed on a post with a newer draft, an unpublished post, a renamed post and a slug with capitals. None of them changed. For the last two, the seed also creates the launch post at the old address again, because no post has that slug. `origin/main` does the same, and the issue speaks of the post that exists.
- held: the same name twice. The blog seed writes it once. The marketing seed writes it twice with the same result, as on `origin/main`.
- held: a session lost during a run. Every refused write is named with its 403 and the exit is 1. No post changed.
- held: seeds at the same time. Together, the blog and marketing seeds both finish. Two blog seeds with no post there leave 7 posts and no doubles, each names the writes it lost, and a third run leaves all 7 alone.
- held: the waitlist rule. Capitals, a plus sign, spaces around the address and a subdomain of the test domain are found after a real sign-up. The three near misses, `me+gate-1@gmail.com`, `riverbed.test@gmail.com` and an address at `notriverbed.test` are kept. Every address that `gate-waitlist`, `gate-analytics` and `gate-account-delete` make matches.
- held: `/demo` keys during a change of view, for Outbox and Recently read. No article was marked or opened and the selection stayed. Back on the list `j`, `k`, `m`, `o` and `s` work, and Escape in the other view closes a note that was left open. Keys do get through when a script sends the click and the keys as one event, which no person can do.
- held: an article open from Recently read. The arrows page, `s` opens the note, the letters go into the note, Escape closes only the note, `m` marks it unread. After it closes, the list keys do nothing.
- held: phone width in Outbox, with the drawer open and closed.
- cleared: a text field in Outbox. `src/app/_frontend/reader/ReaderOutboxView.tsx` has none, and `src/app/_frontend/demo.tsx:1316` leaves every key in a field alone.
- cleared: the site menu open. `src/app/_frontend/demo.tsx:1312` returns before the changed line.
- cleared: a post in the trash. `src/collections/Posts.ts` does not turn the trash on, so a deleted post is gone. Its slug is also unique.
- cleared: a write that answers 200 with errors in it. The seeds write one document by its id, and a refused write of that kind answers with an error status. The fix recorded for finding 2 of review 1 covers an answer with no document.

## Verdict

**No break of MEDIUM or higher, so nothing here blocks the merge.** Two proven breaks, both LOW, for a follow-up with the open LOW findings of reviews 1 and 2.
