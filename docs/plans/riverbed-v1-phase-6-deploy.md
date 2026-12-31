---
title: Riverbed v1 — Phase 6: Deploy
status: approved
spec: ../specs/riverbed-v1.md
phase: 6
asana: 1216662234478339
created: 2026-07-17
updated: 2026-07-24
---

# Phase 6 — Deploy

Riverbed goes to production on main-box: a container image built by CI, pushed to GHCR,
pulled by a Dokploy service on the shared Mongo, served at `riverbedfeed.com`, with real
transactional mail (Cloudflare Email Service), uploads on R2, scheduled polling that survives a redeploy, and
a runbook.

Rewritten 2026-07-24 against the current tree; revised again the same day after the
just-in-time review handed back findings across four passes (see "Review log"). Nothing in the
original 2026-07-18 draft was ever implemented.

**Deploys are triggered by publishing a GitHub Release, not by pushing to `main`** (Nick's
call, 2026-07-24, so a bad version can be rolled back by pinning a tag). Step 5 carries the
mechanism; Step 12 item 6 carries the rollback procedure and its limits.

## Ownership split

**Nick executes every VPS / Dokploy / Cloudflare / GitHub-dashboard action**
(standing arrangement, same as wellness Phase 5 and the preview-deploy rollout). Claude
writes repo code and reads gates back from outside the box (DNS, HTTP, GHCR, mail). Steps
are tagged **[claude]** or **[nick]**; no [nick] step is written as less than an exact
click-path or command.

## Branch and PR shape

The v1 rollup **PR #1** (`project/riverbed-reader-v3` → `main`, 213 commits) is the merge
vehicle for everything already built. This phase's own code lands on a **new branch off
`main` after that merge**, as its own PR — deploy is a phase of an already-PR'd project, and
committing straight to `main` is not allowed. Step 1 is the exception in spirit only: it
fixes PR #1's own red CI, so it commits to `project/riverbed-reader-v3` and rides PR #1.

## Current blockers this plan must clear (state as of 2026-07-24)

1. **PR #1's CI is RED.** `pnpm build` fails: `Rolldown failed to resolve import
   "@aws-sdk/client-s3"`. Introduced by the R2 commit `64bdf44`; never caught because the
   last local build (`.output/nitro.json` → `14:06Z`) predates that commit (`15:49Z`), and
   the R2 change was verified in dev, where nothing bundles. **No image can be built until
   this is fixed** — it is Step 1.
2. **Spec AC 22 is still open** and was never closed by Phase 5. `docs/plans/riverbed-v1-phase-5-outbox.md`
   records "AC 22 remains open pending Nick," and `scripts/gate-templates.mjs` still skips the
   exemplar diff when no exemplar is supplied. As the final phase, this file must own it —
   Step 10.
3. **A redeploy mid-poll stops polling forever** (see Step 6). Discovered in review; must be
   fixed before production runs a cron.

## AC ledger

- **Closes:** AC 22, 27, 28, 29, 30
- **Open after this phase:** none (final v1 phase)

AC 22 is inherited from Phase 5, which explicitly deferred it pending an input from Nick. It
is claimed here because a final phase may not leave an AC unowned.

Not owned by this phase: v1.5 Phase 5 (analytics + ship) and the refresh→background-poll spec
(`1216787680399129`) both sit downstream of this deploy.

## Spec erratum

Spec AC 27 names `ghcr.io/nlvogel/riverbed`. The repo owner is `nick-vogel`, so the image is
**`ghcr.io/nick-vogel/riverbed`**. A typo in a dependency name, not a scope change; corrected
in place, in the same commit as Step 5.

---

## Step 1 — Fix the production build  **[claude]** · on `project/riverbed-reader-v3`

**Output:** `pnpm build` succeeds, and PR #1's CI goes green — the precondition for every
other step in this phase.

`@payloadcms/storage-s3` declares `@aws-sdk/client-s3`, `@aws-sdk/lib-storage`, and
`@aws-sdk/s3-request-presigner` as its own dependencies, so under pnpm's strict layout they
live in `.pnpm` and there is no `node_modules/@aws-sdk/` at the project root. Dev works
because Node resolves them from inside the package; the production build fails because the
bundler resolves the hoisted `payload.config` chunk from the project root, where they are
invisible.

Fix by declaring what the build actually needs. Preferred: add the three `@aws-sdk/*`
packages to `dependencies` at the versions the lockfile already pins (`3.1094.0`), so they
resolve at the root for both build and runtime, and the Docker image ships them. If that
proves insufficient, the fallback is marking them external in the Nitro config and letting
`traceDeps` carry them — the same mechanism already used for `tslib`.

**Gate:** `pnpm build` exits 0 locally **and** the `checks` job on PR #1 is green
(`gh pr checks 1` shows no FAILURE). Re-run `pnpm test` and `pnpm typecheck` in the same
pass; they were green before and must stay so.

**Log this as Payload v4 feedback item 15** per the repo CLAUDE.md's feedback discipline —
a storage-s3 packaging issue that breaks a bundled production build while dev passes is
exactly the class the doc exists for.

---

## Step 2 — Merge the rollup PR  **[nick]**

**Output:** `main` contains the whole project, so there is something real to cut a release from.

Until PR #1 merges, `main` is effectively empty and every later step is untestable. This is a
prerequisite, not a footnote — an earlier draft buried it in the Risks table.

Note that since deploys are **release-triggered** (Step 5), merging does not ship anything. That
is deliberate: under the original push-to-`main` trigger, this merge would have fired a deploy
into infrastructure that does not exist until Step 4, and the ordering had to be defended by
prose. Now it cannot happen at all.

**Gate:** `gh pr view 1 --json state` returns `MERGED`, and `gh run list --branch main
--limit 1` shows a green run on the merge commit. Nothing deploys.

---

## Step 3 — Production container image  **[claude]** · new branch off `main`

**Output:** `docker build --platform linux/amd64` produces an image that boots and serves
`/`, `/admin`, and the health route locally against the dev Mongo — proven here before any
registry or VPS is involved.

**Build shape (decided now, not improvised at implementation):** multi-stage on
`node:22-bookworm-slim` (glibc, **not Alpine/musl**), building in-image and shipping the full
`node_modules` alongside `.output`, with `CMD ["node", ".output/server/index.mjs"]` (from
`.output/nitro.json`: `preset: node-server`, `serverEntry: server/index.mjs`; note
`package.json`'s `start` is `vite preview`, a dev-preview server, and must NOT be the
container command).

Why this shape:
- **glibc, not musl.** sharp's prebuilt binary and its libvips sidecar are cleanest on glibc.
  Another Payload site lost a deploy day to `sharp` + `libvips-cpp.so` under a tracing build; the
  rule from that incident (`infra/2026-07-11-sharp-musl-standalone-dokploy.md`) is *build
  in-image and ship full `node_modules`* rather than trust a file-tracer with a `dlopen`ed
  `.so`.
- **Ship `node_modules`; don't trust the trace.** This repo has two proven trace misses
  already: `traceDeps: ['tslib*']` exists because a partial tslib copy crashed the built
  server at boot, and Step 1 is a second instance of the same class. sharp is worse (native
  `dlopen`, unfollowable by any JS tracer). Shipping real `node_modules` sidesteps the
  category.
- **pnpm via `npm install -g pnpm@10`, not corepack** — the node image's corepack ships
  signing keys too old to verify current pnpm (`Cannot find matching keyid`).
- Install with `pnpm install --ignore-workspace --frozen-lockfile` (matches CI; this repo is
  deliberately not a workspace member).

Also in this step:
- **`.dockerignore`** (none exists). Exclude `node_modules`, `.output`, `.git`, `docs/`,
  `video/`, `.env`, `public/media`, `public/favicons`, `.tanstack`. Nothing in the runtime
  path may read from `docs/`.
- **A health route** returning `200 {ok:true}` plus a Mongo ping, unauthenticated, leaking no
  version/env detail. **Wire it as a Payload `config.endpoints` entry, not a literal route
  file** — `src/app/_payload/api.$.ts` is a catch-all that funnels every `/api/*` request into
  Payload's REST handler, so a competing `/api/health` route file would depend on file-router
  precedence rather than on an explicit registration. If a non-`/api` path is preferred to
  keep it clear of the catch-all entirely, `/health` as its own route file is the alternative;
  pick one and state it in the runbook.
- **`.env.example` correction** — it opens with `POSTGRES_URL=`, which this app does not use
  (it is Mongo, `MONGODB_URL`). Replace it and add the full production contract below.

**Production env contract** (every `process.env.*` the running container reads):

| Var | Value / source |
| --- | --- |
| `MONGODB_URL` | `mongodb://rb_user:<pwd>@<mongo-docker-hostname>:27017/riverbed` — the **Docker network hostname**, because the app runs on the same box. NOT `100.77.21.103` (that is the tailnet path for this Mac and CI) and NOT `main-box` (MagicDNS does not resolve on CI runners). See 4c |
| `PAYLOAD_SECRET` | generated, 32+ bytes |
| `BETTER_AUTH_SECRET` | generated, 32+ bytes |
| `APP_URL` | `https://riverbedfeed.com` (Better Auth base; magic links are built from it) |
| `NEXT_PUBLIC_SERVER_URL` | `https://riverbedfeed.com` (`src/utilities/getURL.ts`) |
| `CRON_SECRET` | generated; Step 9's bearer token |
| `REGISTRATION_OPEN` | `true` for the Step 8 seed, then `false` |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` | `smtp.mx.cloudflare.net` / `465` / the literal `api_token` / the Step 4b Cloudflare API token (`Email Sending: Edit`) |
| `MAIL_FROM` | `Riverbed <riverbed@mail.riverbedfeed.com>` — the **subdomain**, not the apex. The From domain must be the onboarded one or DKIM/DMARC alignment fails (see 4b) |
| `WAITLIST_NOTIFY_TO` | the operator mailbox a new waitlist signup notifies (`src/lib/waitlistEmail.ts`). **Optional, and silent when unset**: the signup's own confirmation email still sends, only the operator copy is skipped, which is what keeps dev and CI from mailing anyone |
| `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_PUBLIC_URL` | R2; **required together** — `src/lib/storage.ts`'s `REQUIRED_WHEN_ENABLED` fails loud at boot if `S3_BUCKET` is set without these four |
| `S3_REGION` | optional; `payload.config.ts` defaults it to `auto`. Set it anyway for explicitness |

**`SMTP_PORT` IS NOW REQUIRED IN PRODUCTION, with no fallback** (RVBD-64). `src/lib/smtpPort.ts`
throws and names the variable rather than defaulting to 1025, because that default was a reachable
local mailbox and made a misdelivery silent. The transport is built on the FIRST SEND, not at import,
so an unset value here does not stop the container booting: it fails the first sign-in email instead.
Deploying a mail change therefore means sending one real sign-in code before calling it done.

`SMTP_PORT` must be exactly `465` — `src/lib/mailer.ts` switches on the port `src/lib/smtpPort.ts` resolves being 465
to enable TLS.

**Gate (AC 27, part 1):** locally, `docker build --platform linux/amd64 -t riverbed:local .`
succeeds; `docker run` with a prod-shaped env pointed at the dev Mongo serves **`/` 200**,
**`/admin` 200 with zero `sharp` errors in the container log** (the specific check the
that incident demands, and the only way to catch it before prod), and **the health
route 200**. Record the image size.

**Risk surfaced at this gate:** if `pnpm build` needs the database at build time (another Payload
site's `generateStaticParams` did), the in-image build fails here. Fallback is a
tailnet-joined runner with buildx host networking plus a buildkit secret-file — never
`--build-arg`, which bakes creds into layers. CI currently builds with a Mongo service
present, so this is unproven either way; the local build answers it.

---

## Step 4 — Provision the external dependencies  **[nick]**

**Output:** every credential, DNS record, and input the later steps consume exists, each
proven by a command returning a specific value. Nothing here touches the repo.

**4a. GHCR pull PAT.** GitHub → Settings → Developer settings → Personal access tokens →
Tokens (classic) → Generate new token. Scope: **`read:packages` only**. Name
`dokploy-riverbed-pull`. Save the value once.
*Verify:* `echo $PAT | docker login ghcr.io -u nick-vogel --password-stdin` → `Login Succeeded`.

**4b. Cloudflare Email Service (Email Sending).** Revised 2026-07-24, reversing the 2026-07-18
amendment that moved this to Resend. **The reason that amendment is void: Resend's free plan
allows exactly ONE domain per team, and Nick's is already spent on `nlvogel.com`.** So the
choice was never "free Resend vs $5 Cloudflare" — it is Cloudflare at $5/mo (Workers Paid, plus
$0.35/1,000 emails, which is rounding error at this volume) versus Resend Pro at $20/mo versus a
third provider's free tier. Cloudflare also covers **every zone on the account**, not just this
one, which Resend Pro caps at 10 for four times the price.

Sending from `nlvogel.com` instead was considered and rejected: magic-link auth mail for a
product at `riverbedfeed.com`, arriving from an unrelated domain, is phishing-shaped to exactly
the audience this product has.

**No code change.** Cloudflare offers authenticated SMTP on port 465, and `src/lib/mailer.ts`
already switches TLS on the resolved `SMTP_PORT` being 465, so this is four env vars. Had it been
API-only, this would have needed a new mailer adapter and would not have been worth it.

1. Enable **Workers Paid** on the Cloudflare account if it is not already.
2. Dashboard → **Compute → Email Service → Email Sending → Onboard Domain** → `riverbedfeed.com`.
   The domain must use Cloudflare DNS, which it does. **Cloudflare writes the DNS records
   itself** — MX on a `cf-bounce` subdomain for bounce routing, plus SPF, DKIM and DMARC TXT
   records. Nothing to paste by hand, unlike Resend. Allow 5-15 minutes.
3. **My Profile → API Tokens → Create Token**, permission **`Email Sending: Edit`**. This is the
   SMTP password. Treat it as a credential: anyone holding it can send from *any* onboarded
   domain on the account, which now means every zone you add.

SMTP settings this produces: host `smtp.mx.cloudflare.net`, port **465** (implicit TLS; plaintext,
STARTTLS on 587 and port 25 relay are all unsupported), username the **literal string
`api_token`**, password the token from step 3. Message ceiling 5 MiB, 50 recipients per session —
both far above anything this app sends.

**DONE 2026-07-24. The onboarded sender is the SUBDOMAIN `mail.riverbedfeed.com`, not the apex**
(good practice — it isolates sending reputation from the root domain). Consequences: `MAIL_FROM`
must be `@mail.riverbedfeed.com`, since the From domain has to be the onboarded one for DKIM and
DMARC to align.

Verified against Cloudflare's authoritative nameservers (not a cache):

| Record | Value |
| --- | --- |
| `cf-bounce.mail.riverbedfeed.com` TXT | `v=spf1 include:_spf.mx.cloudflare.net ~all` |
| `cf-bounce.mail.riverbedfeed.com` MX | `route1/2/3.mx.cloudflare.net` |
| `_dmarc.mail.riverbedfeed.com` TXT | `v=DMARC1; p=reject; rua=…` |
| `_dmarc.riverbedfeed.com` TXT | `v=DMARC1; p=reject; rua=…` (added; see below) |

SPF sits on the bounce subdomain rather than on `mail.` because the Return-Path is
`cf-bounce.mail.riverbedfeed.com`, which is the domain SPF is evaluated against. That is correct,
not a missing record.

SMTP credential confirmed working: `nodemailer.verify()` against `smtp.mx.cloudflare.net:465` with
username `api_token` returned OK.

**Two DMARC corrections made at onboarding time:** Cloudflare wrote `p=reject` with **no `rua=`**,
i.e. the strictest possible policy with no aggregate reporting — so a misalignment would cause
receivers to *reject* login mail with no telemetry explaining why. An `rua=` was added. Separately,
the **apex had no DMARC record at all**: the sending subdomain was protected while the brand domain
anyone would spoof was not, so a strict record was added there too (nothing sends from the apex).

**DKIM CONFIRMED 2026-07-25 at Step 7, and the selector is `cf-bounce`** — the record lives at
`cf-bounce._domainkey.mail.riverbedfeed.com` (`v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBg…`). An
earlier sweep of eleven plausible selectors (`cf2024-1`, `cf1`, `cf2`, `default`, …) found
nothing, because DNS cannot enumerate selectors. That is exactly why the result was reported as
**inconclusive rather than negative**, and why Step 7 settles it from a real received message
instead of from DNS. With `p=reject` live, an unaligned DKIM would mean rejected mail, not
degraded mail.

**Fallback, documented deliberately because this is a public beta:** magic-link auth is the most
load-bearing email in the app — if it fails nobody can log in, including Nick, and Step 8's seed
depends on it. Reverting to Resend on `nlvogel.com` is an env-only change (`smtp.resend.com` /
`465` / `resend` / a Sending-access key, and `MAIL_FROM=Riverbed <riverbed@nlvogel.com>`) plus a
redeploy. Runbook item 7 carries it. This is the payoff for the provider-agnostic mailer.

**4c. Shared-Mongo database + user.** Database **`riverbed`**, user **`rb_user`**, following the
per-project database / per-project user convention in the vault at
`infra/2026-07-09-shared-postgres-access-topology.md` (written for Postgres; it states the Mongo
instance on 27017 follows the same pattern). Do not reuse another app's user.

Create it from the Mongo service's own shell (Dokploy → the Mongo service → Terminal), authenticated
as admin:
```
db.getSiblingDB("riverbed").createUser({user:"rb_user",pwd:"<generated>",roles:[{role:"readWrite",db:"riverbed"}]})
```

**Generate the password as hex** (`openssl rand -hex 24`) and paste it as a literal. Two reasons,
both hit during execution:
- MongoDB runs **SASLprep** (RFC 4013) on SCRAM-SHA-256 passwords and rejects prohibited
  characters. A generated password with the wrong punctuation fails with
  `Location50692 … U_STRINGPREP_PROHIBITED_ERROR`, which names nothing useful.
- `passwordPrompt()` is the tidier form but is unreliable in a **browser-based terminal**, which
  can inject invisible characters into the paste — the same error, from a different cause.

Hex is SASLprep-safe by construction and immune to both. It also avoids percent-encoding: a `/`,
`@` or `+` in a Mongo connection string must be URI-escaped.

Note the `riverbed` database will not appear in `show dbs` until something writes to it. Mongo
creates databases lazily; this is not a failure.

**Do not name the probe collection with a leading underscore.** `mongosh` does not proxy
collection names beginning with `_` through the `db.` accessor, so `db.__probe` resolves to
`undefined` and the verify fails with `TypeError: Cannot read properties of undefined` — which
looks like a permissions problem and is not one. Hit during execution.

**Do not test isolation by expecting `listDatabases` to throw.** It does not. Since MongoDB
4.0.5 the command is **privilege-filtered**: a user with rights on one database receives a list
containing exactly that database and no error at all. An earlier draft of this gate treated the
absent exception as "can see everything" and reported a false isolation failure. Assert on the
returned NAMES instead — the list must contain `riverbed` and nothing else. The `admin` read
returning `Unauthorized` is the sharper of the two checks and is the one that must never regress.

*Verify* — from a tailnet machine, using the **app's own credentials**, never the admin ones:
```
mongosh "mongodb://rb_user:<pwd>@100.77.21.103:27017/riverbed" --quiet --eval '
print("auth: " + JSON.stringify(db.runCommand({connectionStatus:1}).authInfo.authenticatedUsers));
db.probecheck.insertOne({t:new Date()}); print("write+read: " + db.probecheck.countDocuments()); db.probecheck.drop();
print("visible dbs: " + db.adminCommand({listDatabases:1}).databases.map(d=>d.name).join(", "));
try { db.getSiblingDB("admin").system.users.findOne(); print("ISOLATION FAIL: can read admin") } catch(e) { print("isolation ok: " + e.codeName) }'
```

**The earlier draft of this gate was worthless and was replaced.** It asserted
`db.runCommand({ping:1})` returns `{ ok: 1 }` — but **`ping` requires no authentication in
MongoDB**, so that command returns `ok:1` against this server with no credentials at all and would
pass with a wrong password. Confirmed by running it unauthenticated during execution. This is the
exact "a check that proves nothing" failure the wellness deploy-day lesson is cited for, reproduced
inside the citation. The replacement proves three separate things: **who** you authenticated as
(`connectionStatus`), that the **role works** (a real write and read), and that **isolation holds**
(the negative test — `rb_user` must be *unable* to list databases or read `admin`), which mirrors
the verified `wellness_user` → `payload_becomeunlimited` denial the convention doc records.

**DONE 2026-07-24.** Executed evidence, from the Mac over the tailnet using the app's own
credentials:

```
auth: [{"user":"rb_user","db":"riverbed"}]
write+read: 1
isolation ok (admin db): Unauthorized
visible dbs: (empty)
```

`visible dbs` being empty is the strongest available result, not a gap: `rb_user` can see no
database on the shared instance — not `admin`, not `local`, not any sibling project's. `riverbed`
itself is absent only because the probe collection was dropped, leaving the database empty, and
Mongo discards empty databases. It reappears on Payload's first write at Step 8.

**Use `100.77.21.103`, not `main-box`.** MagicDNS short names do not resolve on CI runners, per the
same convention doc, so anything that reaches a secret or a CI job must carry the IP.

**Three distinct addresses, do not mix them up** (convention doc, "The three paths"): containers on
the box reach Mongo by its **Docker network hostname** — that is what `MONGODB_URL` in Dokploy uses
at Step 8; tailnet clients (this Mac, CI) use `100.77.21.103:27017`; on-box access is
`docker exec`. The connection string that verifies this step is NOT the one the app runs with.

**4d. Dokploy application.** Dokploy → the Riverbed project → Create Application → source
**Docker** (registry pull, NOT git-build: CI builds the image, Dokploy only pulls a tag).
Image `ghcr.io/nick-vogel/riverbed:latest`. Registry credentials: username `nick-vogel`,
password = the 4a PAT. Then Deployments → copy the **deploy webhook URL**.

**Set the redeploy posture explicitly: a single replica, stop-then-start (recreate), NOT a
rolling / zero-downtime rollout.** Step 6 depends on this — two containers alive at once can
both run the same poll cycle, which duplicates item writes and violates spec AC 14 (a feed is
fetched once per cycle). Riverbed has no cross-process coordination for poll ownership, so
this is a correctness setting, not a performance preference. If zero-downtime deploys are ever
wanted, Step 6's reasoning must be revisited first.

**There is no field called "deploy strategy" in Dokploy** — it runs applications as Docker Swarm
services, so replicas live under **Advanced → Cluster Settings** and the update behaviour under
**Advanced → Swarm Settings → Update Config**, as a JSON block whose relevant key is `Order`:
`stop-first` (required here) vs `start-first` (rolling). Looking for the phrase used earlier in
this plan finds nothing, which reads as a missing setting rather than a naming mismatch.

**Only the replica default is already correct.** A Dokploy application defaults to 1 replica, but
Dokploy's docs give `start-first` as the default order, while Swarm's own default is `stop-first`.
So `Order` has to be set to `stop-first` by hand, and then confirmed, since the entire Step 6
recovery design is void if it is wrong. (Corrected in riverbed#126.)

*Verify (4d, now):* the application exists with image `ghcr.io/nick-vogel/riverbed:latest` and its
registry credentials set (username `nick-vogel`, password the 4a PAT), and the webhook URL is
captured for Step 5's repo secret.

**Set the Registry URL field to `ghcr.io`. Hit during execution; it cost a failed first deploy.**
Dokploy's Docker provider has a **Registry URL** field separate from the Docker Image field, and
that field is what decides where `docker login` goes. Left blank, Dokploy authenticates against
**Docker Hub** and sends the GitHub PAT there, failing with `unauthorized` — while the image
string still reads `ghcr.io/nick-vogel/riverbed:latest`, so the configuration looks obviously
correct and the error points at credentials that are fine. The two fields are consumed at
different stages: **a fully-qualified image name does NOT redirect the login.** Value is the bare
host, no scheme, no path.

This also shows what 4a's `docker login ghcr.io` check does and does not prove: it establishes
that the credential authenticates, not that it can pull a specific private package — no package
existed then. Distinguishing the errors is the fast path: `unauthorized` is a credential or
registry-target problem, `denied` means authenticated but not permitted, `manifest unknown` means
the image reference itself is wrong.

**Two checks are deliberately NOT run here, because their subject does not exist yet:**
- **The registry test-pull.** No tag exists on GHCR until Step 5's job runs, so a pull now must
  fail. Verified at Step 5's gate.
- **Replicas and update order.** The Swarm service is not created until the first successful
  deploy, so there is nothing to inspect. **Moved to Step 8**, where it is authoritative
  regardless of what the UI labels things:
  ```
  docker service inspect <service> --format 'replicas={{.Spec.Mode.Replicated.Replicas}} order={{.Spec.UpdateConfig.Order}}'
  ```
  Required: `replicas=1 order=stop-first`.

**4e. R2 custom domain.** Cloudflare → R2 → `riverbed-uploads` → Settings → Custom Domains →
`images.riverbedfeed.com` must read **Active**. It resolves to Cloudflare IPs but returned
`000` at last test while the same bucket served fine over its `r2.dev` URL, which localizes
the fault to the custom domain, not the code. Done here, **before** the first deploy, so the
app never runs a single request on local-disk storage (see Step 8).
*Verify:* `curl -sI https://images.riverbedfeed.com/<any known object key>` returns 200.

**DONE 2026-07-24.** `GET /Receipt-2896-3327.pdf` → **200**, `content-length: 22970`,
`content-type: application/pdf`, body starting `%PDF-1.4`. Real bytes, not an error page.

**Why the object test was necessary and a 404 probe was not enough:** with an empty bucket, a
custom domain that is correctly bound and one that is not bound at all both return 404 — and R2
serves Cloudflare's own styled "Not Found" page, which is easy to misread as the edge answering
for an unbound hostname. That misreading happened during execution and cost a detour. Two other
signals also proved worthless here: an external `dig` cannot distinguish a proxied CNAME from a
manual A record (Cloudflare flattens proxied CNAMEs at the edge), and a valid TLS certificate is
issued for the hostname whether or not anything is behind it. **Only a 200 on a real key
distinguishes the states**, which is exactly why the gate is written that way.

**Remember to delete the test object.** Both upload collections run
`disablePayloadAccessControl: true` and are served from the public base with no access gate, so
anything in this bucket is world-readable to anyone holding the key name.

**4f. The AC 22 capture exemplar. — BLOCKED ON A PENDING FORMAT CHANGE (2026-07-24).**

Nick reviewed the current capture shape and asked for two changes: `title`/`url`/`source`/`why`
as a **header block at the top of the file** (deliberately NOT real YAML frontmatter — a title
containing a colon or quote breaks YAML silently and yields a file Obsidian will not parse), and
**the full article content**, which is not sent today. Confirmed: `CaptureVars` is six tokens and
`src/app/app-save.ts` never reads the extracted text, although `Items` already stores
`extractedHtml`, `extractionStatus` and `extractedAt`.

That is a spec change, not a Step 10 tweak, and it is **deferred until after the deploy** (Nick's
call). Tracked as Asana `1216884314903927` in the Riverbed project. Conversion path verified
present with no new dependency: `convertHTMLToLexical` → `convertLexicalToMarkdown` from
`@payloadcms/richtext-lexical`, with `jsdom` (already a dependency) injected.

**Consequence for AC 22, which must be decided before Step 10 runs:** `renderedMarkdown` is
generated and stored **at save time**, so captures keep whatever shape they were rendered with,
permanently. If the format change lands BEFORE Step 10, AC 22 verifies the format Nick will
actually live with; if after, AC 22 certifies a format that is already being replaced, and the
exemplar written for it is wasted. **Recommendation: land the format change first** — Step 10 sits
after the deploy anyway, so this costs no launch time.

Original text, still accurate for the mechanism: Supply one current real `inbox/YYYY-MM-DD_HH-MM-SS-capture.md`
link capture from the vault — the exemplar Phase 5 deferred and never received. It is the only
remaining input for AC 22 (Step 10). There is no fixed location: `scripts/gate-templates.mjs`
reads the path from the **`VAULT_EXEMPLAR_PATH` env var** and skips the assertion when it is
unset or missing.
*Verify:* `VAULT_EXEMPLAR_PATH=<path> node scripts/gate-templates.mjs` no longer prints the
exemplar-diff skip line.

**4g. GHCR cleanup PAT** (added at review pass 5; Nick chose the automated-cleanup option).
A **second** classic PAT, scopes **`read:packages` + `delete:packages`**, named
`riverbed-ghcr-cleanup`. Deliberately separate from 4a: 4a lives in Dokploy to pull, and a pull
credential must never carry delete rights. This one lives only as a repo secret and is used only
by Step 5's cleanup step.
*Verify:* from `~/Desktop/JavaScript/riverbed`,
`gh secret set GHCR_CLEANUP_TOKEN` then `gh secret list` shows it. Confirm the scopes on the
token page read exactly `read:packages, delete:packages` and nothing else — in particular **not**
`write:packages` or `repo`.

**Gate:** 4a, 4b, 4c, 4e, 4f, 4g each return their stated value; 4d exists with its webhook URL
captured. Report all seven results; do not start Step 5 without 4a and 4d. 4g blocks only the
cleanup sub-step, not the rest of Step 5.

---

## Step 5 — Release-triggered build and push  **[claude]** + one secret **[nick]**

**Output:** publishing a GitHub Release produces version-tagged images on GHCR and fires the
Dokploy webhook. Merging to `main` does NOT deploy.

**Deploys are release-gated (Nick's call, 2026-07-24), not push-gated.** Three reasons this is
the right shape here, not just ceremony:
- **Rollback gets a human-readable target.** `v1.0.2` instead of `sha-a3f9c21`, which matters
  because rollbacks are chosen under pressure.
- **Merging stops meaning shipping.** This removes a real hazard from this very plan: under the
  push-triggered design, merging PR #1 (Step 2) would fire a deploy into infrastructure that is
  not provisioned until Step 4. Release-gating decouples them, so Step 2's ordering constraint
  relaxes to "before Step 5" rather than "before anything can go wrong."
- **Release notes become the deploy log** — what shipped and when, without reading git.

The workflow:
- `on: release: [published]`, plus a `workflow_dispatch` escape hatch taking a ref, for when
  something is wrong with the release flow itself.
- **Gate on the tagged commit's CI having passed.** The deploy job must verify the `checks` job
  succeeded for the release's target commit (query the check runs for that SHA) — do not just
  re-run the build. Without this, a release cut from a red commit ships, which is *exactly* how
  the current `@aws-sdk` breakage (Step 1) would have reached production.

  **"No check run exists for this SHA" MUST be treated as failure, not as success** (review pass
  5). This case is reachable by this repo's own conventions, not hypothetical: `ci.yml`'s push
  trigger carries `paths-ignore: ['docs/**', '**.md']`, so a commit touching only docs produces
  no `checks` run at all — and the pipeline's phase-handoff convention lands exactly such commits
  (`docs/HANDOFF.md`) straight on `main`, outside a PR. A release cut from that tip finds zero
  check runs. So the condition is `conclusion === 'success'` on a **found** run, never
  `conclusion !== 'failure'` on a possibly-absent one; absence fails closed. Note Step 1's own
  gate wording ("shows no FAILURE") is the loose form and must not be copied here.

  **Recovery when it fails closed on a docs-only tip:** re-run via the `workflow_dispatch`
  escape hatch against the ref, which makes the override explicit and logged. Do NOT implement
  "walk back to the nearest ancestor with a passing run" — inferring that an untested tree is
  equivalent to a tested ancestor is exactly the reasoning this gate exists to refuse. Runbook
  item 6 states the recovery.
- `permissions: { contents: read, packages: write }`; log in to `ghcr.io` with the built-in
  `GITHUB_TOKEN` — no registry account to provision on the push side.
- Push **three tags per release**: `vX.Y.Z` (the rollback target), `sha-<short>` (traceability),
  and `latest` (what Dokploy tracks).
- **Untagged-package cleanup — RESOLVED to (a), Nick's call 2026-07-24.** The plan had assumed
  this rides on `GITHUB_TOKEN`, framing "no registry account to provision on the push side" as a
  virtue. **That does not work.** `packages: write` grants publish, not delete, and GitHub's docs
  for both "Delete a package version for the authenticated user" and "Delete package version for
  a user" state that OAuth and classic PATs need **`read:packages` AND `delete:packages`**; no
  `GITHUB_TOKEN` path is listed. `nick-vogel/riverbed` is a personal repo, so the package is
  user-owned and those are the applicable endpoints. As originally written the step 403s every run.

  So: a **second classic PAT** (`read:packages` + `delete:packages`), provisioned as **Step 4g**
  and read from the `GHCR_CLEANUP_TOKEN` repo secret. It is deliberately NOT the 4a pull PAT — a
  credential stored in Dokploy for pulling must not also be able to delete. `GITHUB_TOKEN` stays
  scoped to push only.

  **The accepted cost, stated plainly:** this puts a credential in CI that can delete package
  versions, i.e. that can destroy the rollback targets item 6 depends on. The two guards below
  are therefore load-bearing, not hygiene.

  **Guard 1 — untagged-only is NOT sufficient on its own, because BuildKit can publish untagged
  manifests that a TAGGED image references.** Observed in this repo's own build output
  (Step 3's local `docker build --platform linux/amd64` gate):

  ```
  exporting manifest           sha256:5f2fbab9b0ba…
  exporting attestation manifest sha256:c1bc12179a02…
  exporting manifest list      sha256:f18343f73866…
  ```

  Only the manifest LIST carries the tag. The attestation manifest is a separate, **untagged**
  package version that the tagged image points at, so a naive "delete all untagged versions"
  pass deletes part of a live release — the precise damage the guard exists to prevent, caused
  by the guard. **Fix: disable attestations on the push** (`provenance: false`, `sbom: false` on
  `docker/build-push-action`). This build is single-platform (`linux/amd64`), so with
  attestations off each tag is one manifest and an untagged version is a genuine orphan.

  **Caveat on that evidence, from review pass 6:** the log above is from a LOCAL `docker build`,
  which is not the code path CI uses. `docker/build-push-action` defaults attestations by repo
  visibility, and for a **private** repo (this one) its default is inline-only provenance, which
  creates no separate attestation manifest at all. So the cited output does not come from the
  path being guarded. Setting `provenance: false` / `sbom: false` explicitly is still correct and
  strictly more conservative than depending on that default — but **the manifest shape must be
  confirmed against a real CI push** (`docker manifest inspect` on the first pushed tag) rather
  than extrapolated from the local build. Fold that assertion into Step 5's gate.

  Note `sbom: false` also forgoes GitHub's SBOM-driven dependency-graph population for the
  image. Accepted deliberately: single-maintainer private repo, and dependency scanning already
  happens at the source level.

  **Guard 2 — configuration.** `delete-only-untagged-versions: true` plus a stated
  `min-versions-to-keep`, and never a `v*` tag.

  **Gate for this sub-step (do not fold it into the Step 5 gate):** after the cleanup step runs
  on the second release, assert **every previously published `v*` tag still pulls**:
  `docker manifest inspect ghcr.io/nick-vogel/riverbed:v1.0.0` succeeds after `v1.0.1` has
  shipped and cleanup has run. A cleanup step that has never been proven non-destructive is the
  same class of hope as an unrehearsed rollback.
- **`timeout-minutes` on every job** — GitHub's default is 6h and one hung job has already
  eaten 18% of a month's allowance on another repo.
- `concurrency`: keep `cancel-in-progress` **PR-only**; the deploy path must never cancel
  mid-push. **Use ONE cross-release group** (a constant key, not `github.ref`) with
  `cancel-in-progress: false`, so releases serialize in publish order. Per-ref groups do not
  serialize against each other: two releases published close together would race, and if the
  earlier one's build finishes last it overwrites `latest` with the older image and fires its
  webhook last, silently downgrading production (review pass 5, advisory).
- **Filter out pre-releases.** GitHub fires `release: published` for pre-releases too, so an
  `-rc` tag cut for testing would deploy to production. Guard the deploy job with
  `if: github.event_name == 'workflow_dispatch' || github.event.release.prerelease == false`.
  Stated as a deliberate choice rather than left implicit (review pass 5, advisory).
- **The Dokploy webhook call comes BEFORE the cleanup step, and is the last thing that matters.**
  Curl it from a `DOKPLOY_WEBHOOK_URL` repo secret. Ordering added at review pass 6: cleanup is
  `continue-on-error`, so it cannot fail a release, but placed ahead of the webhook it can still
  sit in front of the deploy trigger burning wall clock — bounded only by the job timeout — and
  the moment that matters most is an urgent fix release during runbook item 6's incident. Deploy
  first, tidy up after. Give the cleanup step its own short `timeout-minutes` as well.

**Dokploy tracks `:latest`**; rollback is done by pinning it to a version tag (runbook item 6),
not by re-tagging from CI — so recovering from a bad deploy never depends on CI being healthy at
that moment.

**[nick]** `gh secret set DOKPLOY_WEBHOOK_URL` — **run it from the riverbed repo directory**;
`gh secret set` targets the repo of the current directory, and half the wellness secrets once
landed on the vault repo by exactly this mistake. Note also that GitHub snapshots secrets at
**run creation**, so a run started before the secret was set sees it empty — re-dispatch
rather than debug.
*Verify:* `gh secret list` from `~/Desktop/JavaScript/riverbed` shows it.

**Gate (AC 27, part 2):** publish the first release (**`v1.0.0`**, from the merged `main`) and
observe: a green deploy run; `vX.Y.Z`, `sha-<short>`, and `latest` all visible at
`ghcr.io/nick-vogel/riverbed`; Dokploy's registry pull now succeeds (the check deferred from
4d); Dokploy shows a deployment triggered by the webhook. Then prove the gate works in the
negative — attempt a release from a commit whose `checks` did not pass and confirm the deploy
job **refuses to build**. A rollback path that has never been exercised is a hope, not a
procedure, so also run the rollback rehearsal in Step 12's runbook item 6 once `v1.0.1` exists.

---

## Step 6 — Make polling survive a redeploy  **[claude]**

**Output:** an interrupted poll cannot permanently stop polling, and recovering from one
cannot cause two containers to poll at the same time. This is a defect fix, found in review,
and it must land **before** production runs a cron.

The failure, confirmed in the code:
- The custom `/run` wrapper (`src/payload.config.ts:126-135`) decides whether to enqueue a new
  `pollFeeds` job by counting jobs matching `completedAt: {exists:false}` **and**
  `hasError: {not_equals:true}`. It never inspects `processing`.
- Payload's own runner (`node_modules/payload/dist/queues/operations/runJobs/index.js`) selects
  candidates with `processing: {equals: false}`.
- Nothing in `src/` ever resets `processing`, and the built server installs no `SIGTERM`
  handler.

So a container killed mid-poll (any Dokploy redeploy — Step 5 fires one on every push to
`main`) leaves a job at `processing: true` forever. The wrapper still counts it as pending and
never re-queues; Payload's runner never re-selects it. **Polling stops silently and
permanently**, and simply re-hitting `/run` does not recover, because the stuck doc still
satisfies the pending-check.

**One mechanism, not two.** A first draft of this step proposed a blind boot-time sweep plus a
separate staleness guard. The boot sweep is unsafe on its own: it assumes nothing can
legitimately be in flight at boot, which is false during a **rolling** redeploy, where the new
container starts before the old one stops. The new container's sweep would reset a genuinely
live job, both runners would then select it, and the same poll cycle would execute twice —
duplicate item writes, and a direct violation of spec AC 14 (a feed is fetched once per cycle,
not once per subscriber). Age is the only signal that distinguishes "dead" from "running", so
both halves collapse into one age-based reclaim:

**Age alone is not enough, because `updatedAt` is frozen for the whole run.** Payload stamps
`updatedAt` when the job is claimed and does not touch it again until the handler resolves
(`getRunTaskFunction` writes its log entry with `updatedAt: null`, deliberately skipping the row
touch). So a job's "age" is really *time since it started*, not *time since it was last alive* —
and a long-but-healthy cycle is indistinguishable from a dead one. That gap is reachable here,
not theoretical:
- `runPollCycle` (`src/lib/pollFeeds.ts`) selects due feeds with `limit: 0, pagination: false`
  (no cap) and fetches them **sequentially**, one `await` per feed.
- Each fetch allows 10s per hop (`FETCH_TIMEOUT_MS`, `src/lib/feedFetcher.ts`) across up to
  `MAX_REDIRECTS` hops, and the favicon revalidation pass rides the same cycle.
- `Feeds.nextDueAt` has **no `defaultValue`**, and the due-query counts `nextDueAt: {exists:
  false}` as due, so every feed created by an OPML import is immediately due together.

A real Feedly OPML export is 100+ feeds with a meaningful dead/slow fraction, so the FIRST
production cycle after Nick's import — which is exactly what this phase's verification does —
can legitimately run tens of minutes. Any fixed threshold below that reclaims a live job.

So the mechanism is **liveness, not elapsed time**:

1. **Heartbeat, across the WHOLE cycle.** `runPollCycle` takes an optional heartbeat callback,
   rate-limited to at most once every **60 seconds**, that touches the running job doc's
   `updatedAt` (a real touch — not `updateJob` with `updatedAt: null`, which is precisely what
   skips it). `updatedAt` then means "last known alive," at any cycle length.

   It must be threaded through **every sequential phase**, not just the per-feed loop:
   - the per-feed `for` loop (`src/lib/pollFeeds.ts`), pinged per feed;
   - `revalidateDueDomains()` **and** `resolveMissingFavicons()`
     (`src/lib/faviconResolver.ts`), pinged per domain/feed processed.

   The favicon phase is not an afterthought to cover. It runs sequentially *after* the feed loop
   closes, and it is bounded only by `REVALIDATE_K = 5` + `BACKFILL_K = 20` items, each of which
   can make up to three network calls at `FAVICON_TIMEOUT_MS = 3s` across up to `MAX_REDIRECTS`
   hops with `PER_HOST_SPACING_MS = 2s` between them. Twenty backfills alone is on the order of
   five minutes before redirects — i.e. right at `STALE_AFTER_MS`. And its worst case arrives
   exactly when this phase's verification does: `resolveMissingFavicons` exists to self-heal
   feeds whose inline favicon resolution failed during a bulk OPML import, so the first cycle
   after Nick's import is the one most likely to sit in that phase the longest. An unheartbeated
   span there reproduces the same reclaim-while-alive defect, merely relocated past the loop.
2. **`reclaimStalePollJobs()`** — reset `processing: true` → `false` for `payload-jobs` docs with
   no `completedAt` whose `updatedAt` is older than `STALE_AFTER_MS`. Called from Payload's
   **`onInit` config hook** (the idiomatic boot hook; `src/payload.config.ts` does not use it
   today, and this scaffold has no other boot-hook file) and at the top of the `/run` wrapper
   before the pending count, so a wedged worker recovers without needing a restart.

`STALE_AFTER_MS` = **5 minutes**, now derived rather than guessed. With a 60-second heartbeat it
represents **five consecutive missed beats**, and the two constraints are both satisfiable at
once, which they were not before:
- It must exceed the heartbeat interval by a comfortable multiple (60s × 5) — note it no longer
  has to exceed the total cycle duration, which is unbounded and therefore could never have been
  a sound bound.
- It must be shorter than the cron cadence (Step 11: **15 minutes**, decided 2026-07-24), so a
  dead job is recovered by the next scheduled hit rather than outliving it. 5 < 15 holds with
  room; if the cadence is ever tightened below ~10 minutes, re-derive this constant.

**Also required — pin the deploy posture** (verified in Step 4d): the Dokploy application must
use a **stop-then-start (recreate) redeploy with a single replica**. The age-based reclaim makes
a rolling deploy survivable rather than catastrophic, but two replicas polling concurrently
still violates AC 14 by design, since nothing in this app coordinates ownership of a poll cycle
across processes. If that posture ever changes, this step's reasoning is void and the queue
needs real locking.

**Gate — five cases in the unit suite (`pnpm test`), not one:**
1. **Stale doc recovers.** A doc in the stuck shape (`processing: true`, no `completedAt`, no
   `hasError`) with `updatedAt` older than `STALE_AFTER_MS` → after reclaim, `processing` is
   `false` and Payload's runner selects and executes it. Note the precise expected behavior:
   the wrapper does **not** enqueue a new job here, because the reclaimed doc still has no
   `completedAt` and so still satisfies the pending-count; the recovery is the existing doc
   being re-selected, not a new one being created.
2. **Fresh doc is left alone.** The same shape with `updatedAt` set to now → reclaim does
   nothing, `processing` stays `true`, and no second job is enqueued. This is the case that
   protects a live poll from a concurrently-booting container.
3. **A long-running-but-heartbeating job is never reclaimed.** The case the 15-minute threshold
   got wrong: a job whose `updatedAt` keeps being refreshed by the heartbeat is left alone
   across a span **longer than `STALE_AFTER_MS`** (advance a fake clock well past 5 minutes
   while beating every 60s), proving the guard keys on liveness rather than total duration. This
   is the regression test for a 100-feed OPML cycle.
4. **The favicon phase is covered too.** Run the **real** `runPollCycle` against a fake clock
   with the favicon phase instrumented to consume longer than `STALE_AFTER_MS`, and assert the
   job is never reclaimed mid-cycle. This is the case that fails if a future refactor adds
   another sequential phase after the loop and forgets to thread the heartbeat into it — the
   exact mistake the first draft of this step made. Cases 1-3 use a fabricated job doc and
   would all pass while this bug is live, which is why this case has to exercise the real
   function.
5. **The deadlock itself cannot return.** With a stale doc present, one `/run` call ends with
   exactly one `pollFeeds` job having executed — asserted on the job count, so a future
   refactor that reintroduces the never-re-queue/never-re-select standoff fails the test.

**Log as Payload v4 feedback** — the queue ships no stale-job recovery of any kind, and its
`processing` flag has no owner/heartbeat, so any host that can lose a process mid-job inherits
this deadlock. That is an upstream gap worth reporting, not just an app-level omission.

---

## Step 7 — Prove the mail provider sends before anything depends on it  **[nick]** creds, **[claude]** test

**Output:** a real email leaves Cloudflare Email Service and arrives, proven against a throwaway
send **before** the auth flow depends on it — so a mail failure in Step 8 can only be config,
never provider.

**This step carries more weight than it did when the provider was Resend.** Cloudflare Email
Sending is a public beta, and magic-link auth is the one email this app cannot function without:
if it fails, nobody can log in, including Nick, and Step 8's account seed is blocked. This is the
gate that catches a beta problem while it is still cheap.

This is the entirety of the mailing-list work in this phase, per Nick's 2026-07-24 call:
**transactional only.** No welcome/confirmation email to waitlist signups, no Beehiiv sync.
Waitlist rows stay in Payload and get exported by hand at launch.

`src/lib/mailer.ts` is already provider-agnostic SMTP and needs **no code change** — Cloudflare
submits on 465 with implicit TLS, which is the branch the mailer already takes. **The comment
correction this step used to carry is now moot:** `mailer.ts` and `src/lib/authEmail.ts` both name
"Cloudflare Email Service" as the production provider, which the 2026-07-18 Resend amendment made
stale and the 2026-07-24 reversal makes accurate again. Leave them alone; verify rather than edit.

**Gate:** a one-shot send against the real relay (not Mailpit) arrives in Nick's inbox; the
Email Sending dashboard logs it delivered; and the received headers show SPF **pass** and DKIM
**pass** — not `none`, which is the deliverability failure that only surfaces later, looking
like an app bug.

**Two things this gate must check specifically, both carried over from 4b:**
- **The DKIM `d=` value**, not just `DKIM=pass`. 4b could not confirm DKIM at all (DNS gives no
  way to enumerate selectors), so this is where it gets settled. If `d=` is not
  `mail.riverbedfeed.com` or an aligned parent, DMARC alignment fails.
- **`dmarc=pass` in `Authentication-Results`.** The policy is `p=reject`, so a misalignment does
  not degrade delivery, it **rejects** the mail — including the magic link Nick needs to seed his
  own account in Step 8. A message that arrives is proof; a message that silently does not is the
  failure mode to expect here. **If any part of this fails, execute the 4b fallback to Resend on `nlvogel.com`
rather than debugging a beta on the critical path**, and re-run this gate. Shipping is not
blocked on which provider wins; it is blocked on mail provably working.

---

## Step 8 — First production deploy  **[nick]** executes, **[claude]** reads gates

**Output:** `https://riverbedfeed.com` serves the real app, with a real account created
through real mail, and registration closed behind it.

Each sub-step has its own verify; do not batch them, because each fails differently.

1. **Fill the Dokploy env** from Step 3's contract — **including the `S3_*` vars from the
   start**, so no request is ever served on local-disk storage and no uploaded file lands
   somewhere a redeploy destroys.
   *Verify:* Dokploy reports the app healthy and the health route returns 200 on the
   Dokploy-assigned URL, before any DNS exists.

   **Also verify `APP_URL` here, explicitly, character by character** (added 2026-07-25 after it
   was discovered at 8.5 — it was set with `http://` and the missing `s` broke both passkey and
   magic-link login). It must be exactly the production origin, `https://riverbedfeed.com`,
   **scheme included**, no trailing slash, with `NEXT_PUBLIC_SERVER_URL` matching. Nothing before Step 8.5 exercises it: `src/lib/auth.ts`
   calls `passkey()` with no options, so the relying-party ID and origin come from
   `baseURL: process.env.APP_URL || 'http://localhost:3000'`, and an unset value silently makes
   the relying party `localhost`. Mail does NOT catch this — an OTP is a code and needs no URL.

1b. **Seed the marketing content** (added 2026-07-25; this sub-step did not exist and its absence
   publishes a 404 on the real domain at 8.2). The homepage is a database-driven `marketing-pages`
   document, so a fresh production database has nothing to serve at `/`.

   First create the admin at **`/admin/create-first-user`** — offered only while the users
   collection is empty, and the ONLY source of a password-capable Payload user. The seed scripts
   authenticate with `POST /api/users/login` for a JWT, which a Better Auth magic-link
   registration does not give you.

   Then, from the repo on the Mac, over HTTPS against the deployed app:
   ```
   export BASE_URL=<the app's URL>
   export ADMIN_EMAIL=<admin email>
   read -rs ADMIN_PASSWORD && export ADMIN_PASSWORD
   node scripts/seed-marketing-copy.mjs
   node scripts/seed-blog-posts.mjs
   ```
   Both are idempotent upserts by slug, so a partial failure is safe to re-run.

   *Verify:* `/` returns 200 with real copy, and `/privacy`, `/faq`, `/blog` do too. **Only then
   point DNS.**

   **Then confirm the deploy posture, moved here from 4d** — the Swarm service does not exist
   until this first deploy, so it could not be inspected earlier. From the Dokploy server terminal:
   ```
   docker service inspect <service> --format 'replicas={{.Spec.Mode.Replicated.Replicas}} order={{.Spec.UpdateConfig.Order}}'
   ```
   **Required: `replicas=1 order=stop-first`.** Only the replica count is a Dokploy default: its
   docs give `start-first` as the default order, so 4d sets it. This is a correctness requirement,
   not a preference: two containers alive
   at once both run the same poll cycle, duplicating item writes and violating AC 14, and the whole
   Step 6 reclaim design assumes this posture. If it reads `start-first`, fix it before Step 11
   schedules the cron.
2. **Point DNS.** Cloudflare → `riverbedfeed.com` → A record, name `@`, value = the VPS IP,
   plus `www` as a CNAME to the apex. **Proxied (orange) — decided 2026-07-24.**
   *Verify:* `dig +short riverbedfeed.com` returns CF edge IPs (proxied) or the VPS IP (grey),
   and `curl -sI https://riverbedfeed.com` returns 200 with a valid certificate.
3. **Seed Nick's account** with `REGISTRATION_OPEN=true`: register through the real UI at the
   real domain, receive the magic link **through Cloudflare Email Service**, log in.
   *Verify:* the login succeeds and the user exists in the admin.
4. **Flip `REGISTRATION_OPEN=false`** and redeploy.
   *Verify:* a second, different email address is refused registration, **and** Nick's
   existing session plus a fresh re-login both still work — the flag must close signup without
   closing sign-in (`src/lib/auth.ts` uses it for `disableSignUp`, so prove the inverse
   direction too).
5. **Passkey on the production origin** — enroll, then sign in with it. WebAuthn binds to the
   origin, so this has only ever run on `localhost`.
   *Verify:* a passkey-only sign-in succeeds on `riverbedfeed.com`.
6. **PWA install from the production origin** — install to Home Screen from Nick's phone.
   `start_url`/`scope` are env-derived and have only been tested against the dev origin.
   *Verify:* it launches standalone.

**Gate (AC 28):** all six verifies pass.

---

## Step 9 — Prove uploads survive a redeploy  **[nick]**

**Output:** the storage blocker (Asana `1216787781831693`) closes on evidence, not on code
having been written.

The R2 code shipped 2026-07-24 and the custom domain was activated in 4e; this step is the
persistence proof that was always the real acceptance test.

1. Add a feed whose favicon resolves, confirm it renders from `images.riverbedfeed.com`.
2. Redeploy the service.
3. Reload.

**Gate:** the favicon still renders, served from `https://images.riverbedfeed.com` with HTTP
200, **after** the redeploy. Close `1216787781831693` on that evidence.

---

## Step 10 — Close AC 22 (capture-template exemplar)  **[claude]**

**Output:** the last open v1 acceptance criterion is proven, so the final phase leaves none.

The diff does not exist yet — this step **writes** it. `scripts/gate-templates.mjs:55` currently
asserts only that the exemplar file is non-empty, marked in the script itself as "diff logic
still TODO once the file exists". With Nick's real capture supplied in 4f, implement the
assertion: render the default capture template and diff it, whitespace-normalized, against the
exemplar.

**Gate (AC 22):** `VAULT_EXEMPLAR_PATH=<path> node scripts/gate-templates.mjs` runs a real
diff assertion — not the skip, and not the non-empty placeholder — and passes. If the rendered
output differs materially from Nick's real capture, the template is what changes: the vault
convention is the source of truth, not the template.

---

## Step 11 — Scheduled polling  **[nick]** schedules, **[claude]** reads

**Output:** feeds poll with no interactive session, continuously, for two days.

- The endpoint is Payload's job runner: **`GET /api/payload-jobs/run`** with
  `Authorization: Bearer $CRON_SECRET`. It is **GET, not POST** — `payload`'s own endpoint
  registers `method: 'get'`, spec AC 13 and `scripts/gate-poll.mjs` both use GET, and a POST
  would not match the route at all. `jobs.access.run` in `src/payload.config.ts` accepts a
  logged-in user or that bearer token, and the wrapper self-heals (queues a `pollFeeds` job iff
  none is pending, then runs the queue), so a single scheduled hit is the whole mechanism. Do
  not build a second scheduler.
- Schedule from Dokploy's scheduled-jobs UI (or system cron), **every 15 minutes** (decided
  2026-07-24). The tick only fetches feeds already past `nextDueAt`, so a tighter tick costs
  almost nothing: at the hourly per-feed default, ~100 feeds still produce ~100 mostly-304
  fetches an hour regardless of cadence. It buys tighter jitter — worst-case staleness is
  feed interval + cadence, so ~75 min rather than ~90.
- *Verify immediately:* one manual curl returns 200 and `lastPolledAt` advances on at least
  one feed in the admin.

**Gate (AC 29):** `lastPolledAt` advances across **two calendar days** with no interactive
session in between — so this gate cannot close the day it starts. Record both timestamps.
Redeploy at least once inside the window, to exercise Step 6's fix in production.

---

## Step 12 — Runbook  **[claude]**

**Output:** `docs/runbook.md` — an operator can act on any of these without reading source.

Each procedure names an exact command or URL:
1. **Reading poll health** — where `lastPolledAt` and failure counts appear in admin.
2. **Re-running a failed poll** — the Step 11 curl (GET). **Check first that a cycle is not
   still legitimately in flight**, because "polling looks stuck" and "polling is mid-cycle on a
   large batch" look identical from outside: read the running job's `updatedAt` (a heartbeat
   inside `STALE_AFTER_MS` means alive, leave it) and the due-feed count. Hitting `/run` during
   a live cycle is safe by design after Step 6, but this procedure is what a future change to
   the reclaim threshold would make dangerous, so the check belongs in the runbook.
3. **A stuck job after a redeploy** — how to spot a `processing: true` doc the reclaim did not
   clear, and how to clear it by hand. The failure mode is silent, so the detection step matters
   more than the fix.
4. **Never run two app instances against one database.** The poll cycle has no cross-process
   ownership, so a second instance (an extra replica, or a local dev server pointed at the prod
   Mongo) double-fetches every shared feed. Also note the pre-existing narrow race in the `/run`
   wrapper: two truly simultaneous hits can both observe `pending.totalDocs === 0` and both
   queue a job. Not introduced by this phase and not worth a lock at one user, but it is the
   same code path Step 6 touches, so it is written down rather than rediscovered.
5. **Rotating credentials** — `CRON_SECRET`, **outbox tokens**, and the **GHCR pull PAT (4a)**,
   including what breaks in between. The PAT matters most because its failure is the least
   visible: when it expires or is revoked, nothing breaks until Dokploy's *next* pull, which
   then auth-fails during a deploy that looked fine on the CI side. State where it is stored
   (Dokploy's registry credentials on the application), who re-mints it, and that a classic PAT
   may be set to no-expiry at the cost of a longer-lived credential. (Added at review pass 5:
   the Risks table cited "runbook item 4" for this, which is a different item entirely, so the
   rotation procedure it promised did not exist anywhere.)

   **Both PATs, and they fail in opposite directions**, so the symptoms are not interchangeable.
   4a (pull, in Dokploy) expiring is **silent and blocking**: nothing breaks until the next pull,
   which auth-fails during a deploy whose CI side looked healthy. 4g (cleanup, the
   `GHCR_CLEANUP_TOKEN` secret) expiring is **silent and harmless**: cleanup starts 403ing and
   disk quietly grows. That inverts if the cleanup step is written to fail the job — a dead
   housekeeping credential would then block releases. **So write the cleanup step non-fatal
   (`continue-on-error: true`)** and rely on the quota watch instead. Note the no-expiry tradeoff
   reads differently for the two, since 4g can delete.
6. **Rollback** — in Dokploy, change the image tag from `latest` to the last good `vX.Y.Z` and
   redeploy. Name the exact fields. **Write the recovery in this exact order, because the
   obvious order silently does nothing** (review pass 5):
   1. Confirm the fix is merged to `main`.
   2. **Flip Dokploy's image field back to `latest` BEFORE publishing the fix release.**
   3. Publish the release.
   4. **Verify the running image's digest actually changed** — not merely that the webhook fired.

   Why the order matters: Dokploy's webhook redeploys whatever image reference is *currently
   configured*; the webhook carries no tag. So while the app is pinned to `v1.0.1`, publishing
   the `v1.0.2` fix fires the webhook, Dokploy redeploys the still-pinned `v1.0.1`, and nothing
   changes — while GHCR's `latest` already points at the undeployed fix. Every signal reads
   green (CI passed, release published, webhook fired) and production is untouched. Step 4d's
   manual pin wins over CI, silently, until someone flips it back.

   Also state the **failed-closed release recovery** from Step 5: if the deploy job refuses to
   build because the tagged commit has no `checks` run (a docs-only tip), re-run it through
   `workflow_dispatch` against the ref. Do not "fix" it by loosening the check.

   Two more things this procedure must state plainly:
   - **A code rollback is not a data rollback.** The old image reads whatever the newer one
     wrote. Mongo will not complain — it is schemaless — so a release that changed how data is
     written or ran a Payload migration is NOT safely reversible by redeploying the previous
     tag; it needs a judgment call, and possibly a forward fix instead. R2 objects and in-flight
     job docs do not roll back either.
   - **Rehearse it once, on purpose** (Step 5's gate), rather than discovering the field names
     during an incident.
7. **Mail** — Cloudflare Email Service (`smtp.mx.cloudflare.net:465`, username the literal
   `api_token`, password a Cloudflare API token with `Email Sending: Edit`). What to watch: the
   Email Sending delivery log, and DMARC reports once they start arriving.

   **Write the fallback out in full, as a procedure and not a sentence** — this provider is a
   public beta, and magic-link auth is the one email the app cannot work without. Reverting to
   Resend on `nlvogel.com` is env-only, no code change:

   ```
   SMTP_HOST=smtp.resend.com
   SMTP_PORT=465
   SMTP_USER=resend
   SMTP_PASS=<Resend key, Sending access>
   MAIL_FROM=Riverbed <riverbed@nlvogel.com>
   ```

   State the cost of falling back rather than leaving it to be discovered: mail then arrives from
   a domain that does not match `riverbedfeed.com`, a weaker trust signal for exactly this
   audience. Acceptable for an hour of outage, not as a permanent posture. And note *why* the
   fallback sends from `nlvogel.com` rather than the product's own domain — Resend's free plan
   allows one domain per team, and that is the one.
8. **Storage** — the R2 bucket, which vars are required together (`S3_BUCKET` +
   `S3_ENDPOINT` + both keys + `S3_PUBLIC_URL`; `S3_REGION` defaults to `auto`), and what a
   boot-time storage failure looks like.
9. **The health route** — its exact path (`GET /api/health`) and what a failing check means: 200
   proves the container booted AND authenticated to Mongo; a 503 inside ~3s means it is up but the
   database is unreachable (most often the Docker network attachment, since the app resolves Mongo
   by its Swarm service name); a hang or connection refusal means it never came up, and the
   container log says why.
10. **A deploy failing `unauthorized` on the image pull** — check Dokploy's **Registry URL** field
    first, not the credentials. Blank means it logs in to Docker Hub regardless of the `ghcr.io/`
    prefix on the image name; it must be `ghcr.io`. Verify the PAT separately with a local
    `docker pull` before touching anything in GitHub.
11. **The v4-fallback decision procedure** — validate → write up → send to the Payload team,
   per the repo CLAUDE.md.
12. **Retention watch items** — items and outbox growth, **and GHCR package storage** (the
    "quota watch"). Added at review pass 6: item 5 referred to a "quota watch" that did not
    exist anywhere, which made it a citation to a missing procedure — the same defect pass 5
    caught in the Risks table. It is load-bearing here because Step 5's cleanup step is
    `continue-on-error`, so an expired 4g PAT means cleanup 403s indefinitely and nothing tells
    anyone. Exact check, monthly and whenever 4g's expiry comes due:

    ```
    gh api "/user/packages/container/riverbed/versions" --paginate --jq 'length'
    ```

    plus the UI at `https://github.com/users/nick-vogel/packages/container/package/riverbed`
    for the storage figure against the account's package allowance.
13. **Proxy posture is PROXIED**, which supersedes the older vault note saying Dokploy apps run
    grey-cloud. State it, because following the stale note would silently break the next item.
14. **The `trustedClientIp` trust boundary** — `src/lib/waitlistLimit.ts` asks for this to be
    folded into the runbook once one exists; the rate limiter's correctness depends on the
    proxy posture chosen in Step 8.

**Gate (AC 30):** every procedure names an exact command or URL, and Step 8's proxy decision
is recorded as fact rather than as an open question.

---

## Traceability

| Spec AC | Proven by |
| --- | --- |
| 22 | Step 10 gate (exemplar diff runs unskipped and passes) |
| 27 | Step 3 gate (image boots, admin clean) + Step 5 gate (GHCR tag, webhook, registry pull) |
| 28 | Step 8 gate (six verifies: env, DNS, seed via the mail provider, flag both directions, passkey, PWA) |
| 29 | Step 11 gate (`lastPolledAt` across two days, including a redeploy) |
| 30 | Step 12 gate |

## Risks

| Risk | Fallback |
| --- | --- |
| The `@aws-sdk` fix (Step 1) doesn't resolve the bundle | Mark the packages external in the Nitro config + `traceDeps`, the mechanism already proven for `tslib`. |
| `pnpm build` needs the DB at build time, so the in-image build fails | Tailnet-joined runner + buildx host networking + buildkit secret-file (the recipe from that incident). Caught at Step 3's local gate, before CI. |
| sharp/libvips missing at runtime → `/admin` 500s | Prevented by glibc + full-`node_modules`; caught by Step 3's gate checking `/admin` explicitly, not just `/`. |
| Nitro drops another externalized dep | Add it to `traceDeps` (or `noExternals` to bundle it), the fix already proven for `tslib`. Detection: a boot-time `ERR_MODULE_NOT_FOUND` naming a subpath. |
| A job wedges `processing: true` and no restart happens | The same age-based reclaim also runs on every `/run` hit, so the next cron pass recovers it without a deploy; the runbook's item 3 is the manual path. |
| Dokploy's deploy posture is later switched to rolling / multi-replica | Step 6's correctness argument is void — two containers would poll the same cycle. Revisit before changing it; real fix would be a lock or a leader election on the poll cycle. |
| Cloudflare Email Sending is a public beta and this app's auth depends on it | Step 7 proves it sends BEFORE Step 8 depends on it, and runbook item 7 carries a written env-only fallback to Resend on `nlvogel.com`. Any SMTP provider slots into the same four vars with no code change; that portability is the mitigation. |
| Cron drift/silence unnoticed | Step 11's two-day window + runbook item 1. |
| Proxied DNS changes which client IP the waitlist limiter sees | `trustedClientIp` handles both, but only one is correct at a time; Step 8's decision is recorded in the runbook. |
| A release is cut from a commit whose CI never passed | Step 5's deploy job checks the tagged commit's `checks` conclusion and refuses to build; proven in the negative at Step 5's gate. |
| GHCR cleanup prunes a version tag, deleting a rollback target | Cleanup is restricted to untagged versions and keeps N recent `v*` tags; the rollback rehearsal would catch a misconfiguration. |
| A rollback is attempted after a data-shape change | Runbook item 6 states the limit explicitly: roll forward instead. |
| PAT expiry silently breaks Dokploy's pull later | Runbook item **5** covers rotation of all three credential classes including this PAT; a classic PAT can be set to no-expiry, at the cost of a longer-lived credential. (Corrected at review pass 5 — this row cited item 4, which is about never running two instances against one database, so the procedure it promised did not exist.) |

## Verification (phase-level, the real test)

From Nick's phone, on `riverbedfeed.com`: log in by magic link, see feeds that have
polled unattended for 48h across at least one redeploy, open an article, save it with a
why-line, and drain it through the outbox curl walkthrough in `docs/outbox-api.md`. Then the
project-level close, which is not an AC: run Riverbed as the daily driver alongside Feedly and
cancel Feedly when it sticks.

## Out of scope for this phase

- **Waitlist duplicate-submit feedback** (Asana `1216861466911577`). A resubmit is correctly
  deduped at the database (unique index on `email`; verified 2026-07-24: 49 rows, zero
  duplicates), but the route returns the same `{ok:true}` as a new signup, so the form replays
  the success message and the confetti. UI-feedback fix, not deploy work.
- Welcome/confirmation email to waitlist signups, and any Beehiiv sync — declined 2026-07-24.
- OpenPanel analytics (v1.5 Phase 5) and refresh→background-poll: both downstream of this
  deploy.

## Decisions (all resolved 2026-07-24)

1. **Cloudflare proxy posture for the apex — PROXIED (orange).** `src/lib/waitlistLimit.ts`'s
   `trustedClientIp()` prefers `CF-Connecting-IP`, a header that exists only when proxied, and
   the zone's other record (`images.riverbedfeed.com`, the R2 domain) is already proxied. This
   **reverses** the wellness-era "Dokploy posture is DNS-only/grey" note, which predates both
   the Full-not-strict finding and this app's CF-aware limiter — record the reversal in the
   runbook so the older note is not followed by mistake. Consumed at Step 8.
2. **Poll cadence — every 15 minutes.** Consumed at Step 11; bounds Step 6's `STALE_AFTER_MS`,
   which stays at 5 minutes. Per-feed intervals are unchanged (hourly default), so this changes
   jitter, not fetch volume.
3. **Health-route path — a Payload `config.endpoints` entry** at `/api/health`: explicit
   registration, immune to the `/api/*` catch-all's precedence. Consumed at Step 3, recorded in
   the runbook.
4. **Deploy trigger — GitHub Releases, rollback by pinning a version tag in Dokploy.** See
   Step 5 and runbook item 6.

## Execution log

- **2026-07-24 — Step 1 (fix the production build): DONE** (`2766720`). `@aws-sdk/client-s3`,
  `@aws-sdk/lib-storage` and `@aws-sdk/s3-request-presigner` declared as direct dependencies at
  the lockfile's pinned `3.1094.0`. `pnpm build` green locally and on PR #1's CI. Logged as
  `docs/payload-v4-feedback.md` item 15.
- **2026-07-24 — Step 2 (merge the rollup PR): DONE.** PR #1 merged with `--merge` (213 commits
  keep their history). Nothing deployed on merge, as designed.
- **2026-07-24 — Step 3 (production container image): DONE**, on branch
  `feat/riverbed-deploy-container` off `main` (`186ffcc`).

  **Shipped:** `Dockerfile` (4 stages on `node:22-bookworm-slim`: base → deps → build →
  prod-deps → runner), `.dockerignore`, `src/endpoints/health.ts` + `src/endpoints/health.test.ts`
  registered via `endpoints: [health]` in `src/payload.config.ts`, and a rewritten `.env.example`
  carrying the full production env contract.

  **Gate evidence** (`docker build --platform linux/amd64 -t riverbed:local .`, then `docker run`
  with a prod-shaped env against the dev Mongo on `host.docker.internal:27019`, no `S3_*` set):

  | Check | Result |
  |---|---|
  | `/` | **200**, 0.133s, 30,535 bytes (the `home` marketing page renders) |
  | `/admin` | **307 → `/admin/login` 200**, 117,139 bytes, `<title>Login - Payload</title>`, 76 stylesheets |
  | `/api/health` | **200** `{"ok":true}`, `cache-control: no-store`, 0.007s |
  | `/login` | **200** |
  | `sharp` / `libvips` / `ERR_MODULE_NOT_FOUND` / `dlopen` in the container log | **0 matches** |
  | sharp executed in-container | **works** — `sharp({create:…}).png().toBuffer()` returned 93 bytes, libvips loaded |
  | Docker `HEALTHCHECK` | `healthy` |
  | Image size | **459MB** (1.4GB on disk inside `/app`) |
  | Runtime user | `uid=1000(node)`, non-root |
  | Node | v22.23.1 |

  `pnpm typecheck` exit 0; `pnpm test` **60 passed** (51 before this step, +9 from
  `health.test.ts`).

  **Re-run after the review-driven Dockerfile restructure (2026-07-24).** Code review moved
  pnpm into its own stage so the runner stops inheriting a package manager it never uses, which
  changed the stage graph — so the gate above was re-executed rather than assumed to still hold:
  build exit 0, image **448MB** (down from 459), `pnpm absent (correct)` in the runner, Node
  v22.23.1 running as `node`. `/` 200, `/admin` 307, `/api/health` 200 in 7ms, `/login` 200,
  Docker healthcheck `healthy`, **0** sharp/libvips/module errors, **0** importmap warnings, and
  sharp executed in-container (93-byte PNG, libvips loaded). An image change with stale gate
  evidence is exactly the shape that hides a regression on this branch.

  **Answered the risk this step carried:** `pnpm build` does NOT need a database at build time.
  The in-image build succeeded with no `MONGODB_URL` and no network to Mongo, so the tailnet
  runner / buildkit-secret fallback is not needed. No build arg is used at all, so no secret can
  be baked into a layer.

  **Defect found at the gate and fixed here — the health probe hung for 30s on a down database.**
  Measured with the Mongo container stopped, the unbounded ping took **30.02s** to fail
  (mongoose's default `serverSelectionTimeoutMS`), which is worse than useless in a health route:
  every probe interval would open another request that outlives its own timeout, so an outage
  turns into a pile of stuck connections while the orchestrator learns nothing it could not have
  learned in three seconds. Fixed with a `PING_TIMEOUT_MS = 3000` bound (comfortably under the
  image's `HEALTHCHECK --timeout=5s`). Re-measured in the built image: **3.03s → 503
  `{"ok":false}`**, and 200 again within 1s of Mongo restarting, with the Docker healthcheck
  returning to `healthy`. Covered by six unit tests, including one asserting the bound stays under
  the HEALTHCHECK timeout.

  **Second defect found at the gate, pre-existing on `main` — stale import map.** Every admin
  render logged `getFromImportMap: PayloadComponent not found in importMap` for
  `@payloadcms/storage-s3/client#S3ClientUploadHandler` (10 occurrences in the gate run).
  `src/importMap.js` was last generated at `4cdabfd`, long before the R2 commit added the storage
  adapter. Fixed by `pnpm generate:importmap`; the diff is exactly the two missing lines and
  nothing else, and the rebuilt image logs **0** occurrences. This mattered beyond noise because
  production runs with `S3_BUCKET` set, where the adapter is `enabled` rather than inert.

  **Observation, not a defect (relevant to Step 7):** the container logs Payload's
  `No email adapter provided. Email will be written to console.` Payload's own transactional mail
  (admin forgot-password) has no adapter; the app's user-facing mail goes through
  `src/lib/mailer.ts` (nodemailer/SMTP) via Better Auth, which is what Step 7 provisions. Worth a
  deliberate decision at Step 7 rather than a surprise later.

  **Health-route decision, for the runbook (Step 12):** the route is a Payload `config.endpoints`
  entry served at **`GET /api/health`**, per the plan's Open decision 3. Confirmed against
  `handleEndpoints` — a root-config endpoint with `path: '/health'` matches after the
  `/api` prefix is stripped, so it is immune to the `/api/*` catch-all's file-router precedence.

- **2026-07-24 — Step 6 (make polling survive a redeploy): DONE**, same branch.

  Steps 4, 5, 7-9 and 11 are Nick's, so this step was taken out of order. It depends on nothing
  from them; the reverse is not true, since Step 4d's single-replica recreate posture exists to
  make this step's reasoning hold.

  **Both premises re-verified in the installed build before writing anything**, rather than taken
  from the plan on trust:
  - `runJobs` selects on `completedAt: {exists:false}` + `hasError: {not_equals:true}` +
    `processing: {equals:false}` (`payload/dist/queues/operations/runJobs/index.js:36`).
  - `updatedAt` really is frozen for the run. `getRunTaskFunction.js:121` passes
    `updatedAt: null`, and `updateJob`'s guard is `typeof data.updatedAt === 'undefined'`, so the
    sentinel skips the row touch (its own comment: "Set to null to skip main row update on
    postgres"). Age therefore measures time-since-START, exactly as the plan argued.

  **Shipped:** `src/lib/pollJobRecovery.ts` (`HEARTBEAT_INTERVAL_MS`, `STALE_AFTER_MS`,
  `createJobHeartbeat`, `reclaimStalePollJobs`, `ensurePollJobQueued`) with the heartbeat threaded
  through **every** sequential phase — the per-feed loop in `runPollCycle`, plus
  `revalidateDueDomains` and `resolveMissingFavicons` in `faviconResolver.ts`. Wired into
  `payload.config.ts` at three points: the `onInit` boot hook, the top of the `/run` wrapper (whose
  inline decision logic moved into `ensurePollJobQueued` so it could be tested at all), and the
  `pollFeeds` task handler, which now takes `job` so the heartbeat knows which row to touch.

  **Gate — all five cases in `pnpm test`, 70 passed** (60 before, +10):

  | Case | Result |
  |---|---|
  | 1. stale doc recovers, and is NOT duplicated | pass |
  | 2. fresh doc left alone (protects a live poll from a booting container) | pass |
  | 3. heartbeating job survives 20 minutes, 4× `STALE_AFTER_MS` | pass |
  | 4. real `runPollCycle`, favicon phase instrumented to run 20 min | pass |
  | 5. one `/run` executes exactly one job; the standoff is asserted as a separate test | pass |

  Plus three supporting tests: the constants hold their derivation (5 missed beats, under the
  15-minute cadence), beats are rate-limited to one row touch per interval, and protection ends
  when the beats stop.

  The fake payload implements a real `where` evaluator, and **the same evaluator serves both the
  reclaim query and the transcribed runner-selection predicate** — if the two disagreed, the
  deadlock could hide in the gap between them.

  **Verified against the real dev Mongo, because a fake cannot answer this** (throwaway script,
  run via `pnpm payload run`, deleted after; the whole mechanism is worthless if the first check
  fails):

  ```
  ok  : a stuck doc can be aged past the threshold — 2026-07-24T20:15:49.743Z
  ok  : a Local API update MOVES updatedAt (the heartbeat is real, not a no-op)
        — 2026-07-24T20:15:49.743Z -> 2026-07-24T20:21:49.767Z
  ok  : the heartbeat leaves processing true
  ok  : a freshly beaten job is not reclaimed — reclaimed 0
  ok  : ...and it is still processing
  ok  : the reclaim query matches a stale doc in real Mongo — reclaimed 1
  ok  : the reclaimed job is selectable again (processing false)
  ok  : a completed job is left alone even when old
  ```

  **And the `onInit` path proven through a real server boot.** Inserted a job in the exact stuck
  shape directly into Mongo (`processing: true`, `completedAt: null`, `updatedAt` 6 minutes old),
  restarted the dev server, and it logged `boot: reclaimed 1 stale poll job(s)`; the doc went to
  `processing: false` and became selectable again. Probe job deleted afterwards.

  **NOT verified, deliberately: a live `/run` hit.** The dev database currently has **1,184 due
  feeds** across 1,208 subscriptions, so triggering `/run` would fetch all of them sequentially
  over the network. That is Step 11's territory. Note this is not an artefact of test data — it
  is precisely the "everything comes due at once after an OPML import" condition the plan uses to
  justify why a fixed staleness threshold could never work, now observed in a real database.

  **Logged as Payload v4 feedback item 16** per the plan: the queue ships no stale-job recovery,
  `processing` has no owner or lease, and `updatedAt` cannot serve as a liveness signal as-is —
  so any container platform inherits this deadlock, and an integrator who works around it with a
  naive age threshold gets concurrent duplicate execution instead.

  **Carried forward for Step 4d:** the single-replica **recreate** (not rolling) Dokploy posture
  is a correctness requirement, not a preference. The age-based reclaim makes a rolling deploy
  survivable rather than catastrophic, but two replicas polling concurrently still violates AC 14,
  since nothing coordinates ownership of a cycle across processes.

- **2026-07-24 — Step 5 (release-triggered build and push): CODE WRITTEN, gate deferred.**
  `.github/workflows/release.yml`, on branch `feat/riverbed-deploy-container`.

  Carries every decision from review passes 5 and 6: fail-closed check verification with
  `workflow_dispatch` as the logged override; one cross-release concurrency group
  (`release-deploy`, `cancel-in-progress: false`) so two releases cannot race `latest`; a
  `prerelease == false` guard; three tags; `timeout-minutes: 30`; `provenance: false` +
  `sbom: false`; the webhook fired last, after the manifest is pushed and inspected.
  **No cleanup step** — dropped on Nick's call once it emerged that under this tagging scheme
  (three immutable tags per digest) nothing ever becomes untagged, so untagged-only pruning
  would reclaim nothing while requiring a delete-capable credential in CI. Quota is watched by
  hand instead (runbook item 11). `cache-from/to: type=gha` added: layer cache does not bill
  Actions minutes, it saves them.

  **Verified locally, as far as is possible without a release:**
  - `actionlint` clean.
  - Thirteen structural assertions on the file (triggers, concurrency, guard, tags, timeouts,
    attestation flags, cache, webhook ordering, and the *absence* of any cleanup step).
  - **The check-run gate exercised against the live API**, which is the part most likely to be
    subtly wrong. `186ffcc` and `200b146` both return `success`; the repo's initial commit
    returns **empty**, hitting the fail-closed branch. So both directions are proven, not just
    the happy path.
  - Tag→commit resolution via the `/commits/{ref}` endpoint confirmed (it dereferences
    annotated tags, which `git/ref` does not).

  **What remains is the gate proper, and it cannot run yet:** publishing `v1.0.0` fires the
  webhook at a Dokploy application whose env is not filled until Step 8, so the deploy would
  land on a container that cannot boot. Step 5's gate and Step 8 therefore complete together —
  publish the release only once Step 8's env is in place. The negative half of the gate (a
  release from a commit whose checks did not pass is refused) can be rehearsed independently.

- **2026-07-24 — review-code (Opus, pinned), three passes on PR #2. Final verdict APPROVE, 0 blocking.**
  Scoped to source and workflow files at Nick's direction; `docs/**` excluded.

  **Pass 1 — 2 blocking / 10 advisory.** (1) `reclaimStalePollJobs` filtered on `processing`,
  `completedAt` and `updatedAt` but **not `taskSlug`**, so it was not limited to the only task
  that heartbeats. `importOpml` has none, and Payload freezes `updatedAt` for the whole run, so a
  real 150-feed import looked dead the entire time it was alive: the reclaim freed it, the runner
  re-selected it, and two `runOpmlImport` calls executed against one `importId`. The reviewer
  reproduced this against the live stack. Every existing test seeded only `pollFeeds` docs, so
  nothing pinned the scope. (2) `release.yml` declared a `permissions` block without
  `checks: read`; declaring any block zeroes unlisted scopes, so the CI gate would have 403'd on
  the first release and failed closed — indistinguishable from the gate working, with no path to
  deploy at all.

  **Pass 2 — 1 blocking / 4 advisory, and the blocking one was introduced by pass 1's own fix.**
  The `--paginate` added to "harden" the check query broke it: `gh` applies `--jq` per page and
  prints one result per page, so a SHA whose check runs span two pages yields `success\nsuccess`,
  failing the equality test and refusing a commit that passed. Separately, the documented
  `workflow_dispatch` override did not exist — the gate step had no `if:`, so the escape hatch the
  error message instructed operators to use re-ran the identical check and failed identically.

  **Pass 3 — APPROVE, 0 blocking / 4 advisory.** Verified adversarially that pass 2's fixes hold,
  including two that could have failed silently: `!inputs.skip_ci_gate` does still run the gate on
  a real release (and is safe specifically because the workflow uses the `inputs` context, not
  `github.event.inputs`, whose `"false"` string is truthy and would have disabled the gate on
  every unchecked dispatch), and `check_name` is a genuinely supported query parameter rather than
  one the API silently ignores. All four advisories were then taken: the `type=gha` build cache is
  unreadable on tag refs and was removed rather than left paying storage for nothing (the
  `type=registry` alternative was rejected because a moving `:buildcache` tag orphans its
  predecessor, reintroducing the untagged accumulation this project chose not to automate cleanup
  for); operator-supplied values now reach shell through `env:` rather than raw interpolation; the
  wedged-job warning gained the assertion its test was missing; and the container gate evidence was
  re-run against the restructured image.

  One reviewer finding was **rejected**: an advisory that `.env.example` should present Resend
  rather than Cloudflare as the production mail provider, citing a recorded decision. That decision
  was reversed earlier the same day — Resend's free plan allows one domain per team and
  `nlvogel.com` holds it — so Cloudflare as primary with Resend as documented fallback is correct.

- **2026-07-25 — Step 5 gate PASSED and Step 8 partially executed: RIVERBED IS LIVE AT
  `https://riverbedfeed.com`.**

  PR #2 merged to `main` as `c9636c7`. **Main's CI was allowed to finish green before tagging** —
  the release gate reads that run, so publishing immediately after a merge would have found a
  `null` conclusion and failed closed. Release **`v1.0.0`** published, which fired the deploy.

  **Step 5's gate, on its first real exercise** (run `30138169608`, 216s total):

  | Check | Result |
  |---|---|
  | Tag resolution | `v1.0.0 → c9636c72` |
  | CI gate | `checks: success` — the never-before-run step, and it passed rather than fail-closing |
  | Skip-gate step | correctly `skipped` (not a dispatch) |
  | Manifest | `application/vnd.oci.image.manifest.v1+json` — **a single manifest, not a list** |
  | Dokploy webhook | `webhook HTTP 200` |

  That MediaType settles the attestation question **against the real CI path**. A local
  `docker build` emits a manifest LIST plus a separate attestation manifest — the thing the
  untagged-versions argument was about — whereas with `provenance: false` the CI push produces one
  OCI manifest. Previously extrapolated from a laptop; now observed where it matters.

  **Live verification on the production domain:** `/` 200 (30,541 bytes, title "Riverbed, an RSS
  reader that saves what you keep"), `/privacy`, `/faq`, `/blog`, `/features` all 200,
  `/api/health` 200 `{"ok":true}` in 75ms, `/admin` 307. Cloudflare-proxied. The only `placeholder`
  strings on the homepage are a form attribute and a Tailwind class, not leaked fixture copy.

  **Step 7 partially proven: mail arrives.** A real OTP was received from Cloudflare Email Sending.
  **Still to verify: `DKIM=pass`, the `d=` value, and `dmarc=pass` in the received headers.** With
  `p=reject` live, misalignment rejects mail outright rather than degrading it, and an OTP arriving
  does not prove alignment.

  ### Two gaps in this plan that execution exposed

  **1. Step 8 needs a content-seeding sub-step BEFORE 8.2 (DNS).** The homepage is a database-driven
  `marketing-pages` document, so a fresh production database serves 404 at `/`, and pointing DNS
  first publishes that 404 on the real domain. Seeding is `scripts/seed-marketing-copy.mjs` then
  `scripts/seed-blog-posts.mjs`, run from the Mac over HTTPS against the deployed app (`BASE_URL`,
  `ADMIN_EMAIL`, `ADMIN_PASSWORD`); both are idempotent upserts by slug.

  **Those scripts require a PASSWORD-capable Payload user**, because they authenticate via
  `POST /api/users/login` for a JWT. A magic-link registration creates a users doc through Better
  Auth and does not produce one. The source is Payload's **`/admin/create-first-user`**, which is
  offered exactly once, while the users collection is empty — so it has to happen before seeding.
  Step 8's ordering never accounted for either dependency.

  **2. `APP_URL` must be the production origin, and passkey is the only thing that catches it.**
  Passkey enrollment failed with `Invalid origin: https://riverbedfeed.com`. `src/lib/auth.ts:119`
  calls `passkey()` with **no options**, so it derives its relying-party ID and origin from
  `baseURL: process.env.APP_URL || 'http://localhost:3000'`. An unset `APP_URL` makes the relying
  party `localhost` and refuses the real origin — the error names the origin being *rejected*.
  **Mail working does not prove `APP_URL`:** an OTP is a code and needs no URL, so it succeeds
  regardless; a magic *link* would have pointed at `localhost:3000`. Step 8.5's passkey check is in
  practice the only gate that exercises this variable, which argues for verifying `APP_URL`
  explicitly at 8.1 rather than discovering it at 8.5.

  ### What bit us here

  **Traefik's 404 is not the app's 404.** After the `sslip.io` domain was removed from the Dokploy
  application, that host returned `404 page not found` — 19 bytes, `x-content-type-options:
  nosniff`, no Cloudflare headers. That is the reverse proxy declining to route, and it was misread
  as the app returning notFound for a missing `home` page, producing a confident and wrong
  conclusion that content had not been seeded. The tells are the body size and the absent rendered
  page: the app's own 404 is a full HTML document. **Establish which layer answered before
  diagnosing the app.**

  **`APP_URL` was `http://riverbedfeed.com` — missing the `s`.** One character, and it broke two
  things while honestly explaining only one. Passkey enrollment failed with `Invalid origin:
  https://riverbedfeed.com`, which names the rejected origin and is therefore solvable in minutes.
  The magic-link endpoint returned **403** from the same origin mismatch, and
  `src/app/_frontend/login.tsx:33` maps ANY 403 to *"Registration is closed right now. If you
  already have an account, use the email you registered with."* — sending the investigation toward
  the registration flag and the user store, neither of which was involved. Correcting `APP_URL`
  fixed the passkey path immediately.

  **Step 7 CLOSED 2026-07-25.** Authentication-Results from a real OTP delivered to
  the operator's own address:

  ```
  dkim=pass header.i=@mail.riverbedfeed.com header.s=cf-bounce
  dkim=pass header.i=@cloudflare-email.net  header.s=cf2024-1
  spf=pass  smtp.mailfrom=bounces@cf-bounce.mail.riverbedfeed.com (104.30.8.46)
  dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=mail.riverbedfeed.com
  ```

  The **aligned** signature is `d=mail.riverbedfeed.com`, matching the From domain, which is what
  carries DMARC under `p=REJECT`; the second signature is Cloudflare's own. SPF passes on the
  Return-Path at the `cf-bounce` subdomain. **Cloudflare Email Sending is therefore proven end to
  end on a public-beta provider, before anything depended on it** — which was the entire argument
  for making this a gate rather than an assumption. The Resend fallback in runbook item 7 stays
  documented but is not needed.

  **Step 8 COMPLETE** — PWA installed from the production origin, and passkey works once `APP_URL`
  carried the right scheme. **Step 9 COMPLETE** — favicons persisted across a redeploy, which is
  the real proof that uploads land in R2 rather than on the container's ephemeral disk (a
  container-disk write would have vanished with the deploy that replaced it).

  **Steps 10-12 deferred to the companion-app track** (Nick's call, 2026-07-25). AC 22 genuinely
  depends on it — the capture format is changing (Asana `1216884314903927`) and an exemplar written
  now would certify a format about to be replaced. Scheduled polling and the runbook ride along.

  Three things carried forward:
  - **Verify `APP_URL` character by character at 8.1, scheme included.** Now written into that
    sub-step. Nothing else exercises it: OTP is a code and needs no URL, so mail succeeds with a
    wrong `APP_URL`, and only passkey (8.5) or a magic *link* would have caught it.
  - **A wrong explanation costs more than no explanation.** The 403 catch-all is logged as Asana
    `1216878987922193`, together with a UI polish item (the success banner should fade faster,
    Nick's call at launch).
  - **Better Auth routes live at `/auth/*`, not `/api/auth/*`.** Probing the latter returns
    Payload's `Route not found` 404 from its `/api/*` catch-all, which reads as a missing auth
    plugin and is not one.

- **2026-07-26 — Step 10 (close AC 22, the capture-template exemplar): DONE.** The last open
  acceptance criterion in the v1 spec. Its two blockers are both spent: the capture format
  shipped as v1.1.0, and the obsidian-riverbed plugin delivered a real capture into Knowsmore on
  2026-07-26, so the exemplar certifies the format Nick actually lives with rather than one
  already being replaced.

  **The exemplar is now COMMITTED** at `src/lib/__fixtures__/2026-07-26_22-07-38-capture.md`
  (since replaced by a synthetic capture in the same shape, see riverbed#220) (4,194 bytes, `extraction: ok`, a full converted article), and `VAULT_EXEMPLAR_PATH` demotes
  from "the only way this runs" to an override for certifying a fresher capture. **A path that is
  set but missing now FAILS instead of falling back.** This is a deliberate deviation from the
  plan's env-var-only design, for the reason this repo keeps relearning: an unset env var read as
  a pass, so AC 22 could be green for two months without the assertion ever executing once.

  **The diff is BYTE-exact, not whitespace-normalized** (the plan permitted normalizing as a
  Risks fallback; it was not needed). It lives in `src/lib/captureTemplateExemplar.test.ts`
  rather than in the gate script, because it needs `DEFAULT_BODY_TEMPLATE` and `renderBody` from
  TypeScript and the alternative was a hand-copied second template — the exact drift AC 8 exists
  to police. `gate-templates.mjs` runs it, and now runs the two suites by exact path: the bare
  `captureTemplate` filter also matched the new file, so a failure was reported twice with the
  first report naming the wrong file.

  **What the round trip does and does not prove.** Vars are parsed back out of the exemplar and
  rendered through the real default template, so no value can pass by echoing a synthetic fixture,
  and the header block's STRUCTURE — which keys, in which order, with which labels — must match the
  real file. It is mostly blind to VALUES: header values and the body are parsed out and rendered
  straight back in, so `published: banana`, a blank `source` and a `url` for a different article all
  round trip green. **Two exceptions, both mutation-proven:** `extraction` is enum-guarded inside the
  diff test, and a value carrying a lone `\r` does not round trip, because `collapseLineBreaks`
  rewrites `title`/`source`/`url` at the render seam. The substance test pins the rest, and only for
  existence and shape. Three review rounds each caught this entry getting that boundary wrong, in
  both directions; all three are recorded below.

  **The diff runs through the SHIPPED seam:** `renderCaptureBody(...)` at
  `src/app/app-outbox.ts:203`, wrapped in `truncateRendered(markdown, cap, url)` at `:229` — the
  composition `GET /app-outbox` actually emits, not `renderBody` alone. Diffing against a different
  function than the one that produces bytes for a bridge client is a diff against the wrong thing.
  `truncateRendered` is a pass-through at 4KB against a 1,000,000 cap; it is in the test because it
  is in the real path, and truncation has its own suite.

  **Gate evidence:** `node scripts/gate-templates.mjs` → `0 failure(s), 0 skipped` (it has never
  before printed 0 skipped). `pnpm exec tsc --noEmit` exit 0. `pnpm vitest run` **301 tests across
  19 files**, up from 296/18. `pnpm lint` remains unrunnable repo-wide (Asana `1216902810914775`);
  not ticked.

  ### Review round 1 (2026-07-26) — 3 blocking / 6 advisory, and the mutation log was wrong

  **All three blocking findings were in the guards bolted around the diff, not in the diff.** The
  byte-exact comparison and the exemplar's provenance both held (the reviewer confirmed the
  committed copy is sha256-identical to the vault file). This is the failure class this repo keeps
  paying for, and this time it landed inside the entry that was claiming to have learned it.

  - **B1 — the filename test could not fail for the likeliest defect.** The regex was derived from
    `DEFAULT_FILENAME_PATTERN` by replacing `MM|DD|HH|mm|ss` with a single `\d{2}`, so token
    IDENTITY was invisible. Changing the pattern's minute slot from `mm` to `MM` yields a
    byte-identical regex: every capture would render the month in place of the minute, two captures
    in the same second-of-month would collide, and all 300 tests stayed green. **The committed
    exemplar could not have caught this even in principle — its own minute and month are both
    `07`.** Fixed with a golden that renders the pattern through `renderFilename` at a date whose
    every field is distinct (2033-01-02 03:04:05 → `2033-01-02_03-04-05-capture.md`). The derived
    regex stays, tying the real exemplar's name to the pattern; the golden pins identity.
  - **B2 — the substance guard was a one-word escape hatch.** `if (values.extraction === 'ok')`
    read its own condition out of the file under test, so flipping the fixture to `extraction: none`
    and deleting the article body left the gate green — exactly the rot the guard's own comment
    claimed to prevent. Now asserted unconditionally: a capture whose extraction did not succeed
    cannot demonstrate the body half of the format, so it is not a valid AC 22 subject.
  - **B3 — three claims in this Execution log were false.** The first version said the blank line
    and the single trailing newline "must match the real file," and listed
    `DEFAULT_FILENAME_PATTERN` as caught. Re-run honestly: appending ten trailing newlines PASSED,
    inserting a second blank line after the header PASSED, and the pattern was caught only for shape
    changes. Both newline cases are parse BOUNDARIES — an extra blank line becomes `content`'s first
    character and trailing newlines its last — so they round trip by construction. Rather than only
    correcting the prose, they are now asserted directly (`content` may neither start nor end with a
    newline), because a doubled blank line in a capture is a real format deviation.

  **Mutation-tested again after the fixes, 8 runs, all CAUGHT:** minute slot `mm`→`MM`, second slot
  `ss`→`DD`, fixture set to `extraction: none` with an empty body, a blanked `why`, ten appended
  trailing newlines, a doubled blank line after the header, `source:`→`feed:` in the template, and
  `VAULT_EXEMPLAR_PATH` pointed at a missing file. **Still MISSED at the time:** deleting one line
  from the middle of the article body — and, as round 2 then established, every header VALUE as
  well. (Superseded: rounds 2 and 3 closed `source`, `published`, `why` and `extraction`. Read the
  round-3 section for the current boundary rather than this list.)

  **Advisories applied:** the diff runs through the shipped seam rather than `renderBody`; `why` is
  asserted non-empty (AC 21 and AC 22 both name the why-line as required output);
  `EXTRACTION_STATES` uses `satisfies readonly ExtractionState[]`; `.env.example` documents that
  `VAULT_EXEMPLAR_PATH` is an override whose set-but-missing case fails; and the second `execSync`
  filter is path-exact like the first.

  ### Review round 2 (2026-07-26) — 1 blocking / 3 advisory

  B1, B2 and B3 were each confirmed genuinely fixed, every fix re-proven by re-running the original
  mutation. The reviewer additionally mutated `renderFilename`'s `tokenValues` (not just the
  pattern constant) and confirmed the golden catches that too, and verified the golden and the
  derived regex are genuinely complementary: the golden date shares no field value with the
  exemplar, so substituting a literal `01` for `MM` passes the golden and fails the regex check.

  - **BLOCKING — the corrected claim was still wrong, in the same direction.** Round 1's fix said
    the article body is "the only thing the check cannot see." It is not: **every header VALUE round
    trips unchecked too.** Six fixture mutations passed the full suite — `published: banana`,
    `published: 1999-99-99`, a blanked `source`, a one-character `title`, `why: test JUNK`, and a
    `url` pointing at an unrelated article. Worse, `source` and `published` — the two fields the
    vault convention exists to carry beyond the article itself — had no substance assertion at all.
    Fixed both ways: `source` must be non-empty and `published` must be a real date or deliberately
    empty (a dateless item renders empty, so empty is legal), and the prose in this file and in
    `docs/HANDOFF.md` now says the diff sees structure and never values, with the substance test
    checking existence and shape only.

    **The first version of that `published` assertion was itself too weak, caught by mutating it.**
    The reviewer's suggested `/^\d{4}-\d{2}-\d{2}$/` accepts `1999-99-99`, which passed while the
    doc said "a `YYYY-MM-DD`" — a reader takes that as a real date. It now round-trips the value
    through `Date` and compares (`toISOString().slice(0, 10)`, the same rendering the outbox uses),
    so `1999-99-99`, `2026-02-30` and `banana` all fail. Four mutations run; the empty value still
    passes, by design. **A well-shaped but wrong value — a real date
    that is not this article's — is still caught by nothing. That is accepted:** the exemplar's job
    is to pin the format, not to re-verify the capture.

    This is the third consecutive round in which the false statement was about the CHECK'S OWN
    COVERAGE rather than about product code. The lesson is narrower than "verify claims": a claim
    about what a check catches is only worth writing after enumerating what it does NOT.
  - **ADVISORY applied — a dead assertion.** `expect(DEFAULT_BODY_TEMPLATE).toContain('{{content}}')`
    could never be the first failure: removing `{{content}}` fails the byte diff two lines earlier.
    Deleted, along with the now-unused import.
  - **ADVISORY applied — a stale line citation.** The comment cited `app-outbox.ts:223-230` for the
    whole composition; `renderCaptureBody` is at `:203` and only `truncateRendered` is at `:229`.
  - **ADVISORY, prose only — `satisfies` is half a guard.** It catches an invalid member (adding
    `'bogus'` is a tsc error) but NOT an addition to the union: adding `'partial'` to
    `ExtractionState` produces no error, because `satisfies` does not require exhaustiveness. Low
    impact, since the substance test pins `'ok'` outright; the round-1 note claiming it "catches
    drift" is corrected here rather than by changing the code.

  ### Review round 3 (2026-07-26) — 2 blocking / 4 advisory, BOTH blocking on prose, and STOPPING HERE

  **The code was confirmed sound.** Round 2's fixes are genuinely load-bearing (verified by
  neutering each and watching the mutant survive), the `published` round trip is strictly stronger
  than the regex round 2 suggested, deleting the dead assertion lost no coverage (removing
  `{{content}}` still fails 7 tests across 3 files), and AC 22 is met. The reviewer additionally
  proved something worth keeping: **neither date assertion is timezone-dependent.** It enumerated
  all 418 zones from `Intl.supportedValuesOf('timeZone')` against the filename golden — zero render
  differently — and self-tested that harness against the `America/New_York` 2033-03-13 DST gap so
  the enumeration was not itself a check that could not fail.

  **Both blocking findings were sentences in this file and in `docs/HANDOFF.md`, and both were
  right.** Verified independently before rewriting:
  - "Every header value round trips green no matter what it contains" was false TWO ways.
    `extraction: banana` fails the diff test itself (the enum guard at the `as ExtractionState`
    cast), and a lone `\r` in `title` does not round trip at all, because `collapseLineBreaks`
    rewrites `title`/`source`/`url` at the render seam. Round 1 overstated coverage; round 2's
    correction understated it.
  - "Every one of those assertions exists because a review round proved the check without it was
    green" was false for four of eight. `git show 5761eb8` puts `title` non-empty, `url` http(s),
    and the two body-size assertions in the ORIGINAL commit, before any review existed. The claim
    got BROADER in round 2 while staying false. Both files now separate the mutant-proven four from
    the four that merely predate review.

  **Stopping the review loop here, deliberately, and recording that the approval is NOT clean.**
  Three rounds, and the last one found zero defects in product or test code — only in prose
  describing that code. That is the documented signal for diminishing returns: when a round's
  findings are about the previous round's write-up rather than about behavior, another round buys
  wording, not correctness. Round 3's two blocking findings and three of its four advisories are
  applied (the boundary sentence, the pedigree sentence, the `RangeError`-vs-assertion diagnostic on
  the invalid-date path, and a redundant `toContain` in the substance test that could never be the
  only failure); the fourth was already correct in this file and was fixed in `HANDOFF.md`.

  **What a fourth reviewer should know:** the assertion set has been stable since round 2. If you
  want more confidence, spend it on a mutation run against the assertions that predate review, not
  on re-reading these paragraphs.

  **Advisory NOT applied, and it needs Nick:** the exemplar's why-line is the literal word `test`,
  a dogfood artifact rather than a real vault why-line. Structurally irrelevant — every assertion
  above holds — but it weakens "the format Nick actually lives with." Replacing it means supplying a
  fresh capture carrying a genuine why-line and re-running the gate; the fixture file is the only
  thing that would change.

  **Also confirmed by the review:** `gate-templates.mjs` is not wired into `ci.yml`, but the new
  assertions still run on every PR because `pnpm test` (`vitest run`) includes the file. That is a
  real difference from the rest of the `gate-*.mjs` suite, which runs nowhere but a dev machine.

  **Still open on this phase:** Steps 11 (scheduled polling, needs two calendar days of
  `lastPolledAt`) and 12. Step 10 was the only one of the three deferred steps that AC 22 blocked.

## Review log

- 2026-07-18 — amendment (pre-implementation, per Nick): email provider Cloudflare Email Service → Resend (free tier, SMTP relay `smtp.resend.com:465`). No code change (mailer is provider-agnostic SMTP); removes the Workers Paid dependency. Mirrors the v1 spec amendment of the same date.
- 2026-07-24 — rewritten against the current tree ahead of the just-in-time review. Four staleness corrections (GHCR owner, the Nitro production command, the R2 env contract + folded-in cutover, the Resend env contract); ownership split made explicit per step; waitlist dedupe UX scoped out.
- 2026-07-24 — review-plan (Sonnet): **HANDBACK, 4 blocking / 6 advisory.** Blocking: (1) spec AC 22 left silently unowned by the final phase — now claimed and closed by Step 10, with its input as 4f; (2) the cron trigger was written as POST, but Payload's `/run` endpoint is GET-only — corrected in Step 11; (3) merging PR #1 was a Risks-table footnote though it is a hard prerequisite, and Step 1d's registry-pull verify could not pass before any tag existed — merge is now its own Step 2 and the pull check moved to Step 5's gate; (4) a redeploy mid-poll leaves a job `processing: true`, which the wrapper counts as pending and Payload's runner refuses to select, stopping polling permanently and silently — now fixed by Step 6 with a test. All six advisories folded in (S3_REGION optional, dependency count, per-substep verifies in Step 8, the health route vs. the `/api/*` catch-all, a named package-cleanup mechanism, and the local-disk upload window removed by setting `S3_*` from the first deploy). Separately, the author found PR #1's CI red on an `@aws-sdk/client-s3` resolve failure introduced by the R2 commit and never build-tested; that is now Step 1 and gates the whole phase.
- 2026-07-24 — review-plan pass 2 (Sonnet): **HANDBACK, 2 blocking / 3 advisory**, both blocking on Step 6, and both correct. (1) The boot-time sweep was unsafe under a **rolling** redeploy — the new container would reset a job the old container was still legitimately running, so both runners would execute the same poll cycle (duplicate writes, violating AC 14). Step 6 is rewritten around a single age-based `reclaimStalePollJobs()` (age is the only signal separating "dead" from "running"), called at boot AND on every `/run`, with `STALE_AFTER_MS` = 15 min bounded by the poll duration below and the cron cadence above; Step 4d now pins Dokploy to single-replica recreate deploys as a correctness setting. (2) The gate exercised only the sweep half and misdescribed the recovery as enqueueing a new job — it now has three cases (stale recovers via re-selection, fresh is left alone, and the deadlock itself asserted unable to return). Advisories folded: the staleness threshold is now a stated number with its two constraints, the health-route path joins Open decisions, and the Nitro risk row names a corrective action rather than only a symptom. Also corrected from the reviewer's nit: the AC 22 exemplar is supplied via the `VAULT_EXEMPLAR_PATH` env var (no fixed path), and `gate-templates.mjs`'s diff logic is still a TODO, so Step 10 writes it rather than merely running it.
- 2026-07-24 — review-plan pass 3 (Sonnet): **HANDBACK, 1 blocking / 2 advisory.** The rolling-redeploy race and the gate wording were both confirmed genuinely fixed. The surviving defect: `STALE_AFTER_MS = 15 min` was asserted to exceed the longest plausible poll cycle, and it does not. Payload freezes a job's `updatedAt` for the entire run (the task runner writes its log with `updatedAt: null`), so age measured time-since-START, not time-since-alive; meanwhile `runPollCycle` fetches due feeds sequentially with `limit: 0` (uncapped) at up to 10s per hop, and OPML-imported feeds all come due at once because `Feeds.nextDueAt` has no `defaultValue`. A 100+ feed Feedly import — this phase's own verification path — can legitimately run past 15 minutes, at which point a second `/run` (which the runbook invited an operator to fire when polling "looks stuck") would reclaim a LIVE job and run the cycle twice. Fixed by making the signal liveness rather than elapsed time: a 60-second rate-limited **heartbeat** touches the running job's `updatedAt` from inside the feed loop, `STALE_AFTER_MS` drops to **5 minutes** (five missed beats) and is now derived from the heartbeat interval instead of from an unbounded cycle duration, and a fourth gate case asserts a heartbeating job survives a span longer than the threshold. Both advisories folded: the boot call is named as Payload's `onInit` hook, and the pre-existing double-queue race under simultaneous `/run` hits is written into the runbook (item 4) rather than left to be rediscovered.
- 2026-07-24 — review-plan pass 4 (Sonnet): **HANDBACK, 1 blocking / 1 advisory.** Pass 3's elapsed-time flaw is confirmed genuinely fixed for the per-feed loop (`src/lib/pollFeeds.ts:136-157` is exactly where the heartbeat lands). The surviving defect is the same class of bug, relocated: `runPollCycle` calls `revalidateDueDomains` then `resolveMissingFavicons` (`pollFeeds.ts:163-169`) AFTER the per-feed loop closes — a separate, sequential, once-per-cycle phase Step 6's heartbeat wording ("as it advances through the feed loop") does not cover. Worst-case arithmetic from the real constants (`faviconResolver.ts`'s `REVALIDATE_K=5`, `BACKFILL_K=20`; `feedFetcher.ts`'s `FAVICON_TIMEOUT_MS=3s`, `MAX_REDIRECTS=5`, `PER_HOST_SPACING_MS=2s`, giving up to ~30s per network call and up to 3 sequential calls per backfilled feed in `resolveIcon`) bounds this trailing phase at up to ~30 minutes worst case, and even a realistic OPML-import population (many feeds hitting the 3s timeout, per the code's own comment about inline resolution failing "under the load of importing dozens of feeds at once") plausibly pushes it past the 5-minute `STALE_AFTER_MS` on the very first production cycle — the plan's own stated verification scenario. A `/run` hit landing in that unheartbeated window (the normal 30-min cron, or the runbook's own item 2, which claims hitting `/run` mid-cycle is "safe by design after Step 6") would reclaim the still-live job and let Payload's runner re-select and re-execute the same `pollFeeds` task concurrently with the original — reproducing the AC 14 violation pass 3 blocked on. Step 6's four gate cases test the reclaim/heartbeat mechanism against a fabricated job doc and would pass even with the heartbeat wired exactly as literally described, so the gap would not be caught before production. Fix: thread the heartbeat through `revalidateDueDomains`/`resolveMissingFavicons` (same 60s rate limit, per domain/feed processed) and add a fifth gate case running the real `runPollCycle` with a fake clock and an instrumented favicon phase forced past `STALE_AFTER_MS`, asserting no mid-cycle reclaim. Advisory (non-blocking, for a future touch): `docs/plans/riverbed-v1-phase-5-outbox.md`'s AC-ledger header still lists AC 22 under "Closes" while its own status/review log says "AC 22 remains open pending Nick" — reads as a double-claim across sibling files on paper; Phase 6 already treats it correctly as inherited-and-open, so no action needed here, just a note for whoever next touches Phase 5.
- 2026-07-24 — pass 4 findings applied + scope change (Nick). **Pass 4's blocking finding fixed:** the heartbeat is now specified across *every* sequential phase of `runPollCycle`, not just the per-feed loop — the trailing `revalidateDueDomains` + `resolveMissingFavicons` phase (`BACKFILL_K = 20` items × up to 3 network calls × 3s timeout + 2s per-host spacing ≈ 5 minutes before redirects, and worst under exactly the post-OPML-import conditions this phase verifies) sat right at `STALE_AFTER_MS` with no heartbeat, which would have reproduced the reclaim-while-alive defect one phase later. A fifth gate case now runs the REAL `runPollCycle` with an instrumented favicon phase, because cases 1-3 use a fabricated job doc and would pass while that bug was live. **Scope change (Nick, 2026-07-24): deploys are release-triggered.** Step 5 moves from `push: main` to `release: published`, pushes `vX.Y.Z` + `sha-<short>` + `latest`, and refuses to build unless the tagged commit's `checks` passed (the gate that would have caught Step 1's `@aws-sdk` breakage before production). Dokploy tracks `:latest`; rollback pins a version tag in Dokploy, so recovery never depends on CI being healthy at that moment. Runbook item 6 states the rollback limit plainly — a code rollback is not a data rollback — and Step 5's gate requires rehearsing it once. Step 2's ordering constraint relaxes as a side effect: merging no longer ships anything. Pass 4's advisory (Phase 5's ledger double-claims AC 22) is left for whoever next touches Phase 5; Phase 6 already treats it correctly.
- 2026-07-24 — review-plan pass 5 (Sonnet), scoped to **Step 5 only**, which was rewritten as a scope change AFTER pass 4 and had never been independently reviewed: **HANDBACK, 4 blocking / 2 advisory.** All four verified against the repo and GitHub's own docs before being applied; none were speculative. (1) "Verify the tagged commit's checks passed" had no defined behavior for *no check run exists*, and that case is reachable by this repo's own conventions — `ci.yml` gained `paths-ignore: ['docs/**', '**.md']` on its push trigger the same day, and the pipeline lands `docs/HANDOFF.md` straight on `main` at every phase close, so a release cut from that tip finds zero check runs. A naive `conclusion !== 'failure'` implementation would ship an untested commit, which is the exact defect the gate exists to prevent. Now specified to fail closed with `workflow_dispatch` as the explicit, logged recovery; ancestor-walking rejected by name. (2) The untagged-package cleanup cannot run on `GITHUB_TOKEN` at all — `packages: write` is publish, not delete, and both applicable REST endpoints require a classic PAT with `read:packages` + `delete:packages` — so the step would 403 every run, and the plan had framed the absence of a second credential as a virtue. Left OPEN as Nick's call: provision a delete-capable CI secret, or drop automated cleanup and prune from the runbook. (3) The Risks table cited "runbook item 4" for PAT rotation; item 4 is "never run two app instances against one database," and no rotation procedure for the GHCR pull PAT existed anywhere. Item 5 now covers all three credential classes. (4) Rollback and the next release race: Dokploy's webhook redeploys whatever image reference is *currently configured* and carries no tag, so publishing the fix release while the app is still pinned to the old `vX.Y.Z` redeploys the OLD image while `latest` points at the undeployed fix — every signal green, production untouched. Runbook item 6 is now an explicit 4-step order (flip back to `latest` BEFORE publishing) closing on a digest check rather than "the webhook fired." Both advisories folded: one cross-release concurrency group so releases serialize in publish order rather than racing `latest`, and a `prerelease == false` guard so an `-rc` tag cannot deploy to production.
- 2026-07-24 — pass 5 findings applied. Blockers 1, 3 and 4 fixed as described. **Blocker 2 resolved by Nick: option (a)**, a second classic PAT (`read:packages` + `delete:packages`) as Step 4g / the `GHCR_CLEANUP_TOKEN` secret, separate from 4a's pull PAT. Applying that choice surfaced a further defect the review had explicitly cleared as "not a finding": pruning untagged versions is NOT safe on its own, because BuildKit publishes an **attestation manifest** as a separate untagged version that the TAGGED image references. Confirmed in this repo's own Step 3 build output (`exporting manifest` / `exporting attestation manifest` / `exporting manifest list` — only the list carries the tag), so a naive untagged sweep would delete part of a live release, which is exactly the damage the guard exists to prevent, caused by the guard. Fixed by disabling attestations on the push (`provenance: false`, `sbom: false`; the build is single-platform, so each tag is then one manifest), keeping `delete-only-untagged-versions` + `min-versions-to-keep`, making the cleanup step non-fatal so an expired 4g cannot block a release, and giving the sub-step its own gate: after cleanup runs on the second release, `docker manifest inspect …:v1.0.0` must still succeed. Runbook item 5 now covers both PATs and states that they fail in opposite directions.
- 2026-07-24 — **4b rewritten around Cloudflare Email Service, reversing the 2026-07-18 Resend amendment (Nick's call).** The reversal is not a preference change; the amendment's premise was false. It moved the provider to Resend "free tier, removes the Workers Paid dependency" — but Resend's free plan allows **one domain per team**, and `nlvogel.com` already holds it, so there was never a free path for `riverbedfeed.com`. The real comparison is Cloudflare at $5/mo (Workers Paid; usage at $0.35/1,000 is rounding error here) vs Resend Pro at $20/mo vs a third provider's free tier, and Cloudflare additionally covers every zone on the account rather than Resend Pro's 10. Sending from `nlvogel.com` on the existing free plan was considered and rejected: auth mail for a `riverbedfeed.com` product arriving from an unrelated domain is phishing-shaped to this audience. **Verified before committing to it: Cloudflare offers authenticated SMTP on 465 with implicit TLS, so this is four env vars and no code change** — had it been API-only it would have required a new mailer adapter and would not have been worth it. Consequences threaded through: the Step 3 env contract, `.env.example`, Step 7 (now the beta's proving gate, and its planned "correct the stale Cloudflare comment" edit is moot — `mailer.ts` and `authEmail.ts` say Cloudflare, which is accurate again), Step 8, runbook item 7 (fallback written out as a full procedure, not a sentence), the Risks table, and the AC-28 traceability row. The beta risk is real and named: magic-link auth is the one email the app cannot work without, so Step 7 gates it before Step 8 depends on it, and the env-only revert to Resend on `nlvogel.com` is documented rather than left to be improvised.
- 2026-07-24 — **APPROVED.** Pass 4's blocking finding is fixed (heartbeat threaded through every sequential phase of `runPollCycle`, fifth gate case runs the real function). All four decisions resolved by Nick the same day: proxied apex, 15-minute cron, `config.endpoints` health route, and release-triggered deploys with tag-pinned rollback. Next: `/eng:implement-plan`, starting at Step 1. NOTE for the just-in-time reader: the release-trigger design in Step 5 was added AFTER pass 4 and has not itself been through an independent review pass — Step 5 is several steps out, so review it then rather than now.
