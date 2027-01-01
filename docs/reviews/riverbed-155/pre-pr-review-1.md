# Pre-PR review: riverbed#155 Two worktrees cannot run the same gate at once

**Branch:** `riverbed-155-fixture-ports` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `2d71a749f6d88ff1b291422035e9b68f9125bd41` (`riverbed#155 Give each worktree its own fixture feed ports`), no uncommitted changes and no untracked files at the start, 10 files total, +51 / -15
**Reviewed against:** `nick-vogel/riverbed#155`, `CLAUDE.md`, `docs/lanes/README.md`, `.claude/rules/no-test-database.md`, and the global review rules. No earlier review doc exists for this issue.
**Date:** 2027-01-01
**Reviewer:** 1 code-review agent + verify pass

## What was verified and how

| Check | Method | Result |
| --- | --- | --- |
| Unit suite | `pnpm exec vitest run` | Passed: 192 files, 2,970 tests |
| Typecheck | `pnpm exec tsc --noEmit` | Passed, no output |
| Typed lint | `pnpm exec eslint .` | Passed, exit 0 |
| Syntax of the seven gates | `node --check` on each | Passed |
| Each gate has its own port in this worktree | Called `laneFixturePort()` for all seven ports in this worktree (offset 67) | 39281 to 40621, 39282 to 40622, 39284 to 40624, 39285 to 40625, 39286 to 40626, 39288 to 40628, 39291 to 40631 |
| The new ports bind while the old ones are held | Held all seven old ports on 127.0.0.1 in one process, then bound each derived port | All seven bound. A second bind on each old port gave `EADDRINUSE` |
| The clean-up still finds the feeds | Called `isFixtureFeed()` on the new address of each gate, and read each gate's own clean-up | True for all seven. The shared rule accepts a loopback host on any port. `gate-kick-quiet` builds its pattern from `FIXTURE_PORT`, and `gate-kick-outcome-latency` deletes by feed id |
| No assertion in a gate changed | Read the diff of the seven gates | Holds: only the import, the port constant and one comment changed |
| Every fixed fixture port is converted | Searched tracked files for `39xxx`, `FIXTURE_PORT` and `.listen(` | Holds: every other `.listen(` in `scripts/` uses port 0 or a port the system gave it |
| The new test can fail | Scratch worktree: step 10, step 1, step 60, lane ignored | All four turned it red on an assertion |
| The new test against the base | Scratch worktree at the base: as is, then with a stub that returns its argument | Red both times. The stub run failed on the assertion (7 distinct ports, not 1400) |
| A gate back on a fixed port | `repro/fixed-port-is-not-caught.sh` | Not caught: 60 tests pass (finding 1) |
| Lane span reduced to 150 | Scratch worktree, 40 second limit | The run never ended and was killed (finding 2) |
| Merge with `origin/main` at `ab9e8d6` (`Merge pull request #159 from nick-vogel/riverbed-153-mail-network`) | `git merge-tree --write-tree HEAD origin/main` | No conflict |
| The seven gates against a real server | Not run | This worktree has no dev server on 3067 and no Mailpit on 8092, and a review starts no infrastructure. See "Needs Further Investigation" A |

**Overall:** The change does what the issue asks at the level a review without a server can reach. Each worktree gets a stable port for each gate, the main checkout and CI keep the old ports, and the clean-up still matches. Three LOW findings remain, all in tests, comments and docs. The issue also asks that each gate runs while its old port is held, and nobody has recorded that run, so do it before the PR opens.

## Approach decisions

- Fixture port: derived from the lane offset in `scripts/lib/lane.mjs`, as the app and Mailpit ports are. A free port from the system was rejected, because the feed address identifies the feed record a gate reuses.
- Guard against a fixed port: a scan of the script sources in `scripts/lib/lane.test.mjs`, in the shape of the existing `INLINE_BASE_DEFAULT` and `INLINE_MAILPIT_DEFAULT` scans there.

## Confirmed Issues

### 1. Nothing fails when a gate goes back to a fixed port — LOW

- **Location:** `scripts/lib/lane.test.mjs:142`
- **Attribution:** Introduced. The branch adds the rule and its test, and the test reads a typed copy of the port list rather than the gates.
- **Real-world trigger:** a new gate is written by copying an older one, with `const FIXTURE_PORT = 39289`, or with a port a sibling already uses. Only someone who runs gates in two worktrees meets the failure, so it has no user path and is capped at LOW.

**Evidence**

```js
const ports = [39281, 39282, 39284, 39285, 39286, 39288, 39291]
expect(ports.map((port) => fixturePortFor('riverbed', port))).toEqual(ports)
```

**Failure mode:** with `gate-refresh.mjs` set back to `const FIXTURE_PORT = 39281`, all 60 tests in the file pass, and the collision from the issue is back. Proved by `repro/fixed-port-is-not-caught.sh`, which exits 1 today.

**Recommended fix:** add this block directly above the comment `/** An inline default for the lane's mailbox, in any of the spellings that work. */`. In a scratch worktree it passed on HEAD, failed with `gate-refresh.mjs` on a literal, and failed with two gates on one port. ESLint passed on it.

```diff
+const FIXED_FIXTURE_PORT = /\bFIXTURE_PORT\s*=\s*\d|\.listen\(\s*[1-9]/
+
+describe('a gate takes its fixture port from the lane', () => {
+  it('recognises the spellings that would put every lane on one port', () => {
+    expect(FIXED_FIXTURE_PORT.test('const FIXTURE_PORT = 39281')).toBe(true)
+    expect(FIXED_FIXTURE_PORT.test("fixture.listen(39281, '127.0.0.1', resolve)")).toBe(true)
+    expect(FIXED_FIXTURE_PORT.test("site.listen(0, '127.0.0.1', resolve)")).toBe(false)
+  })
+
+  it('finds no fixed one in scripts/', () => {
+    const offenders = scriptFiles.filter((f) => FIXED_FIXTURE_PORT.test(codeOf(f.source))).map((f) => f.name)
+    expect(offenders).toEqual([])
+  })
+
+  it('gives no two gates one port, and keeps them inside one lane step', () => {
+    const ports = scriptFiles.flatMap((f) =>
+      [...codeOf(f.source).matchAll(/laneFixturePort\((\d+)\)/g)].map((m) => Number(m[1])),
+    )
+    expect(ports.length).toBeGreaterThanOrEqual(7)
+    expect(new Set(ports).size).toBe(ports.length)
+    expect(Math.max(...ports) - Math.min(...ports)).toBeLessThan(20)
+  })
+})
```

**Remediation brief**

- **Design intent:** every value a worktree must not share comes from `scripts/lib/lane.mjs`. A gate passes its own port to `laneFixturePort()`, which adds 20 times the lane offset. That holds only while all gate ports are distinct and fit inside one step of 20. The build already rejects an inline `BASE_URL` or `MAILPIT_URL` default by scanning the script sources.
- **Full surface:** `scripts/lib/lane.test.mjs` only. The seven callers the scan reads are `scripts/gate-analytics.mjs:54`, `scripts/gate-feed-health.mjs:54`, `scripts/gate-feeds-add.mjs:62`, `scripts/gate-kick-failure.mjs:48`, `scripts/gate-kick-outcome-latency.mjs:73`, `scripts/gate-kick-quiet.mjs:38` and `scripts/gate-refresh.mjs:56`.
- **Must preserve:** the existing test `gives each gate of each lane a fixture port of its own`, which covers the arithmetic over all lanes. The scan reads code through `codeOf`, so a comment that names a port stays legal. The scan covers `scripts/*.mjs` and not `scripts/lib/`, where `feed-fixture.mjs` listens on a port held in a variable.
- **Do not touch:** the port numbers in the gates. `gate-fixture-widening.mjs:94` names 39999 on purpose and never listens on it.
- **Proof:** commit the fix first, because the script checks out HEAD. Then `docs/reviews/riverbed-155/repro/fixed-port-is-not-caught.sh` exits 0 and prints `CAUGHT`. It exits 1 today.

### 2. The new test hangs instead of failing when the lane span shrinks — LOW

- **Location:** `scripts/lib/lane.test.mjs:146`
- **Attribution:** Introduced.
- **Real-world trigger:** someone lowers `LANE_SPAN` in `scripts/lib/lane.mjs`, or changes the hash so it no longer reaches every offset. No user path, so capped at LOW.

**Evidence**

```js
for (let i = 0; lanes.size < 199; i++) lanes.set(laneOffset(`lane-${i}`), `lane-${i}`)
```

**Failure mode:** with fewer than 199 offsets the condition never turns false. The loop is synchronous, so the test timeout cannot stop it. With `LANE_SPAN` at 150 the run had not ended after 40 seconds and was killed, where the whole file normally takes a few seconds.

**Recommended fix:** in a scratch worktree, this failed at once at a span of 150 with `expected 150 to be 199`, and passed on HEAD.

```diff
-    for (let i = 0; lanes.size < 199; i++) lanes.set(laneOffset(`lane-${i}`), `lane-${i}`)
+    for (let i = 0; i < 5_000; i++) lanes.set(laneOffset(`lane-${i}`), `lane-${i}`)
+    expect(lanes.size).toBe(199)
```

**Remediation brief**

- **Design intent:** the test takes one name for each of the 199 possible offsets, then checks that no two gate ports in any two lanes are equal. It must visit every offset, and it must end when it cannot.
- **Full surface:** `scripts/lib/lane.test.mjs:146`.
- **Must preserve:** coverage of all 199 offsets, and the two checks after the loop (all ports distinct, all below 49,152). The fix drops the early exit on purpose: 5,000 hashes cost a few milliseconds.
- **Do not touch:** `LANE_SPAN` and `FIXTURE_LANE_STEP`.
- **Proof:** in a scratch worktree, set `LANE_SPAN = 150` in `scripts/lib/lane.mjs` and run `pnpm exec vitest run scripts/lib/lane.test.mjs`. It hangs today, and must fail on an assertion after the fix.

### 3. Comment hygiene — LOW (aggregated)

- `scripts/gate-refresh.mjs:45`: "A FIXED port, deliberately, not an ephemeral one: the feed URL is the identity" → "The same port on every run of a lane, deliberately, not an ephemeral one: the feed URL is the identity"
- `scripts/lib/lane.mjs:86`: "so a step of 20 keeps every gate of every lane on a port of its own." → "so a step of 20 keeps the gates of two lanes apart. Two lanes with the same offset share these ports, as they share their app and mail ports."
- `docs/lanes/README.md:17`: "that port plus 20 times the offset" → "that port plus 20 times the offset, 39301..43271"
- `docs/lanes/README.md:20`: "The three ports are one offset added to three bases, and the offset is" → "The app port and the two Mailpit ports are one offset added to three bases, a fixture port adds 20 times that offset, and the offset is"

## Needs Further Investigation

### A. Each gate runs in a worktree while its old port is held: confirmed by one run of the seven gates

The issue asks for this, and the commit records no such run. CI does not cover it. CI is a main checkout, so its offset is 0 and its ports are the old ones, and of the seven only `gate-refresh` is in the request suite it runs. What is proved is the part below the gates: the derived ports bind while the old ones are held, and each gate's listener and feed address read the one constant.

To settle it, from this worktree with Docker up:

1. `pnpm mail:up`
2. `ALLOW_LOOPBACK_FETCH=1 pnpm dev`, left running in its own terminal
3. `node docs/reviews/riverbed-155/repro/hold-old-ports.mjs`, left running in its own terminal
4. `pnpm gate gate-analytics gate-feed-health gate-feeds-add gate-kick-failure gate-kick-outcome-latency gate-kick-quiet gate-refresh`
5. `pnpm mail:down` when finished

All seven passing confirms it. `gate-analytics` also needs a published post and the analytics variables that `docs/lanes/README.md` describes, so a failure there that names either one is the setup and not this change. A `could not bind` line from any gate is a real failure.

## Reviewed and Dismissed

- Two worktrees can hash to the same offset and then share fixture ports: true today for two groups of linked worktrees on this machine (offsets 45 and 110). They already share an app port and Mailpit ports, so they could not run at the same time before this change either. Not widened here.
- The derived ports can reach a port the repo uses: no. They span 39301 to 43271 in a worktree, clear of 3000 to 3199, 1025 to 1224, 8025 to 8224 and 27019. No derived port equals 39999 or 41337, which appear in fixtures as addresses only.
- The derived ports sit in Linux's usual range for outgoing connections: so did the old ones, and CI keeps the old ones.
- `laneFixturePort()` throws in a checkout whose name cannot be a lane, even with all three lane variables set: `requireLane()` already calls `laneName()` first and fails there.
- The app's guard against private addresses could refuse the new ports: no. Its loopback exception reads the address and never the port.
- A worktree database can still hold a feed on an old port: the shared purge matches any loopback port, so the next purge removes it.
- `laneFixturePort()` itself has no direct test: replacing its body with `return port` leaves the tests green. It is one line over two tested functions, and a test of it would prove nothing in CI, where the offset is 0.

## Minor / nits

- `pnpm lane` does not print the fixture ports, though `docs/lanes/README.md` says it prints this worktree's values. Each gate names its own port when it cannot bind, so nobody is stuck without it.
- The comment on `laneFixturePort()` says a stable port lets a run reuse its feed record. `gate-feed-health.mjs:139` puts the time in its feed path, so it makes a new record on every run anyway. It did so before this branch.
- `49_152` in the new test is the first port macOS gives to outgoing connections, and the test does not say so.

## Test quality

Tests added: 1. Green against the base: 0. Tautology shapes found: 0. Removal tests: 0. The test turns red for a smaller step, a step that is too large, and a port that ignores the lane. Strengthen it per findings 1 and 2, and delete nothing.

## Before opening the PR

- **CI readiness:** unit suite, typecheck and lint pass locally. The branch is one merge behind `origin/main` and merges with no conflict.
- **Commit hygiene:** one commit with a clear subject. Commit this doc and its `repro/` folder.
- **Likely reviewer asks:** the result of the run in A.

## Verdict

**Ready with follow-ups.** 0 CRITICAL, 0 HIGH, 0 MEDIUM, 3 LOW. No finding blocks the PR. The gate is the run in A, because the issue asks for it and CI cannot show it. Findings 1 to 3 are small enough to fix on this branch, and can also ship as a follow-up.

## Notes from the implementer: 2027-01-01

- **Item A is settled.** I ran the seven gates in this worktree before the PR opened, with another process holding all seven old ports. All seven passed. The result is in the text of PR #164. The review did not look there.
- **Deferred:** findings 1 to 3 (LOW), as the review gate leaves findings below MEDIUM in its end report.
- **Heading format:** the three finding headings now use the separator that the gate tool reads. Their words did not change.
