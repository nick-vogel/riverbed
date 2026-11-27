# Payload v4 workaround removal sweep

Epic: [#77](https://github.com/nick-vogel/riverbed/issues/77). Children: #84, #85, #86, #87.
Lane: `riverbed-77-payload-workarounds`, Stream B of the 1.8 integration effort.

## Problem Statement

This codebase carries four workarounds for Payload v4 defects, plus one un-retested item. Each
workaround exists because a bug reproduced on `4.0.0-internal.7b031c8`. The app has since moved to
`4.0.0-canary.27`, and nobody knows which of those bugs survived the move, because the workaround
itself prevents the bug from reproducing.

Three of the four are invisible in development. They bite only at build time or at first request in
a production boot, which is the class of problem that rots quietly and surfaces during a deploy. A
developer reading `vite.config.ts` or `package.json` today cannot tell whether a given workaround is
load-bearing or dead weight, and the comments name no version and no test date.

The feedback doc is also a deliverable in its own right. It is the document the Payload team reads,
and it currently says these five items were "not re-testable in this app". A "still broken on
canary.27" answer is worth as much to that audience as a fix.

## Solution

Run each removal as a separate experiment with a witness that can actually observe the failure, then
record the verdict either way.

For each of the four workarounds: remove it, run a real production build, boot the built output, and
issue a real request. If the app survives, the workaround is gone for good. If it does not, the
workaround returns, and it comes back with two things it did not have before: a version-stamped
comment saying the bug still reproduces on `4.0.0-canary.27`, and a test that fails if a future
cleanup removes it again.

Two of the five items are already answered by reading the installed packages, so they produce
documentation rather than an experiment. The fifth has no workaround in this codebase at all and is
closed as not applicable here.

The results land in `docs/payload-v4-feedback.md` as a new dated section, and the same text is
mirrored into the existing gist.

## User Stories

1. As a developer reading `vite.config.ts`, I want every surviving workaround to name the Payload version it was last tested against, so that I can tell a load-bearing workaround from dead weight.
2. As a developer reading `package.json`, I want the three re-declared `@aws-sdk/*` lines to carry the same version stamp, so that a future dependency cleanup knows they were deliberately retained.
3. As a developer removing a dependency, I want an automated test to fail when I delete a workaround that is still required, so that I learn it at test time instead of at deploy time.
4. As a developer running an experiment, I want each workaround removed on its own, so that a failure can be attributed to one cause.
5. As a developer testing the tslib workaround, I want the `traceDeps` argument and the `resolve.alias` entry tested as separate axes, so that a failure names which half is load-bearing.
6. As a developer testing a build-time workaround, I want a repeatable script that boots the built output and issues a real request, so that a green build is never mistaken for a working application.
7. As a developer running that script, I want it to take every lane value from the lane resolver, so that it cannot grade a server belonging to another worktree.
8. As a developer running that script, I want it to bind this lane's own port rather than Vite's default preview port, so that two lanes can run the proof at the same time.
9. As a developer testing the AWS SDK workaround, I want the boot to run with the S3 adapter enabled, so that the proof exercises the code path that actually imports the SDK.
10. As a developer, I want the S3 boot check to need no real bucket and no successful upload, so that the proof costs nothing but a boot.
11. As a developer whose removal failed, I want the restore to return `package.json` and `pnpm-lock.yaml` to the exact committed state, so that a failed experiment leaves no residue.
12. As a developer whose removal succeeded, I want the explanatory comment deleted along with the workaround, so that no comment describes code that is gone.
13. As the Payload team reading the feedback gist, I want each of these items marked fixed or still reproducing, with the version stamped, so that I can act on the report.
14. As the Payload team, I want the method stated for each verdict, so that I can tell a live experiment from a source inspection.
15. As the Payload team, I want the two source-inspected items to cite the exact dist files inspected, so that I can reproduce the finding without the app.
16. As a reader of the feedback doc, I want the earlier "not re-testable" claims to survive rather than be overwritten, so that the document stays a dated record.
17. As a reader of the feedback doc, I want the old bullets to point at the new section, so that I do not act on a superseded claim.
18. As Nick, I want the RSC warnings item closed as not applicable to this app, so that no time is spent installing two plugins this app deliberately does not use.
19. As Nick, I want the `overwriteExistingFiles` idea captured as its own issue, so that a behaviour change is decided separately from a workaround removal.
20. As Nick, I want the gist to stay secret, so that recording a result does not also publish the content.
21. As a maintainer, I want one commit per child issue, so that the git history attributes each verdict to one change.
22. As a maintainer, I want each commit to close its issue, so that the tracker matches the branch without a manual pass.
23. As a maintainer, I want `pnpm test`, `pnpm typecheck`, a real production build and the boot gate green before the lane merges, so that nothing lands on a broken build.
24. As a maintainer, I want the reader gate suite excluded from that bar, so that the lane is not blocked by a suite it cannot affect and cannot run here.
25. As a maintainer, I want the lane handoff document deleted when the lane finishes, so that no stale plan outlives its branch.
26. As a maintainer, I want the lane merged into the project branch without a pull request, so that a documentation-carrying merge does not trip the no-doc-only-PR rule.
27. As a maintainer, I want the project branch pushed right after the merge, so that the work exists off this machine.
28. As a maintainer, I want a fresh fetch immediately before the merge, so that a concurrent 1.8 lane does not produce a surprise conflict.
29. As a maintainer, I want any `docs/review-findings.md` conflict resolved by union, so that no audit block is lost.
30. As a maintainer, I want any other conflict reported rather than resolved alone, so that a concurrent lane's intent is not guessed at.
31. As a maintainer, I want the epic closed with a comment listing all five verdicts, so that the epic is readable without opening four children.
32. As a future developer repeating this sweep on a later Payload version, I want the boot gate to remain in the repository, so that the experiment is cheap to re-run.
33. As a CI operator, I want the boot gate excluded from CI, so that no pull request pays for a full production build.

## Implementation Decisions

### Order of work

The order is fixed and comes from the child issues. #84 first, because its outcome is genuinely
unknown and its root cause is Nitro rather than Payload. #86 and #87 next, because they are
documentation. #85 last, because it is the only experiment that mutates `pnpm-lock.yaml` and
`node_modules`, and it costs the most.

A batch removal is forbidden. Each removal is one hypothesis, and the production boot is the only
witness that can falsify it.

### Item 12, the tslib subpath crash (#84)

The workaround has two halves and they are tested as two axes, in separate runs:

- Axis 1: the `traceDeps: ['tslib*']` argument to the `nitro()` plugin call. The plugin call itself
  stays.
- Axis 2: the `resolve.alias` entry mapping the bare `tslib` specifier to `tslib.es6.mjs`.

The failure mode is a boot-time 500 with `ERR_MODULE_NOT_FOUND` on `tslib/modules/index.js`. The
build exits 0 in both the passing and failing case, so the build result carries no information.

### Item 15, the AWS SDK resolution failure (#85)

The workaround is three exact-pinned `@aws-sdk/*` declarations in `package.json` that nothing under
`src/` imports. The upstream half is already known unfixed: `@payloadcms/storage-s3` at
`4.0.0-canary.27` still declares all three as its own `dependencies` rather than
`peerDependencies`. What is in question is only the adapter-side chunk resolution.

The stated acceptance in #85 is a green production build. That is not sufficient on its own, and the
spec widens it: the S3 adapter registers with `enabled: isCloudStorageEnabled`, so a worktree with
no `S3_BUCKET` boots with the adapter inert and never reaches the code that imports the SDK. The
proof therefore also boots the built output with dummy `S3_BUCKET` and `S3_ENDPOINT` values, so the
adapter initialises. No real bucket and no successful upload are required; the question is module
resolution, not object storage.

On a red build, the restore is `git checkout -- package.json pnpm-lock.yaml`, a reinstall, and a
clean `git status` proven before the result is recorded.

### Items 14 and 20, answered by source inspection (#86)

Both are already decided by reading the installed packages, so neither gets a live experiment. The
evidence is re-run against the installed tree before it is written down, rather than copied from the
issue.

The caveat on #77 governs both, and it is the reason neither becomes a removal: each workaround
lives inside a symbol that also carries an unrelated fix. The item 14 workaround is one branch of the
media URL rewrite hook, not the hook. The item 20 workaround is one response header on the favicon
route, not the route. Nothing is deleted for either item.

`overwriteExistingFiles` is a real upload-config option in this version and would suppress the
rename that item 20 works around. It is a behaviour change rather than a removal, so it leaves this
epic entirely and becomes a standalone issue labelled `kind:task` and `needs-triage`, with no parent
link to #77.

### Item 3, the RSC warnings (#87)

Closed as not applicable to this app. Testing it means installing `@payloadcms/plugin-seo` and
`@payloadcms/plugin-search` on purpose, booting, counting warnings, and reverting, which measures an
upstream defect at this app's expense. The feedback doc and the gist record it as untested here for
want of the trigger.

### The production boot gate

A new script joins the existing gate family. It does not run the build; it assumes a built output is
already present, so the proof is fast and repeatable and the build can run detached.

It resolves the app port, the database URL, the app URL and the SMTP port from `scripts/lib/lane.mjs`
and passes them to the preview server it starts. This matters more than it looks: the lane port
plugin in `vite.config.ts` is `apply: 'serve'`, so a preview server is not covered by it and would
otherwise bind Vite's default preview port in every worktree at once. The gate also takes a flag
that sets the dummy S3 variables, so the same script serves both #84 and #85.

It asserts that the application root and the admin panel both respond. It runs locally only, and is
not added to the CI workflow, because it needs a full production build.

### Recording the results

`docs/payload-v4-feedback.md` gains a new dated section, "Workaround-removal sweep". The existing
"Not re-testable in this app" bullets are shortened to point at it rather than rewritten, because the
document is a dated record and an in-place rewrite destroys the earlier state.

The gist `fb8c7758f7c373638400be2c1c9c16b1` receives the new section verbatim, so the two wordings
cannot drift. Its visibility stays secret.

Each surviving workaround's comment gains one line naming the version, the date, and the feedback
doc.

### Landing

Four commits, one per child issue, each naming its issue so GitHub closes it. The lane merges into
`project/riverbed-1.8` by a local merge with no pull request, which is what keeps a
documentation-carrying change legal under the repo's no-doc-only-PR rule. A fresh fetch runs
immediately before the merge, and the project branch is pushed immediately after. The single pull
request to `main` covering all three 1.8 streams is not this lane's job.

`docs/HANDOFF-riverbed-77.md` is deleted in the final commit. #77 closes with a comment listing all
five verdicts, the version, and the gist link.

The local production build plus the boot gate is the whole proof. No linux/amd64 image is built for
this spec; the next real deploy carries the change.

## Testing Decisions

A good test here asserts observable behaviour of the built application, or the presence of a
configuration invariant that a human would otherwise delete by accident. It does not assert the
internal shape of a Payload package.

Two seams, both joining existing families rather than creating new ones. The count is deliberately
two and not more.

### Seam 1, the workaround guard

One new vitest file under `scripts/`, collected by the existing `scripts/**/*.test.mjs` include
pattern. It asserts that each workaround proven still necessary is still present: the `traceDeps`
argument by reading `vite.config.ts` as text, and the `@aws-sdk/*` declarations by reading
`package.json` as JSON.

The prior art is `scripts/lib/lane.test.mjs`, which guards config-shaped invariants exactly this way
and already fails the build when a removed inline default returns. The justification is the same one
that file states: nothing else executes this code, and the failure it prevents exits 0 today.

A workaround proven unnecessary gets no assertion. The guard covers survivors only, so its contents
are not known until the experiments run.

### Seam 2, the production boot gate

One new script in the existing gate family. It is the only seam in the repository that can observe a
boot-time module resolution failure, because every other signal is green in the failing case:
`tsc --noEmit` passes, the unit suite passes, and `vite build` exits 0.

Prior art is the existing gate suite, and specifically the lane-guard discipline those gates follow:
a guarded script proves its lane rather than trusting it. This gate is not added to the CI workflow.

### The bar before the lane merges

`pnpm test`, `pnpm typecheck`, a real production build, and the boot gate, all green.

The reader gate suite is deliberately excluded. It cannot go green in a worktree without analytics
environment and seeded content, and this lane touches no reader code, so running it would buy a
false signal rather than a real one.

## Out of Scope

- Installing `@payloadcms/plugin-seo` or `@payloadcms/plugin-search` to reproduce the RSC warnings.
- Setting `overwriteExistingFiles` on the Domains upload config. It becomes its own issue.
- Deleting the media URL rewrite hook or the favicon route. Each carries an unrelated fix.
- Building or booting the linux/amd64 production image.
- Making the feedback gist public.
- Adding the boot gate to CI.
- Opening a pull request. This lane merges into the project branch locally.
- The single pull request to `main` covering all three 1.8 streams.
- Any reader, demo or analytics change.

## Further Notes

The lane runs beside two other 1.8 streams, which is why the merge takes a fresh fetch first and why
a conflict outside `docs/review-findings.md` stops the work rather than being resolved alone.

A negative result is a deliverable here, not a failure. Three of these four workarounds are invisible
in development, so "still reproduces on `4.0.0-canary.27`, verified on this date" is the most useful
sentence this lane can produce for either audience.
