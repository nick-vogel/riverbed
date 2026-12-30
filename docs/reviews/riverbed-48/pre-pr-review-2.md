# Pre-PR review: riverbed#48 Share the setup that every gate copies (adversarial)

**Branch:** `riverbed-48-shared-gate-setup` vs `origin/main` (merge-base `b77962f26d47a250fd144ec7c8bfff8a90800ae9`)
**Reviewed at:** HEAD `b18b8d56e683642fd2a8f138761d1f06b1dad367` (riverbed#48 pre-PR review 1), no uncommitted changes, 44 files total, +888 / −759
**Reviewed against:** issue riverbed#48, `CLAUDE.md`, `.claude/rules/no-test-database.md`. The earlier review doc in this folder was not read, on purpose, so a finding here can repeat one there.
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (claude-opus-5-6; effort level not visible to the session), adversarial pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite on HEAD | `pnpm exec vitest run` | 131 files, 1793 tests passed |
| Setup: typecheck and lint on HEAD | `pnpm exec tsc --noEmit`, then `pnpm exec eslint .` | both exit 0 |
| Attack 1: every converted gate, live | All 35 gates of the request, site and demo suites, one at a time, against this worktree's own server, Mongo database and Mailpit | held: 35 of 35 exit 0, 891 `ok:` lines, no `FAIL:` line |
| Attack 2: a check name or detail changed | Parsed every `assert(...)` call in the changed gate files at the merge-base and at HEAD, and compared the arguments | held: 769 calls, all identical, and no call gains a printed detail |
| Attack 3: a name the conversion left undefined, or a write to the imported count | ESLint `no-undef`, `no-import-assign`, `no-redeclare`, `no-unused-vars` over the changed gate files and the shared module | held: one hit, `HTMLVideoElement` in `gate-video-embed.mjs`, a browser global inside page code |
| Attack 4: suite membership changed | Compared all four suites' member lists, base against HEAD, and the pinned list against the live one | held: 75, 16, 15 and 4 members, same names and order. All 75 reader members are pinned |
| Attack 5: a reader gate drops out when step 2 converts it | Replaced the local sign-in with the shared one in the source of all 64 reader gates that define one, then asked `readerReasons` | held: none dropped, and `codeOf` hid the shared name in none |
| Attack 6: a gate that uses the shared sign-in without declaring its mail or server | The real `lane.test.mjs` in a scratch copy holding one such gate, and the scan's selectors over three spellings | broke: finding 2 |
| Attack 7: one sign-in mail lost in `gate-opml-export` | Preload that hides one address's mail, on the merge-base gate and the HEAD gate | broke: finding 1 |
| Attack 8: one sign-in mail lost in `gate-kick-refresh` | Same preload, second reader | held: exit 1, no account left |
| Attack 9: the only sign-in mail lost in `gate-opml` | Same preload | held: exit 1 |
| Attack 10: the sign-in mail lost in a browser gate, `gate-demo-shell` | Same preload | held: exit 1, `1 failure(s)`, no account left |

**Overall:** The conversion holds. Every converted gate passes with the same checks, every suite has the same members, and each early stop that was run ends with exit code 1. Two LOW breaks remain: one gate leaves accounts in the dev database when a sign-in mail is lost, and the lane convention tests do not see a mail read that goes through the shared module. Neither blocks the merge.

## Confirmed Issues

### 1. A lost sign-in mail in `gate-opml-export` now leaves accounts behind — LOW

**Status:** fixed in `6aea589`, as finding 1 of review 1.

- **Location:** `scripts/gate-opml-export.mjs:42`
- **Attribution:** introduced. `mailedCode` throws when no code arrives (`scripts/lib/gate-setup.mjs:80`, added by `02d992d` "Share the gate setup, and keep a gate that uses it in the reader suite"). At the merge-base the same loss sent an empty code, the gate went on, and it failed inside its `try`, where cleanup runs.
- **Real-world trigger:** a developer runs the gate while mail takes more than ten seconds to arrive, for example with Mailpit or the dev server starved by another job. LOW because the gate is red either way and only fixture rows in a dev database are left.

**Evidence**

```js
const cookies = {
  reader1: await cookieLogin(emails.reader1),
  reader2: await cookieLogin(emails.reader2),
  admin: await cookieLogin(emails.admin),
}
```

The cleanup handler, `process.on('uncaughtException', ...)`, is registered about a hundred lines later, at line 147, and the `try` with its `finally` starts at line 154.

**Failure mode**: the third sign-in mail is lost. HEAD: exit 1, and the two accounts already signed in stay in `users` and `user`, with their two `session` rows. Merge-base, same loss: exit 1, and `fixtures cleaned up ... (0 left)`.

**Recommended fix**: sign in after the handler is registered.

```diff
 await clearLoginLimits(MONGO)

-const cookies = {
-  reader1: await cookieLogin(emails.reader1),
-  reader2: await cookieLogin(emails.reader2),
-  admin: await cookieLogin(emails.admin),
-}
-
 const mongo = new MongoClient(MONGO)
 await mongo.connect()
 const db = mongo.db()
@@
   await mongo.close().catch(() => {})
   process.exit(1)
 })

+const cookies = {
+  reader1: await cookieLogin(emails.reader1),
+  reader2: await cookieLogin(emails.reader2),
+  admin: await cookieLogin(emails.admin),
+}
+
 try {
   const r1 = await userIdOf(emails.reader1)
```

This exact diff was run on a scratch copy: with the mail lost it exits 1 and leaves no account, and with no mail lost all its assertions pass.

**Remediation brief**
- **Design intent:** a gate removes what it created on every path, a throw included. The shared sign-in throws on a missing mail on purpose, so a gate has to arm its cleanup before its first sign-in. `gate-opml.mjs:56`, `gate-kick-refresh.mjs:54` and `gate-poll.mjs:71` already do it in that order.
- **Full surface:** `scripts/gate-opml-export.mjs:42-46` moves to just above `try {` at line 154. No other converted gate needs it: `gate-opml`, `gate-kick-refresh`, `gate-poll` and `gate-demo-shell` arm cleanup first, and `gate-refresh` has no account cleanup on any path, at the merge-base too.
- **Must preserve:** `clearLoginLimits(MONGO)` stays before the first sign-in. The handler still exits 1. The gate's 21 checks keep their names. When the cleanup itself fails, the handler swallows that error and still exits 1, as it does today, so the rows stay in that one case.
- **Do not touch:** the throw in `mailedCode`. It is what makes a missing mail readable, and the "setup that stops early" criterion rests on it.
- **Proof:** with this worktree's Mailpit up (`pnpm mail:up`) and its dev server running with `PAYLOAD_SECRET=lane-only` and `CRON_SECRET=lane`, run `PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-48/repro/lost-mail-leaves-accounts.mjs`. It exits 1 and prints `accounts left behind: 2` now, and must exit 0 with `accounts left behind: 0` after. It removes the rows it finds.

### 2. The lane tests do not see a mail read that goes through the shared sign-in — LOW

**Status:** fixed in `3987052`, as finding 2 of review 1.

- **Location:** `scripts/lib/lane.test.mjs:581` and `scripts/lib/lane.test.mjs:630`
- **Attribution:** pre-existing, exposed. The branch does not change `lane.test.mjs`, and a lower-case `mailpit` already escaped its mail scan. The branch widens the gap: the mail read and the server calls now sit in `scripts/lib/gate-setup.mjs`, a folder the scans leave out, so a gate can read mail and call the server while naming neither address.
- **Real-world trigger:** a new gate, or one converted in step 2, passes the lane object straight on: `gateSetup(await requireLane({ server: true }))`. No gate does this today: all 18 `gateSetup` calls in the gates name `BASE`, and the six that pass a mailbox name `MAILPIT`. LOW for that reason. Upgrade to MEDIUM if a gate lands with that spelling and no `mail: true`.

**Evidence**

```js
const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b/
const USES_BASE = /\bBASE(_URL)?\b|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
```

**Failure mode**: a scratch copy of the tree got one more gate, holding `const lane = await requireLane()` and `const { cookieLogin } = gateSetup(lane)`. Both "declares it" tests passed. `requireLane` returns `mailpit` whether or not mail was declared (`scripts/lib/lane.mjs:782`), so that gate runs without the check that the mailbox and the server belong to its worktree.

**Recommended fix**: count the shared calls as uses.

```diff
-  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b/
+  const USES_MAILPIT = /\bMAILPIT(_URL)?\b|\.mailpit\b|\b(cookieLogin|signInToReader)\b/
@@
-  const USES_BASE = /\bBASE(_URL)?\b|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane/
+  const USES_BASE = /\bBASE(_URL)?\b|\bbaseUrl\(|\.base\b|\{[^}]*\bbase\b[^}]*\}\s*=\s*await requireLane|\bgateSetup\(/
```

Run in the scratch copy: both tests then fail and name the added gate, and with that gate removed the tree passes.

**Remediation brief**
- **Design intent:** `requireLane` proves only what a script declares, so an undeclared use is a silent loss of the proof. The tests exist to catch the missing declaration, and `CLAUDE.md` promises that they fail the build on a script that reads mail without declaring it.
- **Full surface:** the two selectors, `scripts/lib/lane.test.mjs:581` and `:630`. The mail selector is also read by "does not declare mail in a script that reads none" in the same block, which only gets more accurate. The shared names come from `scripts/lib/gate-setup.mjs:84` (`cookieLogin`) and `:91` (`signInToReader`); a third sign-in added there needs its name in the selector too.
- **Must preserve:** both selectors only gain an alternative, so every script they matched before still matches, and the two count floors (80 and 100) still hold. The comment above the mail selector explains why it is not a bare `/mailpit/i`, and that still applies.
- **Do not touch:** the value `requireLane` returns, and the rule that `scripts/lib` is left out of the sweeps.
- **Proof:** `node docs/reviews/riverbed-48/repro/lane-scan-misses-shared-login.mjs`. It exits 1 with `MISSES IT` lines now, and exits 0 after. Then `pnpm exec vitest run scripts/lib/lane.test.mjs` passes on the tree.

## Reviewed and Dismissed

- held: all 35 converted gates were run live, one at a time, and each one exits 0 with no `FAIL:` line.
- held: the arguments of all 769 `assert` calls are identical at the merge-base and at HEAD, and no gate whose old `assert` ignored a third argument passes one.
- held: ESLint finds no undefined name, unused import or write to an imported binding in the changed gates. Its one hit is a browser global in page code.
- held: all four suites have the same members in the same order as at the merge-base, and the pinned reader list equals the 75 live members.
- held: converting the sign-in in all 64 reader gates that define one drops none of them from the suite.
- held: `gate-kick-refresh` with its second mail lost exits 1 and removes the first reader.
- held: `gate-opml` with its only mail lost exits 1 through its cleanup handler.
- held: `gate-demo-shell` with its mail lost counts one failure, exits 1 and leaves no account.
- cleared: a member that leaves the demo suite. `scripts/lib/gate-suites.test.mjs` sets a floor of 16 and the suite has exactly 16, so one drop is red. A request or site gate has no second home, so "leaves no gate out" is red for those.
- cleared: `signInToReader` named in a comment at the end of a code line does count as a sign-in, because `codeOf` (`scripts/lib/source-scan.mjs:18`) removes only whole comment lines and block comments. No gate has one, and the effect would be an extra run, never a drop.
- cleared: `++failures` is not matched by the write scan in `scripts/lib/gate-setup.test.mjs`. No importer writes the count in any form, per the ESLint attack.
- cleared: `cookieLogin` returns an empty cookie when the server refuses the sign-in, and throws nothing. The merge-base copies did the same, and the gate's own checks then fail.
- cleared: a second sign-in for one address could read the first mail's code. Each converted gate signs in once per stamped address, and the merge-base copies had the same limit.
- cleared: two sign-ins at the same time. `gateSetup` keeps no state between calls, `scripts/lib/gate-setup.mjs:50-101`, and the shared failure count is one per process.
- cleared: gates outside the four suites (the CI steps and `MANUAL_GATES`) still hold their own `assert`, `api` and login copies. The issue gives this step the request, site and demo suites only. Neither of its two steps names these gates, so the first "done when" line stays open after step 2 unless they are added.
- not run: `gate-c-limits verify-persist`, which needs the server restarted between two runs. Its only change is `setTimeout` to the shared `sleep`, and the default `trip` mode, which makes the same change, passed.

## Verdict

Two proven breaks, both LOW, and no merge blocker. Findings 1 and 2 are follow-ups. Each has a small fix that was run in a scratch copy.
