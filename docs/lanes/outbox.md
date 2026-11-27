---
updated: 2026-07-27
lane: outbox
branch: fix/outbox-failure-ux
---

# Lane brief — outbox failure UX

**No `status:` frontmatter on purpose.** That field is machine-read off `docs/HANDOFF.md` by
`run-pipeline-loop.sh` and means "the loop may continue". A lane brief carrying it is a trap. This
file is human-only, and it is DELETED in the PR that merges this lane.

Written for a session with ZERO memory. Nothing here has been started: this is the brief, not a
progress report. It is a NEW lane and must not disturb the others in this repo.

## What this lane is, and what it must stay away from

One reported defect with two halves, Asana `1216863925152767`. Nick, 2026-07-27:

> "there was a failure in our testing as we ingested an outbox item, but there was no reason given
> and I could not adjust the article to allow it to work."

**Stay out of `src/app/_frontend/reader.tsx` beyond the outbox panel.** Another session is actively
building the background-poll project on `feat/background-poll-refresh` (probe endpoint and probe
polling loop already committed) and it works in that file. The outbox panel is around
`reader.tsx:2950-3070`; the poll work is elsewhere in the same file. Coordinate or rebase rather
than assuming.

**Production is v1.2.0.** Deploys fire on publishing a GitHub Release, never on a merge, so nothing
merged here is live until someone cuts one. `main` already carries #19 and #20 unreleased.

## Lane setup — ALREADY DONE, do not redo

Worktree `~/Desktop/JavaScript/riverbed-outbox`, branch `fix/outbox-failure-ux` off `origin/main`
at `5a1b3f2`. Deps installed. `.env` points at `mongodb://localhost:27019/riverbed_outbox` (cloned
from `riverbed`) with `SMTP_PORT=1031`. Mailpit container `riverbed-outbox-mailpit` on 1031/8031.

Start the dev server on **3500** and pass all three variables to every gate and probe:

```bash
cd ~/Desktop/JavaScript/riverbed-outbox
pnpm dev --port 3500
# then, for anything else:
BASE_URL=http://localhost:3500 MAILPIT_URL=http://localhost:8031 MONGODB_URL=mongodb://localhost:27019/riverbed_outbox
```

They default INDEPENDENTLY, so a partial set points a destructive script at one install while
asserting against another. That has happened in this repo and wiped a neighbouring lane's fixtures.

Two costs an hour each if you skip them: repeated gate runs exhaust the OTP rate limit and the
failure looks like a broken redirect, cleared with
`docker exec riverbed-mongo-1 mongosh --quiet riverbed_outbox --eval 'db.rateLimit.deleteMany({}); db.authOtpCounters.deleteMany({})'`;
and **never delete `matrix-admin@riverbed.test`**, since gates bootstrap through it and
`/api/users/first-register` only succeeds on an EMPTY users collection.

Teardown when it merges: `git worktree remove ../riverbed-outbox`, `docker rm -f
riverbed-outbox-mailpit`, drop `riverbed_outbox`, delete the branch local and remote.

## Half 2 — PROVEN, structural, and the bigger design call

**A stranded capture is unreadable by construction.** `src/app/app-reader.outbox.ts` builds each
outbox row from `id, itemId, title, why, status, savedAt, errorReason, feedTitle, faviconUrl,
bodyTemplateFallback`. It **never sends `renderedMarkdown`**. So the reader has no capture content
to display even if it wanted to, and there is no edit affordance anywhere. That is exactly why the
article could not be adjusted.

Sending the content is easy. **Editing is a real product decision, so get it settled before
building:** the markdown is RENDERED AT READ TIME from the user's template (that is the whole point
of the capture-format design, so template changes reach already-pending entries). An "edit the
article" feature therefore has to be one of:

- a per-save override stored on the `saves` row, which permanently opts that entry out of template
  re-rendering, or
- no per-entry edit at all: the user fixes the template or the source item, and the entry
  re-renders.

These are very different features. Do not pick one silently.

## Half 1 — needs a REPRODUCTION; code inspection already failed to explain it

The path reads correct end to end, which is why this needs running rather than reading:

- plugin `src/sync/runSync.ts:95-105` catches a write failure and calls
  `deps.outbox.reportError(item.id, reasonOf(e))`
- `reasonOf` returns `e.message`, else `String(e)`
- the server route `src/app/app-outbox.$id.error.ts:35` **requires a non-empty reason** and 400s
  without one
- `src/app/app-reader.outbox.ts:72` derives `status = save.syncError ? 'error' : 'pending'`

That last line is the tell: **a row showing `error` ALWAYS carries a reason.** So what Nick saw was
almost certainly a row still reading **pending**, not an error row with a blank message. The failure
never got recorded at all.

Two candidates, indistinguishable without a repro:

1. `reasonOf` produced an empty string (an `Error` with no message) → server 400 → nothing stored.
2. The `reportError` call itself failed and was swallowed into `deps.log?.()` at `runSync.ts:103`,
   which the user never sees.

**A note on my own error, because it will save you the same one:** I first reported `reportError`
had zero callers. That was wrong — I grepped `src/*.ts`, which does not recurse into `src/sync/`.
It is called. Do not re-derive the false version.

### How to reproduce without Obsidian

`runSync` takes injected `deps`, so drive it against this lane's REAL API with a vault fake whose
`create` throws. That exercises `reportError` and the server route for real. The plugin repo is
`~/Desktop/JavaScript/obsidian-riverbed` and already has vault fakes in its tests.

The cleanest natural trigger, if you want the failure to arise rather than be injected: point the
destination folder at a path that is an existing **FILE**. The plugin's `src/sync/types.ts`
documents that `createFolder` must THROW in exactly that case, and calls that distinction "the whole
contract".

Watch for: does the row flip to `error`, and does a reason land in `saves.syncError`?

## REPRODUCTION RESULTS (2026-07-27) — the cause is not a missing reason

Driven with the REAL `HttpOutboxGateway` and `SyncRunner` against this lane over HTTP, using an
`obsidian` shim that reproduces the two behaviours the client depends on (`requestUrl` throws on
non-2xx unless `throw: false`; `json` is a getter that parses on access). Harness lives in the
plugin repo at `tests/repro/`.

**The error-report path WORKS.** A forced write failure put the reason on the save
(`saves.syncError`), and the reader's outbox panel polls every 4 seconds
(`reader.tsx:1164`), so it surfaces live without a reload. `status` is derived as
`syncError ? 'error' : 'pending'` and `errorReason` is the same column, so **a row showing
"Failed" always carries a reason by construction**. There is no missing-reason bug on that path.

**What was actually seen was a PENDING row.** Zero saves in the database have ever carried a
`syncError`. A pending row renders a clock icon and the word "Pending" and nothing else, because
pending is not an error state. So:

> **An entry that can NEVER sync is visually identical to one that simply has not synced yet.**

That single fact explains the whole report: no reason (none was recorded, because nothing failed
in a way the server was told about), and no way to adjust the article (content is not sent to the
reader at all — see half 2).

**The mechanism that produces a permanently unsyncable entry, found while reproducing.**
`suggestedFilename` is written ONLY by `app-save.ts:159`. `Saves.ts:64` declares it as a plain
optional text field with no default and no `required`. Any save created by another path (the
Payload REST API, the admin panel, a gate fixture, a migration, a future code path) therefore has
none — and `GET /app-outbox` serves it anyway (`app-outbox.ts:167` passes the column straight
through). The plugin then rejects it at `runSync.ts:88` as
`malformed outbox entry: renderedMarkdown or suggestedFilename is not a string`, on every poll,
forever. Two such rows exist in the local dev database, both `matrix test why-line`
access-matrix residue.

**What is therefore worth fixing, in priority order:**

1. **Make "stuck" visible.** A pending entry that has been failing, or that is structurally
   unsyncable, must not render as ordinary Pending. This is the actual reported defect.
2. **Refuse to serve an unsyncable entry**, or give it a filename at read time. Serving a row the
   only client can never accept is the underlying fault; the reader could equally flag it, since
   the server knows the column is empty before it sends it.
3. **Send the capture content** so a stranded entry can be read (half 2 below).

**`outboxClient.ts` has ZERO test coverage** — no test in the plugin repo touches it. The repro
harness is the first thing to exercise it against a real server and is worth promoting into a
real test rather than deleted.

**A trap in the harness, recorded so it is not rediscovered:** Vite statically replaces
`process.env.BASE_URL` with its own base (`'/'`), so a test reading that variable silently gets
`/` and every request resolves to a relative URL. Name the variable anything else.

## The fix, once the cause is known

Whatever the repro shows, two things are almost certainly wanted:

- **A failed ingest must never look merely pending.** If the report cannot land, the plugin still
  has to surface it locally rather than only `deps.log`.
- **An empty reason must not silently vanish.** Either the plugin substitutes a fallback string, or
  the server accepts the report and records a generic reason, but a 400 that no one sees is the
  worst of the three.

## Gating

Both halves are user-visible, so gate them. `scripts/gate-outbox-view.mjs` is the adjacent suite and
must stay green. Every new assertion gets **mutation-tested**: revert the fix, re-run, confirm it
fails, restore.

**A kill only counts if it fails for the RIGHT reason.** In the batch before this one, two mutants
"died" because a *precondition* failed first and the assertion under test never ran. Diff the
mutant's FAIL list against the baseline's and confirm the named assertion is the one that broke.

`pnpm lint` no longer exists (the unrunnable scripts were removed in #18). **No `gate-*.mjs` runs in
CI** — CI is typecheck, unit tests, build, a dev-server boot probe, `access-matrix.mjs` and
`check-indexes.mjs`. Every gate here is a local pre-merge instrument only.

## Next action

`/eng:create-spec` is NOT needed for half 1 (a recorded defect, same call as PR #4, #16 and #20).
**Half 2 may need one**, because the edit-vs-template question above is a product decision rather
than a bug fix — settle it with Nick first, then decide.

Reproduce, fix, gate, then `/eng:commit` and `/eng:review-code`. Continuous mode is **not**
authorized.
