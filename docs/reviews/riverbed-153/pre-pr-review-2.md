# Pre-PR review: riverbed#153 mailbox without its own Docker network (adversarial)

**Branch:** `riverbed-153-mail-network` vs `origin/main` (merge-base `e05ebb23eba7882ce9411c5c30f566d947754099`, `Merge pull request #152 from nick-vogel/riverbed-151-waitlist-history`)
**Reviewed at:** HEAD `bb1261d7745a97e720ba78324581bccb5b57abde` (`riverbed#153 pre-PR review 1`), clean working tree (0 uncommitted files, 0 untracked files at the start), 2 files total, +115 / −0. The attacked change is `docker-compose.dev.yml` (+4); the other file is the prior review doc, which this pass did not read.
**Reviewed against:** nick-vogel/riverbed#153 (four criteria under "Expected"), `CLAUDE.md`, `.claude/rules/no-test-database.md`
**Date:** 2027-01-01
**Reviewer:** Claude Opus 5.6, adversarial pass

## What was verified and how

"Real Docker" is this Mac's Docker Desktop (server 28.3.0, Compose v2.38.1). "Throwaway daemon" is a `docker:28-dind` container with `--default-address-pool base=10.201.0.0/22,size=24`, so its address ranges run out after a few networks. It was removed with its volume after the run.

| Check | Method | Result |
| --- | --- | --- |
| Setup: CI on the branch head | `gh pr checks 159` at `bb1261d` | All 10 checks pass |
| Setup: lane resolver tests | `pnpm test scripts/lib/lane.test.mjs` | 59 of 59 pass |
| 1. Fresh `mail:up` in a lane | Real Docker: name, ports, network list, and SMTP plus the web API over `localhost`, `::1` and `127.0.0.1` | Held |
| 2. A second `mail:up` while the mailbox holds mail | Real Docker: container id and message count before and after | Held |
| 3. The `requireLane({ mail: true })` ownership check, mailbox up and then down | Real Docker: a script importing `scripts/lib/lane.mjs` | Held |
| 4. `mail:down` | Real Docker: container, network and volume lists against the start | Held |
| 5. Two `mail:up` runs at the same moment | Real Docker: both exit codes, container count, network list | Held |
| 6. No address range left | Throwaway daemon, filled until Docker refused a network. Base file, then head | Held (base fails with the issue's error, head starts) |
| 7. Full start of both services (main checkout and CI) | Throwaway daemon: `docker compose -f docker-compose.dev.yml -p riverbed up -d` | Held |
| 8. Mailbox removed and started beside a running Mongo | Throwaway daemon, project `riverbed`, the same compose arguments `lane-mailpit.mjs` uses | Held |
| 9. Main checkout moves from the base file to the head file | Throwaway daemon: both services up on base, a row written to Mongo, then `up -d` on head | Held |
| 10. A lane mailbox started on the base file, then head `mail:up` and `mail:down` | Throwaway daemon, then real Docker through the preserved repro | **Broke** (finding 1, LOW) |
| 11. Another container already on the lane's port | Read | Cleared |
| 12. Something that relied on Mailpit's compose network or its service name | `git grep` | Cleared |
| 13. New exposure from the shared bridge | Read | Cleared |

**Overall:** The change does what the issue asks. With every address range used, the base file fails with the exact error in the issue and the branch starts the mailbox. Names, ports, the ownership check, Mongo and the CI start are unaffected. The one break is a leftover from before the change: a mailbox that was already running keeps its old, empty network. It does not block the PR.

## Confirmed Issues

### 1. A lane mailbox started before this change still leaves its old network behind — LOW

- **Location:** `docker-compose.dev.yml:28`, seen through `scripts/lane-mailpit.mjs:65` (`up`) and `scripts/lane-mailpit.mjs:70` (`down`)
- **Attribution:** pre-existing, untouched. The network is created by the base file, which gives `mailpit` no `network_mode` (`git show e05ebb2:docker-compose.dev.yml`), and base `mail:down` leaves it in the same way. This branch creates no network.
- **Real-world trigger:** a worktree whose mailbox was running before it took this change. One such lane exists on this Mac at review time: `t3-39f50c71-901032928ee7fb86-mailpit-1`, on `t3-39f50c71-901032928ee7fb86_default`. LOW because each such lane leaves at most one network, no lane on the new file adds one, and `mail:up` no longer needs a free address range.

**Evidence**

```
LEFT BEHIND: riverbed-153-mail-network_default, 0 containers
```

**Failure mode**: base `up -d mailpit` creates `<lane>_default`. Head `mail:up` recreates the container on `bridge`, and head `mail:down` removes the container. Neither removes `<lane>_default`, so the criterion "It leaves no network behind, before or after `pnpm mail:down`" is not met for that lane.

**Recommended fix**: no code change. Once that lane is finished with, run `pnpm mail:down` in it, then:

```sh
docker network rm t3-39f50c71-901032928ee7fb86_default
```

**Remediation brief**

- **Design intent:** `mail:up` and `mail:down` act on the `mailpit` service alone. In the main checkout the lane is `riverbed`, the same compose project as the Mongo that every lane shares, so a command that reaches past the mailbox can stop every lane's database.
- **Full surface:** the one leftover network named above. `docker network ls` showed no other lane network at review time.
- **Must preserve:** `riverbed_default`, which Mongo uses. Automatic removal in `mail:down` was tested and is unsafe there: with Mongo stopped, `docker network rm riverbed_default` succeeds, and `docker start riverbed-mongo-1` then fails with "network ... not found". For the same reason, do not replace the command with a general network prune.
- **Do not touch:** `scripts/lane-mailpit.mjs`. Its service-level `rm -sf` is deliberate (its header, lines 17 to 22).
- **Proof:** `bash docs/reviews/riverbed-153/repro/upgrade-leaves-network.sh` exits 1 and prints the `LEFT BEHIND` line. It stays red, because the recommendation changes no code. The cleanup is proved by `docker network ls` no longer listing `t3-39f50c71-901032928ee7fb86_default`. The script uses only its own worktree's mailbox, refuses to run when one already exists, and removes what it made.

## Reviewed and Dismissed

- held: fresh `mail:up` in a lane. The container was `riverbed-153-mail-network-mailpit-1` on `1172->1025` and `8172->8025`, its network was `bridge`, and the network list did not change. Three messages sent over `localhost`, `::1` and `127.0.0.1` all arrived, and the web API answered on all three.
- held: a second `mail:up`. Compose reported `Running`, the container id stayed the same, and the 3 messages were still there.
- held: the ownership check. `requireLane({ mail: true })` accepted the mailbox when up and refused, naming the container to start, after `mail:down`.
- held: `mail:down`. The container was gone, and the network and volume lists matched the start.
- held: two `mail:up` runs at once. Both exited 0, one container existed, and no network was left.
- held: no address range left. Docker answered "all predefined address pools have been fully subnetted". The base file exited 1 with that error, the head `mail:up` exited 0, and `mail:down` left only the networks that filled the pool.
- held: full start of both services, as CI and the main checkout do it. Mongo came up on `riverbed_default` and answered a ping, `riverbed-mailpit-1` came up on `bridge` and its info endpoint answered.
- held: mailbox removed and restarted beside Mongo. The Mongo container id did not change.
- held: main checkout moving from the base file to the head file. Only the mailbox was recreated. Mongo kept its container id and the row written before the move.
- cleared: another container already on the lane's port. `docker-compose.dev.yml:29-31`, the port lines are unchanged from the base, so Docker refuses the port as before.
- cleared: a caller that relied on Mailpit's compose network or service name. `docker-compose.dev.yml:12-33`, Mongo is the only other service and never calls Mailpit, and `git grep` finds no `mailpit:1025`. The app and the gates use published host ports (`scripts/lib/lane.mjs:247`).
- cleared: new exposure from sharing the bridge with other containers. `docker-compose.dev.yml:29-31`, both ports were already published on every host interface before this change.

## Verdict

Ready to merge. One proven break, LOW, which predates the branch and is a one-time cleanup of one network, so it is a follow-up and not a merge blocker. No MEDIUM, HIGH or CRITICAL break was proven.
