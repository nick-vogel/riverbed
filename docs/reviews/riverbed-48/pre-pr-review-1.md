# Pre-PR review: riverbed#48 Share the setup that every gate copies, step 1

**Branch:** `riverbed-48-shared-gate-setup` vs `origin/main` (merge-base `b77962f26d47a250fd144ec7c8bfff8a90800ae9`)
**Reviewed at:** HEAD `18c7327c2826d82788052dd3d4d6211279e82ccb` (riverbed#48 Use the shared setup in the demo suite), no uncommitted changes, 40 files, +487 / −759
**Reviewed against:** riverbed#48 step 1 only, and the text of PR #49. A copy left in a gate that only the reader suite runs belongs to the next PR and is not a finding.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6, 1 code-review agent + verify pass

## What was verified and how

Live gates ran one at a time on this lane's own server, Mailpit and database, with analytics sent to a discard address.

| Check | Method | Result |
| --- | --- | --- |
| Every converted gate | one run of each of the 35 | 35 of 35 exit 0, 891 checks pass, 0 fail |
| `gate-c-limits` across a restart | `trip`, server restart, `verify-persist` | both pass |
| Check names and order | parsed every `assert` call in the 35 gates at `b77962f` and at HEAD | same calls, same order in all 35. No call has a third argument that the old local `assert` ignored |
| Copies left behind | searched the 35 gates for each function the module covers | none, except the code request in `gate-c-limits`, which gives its reason in one line |
| Unused names in the 35 gates | syntax tree scan, because lint does not cover these files | none |
| `api`, old against shared | the copy from `gate-poll` at `b77962f` and the shared one, 98 calls: 4 methods, 7 kinds of answer, with and without a token and a body | 0 differences |
| Suite members | base rule on the base tree against HEAD | reader 75 and 75, same names. Demo 16, request 15, site 4 |
| The next step's trap | replaced the local browser sign-in with the shared one in the text of the 65 reader gates that have one | 16 leave under the old rule, 0 under the new one |
| A setup that stops early | held back every sign-in mail in the 6 gates that sign in with a code | 6 of 6 exit 1 |
| A refused sign-in | answered 403 to the code in the 5 gates that sign in without a browser | 5 of 5 exit 1 |
| Can the new tests go red | broke the module, the rule or a gate in 16 ways, plus an `api` that sends every body as POST | 12 of 17 are caught. The other 5 are in finding 3 and in Test quality |
| Finding 1 | `repro/opml-export-late-mail.mjs` on both sides | base cleans up, HEAD leaves accounts |
| Findings 1 to 3, the fixes | applied `repro/recommended-fixes.patch` in a scratch checkout | each proof turns, and the 106 tests of the three files pass |
| Unit suite, types, lint | `pnpm exec vitest run`, `pnpm typecheck`, `pnpm lint` | 131 files, 1,793 tests pass. Types and lint clean |
| Static gates | `optimistic-sources`, `emdash-oracle`, `module-boundary`, `capture-consumers` | 4 of 4 pass |
| CI on PR #49 | read the run for `18c7327` | **red**: `gate-poll` threw in `request (1)`. See Needs Further Investigation A |
| `gate-poll` again | 3 more runs | 3 of 3 pass, 32 checks each |
| The new tests at the base | not run: the module they import does not exist there | the broken versions above stand in for it |
| The whole reader suite | not run: only 2 of its 75 members changed, and both ran | not covered here |

**Overall:** The shared module behaves as the copies did, apart from the changes the PR names and finding 1. No failure path that was forced here ends with exit code 0. There are four LOW findings and none higher. The PR's CI run is red on a cause that is not proven, so it needs a green run before a merge.

## Approach decisions

- A gate registers its cleanup before its first sign-in, because a sign-in can now throw. `gate-poll`, `gate-kick-refresh`, `gate-opml` and `gate-demo-shell` already do.
- The convention scans in `lane.test.mjs` find a use by its name in the gate's source. A shared helper that does the use for the gate is added to the scan by name, as `readerReasons` does with `signInToReader`.

## Confirmed Issues

### 1. The OPML export gate leaves its test accounts behind when a later sign-in mail is late — LOW

**Status:** fixed in `6aea589`.

- **Location:** `scripts/gate-opml-export.mjs:42`
- **Attribution:** introduced. At `b77962f` the local `login` posted an empty code and went on, so the gate failed later, where its cleanup runs.
- **Real-world trigger:** the first reader signs in, and the mail for the second reader or the admin takes more than 10 seconds, on a busy machine for example. LOW because the gate still exits 1, and what stays is test accounts in a lane or CI database, which `scripts/purge-gate-residue.mjs` can remove.

**Evidence**

```js
const cookies = {
  reader1: await cookieLogin(emails.reader1),
  reader2: await cookieLogin(emails.reader2),
  admin: await cookieLogin(emails.admin),
}
```

The `uncaughtException` handler that calls `cleanup()` is registered about 100 lines later, at line 147.

**Failure mode**: `cookieLogin` now throws when no code arrives. The throw comes before the handler exists, so nothing removes the accounts already made. With the second mail held back, HEAD exits 1 and leaves 1 `users` row, 1 `user` row and 1 `session` row. The base exits 1 and leaves none.

**Recommended fix**: sign in after the handler is registered. This is in `repro/recommended-fixes.patch`.

```diff
@@ await clearLoginLimits(MONGO)
-const cookies = {
-  reader1: await cookieLogin(emails.reader1),
-  reader2: await cookieLogin(emails.reader2),
-  admin: await cookieLogin(emails.admin),
-}
-
 const mongo = new MongoClient(MONGO)
@@ process.on('uncaughtException', async (e) => {
   process.exit(1)
 })
 
+const cookies = {
+  reader1: await cookieLogin(emails.reader1),
+  reader2: await cookieLogin(emails.reader2),
+  admin: await cookieLogin(emails.admin),
+}
+
 try {
```

**Remediation brief**

- **Design intent:** this gate makes three accounts, and its own `cleanup` finds them by email. `cleanup` needs the Mongo handles and the lists of created ids, so it can only be registered after those exist. Every path after the first account exists must reach `cleanup`.
- **Full surface:** `scripts/gate-opml-export.mjs:42` (the block that moves) and `:147` (the handler it moves below). The other gates that use `cookieLogin` or `signInToReader` need no change: `gate-poll`, `gate-kick-refresh`, `gate-opml` and `gate-demo-shell` register their cleanup first, and `gate-refresh` never removed its accounts on a failed setup.
- **Must preserve:** `clearLoginLimits(MONGO)` runs before the first sign-in. The order of the three sign-ins. The 21 checks of the gate, with the same names. Exit code 1 when a mail is missing. If `cleanup` itself fails in the handler, the handler still exits 1 and the first error is already printed.
- **Do not touch:** the `finally` block and its residue check.
- **Proof:** with this lane's server and Mailpit up, `node docs/reviews/riverbed-48/repro/opml-export-late-mail.mjs`. It exits 1 now and 0 after the fix. Then `node scripts/gate-opml-export.mjs` passes with 21 checks.

### 2. The check that a gate declares its mail and server use does not see a use through the shared module — LOW

**Status:** fixed in `3987052`.

- **Location:** `scripts/lib/lane.test.mjs:581` and `:630`
- **Attribution:** introduced. The patterns are older, but the mail read and the server calls lived in each gate until this branch moved them out of the scan's reach.
- **Real-world trigger:** the next PR converts the reader gates. A gate written as `gateSetup(lane)`, or with a lower-case `mailpit`, and without `mail: true`, passes this test. No gate on this branch does that. LOW, capped: upgrade to MEDIUM if a converted gate reads mail without `mail: true`. To check, compare `git grep -lE "cookieLogin|signInToReader" -- 'scripts/gate-*.mjs'` with `git grep -lE "mail: true" -- 'scripts/gate-*.mjs'`.

**Evidence**

```js
const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b/
const USES_BASE = /\bBASE(_URL)?\b|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
```

**Failure mode**: `requireLane` returns the mailbox address even when mail was not declared, so such a gate works. It skips the proof that the mailbox belongs to this lane, and can then read another lane's mail. With `mail: true` removed from `gate-poll`, the test fails on the gate as written today. It passes when the same gate hands over the lane object or uses a lower-case `mailpit`. A gate with `gateSetup(await requireLane())` skips the server proof in the same way.

**Recommended fix**: this is in `repro/recommended-fixes.patch`.

```diff
-  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b/
+  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
```

```diff
-  const USES_BASE = /\bBASE(_URL)?\b|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
+  const USES_BASE = /\bBASE(_URL)?\b|\bgateSetup\(|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
```

**Remediation brief**

- **Design intent:** each script declares what it needs in its `requireLane` call, and each declaration buys one live proof. This test finds a script that forgot one, from its source alone, so every way to use the mailbox or the server has to be a name the scan knows.
- **Full surface:** the two patterns above, and the comment at `scripts/lib/lane.test.mjs:573` that says "THREE spellings", which becomes four with the shared sign-ins.
- **Must preserve:** the third test of that block, which fails a script that declares mail and reads none. The floors of 80 and 100 scripts. `lane-mailpit.mjs` and `lane-info.mjs` stay out of the mail list.
- **Do not touch:** `requireLane` in `scripts/lib/lane.mjs`. A missing `mailpit` in `gateSetup` already stops the gate with an error.
- **Proof:** `node docs/reviews/riverbed-48/repro/lane-scan-gaps.mjs` exits 1 now and 0 after the fix. `pnpm exec vitest run scripts/lib/lane.test.mjs` passes before and after.

### 3. The module's tests still pass when it reads another person's mail or sends the wrong method — LOW

**Status:** fixed in `7ced2cf`.

- **Location:** `scripts/lib/gate-setup.test.mjs:33`, `:34`, `:55` and `:202`
- **Attribution:** introduced, the file is new.
- **Real-world trigger:** a later edit to the mail search or to `api`, which most gates will share after the next PR. The live gates catch a wrong method. A search without the address takes the newest code in the mailbox, which is usually the right one, so it would show up as a rare failed sign-in.

**Evidence**

```js
seen.push({ path: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) })
if (req.url.startsWith('/api/v1/search')) return res.end(JSON.stringify({ messages: mail }))
const setup = () => gateSetup({ base, mailpit: base })
const writes = /\bfailures\s*(\+\+|[-+]=|=[^=])/
```

**Failure mode**: all tests stay green with each of these four changes:

1. In `gate-setup.mjs`, `query=to:${encodeURIComponent(email)}&limit=5` becomes `limit=5`.
2. In `gate-setup.mjs`, `${mailpit}/api/v1/search` becomes `${base}/api/v1/search`.
3. In `gate-setup.mjs`, `api` sends `method: body ? 'POST' : method`.
4. In `gate-pages.mjs`, a line `++failures` is added. It throws only in a run that fails, which is what the last test exists to prevent.

**Recommended fix**: this is in `repro/recommended-fixes.patch`.

```diff
-    seen.push({ path: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) })
-    if (req.url.startsWith('/api/v1/search')) return res.end(JSON.stringify({ messages: mail }))
+    seen.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) })
+    if (req.url.startsWith('/mailbox/api/v1/search')) {
+      const query = new URL(req.url, base).searchParams.get('query')
+      return res.end(JSON.stringify({ messages: query === `to:${EMAIL}` ? mail : [] }))
+    }
@@
-const setup = () => gateSetup({ base, mailpit: base })
+const setup = () => gateSetup({ base, mailpit: `${base}/mailbox` })
@@
     expect(seen[1].auth).toBeUndefined()
+    await api('PATCH', '/feeds/1', { body: { title: 'x' } })
+    expect(seen[2]).toMatchObject({ method: 'PATCH', path: '/api/feeds/1', body: { title: 'x' } })
@@
-    const writes = /\bfailures\s*(\+\+|[-+]=|=[^=])/
+    const writes = /(\+\+|--)\s*failures\b|\bfailures\s*(\+\+|--|[-+*/]=|=[^=>])/
```

**Remediation brief**

- **Design intent:** one small server stands in for the app and for Mailpit. It has to answer as Mailpit does, only for the address asked for, or the tests cannot tell one person's code from another's.
- **Full surface:** the four places above, all in `scripts/lib/gate-setup.test.mjs`. The child process test at the end of "how a gate ends" has its own empty mailbox and needs no change.
- **Must preserve:** all 13 tests of the file, the 10 second total in "gives up after ten seconds", and the "WHAT THIS CANNOT OBSERVE" comment. `failures === 0` in a gate's summary is not a write.
- **Do not touch:** `scripts/lib/gate-setup.mjs`. Its code is right.
- **Proof:** make each of the four changes above in turn, run `pnpm exec vitest run scripts/lib/gate-setup.test.mjs`, then undo it. Each run passes now and fails after the fix.

### 4. Comment hygiene — LOW

**Status:** fixed in `0a9b64d`.

- `scripts/lib/gate-setup.mjs:24` — "The exit code no longer depends on a summary." → "It sets the exit code too, so a gate with no summary still fails."
- `scripts/lib/gate-suites.mjs:76` — "A comment does not count, so naming it in prose is safe." → "A comment on its own line does not count. One after code on the same line does." (`readerReasons('const x = 1 // signInToReader')` answers `navigates: true`.)
- `scripts/lib/gate-setup.test.mjs:16` — "`clearLoginLimits` needs a real Mongo, so those two gates are its only cover." → "`clearLoginLimits` needs a real Mongo, so only the gates that call it cover it." (Nine gates call it.)
- `scripts/lib/gate-suites.test.mjs:88` — "still holds every gate it held before, because one that drops out does so with no error" → "still holds every gate it held on 2026-12-28". (A gate that only the reader suite runs already fails the "leaves no gate out" test when it drops out. Only `gate-demo-shell` and `gate-demo-reading` would leave unseen, because the demo suite runs them too.)

## Needs Further Investigation

### A. Why `gate-poll` failed in CI on this branch

**Status:** answered on 2026-12-28. The cause is in the dev server that CI starts, not in this branch. Nitro's internal proxy reuses a connection that the app worker closes after 5 idle seconds, so the read right after the gate's 6 second cron run can get a 500 page (`read ECONNRESET`). It showed on 2 of 3 runs of `18c7327`.

The `request (1)` job for `18c7327` ended with `Cannot read properties of null (reading 'lastStatus')`, after "shared feed: run 2 fetched the feed again in full". One of three feed reads sent together, the one for the discovered feed, came back with a body that is not JSON.

This branch is not a likely cause, but that is not proven. The shared `api` gave the same result as the old copy on 98 of 98 calls, including broken bodies. The sign-ins had already worked, and `gate-poll` passed 4 of 4 runs here. The last run on the previous branch (`cc814e8`) passed the same gate. CI does not print the server log when a gate fails, so the status of that answer is unknown.

- **What clears it:** a green rerun of the job.
- **What would explain it if it comes back:** print the status in `getFeed` when `json` is null, and print `/tmp/dev.log` when the request job fails.

## Reviewed and Dismissed

- `cookieLogin` returns an empty string when the sign-in is refused — the old copies did the same, and all 5 gates that use it exit 1 with a refused sign-in.
- A failed check that a gate prints for itself no longer counts — every `failures += 1` became `countFailure()`, and a test guards it.
- `gateSetup` without `mailpit` — the sign-in stops with "Failed to parse URL", so it cannot pass by accident.
- `gate-refresh` can throw with its fixture server open — an uncaught throw still ends the process with exit code 1, seen in the run with no mail.
- The list of 75 names repeats the "leaves no gate out" test — not for the two demo gates, which only the list protects, and riverbed#48 asks for it.
- The demo suite's member test is only a count — it is older than this branch, the suite takes its members by file name, and the floor of 16 is today's exact number.
- `gate-feed-cascade` and `gate-probe` open a second Mongo connection to clear the limits — it closes right away.
- `sendOtp` in `gate-c-limits` — it needs the raw request, and the comment gives the reason.

## Minor / nits

- When the code is refused, the gate fails later with an unrelated message, such as "A subscribed to the shared feed (not-queued: unauthorized)". A throw in `cookieLogin` that names the status would read better.

## Test quality

- **Tests added:** 13 in `gate-setup.test.mjs` and 8 cases in `gate-suites.test.mjs`.
- **Against the base:** not run, because the module does not exist there. 12 of 17 deliberate breaks turn a test red. Of the other 5, four are finding 3. The fifth is a sign-in that never opens the login page, which the file leaves to `gate-demo-shell`.
- **Tautologies:** none found.
- **Removal tests:** none.

## Before opening the PR

PR #49 is already open.

- **CI readiness:** types, lint, unit, build, app and two of the three request jobs are green. `request (1)` is red, and so is the required `checks` job.
- **Commit hygiene:** four commits, one per suite, plus the module. The review folder is the only uncommitted change.
- **Likely reviewer asks:** the reason for the red CI job.

## Verdict

**Ready with follow-ups, once CI is green.** No finding is MEDIUM or higher. The red CI job blocks the merge until a rerun passes or its cause is known. Finding 2 is best fixed before the next PR converts the reader gates, because that PR is where it could start to matter. Findings 1, 3 and 4 can be follow-ups.
