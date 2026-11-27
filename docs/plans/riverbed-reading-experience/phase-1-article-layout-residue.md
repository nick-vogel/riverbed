---
title: Phase 1 — the `article` layout residue (RVBD-11 residue)
status: approved
jira: RVBD-82
spec: ../../specs/riverbed-reading-experience.md
phase: 1
created: 2026-08-21
updated: 2026-08-21
---

# Phase 1 — the `article` layout residue (RVBD-11 residue)

Commit `c53761e` already removed the toolbar's Article icon, deleted `scripts/gate-article-layout.mjs`
and cleared `layout-article` from three other gates. **This phase is the residue: the type, the dead
branches, the bootstrap guard, the Users option, the generated types, and the data.**

It is first because it shrinks a union that four later phases read, and because the data repair it
ships is mandatory rather than tidy.

**TWO independent defects make it mandatory, and each alone would.** No earlier version of this
document stated both correctly; one stated only the first, the next retracted the first and stated
only the second. Settled 2026-08-21.

**1. A user holding `'article'` cannot save ANY preference.** Payload validates the whole document on
update, so a write touching only `density` is refused on the untouched `layout` field. Measured on a
**confirmed-fresh dev config**, against a **disposable probe user**, on **both paths**:

```
plant layout:"article", PATCH /api/users/<id> {"density":"condensed"} -> 400, path: layout, not saved
plant layout:"article", PATCH /api/users/<id> {"theme":"dark"}        -> 400, path: layout, not saved
plant layout:"zzz-never-an-option", PATCH {"density":"full"}          -> 400, path: layout, not saved
PATCH /api/users/<id> {"layout":"grid"}                              -> 200, persisted (positive control)
```

Validation is identical on REST and the Local API. **The REST-versus-Local-API distinction an earlier
revision of this file drew was never real**, and the HTTP 200 that produced it came from a stale dev
server still holding `article` as a valid option. See "Known findings" below before re-measuring
anything here.

**2. A stored `'article'` CRASHES the reader**, independently of validation. SSR paints correctly,
then the client re-reads the raw stored value about a second later and the page dies into its error
boundary with `Cannot read properties of undefined (reading 'comfortable')`. `coerceLayout` was
applied in exactly one place, `getReaderBootstrapFn`, while `reader.tsx` re-read the raw value at two
`setLayout` sites and coerced at neither. `'article'` is truthy, so `rowEstimate` indexed
`ROW_HEIGHTS['article']` and got `undefined`. This is client-side JavaScript and no server config
state affects it, which is why it survived every revision of the validation question intact.

So this phase carries two repairs: **step 5a** fixes the client coercion, so the reader survives any
bad stored value; **step 5** repairs the data, so no user depends on that guard and no user is locked
out of their preferences. Neither substitutes for the other.

Closes child issue: **RVBD-11 residue**.

## AC ledger

**Closes in this phase:** AC 1, AC 2, AC 3, AC 27 (pre-deploy half only), AC 29.

**The AC set is unchanged; AC 2's WORK grew** (2026-08-21, Nick's decision after step 6). AC 2 claims
a stored `'article'` lands on `'list'` and the reader loads. Step 6 measured that the SSR coercion
alone does not deliver that: the reader crashed into its error boundary a second after first paint.
So AC 2 now also owns the client-side coercion, added as step 5a. **No AC moves phase**, so
`_overview.md`'s rollup and every sibling phase ledger stay correct as written.

**AC 27 is a two-moment criterion and this phase closes on the first moment only.** The pre-deploy
production run and its before and after counts close phase 1. The post-deploy `countDocuments`
check gates the RELEASE and is recorded as a comment on `https://nlvogel.atlassian.net/browse/RVBD-2`,
not in this repo. See `_overview.md` → "Cross-phase facts". Do not hold this phase open for it.

**Open for later phases:** AC 5, 6, 7, 8, 9, 26 (phase 2); AC 10, 11, 12 (phase 3); AC 17, 18, 19
(phase 4); AC 13, 14, 15, 16 (phase 5); AC 20, 21, 22, 28 (phase 6); AC 23, 24, 25 (phase 7).

## Steps

### Step 1 — Narrow `Layout`, drop the `article` row height, delete the dead row branches

`Layout` in `src/app/_frontend/reader/shared.ts` narrows from `'list' | 'grid' | 'article'` to
`'list' | 'grid'`, and `ROW_HEIGHTS` (same file) drops its `article: { condensed: 248, comfortable:
248, full: 248 }` entry. Those two move together or `tsc` rejects the excess key.

In `src/app/_frontend/reader/ReaderRow.tsx`, delete **all three** `layout === 'article'` comparisons.
Two are the ternaries owning `data-testid="article-byline"` and `data-testid="article-excerpt"`; each
has its `article` arm removed and its `else` arm becomes the unconditional render. **The third is the
one the spec's AC 1 does not name:** the `text-lg` class on the `<h3 data-testid="open-item">` title,
an inline `${layout === 'article' ? 'text-lg' : ''}` that leaves an empty string behind. It was
article-only and it goes with the others.

`ROW_HEIGHTS` is also read by `src/app/_frontend/demo.tsx` and `src/app/_frontend/reader.tsx`, both
as `ROW_HEIGHTS[layout][…]` where `layout: Layout`, so that indexing narrows with the union and needs
no edit. `scripts/gate-density.mjs` mirrors these heights and already contains no `article`
(`grep -c "article" scripts/gate-density.mjs` returns `0` today), so it needs no edit either.

**But `reader.tsx` has a SECOND consumer of `Layout`, and it does not narrow with the union.** Its
`useState<Layout>(initialLayout ?? 'list')` initializer takes `initialLayout` from the loader's
`ReaderBootstrap`, whose `layout` member is declared `'list' | 'grid' | 'article' | null` in
`src/functions/readerBootstrap.functions.ts`. Narrowing `Layout` here while that member still admits
`'article'` is a type error, and narrowing that member is step 2's work. **Steps 1 and 2 are
therefore coupled: the tree does not typecheck between them.** That is a property of the change, not
of how the plan is cut, and the gates below are written around it rather than pretending otherwise.

**Verification, two halves, and the second is NOT "typecheck exits 0".**

**(a) The grep:**

```
grep -rn "'article'" src/ --include='*.ts' --include='*.tsx' --exclude='*.test.*'
```

returns **5** lines: the `shared.ts` and three `ReaderRow.tsx` lines are gone, and
`payload-types.ts`, both `readerBootstrap.functions.ts` lines, `Users/index.ts` and the surviving
`post.functions.ts` og:type remain.

**(b) `pnpm typecheck` fails with EXACTLY ONE error, and it is this one:**

```
src/app/_frontend/reader.tsx(318,48): error TS2345: Argument of type '"list" | "grid" | "article"'
  is not assignable to parameter of type 'Layout | (() => Layout)'.
  Type '"article"' is not assignable to type 'Layout | (() => Layout)'.
```

Measured in this worktree 2026-08-21 against step 1's landed edits. **Any second error means step 1
broke something beyond the coupling, and that is the finding.** Read the count, not just the exit
code: `pnpm typecheck` piped into anything resets `$pipestatus`, so capture the error list itself.

**Why the gate is shaped this way rather than merging steps 1 and 2.** The plan's rule is that each
step ends in ONE verifiable output that gates the next, and a step whose gate cannot run gates
nothing. Requiring `typecheck` to exit 0 here was that defect: no implementation of step 1 can
satisfy it, because the fix lives in step 2. There were two honest repairs, and merging was rejected:
step 2 also carries the `coerceLayout` extraction and the Users option removal, neither of which the
type error needs, so merging would bundle unrelated work into one step to satisfy one compiler
constraint, and would renumber every later step against an execution log that already names Step 1.
Asserting the EXACT expected error instead keeps the two steps, keeps their numbering, and is a
stronger check than "typecheck exits 0" would have been: it pins which single breakage step 1 is
allowed to leave, so an unrelated regression cannot hide inside a known-red build. Step 2 then owns
`typecheck` exiting 0, which is the first point at which that is achievable.

**Use `--exclude='*.test.*'` on the recursive grep itself. Do NOT pipe through `grep -v '.test.'`.**
That filter is an unanchored regex (any char, `test`, any char), so it also matches `data-testid` and
silently drops the third `ReaderRow.tsx` occurrence this step deletes. Measured in this worktree
2026-08-21: the unfiltered grep returns **9** lines, the broken filter returns **8**, and the
corrected grep returns **9**. No `.test.ts` or `.test.tsx` file under `src/` contains `'article'` at
all, so the exclusion removes nothing today; it is there so the command stays honest if one ever does.

**Baseline today, 9 lines**, verified 2026-08-21 by running the corrected command:
`payload-types.ts`, `shared.ts`, **three** in `ReaderRow.tsx` (lines 639, 647 and 651), two in
`readerBootstrap.functions.ts`, `Users/index.ts`, and the surviving `post.functions.ts` og:type.

The spec's AC 1 records this dry run as 8 lines and names only two `ReaderRow.tsx` branches, because
it was measured through the broken filter. The spec is not edited by this plan; the count above is
what the corrected command returns and is what this phase gates on.

`tsc` is a partial backstop for exactly this case, and only for this case: once `Layout` narrows in
this step, a leftover `layout === 'article'` comparison is TS2367 ("this comparison appears to be
unintentional"), which would show up as a SECOND error in half (b) and red this gate. Step 4's
close-out grep has no such backstop, which is why the command has to be right rather than merely
watched.

**Files touched:** `src/app/_frontend/reader/shared.ts`, `src/app/_frontend/reader/ReaderRow.tsx`

### Step 2 — Extract the layout coercion, rewire the bootstrap, drop the Users option

Two things that must land together, because the second is what makes the first mandatory.

**This step also closes the type coupling step 1 opened, and that is why it owns the typecheck gate.**
Narrowing `ReaderBootstrap['layout']` in (a)(i) is what makes `reader.tsx`'s
`useState<Layout>(initialLayout ?? 'list')` type-check again, clearing the single expected TS2345
error step 1 leaves behind. Until this step lands, the tree does not compile, by design and by
declaration.

**(a)** Add an exported pure helper to `src/app/_frontend/reader/shared.ts`, beside the `Layout`
union it narrows to:

```ts
export function coerceLayout(value: unknown): Layout | null
```

returning `'list'` or `'grid'` unchanged and `null` for everything else, `'article'` included.
`shared.ts` is the reader's dependency-free leaf (it imports nothing), so a server module may import
it without creating a cycle, and putting the runtime guard beside the type is what stops the two
drifting: today the union and the guard are declared in two files and nothing checks they agree.

`src/functions/readerBootstrap.functions.ts` then (i) narrows its own `ReaderBootstrap['layout']`
field type to `'list' | 'grid' | null`, and (ii) replaces its inline
`layoutVal === 'list' || layoutVal === 'grid' || layoutVal === 'article' ? layoutVal : null`
expression with a `coerceLayout(layoutVal)` call. This is AC 2's half (a): a stored `'article'`
becomes `null`, and the reader's `useState<Layout>(initialLayout ?? 'list')` initializer in
`src/app/_frontend/reader.tsx` then lands on `'list'`. `reader.tsx` needs no edit for that.

**(b)** Delete `{ label: 'Article', value: 'article' }` from the `layout` select's `options` in
`src/collections/Users/index.ts`. `defaultValue: 'list'` and the `density` field are untouched.

**Verification:** `pnpm typecheck` exits 0 with no output. **This is the first step in the phase at
which that is achievable, and it is this step's primary gate:** the TS2345 error step 1 declared must
be gone, and no new error may replace it. Then `grep -n "article" src/functions/readerBootstrap.functions.ts
src/collections/Users/index.ts` returns nothing; the dev server on port 3000 logs
`payload config changed, reloading Payload` and `GET /reader` still returns 200
(`curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/reader`).

**Files touched:** `src/app/_frontend/reader/shared.ts`,
`src/functions/readerBootstrap.functions.ts`, `src/collections/Users/index.ts`

### Step 3 — Pin the coercion with a unit test

Add a `coerceLayout` describe block to the existing `src/app/_frontend/reader/shared.test.ts`. It
must assert, as its own named test, that `coerceLayout('article')` is `null` (AC 2's explicit
requirement), plus that `'list'` and `'grid'` pass through and that an unknown string, `null` and
`undefined` all coerce to `null`.

This step exists as its own step because AC 2 names the unit test as the proof of half (a). A test
written in the same step as the code it pins is not a gate on that code.

**Verification:** `pnpm test` passes and the run reports one more test file unchanged but a higher
test count than the 2026-08-19 baseline of 69 files / 1090 tests. The named test
`coerceLayout > maps a stored 'article' preference to null` appears in the run.

**Files touched:** `src/app/_frontend/reader/shared.test.ts`

### Step 4 — Regenerate the generated types

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-2 pnpm generate:types
```

**NEVER without `MONGODB_URL`.** Without it the config falls back to the demo's
`vercelPostgresAdapter` and rewrites `id: string` to `id: number` across every collection. Recover a
bad run with `git checkout src/payload-types.ts` and re-run with the variable set.

**Verification, three checks, all required:**

1. `git diff --stat src/payload-types.ts` shows a one-line change, and `git diff src/payload-types.ts`
   shows only `layout?: ('list' | 'grid' | 'article') | null;` becoming `layout?: ('list' | 'grid') | null;`.
2. `grep -n "id: number" src/payload-types.ts` returns nothing. This is the corruption tell; check it
   even when the diff looks right.
3. `grep -rn "'article'" src/ --include='*.ts' --include='*.tsx' --exclude='*.test.*'` returns
   **exactly one line**, `src/functions/post.functions.ts` with `{ property: 'og:type', content: 'article' }`.
   That is AC 1's check in full. `pnpm typecheck` exits 0.

   **The `--exclude` form is required here**, for the reason step 1 records: the piped
   `grep -v '.test.'` matches `data-testid` and would hide a leftover `layout === 'article'` in
   `ReaderRow.tsx`. This is the phase's completeness check and it has no typecheck backstop, because
   by this step the narrowing has already landed and a leftover would have been caught or not in
   step 1. Run it in the corrected form or it proves less than it claims.

**Files touched:** `src/payload-types.ts`

### Step 5 — Write the migration script

`scripts/migrate-layout-article.mjs`, rewriting `users.layout: 'article'` to `'list'`, idempotently.

Follow this repo's only shipped migration convention, verified against `scripts/migrate-folders.mjs`,
`scripts/migrate-read-model.mjs` and `scripts/migrate-capture-templates.mjs`: import `MongoClient`
from `mongodb` and `mongoUrl` from `./lib/mongo-url.mjs`, connect, operate on `db.collection('users')`,
print counts, close.

**It MUST bypass Payload, and the reason is measured, not stylistic.** Payload validates the whole
document on update, so an update on a user holding `article` is refused on the very field the repair
is fixing: `payload.update` throws `ValidationError: The following field is invalid: Layout`, and
`PATCH /api/users/:id` returns 400 with `path: layout`. **The refusal is not Local-API-specific** —
that distinction was an artifact of a stale dev config and is retracted. Either way the repair cannot
go through Payload, which is what forces the raw driver.

There is also no Payload migration runner in this repo: `src/migrations/` does not exist,
`payload.config.ts` declares no `migrationDir`, and neither the Dockerfile nor the workflows invoke
one. The `"migrate"` script in `package.json` is Payload's own CLI and is not wired to anything here.

**The script is mandatory for two independent reasons, and the header should carry both.** Until it
runs, an affected user cannot save any preference at all (the refusal above), AND their reader
crashed on load until step 5a landed. Step 5a stops the crash for any bad value; only this script
removes the value, and only removing the value unlocks their preferences.

Idempotence comes from the filter: only `{ layout: 'article' }` is a candidate, and after a run there
are none. Print both `matchedCount` and `modifiedCount` so the production run in step 9 has a before
and after number to record.

Note the file header, as those three siblings do, with why it bypasses Payload.

**Verification:** run it against this worktree's database, having first seeded a candidate:

```
mongosh mongodb://127.0.0.1:27019/riverbed-rvbd-2 --quiet --eval \
  'db.users.updateOne({}, { $set: { layout: "article" } }); db.users.countDocuments({ layout: "article" })'
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-2 node scripts/migrate-layout-article.mjs
mongosh mongodb://127.0.0.1:27019/riverbed-rvbd-2 --quiet --eval 'db.users.countDocuments({ layout: "article" })'
```

The seed prints `1`, the script reports 1 matched and 1 modified, the final count is `0`. Then run
the script a second time with no reseed: it reports 0 matched, 0 modified, and exits 0. That second
run is the idempotence proof and is not optional.

**Files touched:** `scripts/migrate-layout-article.mjs`

### Step 5a — Coerce the layout at the CLIENT re-read sites, and gate the boot

**Added 2026-08-21 on Nick's decision, after step 6 measured the crash.** Numbered `5a` rather than
renumbering, so the Execution log entries that name Step 6 and Step 9 keep resolving. It sits here
because it needs `coerceLayout` (step 2) and because step 6 cannot honestly prove AC 2's "loads in
list layout" claim until it lands.

**The defect.** `coerceLayout` is applied in exactly one place, `getReaderBootstrapFn` in
`src/functions/readerBootstrap.functions.ts`. `src/app/_frontend/reader.tsx` then re-reads the raw
stored value at TWO sites and coerces at neither:

- the `/api/users/me` mount effect: `if (j.user.layout) setLayout(j.user.layout)`
- the preference reconcile in `reloadPref`: `if (field === 'layout' && user.layout) setLayout(user.layout)`

`'article'` is truthy, so both pass their guard, and `rowEstimate`
(`ROW_HEIGHTS[layout][layout === 'list' ? density : 'comfortable']`) then indexes `ROW_HEIGHTS['article']`,
which is `undefined`, and the reader dies into its error boundary about a second after first paint.

**The fix, and the `null` decision, which the step must state rather than leave to the implementer.**
Route both sites through `coerceLayout`, and **when it returns `null`, leave the layout state
untouched. Do not fall back to `'list'`.** The two behaviours differ and the difference is real: the
SSR bootstrap has already coerced and the initializer has already landed on `'list'`, so a fallback
buys nothing on first load, but it WOULD clobber a live client choice. If the reader has toggled to
grid and the server still answers with an invalid value, "leave untouched" keeps grid while "fall back
to list" snaps the user's layout out from under them. Leaving it untouched also preserves the existing
shape of both lines, which already skip when there is nothing valid to apply. Concretely:
`const next = coerceLayout(j.user.layout); if (next) setLayout(next)`.

**`demo.tsx` needs NO fix, and this was checked rather than assumed.** It carries the identical
unguarded `rowEstimate` expression, but `'article'` is unreachable there, on four independent
grounds verified 2026-08-21: it constructs `createFixtureAdapter()` and never the server adapter, so
it never reads a users document; `getPrefs` in `src/app/_frontend/readerFixtureAdapter.ts` returns a
hard-coded `layout: 'list'`; `ReaderPrefs.layout` in `reader/adapter.ts` is typed `Layout`, which no
longer includes `'article'`; and its single `setLayout` call plus the toolbar's `setLayoutPref`
binding are both typed the same way. Its shape is NOT symmetric with `reader.tsx` (one preference
read on mount, no `/api/users/me`, no reconcile), so a coercion copied across would be dead code
guarding an impossible value. **Recheck these four facts if a future phase gives the demo a real
preference source.**

**The gate: `scripts/gate-layout-coercion.mjs`, new.** It must assert the RENDERED state after the
client has re-read `/api/users/me`, never the absence of page errors. **The crash is caught by an
error boundary, so `pageErrors` stays empty for the whole run and a `pageerror` watcher cannot see
this class of failure at all.** Sequence: seed `layout: 'article'` on the fixture admin by raw
driver; load `/reader` logged in as that user; wait for the mount effect to settle; then assert,
under the name `'a stored article layout still renders the reader, in list layout'`, that
`data-testid="reader-toolbar"` is present, that no error boundary is showing, and that
`data-testid="layout-list"` is the pressed control. Restore the fixture admin's recorded values
afterwards.

**Mutation test:** revert the coercion at ONE of the two `setLayout` sites (the `/api/users/me` mount
effect, which is the one step 6 observed firing); the named assertion must go red. Copy the file aside
first; never revert with `git checkout`.

**Cross-phase consequence, flagged not fixed:** `scripts/gate-reader-suite.mjs` discovers members by
reading `scripts/`, so this gate runs automatically, but AC 25 requires a
`scripts/gate-reader-timings.json` entry for every gate this epic adds. Phase 7 step 4 names its list
explicitly and that list does not include this gate. **Phase 7 is outside this phase's write scope;
its step 4 list needs `gate-layout-coercion.mjs` added.**

**Dependency needed during this step:** the detached dev server on port 3000 and Docker up for Mongo
on `:27019`. Do not start or kill any dev server.

**Verification:** `pnpm typecheck` exits 0; the new gate prints `all assertions passed` under the
phase environment; the mutation test reds the named assertion and only that one.

**Files touched:** `src/app/_frontend/reader.tsx`, `scripts/gate-layout-coercion.mjs`

### Step 5b — Widen the migration script's stated reason to both failure modes

**KEPT, and its purpose changed. Read this before implementing it.** This step was added to correct
a falsehood in the script's header. **There was no falsehood**: the header's claim, that
`payload.update` rejects the repair on the very field it is fixing, is true and is confirmed. The
step is kept rather than dropped because there is still real work in it, and it is not the work
originally described.

Two things are wrong with the header as shipped, and neither is the claim itself:

1. **It frames the refusal as Local-API-specific.** It is not. `PATCH /api/users/:id` refuses
   identically, with 400 and `path: layout`. A reader of the header would conclude the app's own
   write path is unaffected, which is exactly the wrong conclusion and is the one that cost this
   phase a full retraction cycle.
2. **It carries only one of the two reasons the repair is mandatory.** The second, that a stored
   `'article'` crashed the reader until step 5a, is absent.

**The script's behaviour does not change. Only its header does.** It must end up saying: Payload
validates the whole document on update, so the repair cannot go through Payload on EITHER path, which
is what forces the raw driver; there is no Payload migration runner in this repo; and the data must
go for two independent reasons, the locked-out preferences and the crash, with step 5a covering only
the second.

**Dropping the step was the alternative and was rejected**: it would leave the header narrower than
the truth and still drawing a distinction that was never real, in a file whose whole purpose is to
explain to a future operator why it exists.

**Verification:** `git diff scripts/migrate-layout-article.mjs` shows comment lines only;
`grep -n "Local API only\|does not affect the REST" scripts/migrate-layout-article.mjs` returns
nothing; the header names both failure modes; and the script still runs idempotently against this
worktree's database (seed one candidate, run, count `0`, run again, 0 modified).

**Files touched:** `scripts/migrate-layout-article.mjs`

### Step 6 — Prove the repair end to end on a seeded user

AC 2's remaining check: a user seeded with `layout: 'article'` before the script runs loads `/reader`
in list layout AND can then save a density change.

**REVISED TWICE ON 2026-08-21. Read the history before re-running, because it explains both points
below.** The first run reported point 3 as falsified: the pre-migration density write returned HTTP
200 instead of being refused. That reading was wrong. The 200 came from a stale dev-server config
still holding `article` as a valid option, and the control that exposed it was sending a value that
was NEVER valid (`{"layout":"zzz-never-an-option"}`), which returned 400 in the same conditions where
`{"layout":"article"}` returned 200. **Point 3 is reinstated as originally written and will pass on a
fresh config.** Point 2 gained its post-settle timing requirement in the same round, and that
requirement stands on its own merits: it is what catches the crash, which was real throughout.

Use the gate fixture admin, `matrix-admin@riverbed.test`, which the gates already bootstrap and log
in through `${BASE}/login`. Sequence:

1. Raw-driver seed: set that user's `layout` to `'article'` via `mongosh` on
   `mongodb://127.0.0.1:27019/riverbed-rvbd-2`.
2. Load `http://localhost:3000/reader` in a browser context logged in as that user. **Wait for the
   client's `/api/users/me` mount effect to settle before asserting anything.** Before step 5a this
   is exactly where the reader died, about a second after a correct first paint, so an assertion made
   on the SSR paint alone passes against a broken build. The reader then renders the LIST layout
   (`data-testid="layout-list"` pressed), with the toolbar present and no error boundary.
3. **Before** running the migration, change density (click `data-testid="density-full"`). **The
   preference write is REFUSED**: 400, with `path: layout`, and nothing persists. Capture it. This is
   the locked-out-preferences defect, and it is one of the two things that make the script mandatory.
   **If this returns 200, do not conclude the refusal is not real.** Send
   `{"layout":"zzz-never-an-option"}` as a control first: if that is also accepted, the dev server is
   serving a stale config and the measurement is worthless. See "Known findings" below.
4. Run `MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-2 node scripts/migrate-layout-article.mjs`.
5. Change density again. It now saves, and survives a reload, because the stored `layout` is
   `'list'` and no longer fails validation.

Points 2 and 3 are both load-bearing, and they prove different halves. Point 2's post-settle timing
catches the crash; point 3's refusal catches the lockout. Together they prove AC 2's claim in full: a
stored `'article'` loads the reader in list layout, blocks every preference write until repaired, and
allows them again once the script has run.

**Dependency needed during this step:** the detached dev server on port 3000, **serving a config
confirmed fresh** (see the control in point 3), and Docker up for Mongo on `:27019`. Do not start or
kill any dev server; other worktrees run their own.

**Verification:** `mongosh mongodb://127.0.0.1:27019/riverbed-rvbd-2 --quiet --eval 'db.users.countDocuments({ layout: "article" })'`
returns `0`; the reader rendered with its toolbar and no error boundary at point 2, asserted AFTER the
mount effect settled; the point 3 write was refused with 400 and `path: layout`; and the point 5
density change persists across a reload. Restore the fixture admin's recorded preference values when
the step finishes.

**Files touched:** none

### Step 7 — Correct the false Case E comment (AC 29)

In `scripts/gate-optimistic-settings.mjs` Case E, replace the ENTIRE first `⚠` comment block, the one
running from its `⚠ With only list/grid as layouts` opening through `…now that Article is gone.`,
with the true reason:

> the end state after a chained refusal is the server's value because `mutatePref` awaits
> `reloadPref` unconditionally, so the rollback target is not observable in the end state, and no
> third control value would change that.

The whole block goes, not just its last sentence. Its middle sentence ("…can no longer separately
distinguish 'rolled back to the chain baseline' from 'the refused write's own value stuck' after
refusal below — both read as List") is false the same way, and the file's own post-refusal assertion
contradicts it: it reads `the control shows what the SERVER holds (Grid), not the refused write value
(List)`.

**Leave the SECOND `⚠` block, about the exact sample count, untouched.**

**This is comment-only.** No assertion moves, no code executes differently, and there is therefore no
mutation test for it: there is nothing executable to red.

**Verification, the three greps AC 29 names, plus the gate:**

- `grep -c "A third layout would restore" scripts/gate-optimistic-settings.mjs` returns `0` (today `1`)
- `grep -c "both read as List" scripts/gate-optimistic-settings.mjs` returns `0` (today `1`)
- `grep -c "awaits reloadPref unconditionally" scripts/gate-optimistic-settings.mjs` returns at least `1` (today `0`)
- `git diff scripts/gate-optimistic-settings.mjs` shows only comment lines changed, and the gate passes:

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-2 BASE_URL=http://localhost:3000 \
  ALLOW_LOOPBACK_FETCH=1 CRON_SECRET=devlocalsecret MAILPIT_URL=http://localhost:8025 \
  node scripts/gate-optimistic-settings.mjs
```

**Files touched:** `scripts/gate-optimistic-settings.mjs`

### Step 8 — Prove the removal forced no silent gate edits (AC 3)

Measured, not reasoned. Three checks:

**1. No live reference to the removed layout's testids survives.**

```
grep -rnE "article-byline|article-excerpt|[\"']layout-article" scripts/ src/
```

returns **nothing**. Run 2026-08-21 against the current tree: **0 hits**.

**The bare-string form of this check is broken and must not be restored.**
`grep -rn "article-byline\|article-excerpt\|layout-article" scripts/ src/` returns **11 hits**, every
one of them inside `scripts/migrate-layout-article.mjs`, because `layout-article` is a substring of
the filename step 5 created and of the log prefix every line of that script prints. It can never
return nothing again, however complete the removal is. AC 3's substance is unaffected: measured
separately, `article-byline` 0 hits, `article-excerpt` 0 hits, `data-testid="layout-article"` 0 hits,
and no `layout-article` hit outside the migration script's own name.

**Why the quote prefix rather than the attribute form.** Requiring `data-testid="layout-article"`
would have been the obvious narrowing and it is WRONG, because a gate references a testid in two
different shapes and only one of them carries the attribute. Both appear in this repo today for the
surviving siblings: `await page.click('[data-testid="layout-grid"]')` in `gate-density.mjs`, and the
bare `assert(await pressed('layout-list'), …)` in `gate-optimistic-settings.mjs`. An attribute-only
check would pass with a live `pressed('layout-article')` still in a gate. Matching a leading quote
catches both shapes, and the migration script's occurrences are all preceded by `migrate-`, so none
of them match.

**The check was negative-controlled, because a fix like this invites over-narrowing until it cannot
fail.** Run 2026-08-21 against fixture files in a scratch directory, never against the repo: the
pattern matched all four genuine-leftover shapes (`[data-testid="layout-article"]`,
`pressed('layout-article')`, `data-testid="article-byline"`, `data-testid="article-excerpt"`) and
matched none of the three migration-script shapes (the `node scripts/migrate-layout-article.mjs`
usage line, the `migrate-layout-article:` log prefix, the error prefix). Re-run that control if the
pattern is ever edited.

**2. The three gates that touch layout controls pass unmodified**, except for step 7's comment-only
correction: `gate-density.mjs`, `gate-optimistic-settings.mjs`, `gate-demo-reading.mjs`.

**3. Exactly three files under `scripts/` are in play, and no gate is silently edited.**

```
git status --porcelain scripts/
```

**Use `git status --porcelain`, NOT `git diff --stat`.** Two of the three files are untracked at this
point in the phase and `git diff --stat` cannot see an untracked file at all, so the old phrasing
("`git diff --stat scripts/` shows exactly two entries") was blind to the two files it most needed to
see. Expected output, run 2026-08-21:

```
 M scripts/gate-optimistic-settings.mjs
?? scripts/gate-layout-coercion.mjs
?? scripts/migrate-layout-article.mjs
```

`gate-optimistic-settings.mjs` modified (step 7, comment-only), `migrate-layout-article.mjs` added
(step 5), `gate-layout-coercion.mjs` added (step 5a). **Any FOURTH entry, or any modification to a
gate other than `gate-optimistic-settings.mjs`, means the removal forced a silent edit**, which is
what this AC exists to catch. Run it before the phase commits; afterwards the two added files are
tracked and the output shape changes.

Also re-run `node scripts/gate-module-boundary.mjs --ac27-only`, because step 2 added an export to a
manifest module and gave a server function an import of it. It is browserless and database-free.

**Verification:** check 1 returns nothing; all three gates print `all assertions passed`;
`gate-module-boundary --ac27-only` passes; `git status --porcelain scripts/` shows exactly the three
entries above.

**Files touched:** none

### Step 9 — The production repair, pre-deploy half (AC 27, phase-1 half)

**Nick runs this by hand, over Tailscale.** It is not automatable from here and it is not a gate.

```
MONGODB_URL="$(cat ~/.config/riverbed/prod-mongo-url)" node scripts/migrate-layout-article.mjs
```

`mongoUrl()` in `scripts/lib/mongo-url.mjs` uses `MONGODB_URL` verbatim when it is set, so the
environment-assignment prefix is correct here. **Do not "fix" this into the shape CLAUDE.md warns
about.** That trap (`VAR="$(cat …)" mongosh "$VAR"`) is about same-line ARGUMENT expansion, where the
prefix does not affect how the same command line expands the variable. Here the child process reads
its own environment, which works.

Order is migrate-then-deploy. Writing `'list'` is valid under BOTH option lists, so running before
the deploy is safe, and idempotence makes a re-run after the deploy harmless.

**Record in this file's execution log:** the matched and modified counts the script prints, and the
`db.users.countDocuments({ layout: "article" })` value before and after.

**Dependency needed during this step:** Nick, Tailscale reachability of `100.77.21.103:27017`, and
the mode-600 connection string at `~/.config/riverbed/prod-mongo-url`. If Tailscale or the file is
unavailable, this is a blocked-return, not a skip.

**The post-deploy half is NOT part of this step and does not close this phase.** After the release
deploys, the `countDocuments` re-check runs and is recorded as a comment on
`https://nlvogel.atlassian.net/browse/RVBD-2`. See `_overview.md` → "Cross-phase facts".

**Files touched:** none

## Traceability

| AC | Step whose gate proves it |
|---|---|
| 1 | Step 4 (the single-line `grep` plus `pnpm typecheck`; steps 1 and 2 are its prerequisites) |
| 2 (a) read-time coercion, SSR | Step 3 (the named unit test on `coerceLayout`) |
| 2 (a) read-time coercion, CLIENT | Step 5a (`gate-layout-coercion.mjs`, plus its mutation test) |
| 2 (b) data repair | Steps 5 and 6 (count `0`, idempotent re-run, the seeded user rendering in list layout, the pre-migration write refused with 400, and the post-migration write persisting) |
| 3 | Step 8 |
| 27 (pre-deploy half) | Step 9 |
| 29 | Step 7 |

AC 2's half (a) is split across two steps because it is enforced at two boundaries, and step 6 proved
that pinning only the SSR one leaves the claim false: `coerceLayout` on the bootstrap alone still let
the reader crash a second after first paint. Step 3 pins the function, step 5a pins its application at
the client re-read sites. Step 5b touches no AC; it widens a comment that is true but narrower than
the truth.

## Risks

**A grep written to match CODE also matching something that merely contains the same characters.
This phase has produced TWO instances, so assume a third.**

1. **Step 1's `grep -v '.test.'`** was an unanchored regex (any char, `test`, any char), so it matched
   `data-testid` and hid a real `layout === 'article'` occurrence in `ReaderRow.tsx`. It reached the
   approved spec and survived five review rounds. Fixed with `--exclude='*.test.*'`.
2. **Step 8's `layout-article`** matched `scripts/migrate-layout-article.mjs`, a file THIS PHASE
   created in step 5, so a check that must return nothing returned 11 hits and could never pass
   again. Fixed by requiring a leading quote.

**The shape is always the same: a bare identifier greps as a substring, and substrings do not respect
the boundary between a symbol and a filename, an attribute name, or a log prefix.** Both instances
were invisible until something ran, because a passing grep and a grep that cannot fail look
identical, and so do a failing grep and a grep matching the wrong thing.

**Mitigation for any check added from here, in this phase or a later one:** anchor the pattern to the
syntax the identifier actually appears in (a quote, an attribute, a word boundary), then
negative-control it. Inject each shape a genuine leftover would take and require the pattern to match
every one, and inject the shapes it must ignore and require it to match none. Step 8 check 1 records
such a control and is the worked example. **Over-narrowing is the failure this invites:** the
attribute-only form of check 1 would have been clean, permanent, and blind to
`pressed('layout-article')`.

**`shared.ts` gaining a server-side importer.** Step 2 has `src/functions/readerBootstrap.functions.ts`
import `coerceLayout` from a `reader/` manifest module. `gate-module-boundary.mjs` polices the
opposite direction (no manifest module's graph may reach a route file, `fetch`, `useQuery`, `axios`
or an environment read), and `shared.ts` imports nothing at all, so this should be clean. Step 8
re-runs that gate rather than assuming it. **Fallback if it does object:** keep the guard inline in
`readerBootstrap.functions.ts`, export it from there, and put the unit test in a new
`src/functions/readerBootstrap.functions.test.ts` (vitest's `include` already covers `src/**/*.test.ts`).
The cost of the fallback is that the union and its guard live in two files again, which is exactly
what step 2(a) is trying to stop, so take it only if the gate actually fails.

**`pnpm generate:types` run without `MONGODB_URL`.** Rewrites `id: string` to `id: number` across
every collection, and the result still type-checks in places, so it is not self-announcing. Mitigated
by step 4's explicit `grep -n "id: number"` check. **Fallback:** `git checkout src/payload-types.ts`,
re-run with the variable set.

**Production holds more `article` users than expected, or the window reopens.** The count was never
verifiable this session (the prod mongosh invocation was permission-blocked). The script is correct
at any count including zero, and the window between the pre-deploy run and the deploy is open by
construction. **Fallback:** the post-deploy re-check in the release half catches anything that
reappeared, and a re-run is harmless.

## Known findings from this phase, outside its ACs

Neither is this phase's work, and neither changes its design. Recorded so they do not evaporate; both
became visible only through this phase's measurements. **Finding 1 is resolved and is kept as a
standing warning to anyone re-measuring validation in this repo. Finding 2 is open with no owner.**

### 1. A dev-server config reload can be logged and never happen — RESOLVED, and it is a measurement trap

**This is NOT a Payload validation bug, and the earlier entry claiming one is retracted.** Payload
validates a removed `select` option correctly on both paths. What happened is worse for anyone taking
a measurement in this repo: the dev server logs `payload config changed, reloading Payload` and then,
under conditions that are easy to hit, never reloads, for the life of the process. It kept serving
the OLD option set, so `{"layout":"article"}` was still accepted with HTTP 200 more than an hour after
the option was deleted.

**Written up in full in `docs/payload-v4-feedback.md`**, under "A dev-server config reload can be
announced and never happen, permanently", with versions, repro, the `INFO: Generating import map`
tell, and the mechanism by file. Cite that; it is not repeated here.

**The practical rule, and this phase is the reason it exists: send a value that was NEVER valid as a
control before concluding anything about validation in dev.** `{"layout":"zzz-never-an-option"}`
returning 200 means the config is stale and the measurement is worthless. Without that control, this
phase read a stale-config artifact as a finding, retracted a correct rationale on it, and had to
restore the rationale a round later. One probe with no negative control was enough to do that twice,
in opposite directions.

**No consequence for this phase's design.** The migration's clean state IS defended on the write
route; step 5a's client coercion is defence in depth against any future bad value, not the only thing
standing between the reader and a crash.

### 2. `ReaderRow`'s card else-branch is now unreachable — NO OWNER

**`ReaderRow`'s card else-branch is now unreachable, and its `layout` prop has exactly one possible
value.** Verified 2026-08-21: `ReaderRow` has a single call site, the `isGrid ? <GridCard …> :
<ReaderRow …>` branch in `src/app/_frontend/reader/ReaderItemList.tsx`, and `isGrid` is
`layout === 'grid'` in both `src/app/_frontend/reader.tsx` and `src/app/_frontend/demo.tsx`. With
`Layout` narrowed to `'list' | 'grid'`, the grid case never reaches `ReaderRow`, so `ReaderRow` is
only ever rendered with `layout === 'list'`. Its bordered `role="gridcell"` card block is therefore
dead code, and the `layout` prop it still branches on is a constant.

This is outside AC 1, which is scoped to the `article` layout alone, and outside every other AC in
this spec. It is a genuine cleanup (delete the branch, drop the prop, simplify the call site) and it
belongs to a future ticket, not to this epic. Whoever picks it up should re-verify the two facts
above first, because a later phase adding a second `ReaderRow` call site would invalidate both.

## Verification checklist

Run before calling the phase done.

- [ ] `grep -rn "'article'" src/ --include='*.ts' --include='*.tsx' --exclude='*.test.*'` returns exactly one line, the `post.functions.ts` og:type (the `--exclude` form, never a piped `grep -v '.test.'`, which matches `data-testid`)
- [ ] All three `layout === 'article'` comparisons are gone from `ReaderRow.tsx`, including the `text-lg` one on the `open-item` title
- [ ] `grep -rnE "article-byline|article-excerpt|[\"']layout-article" scripts/ src/` returns nothing (the quote-anchored form, never the bare-string form, which matches `scripts/migrate-layout-article.mjs` and can no longer pass)
- [ ] `grep -n "id: number" src/payload-types.ts` returns nothing
- [ ] `pnpm typecheck` exits 0 with no output
- [ ] `pnpm test` passes, including the named `coerceLayout('article')` → `null` test
- [ ] `node scripts/migrate-layout-article.mjs` is idempotent: a second run reports 0 modified
- [ ] `mongosh mongodb://127.0.0.1:27019/riverbed-rvbd-2 --quiet --eval 'db.users.countDocuments({ layout: "article" })'` returns `0`
- [ ] A user seeded with `layout: 'article'` loads `/reader` in list layout, asserted AFTER the `/api/users/me` mount effect settles, not on the SSR paint
- [ ] That same user's pre-migration preference write is REFUSED (400, `path: layout`), and saves normally after the script runs
- [ ] The dev server's config was confirmed FRESH before any validation measurement, using a never-valid control value (`{"layout":"zzz-never-an-option"}` must return 400)
- [ ] Both `setLayout` call sites in `reader.tsx` route through `coerceLayout`, and leave the state untouched on `null` rather than falling back to `'list'`
- [ ] `gate-layout-coercion.mjs` prints `all assertions passed`, and its mutation test (revert one `setLayout` coercion) reds the named assertion
- [ ] The migration script's header names BOTH failure modes and draws no Local-API-versus-REST distinction; `git diff` on that file since step 5 shows comment lines only
- [ ] AC 29's three greps return `0`, `0`, and at least `1`
- [ ] `gate-density.mjs`, `gate-optimistic-settings.mjs`, `gate-demo-reading.mjs` all print `all assertions passed`
- [ ] `node scripts/gate-module-boundary.mjs --ac27-only` passes
- [ ] `git status --porcelain scripts/` shows exactly three entries: `gate-optimistic-settings.mjs` modified (comment-only), `gate-layout-coercion.mjs` and `migrate-layout-article.mjs` added. Not `git diff --stat`, which cannot see an untracked file
- [ ] Phase 7 step 4's timings list has been told it needs `gate-layout-coercion.mjs` (flagged in step 5a; phase 7 is not editable from here)
- [ ] The production pre-deploy run's before and after counts are recorded in the execution log below
- [ ] Every commit subject on this phase opens with an RVBD key and mentions no assistant

## Execution log

### 2026-08-21 — Step 1 — BLOCKED on a plan defect, code complete

Pin: `model: "opus"`. Write scope declared: `src/app/_frontend/reader/shared.ts`, `src/app/_frontend/reader/ReaderRow.tsx`. Scope check: PASS, `git status --short` showed exactly those two files modified and nothing else.

**Work completed.** `Layout` narrowed to `'list' | 'grid'`; `ROW_HEIGHTS`' `article` entry deleted; all three `layout === 'article'` comparisons deleted from `ReaderRow.tsx`, the count this step predicted. The two branch ternaries collapsed to their else arms, dropping `data-testid="article-byline"` and `data-testid="article-excerpt"`. The third, the inline `text-lg` ternary on the `open-item` `<h3>`, left no interpolation, so the className became a plain string rather than an empty template literal. Three comments describing the layout as live were corrected.

Grep gate: PASS. Baseline 9 lines via the corrected `--exclude='*.test.*'` form; after the edit 5 lines, exactly the predicted set (`payload-types.ts`, two in `readerBootstrap.functions.ts`, `Users/index.ts`, the surviving `post.functions.ts` og:type).

**Typecheck gate: FAIL, and the failure is a plan defect, not an implementation defect.**

```
src/app/_frontend/reader.tsx(318,48): error TS2345: Argument of type '"list" | "grid" | "article"'
  is not assignable to parameter of type 'Layout | (() => Layout)'.
  Type '"article"' is not assignable to type 'Layout | (() => Layout)'.
```

That line is `useState<Layout>(initialLayout ?? 'list')`. `initialLayout` is destructured from `ReaderBootstrap`, whose `layout` member is still `'list' | 'grid' | 'article' | null` in `src/functions/readerBootstrap.functions.ts` — one of the two occurrences this phase reserves for step 2. So `Layout`'s narrowing and the bootstrap's narrowing are coupled and cannot be gated separately.

Step 1's text asserted `reader.tsx` "needs no change" because it reads `ROW_HEIGHTS[layout][…]`. That is true of the `ROW_HEIGHTS` indexing and overlooks the second consumer in the same file.

**Negative control run by the implementer**, which is why this is attributed to the plan rather than the edit: both files copied aside, `git checkout`-ed, `pnpm typecheck` run clean at exit 0, then the edits restored. The baseline was green.

**Disposition:** step 1's edits were left in the working tree and the phase file was amended by its own author, who kept steps 1 and 2 separate, moved the typecheck-clean requirement to step 2, and replaced step 1's typecheck half with an exact-expected-error assertion. That is a stronger gate than "exits 0" would have been here, because it pins which single breakage step 1 may leave and an unrelated regression cannot hide inside a known-red build.

### 2026-08-21 — Step 1 — PASS under the amended gate

Re-run by the session against the amended gate. Both halves pass, scope check clean.

Grep, expect the 5-line predicted set:

```
src/payload-types.ts:195:  layout?: ('list' | 'grid' | 'article') | null;
src/functions/readerBootstrap.functions.ts:26:  layout: 'list' | 'grid' | 'article' | null
src/functions/readerBootstrap.functions.ts:87:    const layout = layoutVal === 'list' || layoutVal === 'grid' || layoutVal === 'article' ? layoutVal : null
src/functions/post.functions.ts:261:    { property: 'og:type', content: 'article' },
src/collections/Users/index.ts:103:        { label: 'Article', value: 'article' },
```

count: 5

Typecheck, expect exactly one error and that it is the expected one:

```
src/app/_frontend/reader.tsx(318,48): error TS2345: Argument of type '"list" | "grid" | "article"' is not assignable to parameter of type 'Layout | (() => Layout)'.
```

error count: 1. No second error, so nothing unrelated is hiding in the red build.

Scope check: `git status --porcelain` (tracked) shows exactly `M src/app/_frontend/reader/ReaderRow.tsx` and `M src/app/_frontend/reader/shared.ts`.

### 2026-08-21 — Step 2 — PASS

Pin: `model: "opus"`. Write scope declared: `src/app/_frontend/reader/shared.ts`, `src/functions/readerBootstrap.functions.ts`, `src/collections/Users/index.ts`. Scope check: PASS, tracked changes are exactly those three plus step 1's `ReaderRow.tsx`, nothing outside either set.

**Work completed.** `coerceLayout(value: unknown): Layout | null` added to `shared.ts` directly beneath the narrowed `Layout` union, with a comment recording why the guard now lives beside the type: the union and its guard were two declarations in two files and nothing checked they agreed. `readerBootstrap.functions.ts` narrowed its `ReaderBootstrap['layout']` member to `'list' | 'grid' | null` and replaced the three-way inline comparison with a `coerceLayout(layoutVal)` call. `{ label: 'Article', value: 'article' }` deleted from the `layout` select in `src/collections/Users/index.ts`, with `defaultValue: 'list'` and the `density` field untouched.

The server-module-importing-`app/_frontend` direction was checked against precedent rather than assumed: `src/lib/feedManageActions.ts` already does it.

**Gate 1, typecheck exits 0:** PASS. Exit code 0, output is the pnpm banner only. The `reader.tsx(318,48)` TS2345 error from step 1 is gone with NO edit to `reader.tsx`, which is what the plan predicted and what makes the coupling diagnosis correct.

**Gate 2, no `article` in the two rewired files:** PASS. `grep -n "article" src/functions/readerBootstrap.functions.ts src/collections/Users/index.ts` returns nothing, exit 1.

**Gate 3, config hot-reload and the reader still serves:** PASS. The detached dev server logged `[vite] payload config changed, reloading Payload (index.ts)` plus SSR reloads for `shared.ts` and `readerBootstrap.functions.ts`. `curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/reader` returned `200`.

Additional evidence, not required by the gate: `pnpm test` green at 1090 tests in 69 files.

**Note carried to step 3:** `coerceLayout` has no unit test yet, which is exactly step 3's job. The implementer flagged it rather than widening scope to add one.

### 2026-08-21 — Step 3 — PASS

Pin: `model: "opus"`. Write scope declared: `src/app/_frontend/reader/shared.test.ts`. Scope check: PASS, that one file plus the four from steps 1 and 2, nothing outside.

**Work completed.** A `coerceLayout` describe block appended to the existing `shared.test.ts`, eight tests: the AC 2 test named exactly `maps a stored 'article' preference to null`, pass-through for `'list'` and `'grid'`, and `null` for an unrecognised string, `null`, `undefined` and non-string values. Plus an exhaustiveness pin using a module-level `const ALL_LAYOUTS: Record<Layout, true> = { list: true, grid: true }`, whose runtime test iterates `Object.keys(ALL_LAYOUTS)` rather than restating the members, so widening the union forces an edit there which in turn forces `coerceLayout` to handle the new value.

**Gate: PASS.** Same 69 test files as the 2026-08-19 baseline (a describe block was added to an existing file, no new file), tests up from 1090 to 1098. `pnpm typecheck` clean.

**Named test proven to have run**, under the verbose reporter:

```
✓ src/app/_frontend/reader/shared.test.ts > coerceLayout > maps a stored 'article' preference to null 0ms
```

Recorded because it will catch someone out later: `pnpm test`'s default reporter prints no test names, so `pnpm test | grep -i article` returns nothing even when the test ran. The verbose reporter is required to see it.

**Negative controls, run inside the step's own write scope** because `shared.ts` was out of scope (and `shared.ts` was confirmed byte-identical afterwards by checksum). Flipping the article assertion to `toBe('article')` failed with `expected null to be 'article'`, proving the test observes the real return value. Adding `article: true` to `ALL_LAYOUTS` failed typecheck with `TS2353`, proving the record's keys are genuinely arbitrated by the union rather than an inert object literal.

**Finding recorded, not acted on.** `coerceLayout`'s own comment claims the guard and the union cannot drift because they sit together. That holds only in the NARROWING direction. Widening is unguarded: add a third member to `Layout` and `coerceLayout` still compiles, still returns `Layout | null`, and silently coerces the new value to `null`, because returning a narrower set than the union permits is perfectly assignable. A user holding the new preference would land on the `'list'` fallback with no error anywhere. Test 7 closes this from the test side, which is the most a test-only step can do. The structural fix belongs in `shared.ts`: derive both from one `const LAYOUTS = ['list', 'grid'] as const`, with `type Layout = (typeof LAYOUTS)[number]` and the guard doing `LAYOUTS.includes(value as Layout)`. Out of scope for AC 1 and AC 2; logged for a later ticket.

### 2026-08-21 — Step 4 — PASS (with one in-flight correction to step 2's comment)

Pin: `model: "opus"`. Write scope declared: `src/payload-types.ts`. Scope check: PASS.

Command run once, correctly, first attempt, no recovery needed:

```
MONGODB_URL=mongodb://127.0.0.1:27019/riverbed-rvbd-2 pnpm generate:types
```

**Check 1, the diff is one line and the right line:** PASS. `git diff --stat` reports `1 file changed, 1 insertion(+), 1 deletion(-)`, and the diff is exactly `layout?: ('list' | 'grid' | 'article') | null;` becoming `layout?: ('list' | 'grid') | null;`.

**Check 2, the corruption tell:** PASS. `grep -c "id: number" src/payload-types.ts` returns `0`. Checked despite the diff looking right, because this is the failure mode the step is most exposed to and it typechecks silently when it happens.

**Check 3, AC 1's completeness check:** PASS, after the correction below.

```
grep -rn "'article'" src/ --include='*.ts' --include='*.tsx' --exclude='*.test.*'
src/functions/post.functions.ts:261:    { property: 'og:type', content: 'article' },
count: 1
```

`pnpm typecheck` exit 0. `pnpm test` 69 files / 1098 tests.

**The in-flight correction, and why it was not a weakening of the gate.** On first run the check returned 3 lines, not 1. The two extra were prose inside step 2's `coerceLayout` comment block, which explains the removal and names the removed value twice in single quotes. No live code referenced the layout; `coerceLayout` reads `value === 'list' || value === 'grid' ? value : null`.

The step 4 implementer correctly refused to edit a file outside its declared scope and reported instead. The session resumed step 2's implementer, whose comment it is, to change those two mentions from `'article'` to `` `article` ``. That is a style correction rather than a workaround: the surrounding comment already backticks every identifier it names (`Layout`, `ROW_HEIGHTS`, `layout`, `shared.ts`, `tsc`), so the single-quoted form was the outlier, and it is styled exactly like a code literal, which is why a grep looking for code could not tell them apart. The comment's content, wording and length are unchanged, and it still names the removed layout and the historical failure it documents.

The alternative, accepting 3 lines on a "no live code reference" reading, was rejected: it would have converted a mechanical check into one requiring a human to judge which hits are acceptable, every time it runs.

**One attribution error in the step 4 report, corrected here:** it attributed the comment to step 3. Step 3 touched only `shared.test.ts` and proved `shared.ts` byte-identical by checksum. The comment is step 2's.

### 2026-08-21 — Step 5 — PASS

Pin: `model: "fable"`, **escalated from the step default because this step writes a data migration**, one of the contract's three escalation triggers. Write scope declared: `scripts/migrate-layout-article.mjs`. Scope check: PASS, exactly that one new untracked file.

**Work completed.** `scripts/migrate-layout-article.mjs`, following the repo's three shipped operator-script siblings (`migrate-folders.mjs`, `migrate-read-model.mjs`, `migrate-capture-templates.mjs`): raw `MongoClient` plus `mongoUrl` from `./lib/mongo-url.mjs`, no app boot. Its header records why it bypasses Payload's Local API, with the measured `ValidationError` quoted, and records that no Payload migration runner exists in this repo.

**Implementer's verification, against this worktree's database only:** seeded one candidate, run 1 reported `matchedCount=1 modifiedCount=1` and 0 after; run 2 with no reseed reported `matchedCount=0 modifiedCount=0` and exited 0. That second run is the idempotence proof. It additionally proved the `--dry-run` path wrote nothing and the connection-failure path exits 1 (`FAILED — connect ECONNREFUSED 127.0.0.1:1`).

**Session's independent verification**, run after the implementer returned:

```
candidate count: 0
migrate-layout-article: database "riverbed-rvbd-2", 5 user(s) total.
migrate-layout-article: 0 candidate(s) with layout: 'article' before.
migrate-layout-article: matchedCount=0 modifiedCount=0.
migrate-layout-article: no-op — nothing held layout: 'article'. Safe to re-run.
exit: 0
```

`--dry-run` also confirmed clean. The seeded document, the gate fixture admin `matrix-admin@riverbed.test` (`_id 6a859b73945b03784f33c549`), was confirmed back on `layout: 'list'` by direct query.

**Six additions beyond the plan, each with a stated reason, all accepted.** The two that matter most for the production run: it prints the database NAME and total user count before any write, so a run aimed at the wrong database shows `0 user(s)` and is visible before anything changes (name only, never the URL, so credentials cannot leak into a terminal log); and it exits 1 if any `article` document survives the update, so "0 after" is asserted rather than assumed. It also adds `--dry-run` (precedent in `migrate-capture-templates.mjs`), an explicit no-op line so a clean re-run cannot read as a failure, an `updatedAt` bump on rewritten documents, and a `try/catch/finally` so the client closes on every path, which the three siblings do not do.

### 2026-08-21 — Step 6 — FAILED as specified, and it falsified AC 2's stated mechanism

Pin: `model: "opus"`. Write scope: `none`, honoured; nothing in `src/`, `scripts/` or `docs/` changed.

**Step 6 did its job by failing.** Its point 3 required a preference write to be REJECTED before the migration. It was not rejected, and that falsifies the rationale AC 2, the migration script's header, and this session's earlier probe all rest on.

**What was measured.** With `layout: 'article'` stored on the fixture admin, every preference write through the route the reader's controls actually use returned HTTP 200 and persisted:

```
PATCH /api/users/6a859b73945b03784f33c549  {"density":"full"}  -> 200  "Updated successfully."
   response doc shows layout:"article" alongside the accepted change
```

Swept across all five preference fields with a fresh `'article'` seeded before each: `density`, `theme`, `defaultMode`, `layout: 'grid'` and `layout: 'article'` itself. All five returned 200 and persisted. **The last is a separate defect:** `layout` is a `select` whose options are now only `list` and `grid`, and the REST route accepted a value outside them.

**Why the earlier probe disagreed, and it is the session's error.** The probe that produced the "migration is MANDATORY because Payload validates the whole document" verdict used `payload.update`, the Local API, and its `ValidationError` was real. The reader's controls do not use that path; they use `PATCH /api/users/:id`. So the claim was measured on the wrong path and should not have been generalised to the app's behavior. It drove Nick's migration decision.

**The migration is still mandatory, for a worse reason: a stored `'article'` CRASHES the reader.**

SSR first paint, with the client's `/api/users/me` GET held open, is correct:

```
layoutPressed: "list", reader-toolbar: 1, density-toggle: 1, errorBoundary: 0
```

The moment that response is released, roughly one second in:

```
layoutPressed: "none", reader-toolbar: 0, errorBoundary: 1
body: "Something went wrong! | Cannot read properties of undefined (reading 'comfortable')"
```

Mechanism, verified independently by the session: `coerceLayout` is applied in exactly one place, `getReaderBootstrapFn`. The client then re-reads the raw stored value at two sites in `reader.tsx` and coerces at neither, `if (j.user.layout) setLayout(j.user.layout)` in the `/api/users/me` mount effect and `if (field === 'layout' && user.layout) setLayout(user.layout)` in the preference reconcile. `'article'` is truthy, so `rowEstimate` indexes `ROW_HEIGHTS['article']`, which is `undefined`. `demo.tsx` carries the identical unguarded `rowEstimate`.

**The crash is caught by an error boundary, so `pageErrors` stayed empty for the whole run.** A gate watching only `pageerror` cannot see this class of failure.

**Migration's real effect, proven:** it takes the reader from crashed to working. After it ran, the toolbar was present, no error boundary, `layout-list` pressed, and a density change clicked through the real control persisted across a reload.

**Restore confirmed.** Article count 0; fixture admin back to its recorded values (`layout: list`, `density: comfortable`, `theme: system`, `defaultMode: river`); layout distribution `[{ _id: 'list', n: 5 }]`.

**Nick's decisions, taken on this evidence:** the client coercion is fixed IN phase 1, because AC 2's own claim that the reader loads in list layout cannot honestly close without it. The select-options bypass on the REST route is investigated now, before the PR, as possible Payload v4 feedback.

### 2026-08-21 — Step 6's contradiction RESOLVED: it was a stale dev-server config, and the original claim stands

This entry supersedes the interpretation in the Step 6 entry above. **Step 6's HTTP 200 was an artifact.** The dev server was running a config that still held `article` as a valid `select` option, more than an hour after logging that it had reloaded.

**The control that exposed it:** `PATCH {"layout":"zzz-never-an-option"}` returned 400 in the same conditions where `PATCH {"layout":"article"}` returned 200. A validator cannot be lenient and strict in the same instant, so the running process must have held the old option set. A metadata-only `touch` on `src/collections/Users/index.ts` then made `article` return 400 as well.

**Re-measured on a confirmed-fresh config, disposable probe user, `matrix-admin` untouched:**

```
plant layout:"article" (raw driver), PATCH {"density":"condensed"} -> 400, path: layout, NOT saved
plant layout:"article" (raw driver), PATCH {"theme":"dark"}        -> 400, path: layout, NOT saved
plant layout:"zzz-never-an-option",  PATCH {"density":"full"}      -> 400, path: layout, NOT saved
PATCH {"layout":"article"}                                          -> 400
PATCH {"layout":"grid"}                                             -> 200, persisted   (positive control)
```

Three target fields, two out-of-options stored values, all refused, all `path: layout`, zero persistence.

**So BOTH failure modes are real and independent, and each alone makes the migration mandatory:**

1. An affected user cannot save ANY preference. Validation is identical on the REST route and the Local API; that distinction was never real.
2. An affected user's reader crashes client-side, because the client re-read was uncoerced. Fixed in step 5a.

**Root cause, now written up in `docs/payload-v4-feedback.md`:** in `payload@4.0.0-canary.27` on `@payloadcms/tanstack-start`, the dev server logs `payload config changed, reloading Payload` unconditionally, before knowing whether a subscriber exists. If the event lands while the module graph holding the listener has been discarded, the reload never runs and nothing ever reconciles, so the stale config is permanent for the process lifetime. The tell is that an executed reload prints `INFO: Generating import map`; that line appeared exactly once in a 63-minute window and not after the notice.

**Method note for anyone re-measuring validation in dev here: send a value that was NEVER valid, as a control, before concluding anything.** That single request separates "the validator is lenient" from "the config is stale". The session was wrong on this question in both directions, each time from a single probe on an unstated config state.

### 2026-08-21 — Step 5a — PASS

Pin: `model: "opus"`. Write scope declared: `src/app/_frontend/reader.tsx`, `scripts/gate-layout-coercion.mjs`. Scope check: PASS.

**Work completed.** `coerceLayout` applied at both raw re-read sites in `reader.tsx`: the `/api/users/me` mount effect and `reloadPref`'s reconcile. The plan's `null` decision implemented as specified, leaving the layout state untouched rather than falling back to `'list'`, so an invalid server answer cannot clobber a live client choice. `demo.tsx` correctly untouched, on the plan's four-ground finding that the value is unreachable there.

**`scripts/gate-layout-coercion.mjs` added.** No `pageerror` assertion anywhere; `pageErrors` is collected for diagnostics only, with a comment recording why it must never be the gate. Case A covers the mount effect, Case B the reconcile, so each edit is independently tested. Session's own run, all assertions passing, including two guards worth naming:

```
ok: A setup: the client mount effect really issued its /api/users/me read, so this is not a first-paint assertion
ok: A: the stored value is still 'article' at assertion time, so the client coerced rather than the data being repaired
ok: B: an uncoercible reconcile answer LEAVES the live choice alone — Grid is still pressed, not reset to List
```

**Three mutation tests, all via a scratchpad copy, never `git checkout`.** The named one reverts the mount-effect coercion and reds Case A with step 6's exact body text (`Cannot read properties of undefined (reading 'comfortable')`), while Case B stays green and **no page error is reported**, which is the demonstration that a `pageerror` watcher would have passed against the broken build. Two extra controls: reverting the reconcile coercion reds both Case B assertions while Case A stays green; and changing the reconcile to `setLayout(nextLayout ?? 'list')` reds ONLY the decision assertion, proving the "leave untouched" choice is observed rather than assumed.

`pnpm typecheck` exit 0, `pnpm test` 69 files / 1098 tests, database clean at 0.

**Finding carried forward:** an early gate run failed a database-wide "no user holds `article`" assertion at count 1, caused by the session's own concurrent verification subagent creating and repairing `probe-layout-<stamp>@riverbed.test` fixtures in the same database. The implementer correctly demoted that check to a named diagnostic note and scoped its hard cleanup assertion to its own fixture user; left as an assertion it would have intermittently red on a neighbour's in-flight document.

**Still outstanding, outside this step's scope:** phase 7 step 4's explicit gate list needs `gate-layout-coercion.mjs` added, for AC 25's timings entry.

### 2026-08-21 — Step 7 — PASS (AC 29 closed)

Pin: `model: "opus"`. Write scope declared: `scripts/gate-optimistic-settings.mjs`, comment lines only. Scope check: PASS, and verified stronger than the declaration requires: `git diff -U0` filtered to non-comment, non-blank changed lines returns **0**.

**The implementer verified the mechanism itself rather than accepting the session's account**, which was the instruction, because a comment asserted on someone's say-so is exactly how the original false comment propagated. It confirmed three things in the code: `createMutator.run` runs `safely(() => mutation.rollback(state.baseline))` inside the `if (!ok)` branch and reaches `call.settle` only in the trailing `finally`; `mutatePref` closes with a bare `await reloadPref(field)` outside any `if (outcome.ok)`; and `run`'s `finally` deletes the key before `settle`, so `reloadPref`'s `pending(key) !== 0` early-out does not block the end-of-chain reconcile.

**Block replaced**, 7 comment lines out, 12 in. The false claims are gone: that only two layouts cost the gate a discrimination, and that both cases "read as List". The replacement records the true mechanism, that the rollback target is not observable in the end state at all because the reconcile always lands last, so no third control value would buy anything back. The file's own post-refusal assertion agrees and is now cited in the comment.

**Greps, session-run:**

```
A third layout would restore: 0  (was 1)
both read as List:            0  (was 1)
awaits reloadPref uncond:     1  (was 0)
```

Both neighbouring `⚠` blocks survive, confirmed by grep: `SAMPLE ACROSS THE WINDOW` and `The count is asserted EXACTLY` each still present once. The first of those is a true rationale earned by a prior review and deleting it would have been a real loss.

**Gate re-run by the session after the change: `gate-optimistic-settings: PASS`**, exit 0.

**No mutation test, stated rather than invented.** Nothing executable changed, so no product behaviour can be broken to force a named assertion red. AC 29 is the one criterion in this epic that legitimately carries none.

**Implementer's note worth keeping:** its first attempt wrapped `awaits reloadPref unconditionally` across a line break, so `grep -c` returned 0 while the sentence was plainly present. It rewrapped the block to put the phrase on one line. A grep-checkable claim has to survive the formatter, and that is a real constraint on writing a comment whose presence is the gate.

### 2026-08-21 — Step 5b — PASS

Pin: `model: "opus"`. Write scope declared: `scripts/migrate-layout-article.mjs`, header comment only. Scope check: PASS.

**The implementer caught a flaw in the session's own verification instruction, and substituted a better check.** The step said to prove comment-only via `git diff`. That file is UNTRACKED (created by step 5, uncommitted), so `git diff` prints nothing and proves nothing. It instead saved the pre-edit code region, from the first `import` to EOF, and diffed it against the same region afterwards: identical, zero differences. Session confirmed independently: the first code line is 60, and `head -n 59 | grep -vE '^//' | grep -vE '^$'` returns 0 lines, so the entire header is comment.

**What changed.** The old block framed the refusal as Local-API-specific and carried only one of the two reasons. The new header has four sections: the bypass reason kept and widened with the merge-then-validate mechanism; an explicit "this is NOT Local-API-specific" correction with both paths refusing at 400 `path: layout`; both independent failure modes with their measurements, including the `{"layout":"grid"}` 200 positive control, stating that step 5a's coercion fixes the crash ONLY and that only this script clears the refusal; and a short re-measurement warning about the stale-config trap, citing `docs/payload-v4-feedback.md` rather than repeating it.

**Session's own checks:** the correction sentence present once, `zzz-never-an-option` present twice, the feedback file cited once, and the script re-run as a clean no-op at exit 0 with `matchedCount=0 modifiedCount=0`.

**Two implementer choices worth keeping.** It cited the re-read sites as `src/app/_frontend/reader.tsx`, where `coerceLayout` actually lands, rather than a `src/routes/reader.tsx` that does not exist. And it used no em-dashes in the new text; the three remaining in the file are pre-existing runtime `console` strings outside its scope.

### 2026-08-21 — Step 6 — PASS on re-run (AC 2 closed)

Pin: `model: "opus"`. Write scope: `none`, honoured; only scratchpad files written.

**Freshness control ran FIRST, before any measurement, and passed:**

```
PATCH {"layout":"zzz-never-an-option"} -> 400, path: layout
PATCH {"layout":"article"}             -> 400, path: layout
PATCH {"layout":"grid"}                -> 200, persisted   (positive control)
```

The two refusals agree, so the process is not holding the old option set, and the `grid` 200 proves the route is not blanket-refusing. The first run's artifact is absent. **This control is now the precondition for trusting any validation measurement in this repo.**

**Point 2, the reader renders, asserted POST-SETTLE:**

```
FIRST PAINT   layoutPressed:"list" toolbar:1 errorBoundary:0
/api/users/me GETs observed: 1        <- the mount effect really ran
POST-SETTLE   layoutPressed:"list" toolbar:1 errorBoundary:0
stored layout at assertion time: article
pageErrors: []
```

The stored value was still `article` when the assertion ran, so the client coerced rather than the data being repaired. Step 5a holds. The same moment produced `errorBoundary:1` and the `undefined (reading 'comfortable')` crash on the first run.

**Point 3, the load-bearing one, REINSTATED AND PASSING.** Clicking the real `density-full` control before the migration:

```
400  req={"density":"full"}
{"errors":[{"name":"ValidationError","data":{"id":"6a859b73945b03784f33c549","collection":"users",
"errors":[{"label":"Layout","message":"This field has an invalid selection.","path":"layout"}]},
"message":"The following field is invalid: Layout"}]}
```

Database identical before and after; `density` stayed `comfortable`. Nothing persisted.

**Point 4, migration:** `1 candidate(s)` before, `matchedCount=1 modifiedCount=1`, `0 candidate(s)` after.

**Point 5, after the migration** the same click returned 200, persisted, and survived a full reload (`densityPressed:"full"`, database `density: full`).

`pageErrors` was empty for the entire run, in both the crashed and the working states. That is the standing reason a `pageerror` watcher can never be the gate for this class of defect.

**Restore confirmed by an independent `mongosh` process:** all four preference fields back to their recorded values, article count 0, layout distribution `[{ _id: 'list', n: 5 }]`. Per-run fixture feed and items created and deleted (`subscriptions:1 items:6 feeds:1 _items_versions:6 _feeds_versions:1`), both querying back at 0.

**One setup detail the implementer got right and worth keeping:** it logged in BEFORE seeding `article`, so a login-time write could not be blocked by the very value under test. Seeding first would have made the login itself a casualty and confused the measurement.

### 2026-08-21 — Step 8 — PASS, after its own check was found broken (AC 3 closed)

Write scope: `none`. Session-run.

**Check 1 was broken by a file THIS PHASE created.** The original bare-string form returned 11 hits, all from `scripts/migrate-layout-article.mjs`, because `layout-article` is a substring of that script's own filename and of every log line naming it. Step 5 created that file, so the check could never have passed again however complete the removal was.

**The substance was fine all along**, verified per-target before any amendment: `article-byline` 0, `article-excerpt` 0, `data-testid="layout-article"` 0, and zero `layout-article` hits outside the migration script.

**This was the SECOND instance of one hazard in this phase**, now named at the top of the Risks table: a bare identifier greps as a substring, and substrings do not respect the boundary between a symbol and a filename, an attribute name, or a log prefix. Step 1's `grep -v '.test.'` matched `data-testid`; step 8's `layout-article` matched a file this phase added.

**The session proposed a fix that was wrong, and the plan author rejected it.** Matching only `data-testid="layout-article"` would be clean and permanent and **blind to a live `pressed('layout-article')` in a gate** — the bare form is what `gate-optimistic-settings.mjs` actually uses, while `gate-density.mjs` uses the attribute form. That is precisely the over-narrowing the amendment was warned against, proposed by the one issuing the warning. The adopted form anchors on a leading quote so it catches both shapes, and the migration script's occurrences are all preceded by `migrate-`.

**The author negative-controlled the check itself**, against scratchpad fixtures, never the repo: the pattern matched all four genuine-leftover shapes and none of the three migration-script shapes.

**Check 3's mechanism was also wrong, not just its count.** It used `git diff --stat scripts/`, which cannot see untracked files, and two of the three files under audit are untracked. It would have reported a tidy one-entry result while blind to most of what it inspected. Replaced with `git status --porcelain scripts/`.

**Session-run results:**

```
check 1 (corrected):  no hits, exit 1
check 3 (corrected):   M scripts/gate-optimistic-settings.mjs
                      ?? scripts/gate-layout-coercion.mjs
                      ?? scripts/migrate-layout-article.mjs
gate-density:               all assertions passed
gate-optimistic-settings:   PASS
gate-demo-reading:          all assertions passed
gate-module-boundary --ac27-only: PASS
pnpm test:      69 files / 1098 tests
pnpm typecheck: exit 0
```

No gate other than `gate-optimistic-settings.mjs` was modified, and that one is comment-only, so the removal forced no silent gate edits. **AC 3 closed.**

**Divergence recorded deliberately:** the spec's AC 3 still carries the broken bare-string grep. The phase file uses the corrected form and says so. The spec is being fixed separately.

### 2026-08-21 — Step 9 — PASS, pre-deploy half (AC 27's phase-1 half closed)

Run by Nick, by hand, over Tailscale. Not automatable from here and not a gate.

**Count taken BEFORE anything wrote**, so the expectation was known in advance:

```
mongosh "$(cat ~/.config/riverbed/prod-mongo-url)" --quiet --eval 'db.users.countDocuments({ layout: "article" })'
0
```

**The script's own production run:**

```
MONGODB_URL="$(cat ~/.config/riverbed/prod-mongo-url)" node scripts/migrate-layout-article.mjs

migrate-layout-article: database "riverbed", 1 user(s) total.
migrate-layout-article: 0 candidate(s) with layout: 'article' before.
migrate-layout-article: matchedCount=0 modifiedCount=0.
migrate-layout-article: 0 candidate(s) with layout: 'article' after.
migrate-layout-article: no-op — nothing held layout: 'article'. Safe to re-run.
```

**Open question 1 is answered: the production count is 0.** No production user was ever affected by either failure mode. The migration is a safety net, not a repair.

**The run was still worth performing, and the reason is worth keeping.** With a zero count it is a rehearsal rather than a repair: it proves the invocation works against production over Tailscale while nothing depends on the result. If the post-deploy check ever returns non-zero, the command is already known-good. It also exercised the script's own orientation output, which printed the production database name `riverbed` and `1 user(s) total`, exactly the check that would have caught a run aimed at the wrong database.

**The environment-assignment prefix behaved as the plan predicted**, and is NOT the CLAUDE.md trap. That trap is `VAR="$(cat …)" mongosh "$VAR"`, where same-line argument expansion leaves the variable empty. Here the child process reads its own environment, and `mongoUrl()` uses `MONGODB_URL` verbatim, so it resolved correctly. The production database name in the output is the proof.

**The post-deploy half is NOT closed by this and does not close this phase.** After the release deploys, `db.users.countDocuments({ layout: "article" })` is re-checked and must be `0`, recorded as a comment on https://nlvogel.atlassian.net/browse/RVBD-2. That half gates the RELEASE, because the deploy is post-merge and this repo forbids doc-only PRs. The window it guards is real: the OLD build still offers the Article control until the deploy lands, so a user could select it after this run.

**Finding recorded, not acted on:** `ReaderRow` is now only ever rendered with `layout === 'list'`, because `ReaderItemList.tsx` routes grid to `GridCard` in a separate branch and never reaches `ReaderRow`. Its entire card else-branch (the bordered `role="gridcell"` block) is therefore unreachable and its `layout` prop has one possible value. Outside AC 1's scope; logged for a later decision.

## Review log

2026-08-21 — changes requested — 1 blocking / 2 advisory (round 1)
2026-08-21 — approved — 0 blocking / 0 advisory (round 2)
