# Pre-PR review: riverbed#153 Start a worktree's mailbox without a Docker network of its own

**Branch:** `riverbed-153-mail-network` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `2b07bea47adc65a85ba65efa437233fd6746f413` (`riverbed#153 Start a worktree's mailbox without a Docker network of its own`), clean working tree (0 uncommitted files, 0 untracked files), 1 file total, +4 / −0 (`docker-compose.dev.yml`). PR #159 is already open on this HEAD.
**Reviewed against:** `nick-vogel/riverbed#153` ("pnpm mail:up fails once Docker runs out of networks"), `CLAUDE.md`, `docs/lanes/README.md`, the global review rules. No plan docs found. First review of this branch (`--fresh`).
**Date:** 2027-01-01
**Reviewer:** 1 code-review agent + verify pass (Claude)

## What was verified and how

"Isolated daemon" below is a throwaway `docker:28-dind` container (Engine 28.5.2, Compose 2.40.3) started with an address pool that holds two networks, so exhaustion could be produced without touching the Docker on this Mac. The real `scripts/lane-mailpit.mjs` ran against it through a `docker` shim. "Host" is Docker Desktop (Engine 28.3.0, Compose 2.38.1).

| Check | Method | Result |
| --- | --- | --- |
| Working surface | `review-source`, `git diff`, `git status --porcelain` | 1 file, +4 / −0, tree clean |
| The defect exists at `$BASE` | Isolated daemon, pool full, base compose file, `mail:up` | **Reproduced**: "all predefined address pools have been fully subnetted", exit 1 |
| Criterion 1: `mail:up` works with no address range left | Same daemon, same full pool, branch compose file | **Pass**: exit 0, container up on `bridge`, no network added |
| Criterion 2: no network left, before or after `mail:down` | Network list around `up` and `down`, on the isolated daemon and on the host | **Pass** for a lane that starts on this version. At `$BASE` the same sequence leaves `<lane>_default` |
| Criterion 3: container name and ports | `docker ps` on base and branch | **Pass**: `riverbed-153-mail-network-mailpit-1`, 1172 and 8172 on `0.0.0.0` and `[::]`, the same in both |
| Criterion 3: `requireLane` mailbox check | `requireLane({ mail: true })` on the host against the live container | **Pass** |
| Mail delivery and reading | Host: nodemailer to `localhost`, `127.0.0.1` and `::1` on 1172, then the Mailpit API on the same three names | **Pass**: all 3 messages arrived, and all 3 names read them |
| Criterion 4: main checkout and CI start both services | Isolated daemon: `docker compose -f docker-compose.dev.yml -p riverbed up -d` | **Pass**: Mongo on `riverbed_default`, Mailpit on `bridge`, both answer |
| Main checkout: removing Mailpit leaves Mongo up | Isolated daemon: `rm -sf mailpit` in project `riverbed` | **Pass**: `riverbed-mongo-1` still running |
| Upgrade: a lane started on the old file | Isolated daemon: base `up`, branch `up`, branch `down` | Container is recreated on `bridge` with the same name and ports. The old `<lane>_default` stays (see Reviewed and Dismissed) |
| `network_mode: none`, which the new comment suggests would be enough | Isolated daemon | Container starts with **no published ports** (Finding 2) |
| Service-name lookups (`mailpit:1025`, `mongo:27017`), which the default bridge does not resolve | Finder search of the repo | None outside plan and review docs |
| Lane unit tests | `pnpm exec vitest run scripts/lib/lane.test.mjs scripts/lib/gate-suites.test.mjs` | Pass (88 tests in 2 files) |
| CI on this HEAD | `gh run view 53089263686` | All 10 jobs succeeded, including `app`, which runs `gate-lane-mismatch.mjs`, and the three `request` jobs |
| Typecheck, lint, full unit suite | Not run locally. No TypeScript or JavaScript changed | Covered by the CI run above |
| OrbStack, and a daemon with its default bridge turned off | Not run: neither is in use here | Not verified |

**Overall:** The fix does what the issue asks. The failure was reproduced at the base and is gone on the branch under the same full address pool, and all four acceptance criteria hold by execution. Two LOW findings remain: no check fails if the line is removed, and one clause of the new comment is false. Neither blocks the merge by severity.

## Approach decisions

- Mailbox networking: Mailpit uses Docker's built-in bridge, in the one shared compose file. Mongo keeps the project network, because it is started once per machine.
- Guarding Docker facts: a check that needs a live container goes in `scripts/gate-lane-mismatch.mjs`, which already asks Docker about this lane's Mailpit and runs in CI on every pull request. It does not go in the vitest suite, which has no Docker.

## Confirmed Issues

### 1. Nothing fails if the mailbox goes back to a network of its own — LOW
- **Location:** `docker-compose.dev.yml:28`, with the missing check in `scripts/gate-lane-mismatch.mjs:163`
- **Attribution:** Introduced, as an omission. `git diff e05ebb23eba7882ce9411c5c30f566d947754099` changes only `docker-compose.dev.yml`, and no test or gate reads the network mode: `grep -rn "NetworkMode\|network_mode" scripts src .github` finds nothing.
- **Real-world trigger:** Someone edits the compose file, drops `network_mode`, or renames the service. CI stays green, because a fresh runner has free address ranges. The failure returns weeks later on a Mac with many worktrees, which is how it surfaced this time (22 sessions between Dec 28 and 31, per the issue). Rated LOW because it needs a later edit, affects local development only, and fails loudly.

**Evidence** (`scripts/gate-lane-mismatch.mjs:163`, the last thing the gate knows about this container before it moves to other containers)
```js
const WANT_CONTAINER = mailpitContainerFor(lane.name)
```

**Failure mode:** With the line removed, `mail:up` still works while ranges are free, and every existing check passes, since they look at the container's name and ports only. `tests-state-a-rule` says a review fails "a fix for a failure seen in a live environment that lands without a test case for that failure", and the global instructions say to turn each failure into a new test case.

**Recommended fix:** assert the observed network mode of the running container, straight after `WANT_CONTAINER`.
```diff
 const WANT_CONTAINER = mailpitContainerFor(lane.name)
 
+{
+  const network = execFileSync(
+    'docker',
+    ['inspect', '--format', '{{.HostConfig.NetworkMode}}', WANT_CONTAINER],
+    { encoding: 'utf8' },
+  ).trim()
+  assert(
+    network === 'bridge',
+    `this lane's mailbox uses no Docker network of its own (found ${network}; pnpm mail:up recreates it)`,
+  )
+}
+
```

**Remediation brief**
- **Design intent:** Each worktree is a lane with its own Mailpit container, named `<lane>-mailpit-1` by the compose project. Docker has a fixed number of address ranges for the whole machine, so a lane must not create a network. The gate proves facts about this lane by asking Docker, never by reading the compose file's text.
- **Full surface:** `scripts/gate-lane-mismatch.mjs:163` only. `execFileSync` and `mailpitContainerFor` are already imported there. The gate already runs in CI through the "Lane mismatch refused" step in `.github/workflows/ci.yml`, so no wiring changes.
- **Must preserve:** The positive control (`requireLane({ server: true, mail: true })`) stays first. It proves the container exists, so `docker inspect` has something to read. The cases after `WANT_CONTAINER` do not change. If `docker inspect` itself fails, its error must surface and stop the gate.
- **Do not touch:** the leftover networks of older lanes (see Reviewed and Dismissed).
- **Proof:** the added read was run on this Mac against three live containers. It gave `bridge` for this lane's container on the branch file, and `riverbed_default` and `t3-39f50c71-901032928ee7fb86_default` for two containers started from the base file, so it goes green and red as intended. To repeat it in the gate, with the dev server running in this worktree: `pnpm mail:up`, then `node scripts/gate-lane-mismatch.mjs` passes. Comment out `network_mode: bridge`, run `pnpm mail:up` again, and the same gate must fail on the new line. Then restore the line, run `pnpm mail:up`, and remove the network the red run made with `docker network rm riverbed-153-mail-network_default`.

### 2. Comment hygiene — LOW (aggregated)
- `docker-compose.dev.yml:25-27`: "Docker's own bridge, which needs no address range. [...] after about 30 no lane could start a mailbox (riverbed#153). Mailpit talks to no other container, so it needs no network." → "Docker's built-in bridge, so a lane adds no network. A network per lane took one of the roughly 30 address ranges the whole machine shares, and outlived `pnpm mail:down`, until no lane could start a mailbox (riverbed#153). Mailpit talks to no other container, but `none` would drop its published ports."
  The last clause is false as written: `network_mode: none` was run, and the container came up with no published ports. The first clause is imprecise: the bridge has a range, and what it does not need is a new one.

## Needs Further Investigation

None.

## Reviewed and Dismissed

- A lane that started its mailbox before this change keeps its old `<lane>_default` network after `mail:up` and `mail:down` on the new file. Confirmed by execution, but the base version created that network, the set is finite (one such lane is running on this Mac now), and PR #159 states under "What stays" that older networks are not removed. Do not add network removal to `mail:down`: in the main checkout `riverbed_default` holds the shared Mongo.
- On a machine with no address range left and no `riverbed_default`, a full `up -d` in the main checkout still fails, because Mongo uses the project network. Confirmed by execution. It is one network per machine, and the issue asks for `mail:up` only.
- The next `up` in the main checkout recreates Mailpit and drops its stored messages. True once, development mail only, and the PR body says so.
- Published ports might lose `[::]`, which `localhost` needs on this Mac. Cleared: both bindings are present, and mail sent to `::1` arrived.
- The default bridge has no service-name lookup. Cleared: nothing in the repo reaches Mailpit or Mongo by service name.
- Containers on the default bridge can reach each other. Not a defect: Mailpit already publishes the same ports on every host interface, before and after this change.

## Minor / nits

- `riverbed#153` in the new comment is the current issue. The same number in `.github/workflows/ci.yml:415`, `scripts/gate-fixture-widening.mjs:4` and several files under `scripts/lib/` means an earlier, unrelated item about fixture purging. This branch did not cause it, and no action is needed here.

## Test quality

Branch adds no tests, so the audit does not apply. Finding 1 covers the missing one.

## Before opening the PR

- **CI readiness:** green on this HEAD (run 53089263686).
- **Commit hygiene:** one commit, one file. Commit this doc beside it.
- **Likely reviewer asks:** a check that goes red when the line is removed (Finding 1).

## Verdict

**Ready, with follow-ups.** No CRITICAL, HIGH or MEDIUM finding, and nothing blocks the merge by severity. Both LOW findings are small, and fixing them on this branch is recommended: the `tests-state-a-rule` rule asks for the test in the same change as the fix, and the comment ships with the line it describes.
