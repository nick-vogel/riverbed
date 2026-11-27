---
title: "Phase 3: the creation-time gap, the collection default and the add path"
status: approved
spec: ../../specs/poll-cycle-per-feed-jitter.md
phase: 3
jira: RVBD-96
created: 2026-08-26
updated: 2026-08-27
---

# Phase 3: the creation-time gap, the collection default and the add path

Two independent creation paths stop writing a value that makes a new feed read as immediately due.
`Feeds.nextDueAt` gains a `defaultValue` covering any create that writes nothing, and
`addFeedForUser`'s flat `+60m` gains the jitter so a large OPML import does not form a permanent
batch.

Depends on phase 1 (`pollJitterMinutes`). Independent of phase 2's code, but sequenced after it so
phase 2's negative control ran against a tree where `pollFeeds.ts` was the only dirty file.

## AC ledger

| AC | Owned here | Proven by |
|---|---|---|
| 11 | Yes | Steps 1 and 2. The field gains a `defaultValue` function, not a `beforeChange` hook, and the exported function is tested directly against Payload's real argument shape. |
| 12 | Yes | Step 5. `pnpm generate:types` then `git diff --exit-code src/payload-types.ts` exits 0. |
| 13 | Yes | Steps 3 and 4. `addFeedForUser`'s non-Reddit arm jitters on `canonicalUrl`; the existing assertion survives and one new assertion is added. |

## Spec correction owned by this phase

**FR-B4's premise is false on `payload@4.0.0-canary.27`. Nick decided option (a) on 2026-08-26.**

The spec's FR-B1 and AC 11 seed the collection default on `data?.canonicalUrl`, and FR-B4 names
`req?.data?.canonicalUrl` as a fallback with an unjittered `+60m` as a second fallback. The spec
lists this as its one open question, with "the named test in AC 11 is what decides it".

It was decided at plan time instead, by reading the installed framework. Verified in this worktree
against `payload@4.0.0-canary.27`, in three independent places:

| Evidence | What it shows |
|---|---|
| `node_modules/payload/dist/types/index.d.ts`, type `DefaultValue` | The argument object is `{ locale?, req, user }`. There is no `data` property, so `defaultValue: ({ data }) => ...` does not typecheck, and AC 18 requires a green typecheck. |
| `node_modules/payload/dist/fields/getDefaultValue.js` | It calls `defaultValue({ locale, req, user })`. `data` is never passed at runtime either. |
| `node_modules/payload/dist/utilities/addDataAndFileToRequest.js` and `handleEndpoints.js` are the only assignments to `req.data`; `collections/operations/local/create.js` never sets it | `req.data` is REST-only, so it is absent on a Local API create. |

So the fallback chain is not a fallback, it is the only branch on every path that matters. A Local
API create has neither key. An admin-panel create has neither either, because the prefill is
computed at form-init time, before any `canonicalUrl` has been typed. Only a REST
`POST /api/feeds`, which is admin-only, would populate `req.data`.

**The decision.** Keep the `defaultValue` mechanism, so FR-B2 stands and no hook is introduced, and
**drop the jitter from it**. The default becomes a flat, unjittered `+60m`.

**Why this is still the right shape.**

- It fixes the defect story S5 rests on. The live bug is that `nextDueAt` is null and the due query
  treats a null as due (`or: [{ nextDueAt: { less_than_equal: now } }, { nextDueAt: { exists: false } }]`),
  so a feed created by a bypass path joins whatever cycle runs next. A flat `+60m` removes that
  entirely.
- The dispersion is delivered by `addFeedForUser` (AC 13), which carries the real add and OPML
  volume. The default is the backstop FR-B1 and S11 describe, not the mechanism.
- `defaultValue` still fires only when the field is absent from the incoming data and absent from
  the stored document, so `addFeedForUser`'s explicit stamp stays authoritative with no coordination
  between the two, an already-stamped document is never re-defaulted on any operation, and it still
  surfaces as a prefilled value in the admin panel. All three of FR-B2's reasons survive. See
  docblock requirement 2 in Step 1 for the exact firing condition, which is not "creates only".

**What must change in the criterion.** AC 11's named test and its three-row fixture table both
assume a jittered default. Neither survives, and Step 2 replaces them with a test written against
Payload's real argument shape, so it cannot pass vacuously against an argument the framework never
supplies. That vacuous pass was the real hazard: the spec's test would have gone green while the
product ignored the seed entirely.

## Steps

### Step 1: `Feeds.nextDueAt` gains an exported `defaultValue` function

**Files touched:** `src/collections/Feeds.ts`

Replace `{ name: 'nextDueAt', type: 'date', index: true }` with a field carrying a `defaultValue`,
and export the function so the test can invoke it directly:

```ts
// `DefaultValue` joins the existing `import type { CollectionConfig } from 'payload'`.
// Derived from the framework's own type rather than hand-copied, so the shape cannot
// drift from `payload`'s if a later canary changes it.
type NextDueAtDefaultArgs = Parameters<Extract<DefaultValue, (...args: never[]) => unknown>>[0]

// Exported so `Feeds.defaultValue.test.ts` can invoke it directly. The field
// keeps `type: 'date'` and `index: true` and must NOT become a required field.
export const nextDueAtDefault = (_args?: NextDueAtDefaultArgs): string =>
  new Date(Date.now() + 60 * 60 * 1000).toISOString()
```

used as `{ name: 'nextDueAt', type: 'date', index: true, defaultValue: nextDueAtDefault }`.

**Take Payload's real argument object, and read none of it.** Those are two different statements and
both are load-bearing. It accepts the argument because that is what the framework passes and what
Step 2's tests invoke it with; a literal zero-argument `(): string =>` makes test 2b's
`nextDueAtDefault({ req, user })` fail to compile with `error TS2554: Expected 0 arguments, but got
1`, which would fail `pnpm typecheck` and therefore Step 6 and AC 18. It reads none of the argument
because, per the correction above, on canary.27 that object is `{ locale?, req, user }` and carries
no incoming document data, so there is nothing to seed on. A function that destructures `data` does
not compile, and one that reads `req?.data?.canonicalUrl` compiles but is dead on every path except
an admin-only REST create. The parameter is optional (`_args?`) so 2a can call it bare, and the
leading underscore marks it unread for the linter and for the next reader.

**Verified 2026-08-27 in this worktree.** Both directions were compiled with the repo's own
`tsc --noEmit` (`strict: true`), which covers `src/**/*` and therefore the test file too:

| Shape compiled | Result |
|---|---|
| `(): string =>` plus a one-argument call | `error TS2554: Expected 0 arguments, but got 1` |
| `(_args?: NextDueAtDefaultArgs): string =>` plus the field usage and all three of Step 2's call shapes | `EXIT=0` |

The docblock on this function must record four things, or the next maintainer re-adds the seed:

1. What it fixes. A null `nextDueAt` reads as immediately due, so a feed created by any path that
   writes nothing joins whatever cycle runs next.
2. Why it is a `defaultValue` and not a `beforeChange` hook (FR-B2): it fires only when the field is
   absent from the incoming data **and** the stored document has no value for it either, and it
   prefills the admin panel, which matters because `Feeds.access.create` is `isAdmin` and an
   admin-panel create is one of the real bypass paths. A hook would fire on every write and need an
   `operation === 'create' && value == null` guard to reproduce the same result.

   **Write this condition accurately, and do not write "never fires on update".** Verified
   2026-08-27 against the installed `payload@4.0.0-canary.27`:
   `dist/fields/hooks/beforeValidate/promise.js` calls `getFallbackValue` whenever
   `typeof siblingData[field.name] === 'undefined' && !req.context?.isRestoringVersion`, with no
   `operation === 'create'` gate; `dist/fields/hooks/beforeValidate/getFallbackValue.js` then keeps
   `siblingDoc[field.name]` if it is defined and only calls `getDefaultValue` when it is not. So the
   default fires on **any** write, create or update, where the incoming data omits `nextDueAt` and
   the stored document also has no value there. A document that already carries a real stamp is
   never re-defaulted, on any operation.
3. Why there is no jitter here, with the canary.27 evidence in one line, and the pointer that
   `addFeedForUser` is where the dispersion comes from.
4. That `addFeedForUser`'s explicit stamp stays authoritative, because `defaultValue` does not fire
   when the field is present.

No other field on `Feeds` changes and no other collection changes (FR-B5). `nextDueAt` appears in
exactly one collection file.

**No migration is required, and here is the accurate reason.** FR-B5's inherited wording says the
default "applies to future creates only and never rewrites an existing document". That overclaims,
per the framework reading in docblock requirement 2 above. What is true: the default fires on any
write where the incoming data omits `nextDueAt` and the stored document has no value there either,
so an already-stamped feed is never touched, on create or update. The one case the loose wording
misses is an **existing** document whose `nextDueAt` is itself null: the next update that omits the
field will backfill the flat `+60m` into it. That is benign and on purpose, not a defect. It turns a
null, which the due query reads as immediately due, into a sane stamp, which is the entire point of
the mechanism. It cannot move a feed that already has a real due time. Neither effect needs a
migration, and `scripts/stagger-next-due.ts` is still kept in phase 4 rather than deleted, because
the backfill only reaches a null document when something else happens to write to it.

### Step 2: add `src/collections/Feeds.defaultValue.test.ts`

**Files touched:** `src/collections/Feeds.defaultValue.test.ts` (new)

This is the first test file under `src/collections/`. `vitest.config.ts`'s include pattern is
`src/**/*.test.ts`, so it is collected with no config change. Confirm the file count rises by one
rather than assuming it.

Three named tests, replacing AC 11's three-row fixture table:

**2a.** `'a create that omits nextDueAt gets a stamp exactly one hour out'`. Use fake timers, call
`nextDueAtDefault()`, and assert the returned ISO string parses to exactly `Date.now() + 3600000`.

**2b.** `'is called with the arguments Payload actually passes, and needs none of them'`. Invoke it
the way `getDefaultValue` does, with a minimal `req` double, and assert the same value as 2a:

```ts
const req = {} as PayloadRequest
expect(nextDueAtDefault({ req, user: req.user })).toBe(/* the 2a value */)
```

This pins the framework contract that the correction above rests on.

**⚠ Omit `locale`, and do not write `locale: ''`.** At runtime `getDefaultValue` does pass
`locale: req.locale || ''`, so `''` is the honest runtime value, but this repo configures no
localization, so `TypedLocale` resolves to `null | undefined` and a call passing `locale: ''` fails
to compile with `error TS2322: Type 'string' is not assignable to type 'null | undefined'`. Verified
2026-08-27 with the repo's own `tsc --noEmit`. `locale` is optional in the type, so leaving it out
compiles and still exercises the real shape. Record the runtime value in a comment instead.

**2c.** `'ignores any incoming document data, because Payload never supplies it'`. Invoke it with an
object carrying a `data.canonicalUrl` and assert the result is unchanged from 2a. This is the guard
that stops someone re-introducing `data?.canonicalUrl` seeding without noticing the framework never
populates it. Reference the three evidence paths from the correction section in a comment so the
reasoning travels with the test.

**⚠ Build that object as a named `const` and pass the variable.** A fresh object literal at the call
site triggers TypeScript's excess-property check against `NextDueAtDefaultArgs`, which has no `data`
key, and no cast should be added to work around it:

```ts
// `data` is deliberately excess: canary.27 never supplies it. A named object,
// not a fresh literal, so the excess key is allowed through without a cast.
const argsWithData = { req, user: req.user, data: { canonicalUrl: 'https://example.com/rss' } }
expect(nextDueAtDefault(argsWithData)).toBe(/* the 2a value */)
```

Verified 2026-08-27: this exact shape, together with 2a's bare call and 2b's call, compiles under
the repo's `tsc --noEmit` at `EXIT=0`. That the extra key can only be smuggled in through a named
object **is itself the evidence** for 2c's name: the framework's own type has no `data`.

**Why 2b and 2c exist at all.** The spec's original oracle invoked the function with a `data`
argument the framework never supplies, so it would have passed while proving nothing about the
product. That is the vacuous-pass class this repo's review history has flagged repeatedly, most
recently on AC 15's grep patterns in spec review round 1.

**Import-chain note.** The test imports from `src/collections/Feeds.ts`, which imports
`../access/roles`, `../access/subscribed` and `../hooks/feedCascade`. All three were checked and
import only Payload types plus each other, so the chain is test-safe and needs no mock. If that
turns out to be wrong at implement time, report it rather than quietly relocating the function to
`src/lib/`: the spec names the test file path, and moving the function changes what AC 11 proves.

### Step 3: `addFeedForUser`'s non-Reddit stamp gains the jitter

**Files touched:** `src/lib/feedActions.ts`

```ts
nextDueAt: isRedditUrl(feedUrl)
  ? new Date().toISOString()
  : new Date(Date.now() + (60 + pollJitterMinutes(canonicalUrl, 60)) * 60_000).toISOString(),
```

Seeded on `canonicalUrl`, the same key the collection default would have used, so a feed created
through either path is treated consistently. `canonicalUrl` is `required: true` and `unique: true`
on this collection, so it is always present and always distinct.

**The Reddit arm keeps its due-immediately stamp** and its existing comment about the first fill.
FR-A9 and AC 10 part 2 both depend on it: `feedActionsSubreddit.test.ts` asserts
`due >= before - 1000 && due <= Date.now() + 1000`, a window a 15-minute jitter would blow out.

**`importOpml` needs no change and must not get one.** It calls `addFeedForUser` once per entry and
inherits the jitter for free, which is the whole reason the fix lands here rather than in the import
loop. Confirmed by reading `src/lib/opml.ts`: its only relevant line is the `addFeedForUser` call,
and it writes no `nextDueAt` of its own. AC 13's second test is named for the OPML case precisely
because that is the story (S7) the change serves, even though the code under test is
`addFeedForUser`.

Add a short comment naming the seed choice and pointing at `pollJitter.ts` for the properties, so
the two seeds (`canonicalUrl` here, `String(feed.id)` in `pollFeeds.ts`) are visibly a deliberate
pair rather than an inconsistency. FR-A5 permits the one bucket move that follows from it.

### Step 4: update `src/lib/feedActions.test.ts`

**Files touched:** `src/lib/feedActions.test.ts`

**4a. One rename, no assertion change.** The existing test
`'leaves a non-Reddit feed on the existing one-hour delay'` asserts

```ts
expect(due).toBeGreaterThanOrEqual(before + 60 * 60 * 1000)
```

a one-sided `toBeGreaterThanOrEqual`, so a non-negative jitter keeps it green. That is a direct
consequence of phase 1's one-sided design; a centred jitter would have broken it. Its fixture URL is
`https://example.com/rss`, which is `+30m`, so the actual stamp is 90 minutes out and the assertion
still holds. Rename it to say **"no sooner than an hour"**. The name is now inaccurate, and the
assertion is not.

**4b. One new test.** Name it exactly:

```
'spreads two OPML-imported feeds into different cron buckets'
```

Add two feeds through `addFeedForUser` whose canonical URLs fall in different buckets, and assert
the stamps **differ by exactly 45 minutes**:

| Feed | Raw URL to pass | Stored `canonicalUrl` | Jitter | Stamp |
|---|---|---|---|---|
| Daring Fireball | `https://daringfireball.net/feeds/main/` | `https://daringfireball.net/feeds/main` | `+0m` | now + 60 minutes |
| Simon Willison | `https://simonwillison.net/atom/everything/` | `https://simonwillison.net/atom/everything` | `+45m` | now + 105 minutes |

`105 - 60 = 45`.

**Pass the raw URLs with their trailing slashes, and that is deliberate.** It makes the assertion a
canonicalization guard as well as a bucket guard. Verified 2026-08-26:

```
https://daringfireball.net/feeds/main   -> +0m      (canonical form)
https://daringfireball.net/feeds/main/  -> +30m     (raw form, trailing slash)
```

So an implementation that wrongly seeds on `rawUrl` instead of `canonicalUrl` produces a 15-minute
difference rather than 45, and this test fails. Seeding on the already-canonical string would leave
that bug undetectable. (Simon Willison's two forms happen to share a bucket, which is exactly why
Daring Fireball is the discriminating half of the pair.)

**⚠ Every URL fixture is a canonical form, scheme included.** `canonicalizeFeedUrl` lowers the host,
strips the fragment, drops `utm_*` params and strips a trailing path slash, but it **preserves the
scheme**. An earlier draft of this criterion used the scheme-less strings
`daringfireball.net/feeds/main` and `simonwillison.net/atom/everything`, which are different
strings, hash to different buckets, and produced an arithmetic claim that did not follow from its
own figures. That was blocking finding B3 in spec review round 1.

Reuse the `capturingPayload` double already in that file's `describe('addFeedForUser first fill')`
block, which records every `feeds` create and returns `{ id, ...data }`.

### Step 5: regenerate types and prove the no-op

**Files touched:** `src/payload-types.ts` (expected to be unchanged)

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types
git diff --exit-code src/payload-types.ts; echo "EXIT=$?"
```

`EXIT=0` is required. `nextDueAt` has no `required: true`, so adding a `defaultValue` should leave
its generated optionality unchanged. This criterion exists to prove that rather than assume it: on
this repo a stale `payload-types.ts` once kept both `tsc` and the full suite green while the
application threw at boot.

**⚠ The `MONGODB_URL` prefix is mandatory.** Without it the config falls back to the demo's
`vercelPostgresAdapter` and rewrites `id: string` to `id: number` across every collection. Recover a
bad run with `git checkout src/payload-types.ts`. Docker must be up
(`docker compose -f docker-compose.dev.yml up -d`) for Mongo on `:27019`.

If the diff is **not** empty, do not commit it and do not adjust the field to force it empty. Report
what changed: a non-empty diff here means the generated optionality moved, which is a real finding
about the framework rather than a chore.

### Step 6: phase green

**Files touched:** none

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test 2>&1 | tail -6
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
```

Expect **79 files**, and more tests than the count measured before Step 1. That is the final count
AC 17 asserts in phase 4.

**79, not 78.** Phase 1 shipped two new test files rather than one: `src/lib/pollJitter.test.ts` at
its phase close, and `src/lib/scheduleHash.test.ts` added during its review-code round 2. The
measured post-phase-1 tree was 77 files / 1146 tests at `61dc174`, phase 2 took it to 78, and this
phase's `src/collections/Feeds.defaultValue.test.ts` takes it to 79. See `_overview.md`,
correction 2, which carries the full file ledger.

**Measure the starting count before Step 1 rather than trusting that number.** Other lanes commit
into this same worktree and the test total has already moved once with no file-count change. The
file count is the stable, attributable figure; the test total is a floor that must rise.

## Traceability

| Step | ACs | Functional requirements |
|---|---|---|
| 1 | 11 | FR-B1 (as corrected), FR-B2, FR-B3 (superseded by the correction), FR-B4, FR-B5, FR-G4 |
| 2 | 11 | FR-B1, FR-B2, FR-B4 |
| 3 | 13 | FR-A5, FR-C (`addFeedForUser` row, `importOpml` row), FR-G2 |
| 4 | 13 | FR-A4 (non-negative, which is what keeps the existing assertion green) |
| 5 | 12 | FR-B6 |
| 6 | none (phase hygiene; ACs 17 and 18 belong to phase 4) | none |

Stories advanced: **S5** (a feed created outside the normal add flow gets a sane `nextDueAt` rather
than a null, by AC 11), **S7** (a large OPML import gets spread-out first-poll times, by AC 13) and
**S11** (the collection default is the backstop while `addFeedForUser`'s explicit stamp stays
authoritative, by ACs 11 and 13).

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The spec's `defaultValue: ({ data }) => ...` snippet is implemented verbatim | High, it is written in the spec | High: does not typecheck, and AC 18 requires a green typecheck | The correction section is first in this file, with three lines of framework evidence, and Step 1 gives the replacement signature. |
| Someone re-adds `req?.data?.canonicalUrl` seeding later, believing it works | Medium | Medium: dead code that reads as a working seed | Test 2c asserts the result is unchanged when `data` is supplied, and the docblock carries the evidence. |
| The seed differs between `Feeds.ts` and `feedActions.ts` without anyone noticing | Medium | Low under option (a), since the default no longer seeds at all | Step 1's docblock and Step 3's comment each name the other file. |
| A URL fixture loses its scheme or its canonical form | Medium | Medium: a different string, a different bucket, an arithmetic claim that does not follow | The warning in Step 4, plus the raw-versus-canonical table with both values recorded. This is B3, which already reached spec review once. |
| `pnpm generate:types` is run without `MONGODB_URL` | Medium | High: rewrites every collection's id type | Step 5 states it twice and gives the recovery command. This trap is also in `CLAUDE.md`. |
| The `Feeds.ts` import chain proves heavy or circular under vitest | Low | Medium: the test file cannot import the function | Checked at plan time: all three imports are type-only or light. Step 2 says to report rather than relocate, because relocating changes what AC 11 proves. |
| `importOpml` gets an edit "for symmetry" | Low | Medium: duplicates a stamp that is already inherited | Step 3 states it needs none, and FR-C marks it "None". |
| The Reddit arm of `addFeedForUser` picks up the jitter | Low | High: breaks `feedActionsSubreddit.test.ts`'s 1-second window and FR-A9 | Step 3 states it, and the verification checklist runs that file. |

## Verification checklist

Run in order. Capture each exit code directly, never through a pipe or an `if`.

1. `MONGODB_URL=... pnpm test src/collections/Feeds.defaultValue.test.ts` passes all three named tests (AC 11).
2. `grep -c "beforeChange" src/collections/Feeds.ts` returns 0, and `grep -c "defaultValue" src/collections/Feeds.ts` returns at least 2, counting the pre-existing `consecutiveFailures` default (AC 11: the mechanism is a `defaultValue`, not a hook).
3. `grep -c "required: true" src/collections/Feeds.ts` is unchanged from before the phase, confirming `nextDueAt` did not gain one (FR-B1).
4. `MONGODB_URL=... pnpm test src/lib/feedActions.test.ts` passes, including the renamed test and the new bucket test (AC 13).
5. `MONGODB_URL=... pnpm test src/lib/feedActionsSubreddit.test.ts` passes and the file is absent from `git diff --stat` (FR-A9, and AC 10 part 2 re-checked after this phase's edit to the same module).
6. `MONGODB_URL=... pnpm generate:types` then `git diff --exit-code src/payload-types.ts; echo "EXIT=$?"` prints `EXIT=0` (AC 12).
7. `git diff --name-only` lists only `src/collections/Feeds.ts`, `src/collections/Feeds.defaultValue.test.ts`, `src/lib/feedActions.ts`, `src/lib/feedActions.test.ts` and this plan folder. `src/lib/opml.ts` must not appear.
8. `MONGODB_URL=... pnpm test` is green at **79 files**, with more tests than the count measured before Step 1, `0 failed`, `0 skipped`. (79, not 78: phase 1 shipped two test files. See Step 6.)
9. `MONGODB_URL=... pnpm typecheck; echo "EXIT=$?"` prints `EXIT=0`.

## Execution log

### Step 1: `Feeds.nextDueAt` gains an exported `defaultValue` function

**2026-08-27.** Implemented by a pinned `model: "opus"` subagent (agent id `a7788818a61798c3b`,
follow-up wording fix at `a386bf1402daa8367`). `src/collections/Feeds.ts` gains `DefaultValue` as a
named type import from `payload`, the exported `nextDueAtDefault` function per the plan's corrected
signature (`_args?: NextDueAtDefaultArgs`, derived via
`Parameters<Extract<DefaultValue, (...args: never[]) => unknown>>[0]`), and the field now reads
`{ name: 'nextDueAt', type: 'date', index: true, defaultValue: nextDueAtDefault }`. The docblock
covers all four required points, including the accurate "fires on any write that finds neither the
incoming data nor the stored document holding a value" condition.

**A real gate conflict surfaced and was fixed, not waived.** The step's own mandated docblock text
originally quoted the literal string `required: true` in prose ("must NOT gain `required: true`"),
which made Verification checklist item 3's `grep -c "required: true"` oracle read 4 instead of the
required unchanged 3, for a reason with nothing to do with the field actually becoming required. Per
this pipeline's rule that a gate is made to actually pass rather than explained away, both the
source comment and this phase file's own Step 1 code sample were reworded ("must NOT become a
required field") to drop the literal substring while keeping the meaning, by the step's implementer
and by a re-spawned plan-author pin respectively (no resumable agent id for the original plan
authoring). Confirmed word-for-word identical between the two.

**Gate evidence, run independently by the session:**
```
$ grep -c "beforeChange" src/collections/Feeds.ts
2   (both hits are prose inside the docblock naming the alternative-mechanism FR-B2 discusses;
     the collection's `hooks` block is unchanged: `beforeDelete: [cascadeOnFeedDelete]` only)
$ grep -c "defaultValue" src/collections/Feeds.ts
8   (2 in code — the new nextDueAt one plus the pre-existing consecutiveFailures default — plus
     6 prose occurrences across the docblock)
$ grep -c "required: true" src/collections/Feeds.ts
3   (unchanged from the pre-phase baseline: url, canonicalUrl, consecutiveFailures)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
EXIT=0
$ grep -rn "name: 'nextDueAt'" src/
src/collections/Feeds.ts:134   (exactly one hit, in the one collection file)
```

**Scope check:** `git diff --stat -- src/` shows exactly one file, `src/collections/Feeds.ts`
(52 insertions, 2 deletions). Clean.

### Step 2: `src/collections/Feeds.defaultValue.test.ts`

**2026-08-27.** Implemented by a pinned `model: "opus"` subagent (agent id `a2cbb5dca8628ff2e`).
New file, the first test under `src/collections/`, collected by `vitest.config.ts`'s existing
`src/**/*.test.ts` pattern with no config change. Three named tests per the plan: 2a pins the bare
call's stamp with both a literal ISO string and an arithmetic assertion; 2b invokes the function the
way `getDefaultValue` actually does (`{ req, user: req.user }`, `locale` omitted per the plan's
compile-error warning); 2c invokes it with a named-const argument carrying excess `data`, proving the
result is unchanged and guarding against a future re-introduction of `data?.canonicalUrl` seeding.

**Gate evidence, run independently by the session:**
```
$ git status --short
 M docs/plans/.../phase-3-creation-time-default-and-add-path.md   (this file, in progress)
 M docs/review-findings.md                                        (session, round 1/2 advisories)
 M src/collections/Feeds.ts                                       (Step 1)
?? src/collections/Feeds.defaultValue.test.ts                     (Step 2, new file only)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test src/collections/Feeds.defaultValue.test.ts
 Test Files  1 passed (1)
      Tests  3 passed (3)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
EXIT=0
$ find src -name '*.test.ts' | wc -l
76   (75 before Step 2, a rise of exactly one)
```

**Scope check:** the only new/changed path inside Step 2's declared scope is
`src/collections/Feeds.defaultValue.test.ts` (untracked, new). Clean.

**One gap in the implementer's own verification, noted rather than re-run.** The implementer wanted
to prove test 2c specifically catches a re-introduced `data?.canonicalUrl` seed by mutating the
product, but the permission classifier blocked a test run against a mutated `Feeds.ts` mid-session.
It substituted an equivalent control inside its own write scope (pointing the expected constant at
the `+30m` value a reintroduced seed would produce, which failed all three tests as expected) and
confirmed the product file was restored byte-identical (md5 match). The specific 2c-isolates-the-seed
claim is architecturally sound (2a and 2b use no `data`, so only 2c's assertion depends on the
function ignoring it) but was not independently re-demonstrated by the session either, since doing so
requires the same product-side mutation. Recorded as a known gap rather than silently assumed.

### Step 3: `addFeedForUser`'s non-Reddit stamp gains the jitter

**2026-08-27.** Implemented by a pinned `model: "opus"` subagent (agent id `a0d028764a29ac065`).
`src/lib/feedActions.ts` imports `pollJitterMinutes` from `./pollJitter` and the non-Reddit arm of
`addFeedForUser`'s `nextDueAt` becomes `Date.now() + (60 + pollJitterMinutes(canonicalUrl, 60)) *
60_000`, matching the plan's expression exactly (only line-wrapping differs, forced by this repo's
Prettier width). The Reddit arm and its existing AC 9 comment are untouched, byte-identical. A new
comment names the deliberate `canonicalUrl` (here) / `String(feed.id)` (`pollFeeds.ts`) seed pair and
points at `pollJitter.ts` for the offset's properties. `src/lib/opml.ts` was not touched, as required.

**Gate evidence, run independently by the session:**
```
$ git diff --stat -- src/lib/feedActions.ts
 src/lib/feedActions.ts | 20 +++++++++++++++++++-
 1 file changed, 19 insertions(+), 1 deletion(-)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
EXIT=0
$ git diff --stat -- src/lib/opml.ts src/lib/feedActions.test.ts
(empty: neither file touched)
```

**Scope check:** clean. `src/lib/feedActions.test.ts` (Step 4's file) was deliberately left untouched
and is expected to show pre-existing failures against the new behavior until Step 4 lands; that's
Step 4's job, not a regression from this step.

### Step 4: update `src/lib/feedActions.test.ts`

**2026-08-27.** Implemented by a pinned `model: "opus"` subagent (agent id `a8f0b996404b97511`).
4a: `'leaves a non-Reddit feed on the existing one-hour delay'` renamed to `'leaves a non-Reddit feed
no sooner than an hour out'`, assertion body byte-for-byte unchanged. 4b: new test `'spreads two
OPML-imported feeds into different cron buckets'`, adding Daring Fireball and Simon Willison with
trailing-slash raw URLs under `vi.useFakeTimers()`/`vi.useRealTimers()` (a real-clock tick between
the two `addFeedForUser` awaits could otherwise shave a millisecond off "exactly 45 minutes"),
asserting both canonicalized URLs and the exact 45-minute delta. The implementer independently
recomputed `hashBucket` for all four URL forms to confirm the canonicalization guard is real (raw
trailing-slash Daring Fireball would land in the +30m bucket, producing a 15-minute rather than
45-minute delta, which the test would then catch).

**Gate evidence, run independently by the session:**
```
$ git diff --stat -- src/lib/feedActions.test.ts
 src/lib/feedActions.test.ts | 56 ++++++++++++++++++++++++++++++++++++++++++++-
 1 file changed, 55 insertions(+), 1 deletion(-)
$ git diff --stat -- src/lib/feedActionsSubreddit.test.ts
(empty: untouched, FR-A9's requirement)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test src/lib/feedActions.test.ts src/lib/feedActionsSubreddit.test.ts
 Test Files  2 passed (2)
      Tests  30 passed (30)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
EXIT=0
```

**Scope check:** only `src/lib/feedActions.test.ts` changed in this step. Clean.

### Step 5: regenerate types and prove the no-op

**2026-08-27.** Run directly by the session (Files touched: none, no authoring involved).
```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm generate:types
[INFO] Compiling TS types for Collections and Globals...
$ git diff --exit-code src/payload-types.ts; echo "EXIT=$?"
EXIT=0
```
No diff. AC 12 proven.

### Step 6: phase green

**2026-08-27.** Run directly by the session (Files touched: none).
```
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm test
 Test Files  79 passed (79)
      Tests  1156 passed (1156)
$ MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-4 pnpm typecheck; echo "EXIT=$?"
EXIT=0
```
**79 files, exactly as predicted** (78 before this phase + this phase's one new
`Feeds.defaultValue.test.ts`). 1156 tests, above the 1146 floor measured after phase 2. 0 failed,
0 skipped.

### Full Verification checklist, run by the session, all nine items

**2026-08-27.**
1. `Feeds.defaultValue.test.ts` — 3/3 pass. ✅
2. `beforeChange` count 2 (prose only, no hook), `defaultValue` count 8 (2 code + 6 prose). ✅
3. `required: true` count 3, matching the pre-phase baseline. ✅
4. `feedActions.test.ts` — 15/15 pass, including the renamed and the new bucket test. ✅
5. `feedActionsSubreddit.test.ts` — 15/15 pass, `git diff --stat` on that file empty. ✅
6. `pnpm generate:types` then `git diff --exit-code src/payload-types.ts` — `EXIT=0`. ✅
7. `git diff --name-only` (tracked files): `Feeds.ts`, `feedActions.ts`, `feedActions.test.ts`, this
   phase file, plus `docs/review-findings.md` (the review-plan gate's own append-only log, not a
   phase deliverable, expected outside the plan's declared file list). `Feeds.defaultValue.test.ts`
   is untracked/new, so it does not appear in `git diff` output but is present on disk and covered by
   item 1. `src/lib/opml.ts` does not appear. ✅
8. `pnpm test` — 79 files, 1156 tests, 0 failed, 0 skipped. ✅
9. `pnpm typecheck` — `EXIT=0`. ✅

All nine pass. AC 11 (Steps 1-2), AC 12 (Step 5), AC 13 (Steps 3-4) are proven.

## Review log

- 2026-08-27 — review-plan round 1 — 2 blocking / 2 advisory. Blocking: Step 1's zero-argument
  `nextDueAtDefault` signature contradicted Step 2's tests 2b/2c, which invoke it with an argument
  object (TS2554); the docblock's "never fires on update" / "never rewrites an existing document"
  claims overclaimed against `beforeValidate/getFallbackValue.js` and `promise.js`, which fire on any
  write when both the incoming data and the stored document lack the field. Both fixed by the pinned
  plan author (re-spawned, no resumable agent id from the original authoring session). Advisories
  logged in `docs/review-findings.md`.
- 2026-08-27 — review-plan round 2 (cap reached) — 0 blocking / 0 advisory. **APPROVED.** Both
  round-1 fixes independently re-verified: the corrected signature compiles against the real
  installed `payload@4.0.0-canary.27` `DefaultValue` type and all three of Step 2's call shapes; the
  corrected update-firing language checked against the same two Payload source files, plus a live
  query against this worktree's Mongo confirming an unstamped `nextDueAt` is stored as an absent key,
  not a literal `null`, so the backfill claim holds for how this repo actually stores the field. No
  new finding introduced by the fix.

- 2026-08-27 — review-code round 1, commit range `5f3046e..db648b9` — 0 blocking / 10 advisory / 2
  register. **APPROVED, first round.** Verified independently: `tsc --noEmit` clean, all three
  changed/new test files pass (33 tests), `gate-module-boundary.mjs` PASS, the `NextDueAtDefaultArgs`
  type derivation is sound against Payload's real `DefaultValue` union, the docblock's update-firing
  claim re-confirmed against the installed `beforeValidate` chain, the bucket-spread and 2c tests
  confirmed non-vacuous by independent `hashBucket` recomputation, Reddit arm and `opml.ts` confirmed
  untouched. All 10 advisories logged in `docs/review-findings.md`; the most load-bearing is that
  `fetchAndPersistFeed`'s manual-refresh isolation comment now overclaims (the new default CAN
  backfill `nextDueAt` on a manual refresh of an unstamped shared feed), and that
  `scripts/stagger-next-due.ts`'s header comment is now false until phase 4 lands (already phase 4's
  Step 1). Register findings (2) not applied at this phase boundary; noted for awareness only. No
  fixes required.
