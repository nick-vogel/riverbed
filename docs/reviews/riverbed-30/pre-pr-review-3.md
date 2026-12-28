# Pre-PR review: riverbed#30 Remove finished migrations and unused script code (adversarial)

**Branch:** `riverbed-30-finished-scripts` vs `origin/main` (merge-base `2679983b3bb3dacdb4dd9fbbeb12afe4a2d4dae3`, `Merge pull request #24 from nick-vogel/riverbed-22-derived-state-effects`)
**Reviewed at:** HEAD `272092d0a707cf5260a021286eea4599d9dd827a` (`riverbed#30 pre-PR review 2`) + 0 files with uncommitted changes, 66 files total, +500 / -1371
**Reviewed against:** `nick-vogel/riverbed#30` ("Remove finished migrations and unused script code"), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2026-12-28
**Reviewer:** Claude Opus 5.6 (effort level not visible to the session), adversarial pass

## What was verified and how

Live gates ran against this lane's own dev server, Mailpit and database, one run each unless the row says otherwise.

| Check | Method | Result |
| --- | --- | --- |
| Setup: unit suite | `pnpm exec vitest run` on the branch head | 122 files, 1738 tests passed |
| Setup: lint and types | `pnpm lint`, `pnpm typecheck` | no findings |
| Setup: script syntax | `node --check` on every added or modified `.mjs` under `scripts/` | all parse |
| Setup: em-dash oracle | `node scripts/gate-emdash-oracle.mjs` | passed |
| Attack 1: the reader suite loses a member | Both selection regexes run over the base and the head `scripts/` folders | held: 75 and 75, none lost |
| Attack 2: `--fast` loses a member without `alwaysRun` | The same script with each side's own timings file and its own override table | held: 57 and 57, none lost |
| Attack 3: the hard-coded module list is weaker than the plan list | The two lists compared, then the gate run on manifests missing `ReaderRow.tsx` and `mutationKeys.ts` | held: same 12 names, both manifests fail AC 1(e) |
| Attack 4: the inlined brand colours change an asset | `gen-brand-assets.mjs` run in base and head copies, `diff -rq` on `public/` | held: byte-identical |
| Attack 5: the new fixture-hit assertion fails when the feed already exists | `gate-kick-failure.mjs` run on a database that already held the feed, then the base version of the gate | held: 1 hit. Case 7 is red on both versions, see below |
| Attack 6: `gate-read-model` stops proving Recently Read | `pnpm gate gate-read-model` | held: 10 assertions passed |
| Attack 7: `gate-folders` depended on the removed user lookup or migration | `pnpm gate gate-folders` | held: 16 assertions passed |
| Attack 8: `gate-post-limit` needed its retry | `pnpm gate gate-post-limit` | held: 20 assertions passed |
| Attack 9: a stale toast satisfies or breaks `gate-optimistic-mark` | `pnpm gate gate-optimistic-mark` | held: 35 assertions passed |
| Attack 10: a stale toast satisfies or breaks `gate-optimistic-save` | `pnpm gate gate-optimistic-save` | held: 93 assertions passed |
| Attack 11: a claim left by a run seconds earlier throttles `gate-kick-outcome-latency` | `pnpm gate gate-kick-outcome-latency`, twice back to back | held: 15 assertions passed both times |
| Attack 12: `gate-feed-health` needed its second page load or the id fallback | `pnpm gate gate-feed-health` on a new empty database | held: 61 assertions passed |

**Overall:** No attack produced a wrong result that this branch causes. The suite keeps every member, the rewritten checks still go red when they should, and every changed gate that was run passes, apart from case 7 of `gate-kick-failure`, which is also red with the base version. Attacks 5 to 12 cover the gates whose logic changed. The gates whose only change is a dropped `mode` field were cleared by reading, not run.

## Confirmed Issues

None.

## Reviewed and Dismissed

- held: reader suite membership is 75 on both sides with none lost. The selection rule lines are identical, and the only deleted gate, `gate-reddit-migration.mjs`, was never a member.
- held: the `--fast` subset is 57 on both sides. `gate-refresh-read.mjs`, the one `alwaysRun` entry, is recorded at 29,292 ms against a 30,000 ms budget, so it stays selected today. A later recording above the budget would drop it from `--fast` only. The full suite is unaffected.
- held: `REQUIRED_MODULES` in `scripts/gate-module-boundary.mjs` names the same 12 paths the phase file listed, and a manifest missing either tested module fails the gate.
- held: `gen-brand-assets.mjs` writes byte-identical files before and after.
- held: the new `fixtureHits > 0` assertion in `scripts/gate-kick-failure.mjs:157` passes when the feed row is left over from an earlier run, because `src/lib/feedActions.ts:96` fetches before it looks for an existing row. Case 7 of the same gate failed in the one head run (3 assertions) and in the one base run (2 assertions). The branch changes no line of case 7, so this is pre-existing and untouched. The cause was not established.
- held: `gate-read-model.mjs` proves an item marked read enters Recently Read, leaves it when marked unread, and enters it through a bulk mark.
- held: `gate-folders.mjs` passes without the migration section, the user lookup and the working-directory change.
- held: `gate-post-limit.mjs` passes without the retry. Its feeds come from a local fixture server, so the live-publisher failure the retry covered no longer applies.
- held: `gate-optimistic-mark.mjs` passes. Both failure cases and the auto-mark case start with a full page load, which clears earlier toasts.
- held: `gate-optimistic-save.mjs` passes. Each removed toast wipe sits beside an `openReader()`, which is a full page load.
- held: `gate-kick-outcome-latency.mjs` passes twice in a row. It still clears its own feed's claim at line 217 before the measured tap.
- held: `gate-feed-health.mjs` passes on an empty database. The run on the lane's existing database was stopped before the end: its scheduled poll was working through Reddit fixtures left by earlier gate runs at one a minute. No assertion had failed by then.
- cleared: `scripts/lib/precondition.mjs:44`, a failed fixture check in `gate-ribbon.mjs` throws, so the exit block the branch removed could not be reached.
- cleared: `scripts/lib/lane.mjs:721`, the lane check registers the gates' admin on an empty database, so the first passwordless user in `probe-auth.mjs` could never be the first user. The probe could not pass, as the ticket says.
- cleared: `scripts/gate-account-delete.mjs:41` and `scripts/gate-account-prefs.mjs:45`, every entry in both case tables has a `run` function, so the removed not-implemented branch was unreachable.
- cleared: `scripts/_fixture-cleanup.mjs:91` and `:151`, no caller in `scripts/` or `src/` passes `mongoUrl` or `quiet`, so no cleanup now reaches a different database.
- cleared: `scripts/lib/lane.mjs:54`, nothing imports the three dropped re-exports from `lane.mjs`. The unit test imports them from `mongo-url.mjs`.
- cleared: `scripts/lib/emdash-oracle.mjs:61`, nothing outside the module uses `BASE_REFS`, `SOURCE_SCOPE` or the `baseRefs` option.
- cleared: `src/app/_frontend/reader.tsx:5482`, `add-feed-button` is the only add-feed test id in `src/`, so the dropped `sidebar-add-feed` selector matched nothing.
- cleared: `src/collections/Subscriptions.ts`, the collection has no `mode` field, so dropping it from fixtures changes no stored data. `scripts/access-matrix.mjs:155`, `:156` and `:660` still send it. That is harmless leftover, and no assertion reads it.
- cleared: `scripts/gate-reader-suite.mjs:239`, the member floor is a constant 60, so a stray environment value can no longer change it. The suite has 75 members.
- cleared: `src/payload-types.ts:563`, the generated comment matches the new description at `src/collections/CaptureTemplates.ts:50`. The type generator itself was not run.
- cleared: `docs/plans/`, `docs/specs/` and `docs/review-findings.md`, the only places that still name the six deleted scripts. They are records of finished work. No workflow, package script, lane doc or `CLAUDE.md` tells anyone to run one.

## Verdict

No proven break. Nothing here blocks the PR.
