---
title: Riverbed v1
status: approved
asana: 1216662380139412
created: 2026-07-17
updated: 2026-07-18
---

# Riverbed v1 — RSS reader that saves to your markdown vault

## Problem / Goal

Nick pays for Feedly but its save action is a dead end: items pile up in Feedly's own silo
instead of flowing into the vault's `inbox/`, and there is no way to record the why-line
(the reaction that makes a capture worth keeping) at the moment of saving. Riverbed v1
replaces Feedly for daily use: subscribe to feeds, triage on the phone, read full articles
in-app, and save items with a typed why-line into an outbox that bridge clients drain into
a markdown vault. It is built multi-tenant from the first migration because the product
story (any RSS reader user with any markdown vault) is real, but v1's success test is
Nick cancelling Feedly.

## User stories

- **S1** — As a reader, I want to subscribe to feeds (individually and via my Feedly OPML
  export), organize them in folders, and unsubscribe from ones I no longer want, so that
  my existing reading setup moves over in one sitting and stays prunable. → AC 9, 10, 11, 31
- **S2** — As a reader, I want each feed set to either "river" mode (auto-mark-read as I
  scroll) or "triage" mode (every item gets an explicit keep/dismiss), so that
  high-volume feeds stay skimmable while research feeds can't slip past me. → AC 11, 16, 17
- **S3** — As a reader on my phone, I want an installable PWA that shows unread items fast,
  so that triage happens in idle moments without opening a laptop. → AC 15
- **S4** — As a reader, I want to read the full article inside the app with a clean
  extraction, falling back to the feed summary and a link out when extraction fails, so
  that I rarely bounce out to hostile mobile sites. → AC 18, 19, 20
- **S5** — As a note-taker, I want "save" to require a why-line and render the item through
  my capture template into an outbox my vault's bridge client drains, so that saves land in
  `inbox/` shaped exactly like my other captures. → AC 21, 22, 23, 24
- **S6** — As a user, I want passwordless login (magic link or emailed OTP) and the option
  to add a passkey afterward, so that there is never a password to manage. → AC 6, 7, 8
- **S7** — As the operator, I want polling health visible per feed in the admin panel and
  a cron-triggerable poll route, so that a silently dead feed is diagnosable in one place.
  → AC 12, 13, 30
- **S8** — As a future subscriber (productization), I want my feeds, items, saves, and
  template fully scoped to my account, with registration controlled by a config flag and
  shared feeds fetched once regardless of subscriber count. → AC 3, 4, 8, 14, 26
- **S9** — As a bridge-client developer (Obsidian plugin v0 is the first consumer), I want
  a documented outbox API with stable list/ack semantics, so that a client can be built
  against the contract without reading server source. → AC 24, 25, 26
- **S10** — As a reader, I want to refresh a feed on demand and shape how the reader
  looks (list vs card layout, light/dark mode), so that the app fits how I actually read
  instead of the other way around. → AC 33, 34, 35

## In scope (v1)

- Multi-tenant data model + access control (users, feeds, subscriptions, items, saves)
- Passwordless auth: magic link + email OTP via Better Auth; optional passkey enrollment;
  registration gated by an env flag with rate limiting. v1 launches with
  `REGISTRATION_OPEN=false` (Nick's account seeded before closing); opening to the
  public is an env flip at productization, no code change
- Feed management: add by URL (with autodiscovery from an HTML page URL), OPML import,
  folders, per-feed river/triage mode, and unsubscribe (removes the subscription; the
  user's saves survive, the shared feed/items stay for other subscribers)
- Polling: scheduled fetch with conditional GET, GUID/link dedupe, one poll per feed
  regardless of subscriber count; Payload jobs queue + REST cron route
- Mobile-first installable PWA reader with river and triage flows, manual per-feed
  refresh, per-user layout choice (list and card/grid), and light/dark mode from day 0
- Server-side full-text extraction (Mozilla Readability run in-process against fetched
  HTML) with graceful fallback
- Save-with-why → per-user template rendering → outbox API (list/ack), documented
- Payload admin (Nick/admin role only) as the operator surface
- Dockerized deploy to Dokploy on main-box against shared Mongo
- `docs/payload-v4-feedback.md` maintained throughout (constraint, not an AC)

## Out of scope (v1)

- Tracking sources without an RSS feed (page-change watch, newsletters, YouTube channels)
  → v2, per Asana 1216531398453016
- The Obsidian plugin itself → separate repo with its own mini-spec. Start flag
  (explicit, so it never drifts): plugin work begins when AC 24 and AC 25 both pass —
  the outbox contract verified end-to-end. The plugin IS a full-project requirement (the
  "cancel Feedly" outcome needs saves landing in the vault), but it gates the project's
  done-ness, not this spec's: v1 closes on the contract + curl reference flow, and
  Nick's interim vault delivery can run on a Mac launchd pull script against the same
  API until plugin v0 ships
- Billing, plans, or any payment surface → productization phase
- Social login → later; explicitly no Google OAuth in v1
- Offline reading cache in the PWA → v2 if phone use demands it
- Theme suggestions / AI triage against the research library → v2
- Full-text search across items → v2 (shared Meilisearch when it happens)
- Multi-client outbox cursors (per-client ack state) → v2; v1 acks are per-user global
- Non-iOS platforms: v1's verified targets are iOS Safari (phone) and desktop Chromium
  (scripted tests); Android/other browsers are untested → revisit at productization
- Feedly read-state and starred-item history migration → not planned; only the OPML
  feed/folder import carries over
- SEO and i18n → N/A by design (authenticated app, English-only v1); stated here so the
  omission is deliberate
- Digest emails, push notifications, and keyword/rule-based filtering → v2; common
  reader asks, deliberately absent from v1
- OG/social preview images in reader lists → v2 decision, leaning no (they are mostly
  attention bait and cost an extra fetch per item; favicon + typography carries v1)
- Marketing site (homepage + supporting pages) and a Remotion product-walkthrough video
  (add a feed, read, save, mark read, delete — mocked data is fine) for a public
  showcase → v1.5, own spec, generated once the base v1 app ships. Phase 1 deliberately
  pruned the template's generic marketing/blog scaffold (`_frontend/*`, Header/Footer,
  Pages/Posts collections — commit `1f420b1`); v1.5 rebuilds this on purpose, from
  Riverbed's actual product rather than the template's placeholder content, not by
  restoring what was removed.

## Acceptance criteria

Grouped by proposed delivery phase; create-plan owns final phasing via the AC ledger.

### Phase A — foundation (scaffold, data model, access)

1. *(infrastructure)* The website-template content surface (pages, posts, categories, heros, blocks, seed,
   form/search/redirects/nested-docs plugins) is removed; `pnpm dev` boots clean on
   MongoDB and `/admin` serves only Riverbed collections. Verify: fresh clone + fresh db,
   `pnpm dev`, admin shows exactly the Riverbed collections.
2. *(infrastructure)* Collections exist per the data model: `users`, `feeds` (shared, unique by canonical
   feed URL), `subscriptions` (user ↔ feed, carries folder + river/triage mode),
   `items` (per feed, unique by feed + GUID/link hash), `saves` (user ↔ item + why-line +
   rendered markdown + ack state), `capture-templates` (per user). Verify:
   `pnpm generate:types` succeeds and `src/payload-types.ts` contains all six.
3. Access control scopes every user-owned collection to its owner: user A cannot read or
   mutate user B's subscriptions, saves, or template via REST. Shared collections:
   `feeds` and `items` are readable by any authenticated user only for feeds they hold an
   active subscription to, and writable only by the system/admin. Verify: scripted
   two-user REST test returns 0 cross-tenant docs, 403/404 on cross-tenant writes, and 0
   items from an unsubscribed feed (this script lands in the repo and runs in CI).
4. Only users with an `admin` role can access `/admin` or the Payload REST/Local API
   surface beyond their own scope; a fresh registered user gets `reader` role and is
   redirected away from `/admin`. Verify: browser test with a reader account.
5. *(infrastructure)* Production build works: `pnpm build` + `pnpm start` serve the app and `/admin` (the
   spike never tested prod mode; this is the first gate that closes that gap). Verify:
   build, boot, login, list a collection.

### Phase B — passwordless auth

6. A new user can register and log in with a magic link AND with an emailed OTP code, with
   mail delivered via the configured SMTP provider (Resend in production; Mailpit in dev);
   no password field exists anywhere in the app front-end.
   Verify: end-to-end on a fresh browser profile with a real mailbox.
7. Passkey enrollment is offered as the recommended step immediately after first login;
   declining shows a dismissable reminder banner at the top of the reader that persists
   across sessions until the user enrolls or permanently dismisses it. An enrolled user
   subsequently logs in with the passkey on the same device with no email round-trip.
   WebAuthn relying-party origin for this AC is the dev origin (localhost), so the domain
   purchase is NOT a Phase B blocker; production re-verification happens under AC 28's
   host. Verify: fresh account sees the post-login prompt; decline → banner shows and
   survives a reload; permanent dismiss → banner gone; enroll → banner gone and
   passkey-only login works end-to-end in Safari (iCloud Keychain).
8. Registration honors `REGISTRATION_OPEN`: when `false`, new signups are refused with a
   clear message while existing users still log in; signup and OTP endpoints are
   rate-limited (document the limits in the spec's constraints). Verify: toggle the env
   var and script both paths.

### Phase C — feeds and polling

9. Adding a feed by URL works for RSS 2.0 and Atom, and pasting an HTML page URL
   autodiscovers its feed via `<link rel="alternate">`. Verify: add three known feeds
   from the UI — reference set: Ars Technica (RSS 2.0, `feeds.arstechnica.com/arstechnica/index`),
   xkcd (Atom, `xkcd.com/atom.xml`), and `daringfireball.net` pasted as a page URL for
   autodiscovery (equivalents may be substituted in the phase file if any goes away).
10. Importing Nick's real Feedly OPML export creates its feeds and folder assignments
    with skip-and-continue semantics: a malformed or unreachable entry is skipped and
    listed in a per-row import report, never aborting the import; re-importing the same
    file creates zero duplicates. Verify: import a file with one deliberately broken
    entry, confirm the report and the survivors; upload a non-OPML file and confirm a
    clear top-level rejection (distinct from per-row skips); import twice, count feeds.
11. Each subscription exposes folder and river/triage mode in the app UI (not Payload
    admin), editable after creation. Verify: change both on a subscription from the PWA.
12. A poll run fetches every due feed with conditional GET (`ETag`/`Last-Modified` sent
    when known), creates only new items (GUID/link dedupe), and records per-feed
    `lastPolledAt`, HTTP status, and consecutive-failure count visible in Payload admin.
    Verify: two consecutive runs against live feeds; second run creates 0 duplicate items,
    and at least one reference feed confirmed to support conditional GET (pin it in the
    phase file) actually returns a 304 on the second run.
13. Polling runs via the Payload jobs queue and is triggerable by
    `GET /api/payload-jobs/run` with `CRON_SECRET` auth (no logged-in session). Verify:
    curl with the secret from a clean shell; items appear.
14. A feed shared by two users is fetched once per poll cycle, not once per subscriber.
    Verify: two-user test, server log shows a single fetch for the shared feed.
31. Unsubscribing removes the subscription (hard delete of the subscription document):
    the feed leaves the user's reader and unread counts, the user's saves for that feed
    survive untouched, and the shared feed and its items remain for other subscribers. A
    feed with zero remaining subscribers stops being polled. Verify: two-user test where
    user A unsubscribes — A's reader drops the feed, A's saves persist, B still receives
    items; unsubscribe B too and the next poll cycle skips the feed.
32. *(infrastructure)* Poll scheduling honors the per-feed frequency override and backs
    off failing feeds: setting a feed's override changes its next due time, and a feed
    with consecutive failures has its effective interval extended (capped at daily),
    resetting on the next success. Verify: scripted test manipulating override and
    failure count, asserting the computed next-due times.
33. A refresh action on a feed (in the reader) triggers an immediate poll of that feed
    alone, honoring conditional GET and per-host politeness, and reflects new items in
    the reader without a full page reload; a rate limit (at most one manual refresh per
    feed per minute) prevents hammering. Verify: refresh a feed with a known-new item,
    see it appear; refresh twice within a minute, second is politely refused.

### Phase D — reader PWA

15. The app installs as a PWA on iOS Safari (manifest + icons + service worker) and the
    reader renders an unread list grouped by folder/feed with unread counts. Verify: on
    Nick's iPhone, install and triage.
16. In river-mode feeds, an item auto-marks read when its bottom edge crosses above the
    viewport top (fully scrolled past; mere visibility never marks read), with an undo
    affordance. A manual mark-unread pins the item: auto-marking is suspended for that
    item until the user explicitly marks it read, saves, or dismisses it, so the
    auto-marker never fights a deliberate unread. In triage-mode feeds, items stay
    unread until an explicit keep (save) or dismiss. Verify: scripted browser test per
    mode asserting the scroll threshold (visible-but-not-passed stays unread; passed
    marks read; manually-unread item scrolled past again stays unread), plus phone check.
17. Dismiss removes the item from the unread view without creating a save; a dismissed
    item is retrievable via an "archive/history" view. Verify: dismiss, then find it in
    history.
18. Opening an item shows the extracted full text when extraction succeeded. Verify:
    open a known-extractable article, body text present without leaving the app.
19. When extraction fails, the item view falls back to the feed-provided summary plus a
    prominent link out, with no error surface. Verify: open a known-hostile source
    (reference: a `bloomberg.com` article — hard paywall + bot wall; equivalent
    substitutable in the phase file), fallback renders.
20. Extraction runs server-side and is cached per item (re-opening does not re-fetch the
    origin). Verify: server log/count on repeated opens.
34. The reader offers at least two layouts (compact list and card/grid), switchable per
    user with the choice persisted across sessions and devices. Verify: switch layout,
    reload, log in from a second browser — the choice sticks.
35. Light and dark mode ship day 0: default follows the system preference, a manual
    toggle overrides it, and the override persists per user. (Accessibility of both
    modes is covered by the existing Phase D spot-check constraint, not gated here.)
    Verify: toggle both modes, reload, system-preference change respected when no
    override set.

### Phase E — save-with-why and the outbox

21. The save action requires a non-empty why-line before completing; saving renders the
    item through the user's capture template and enqueues an outbox entry that also
    carries a suggested filename rendered from a per-user filename pattern with the same
    documented tokens (default: `YYYY-MM-DD_HH-MM-SS-capture.md`, matching the vault
    convention). Verify: save an item; the outbox entry's markdown contains URL, title,
    outlet/date, and the typed why-line, and its suggested filename matches the pattern.
22. The default capture template produces output matching the vault convention: no YAML
    frontmatter, raw markdown body (title, URL, source/date line, why-line), suitable for
    a file named `YYYY-MM-DD_HH-MM-SS-capture.md`. Sequencing: the template variable set
    (see Open questions) must be approved by Nick at Phase E kickoff, before this AC is
    testable. Verify: rendered sample diffed against a vault exemplar capture (Nick
    supplies one current `inbox/*-capture.md`-style link capture at Phase E kickoff).
23. A user can edit their capture template (with documented variables) and subsequent
    saves render with it; a broken template falls back to the default with a visible
    warning rather than losing the save. Verify: customize, save, break it, save again.
24. Outbox API: an authenticated client can `GET` its user's pending entries and `POST`
    an ack per entry; acked entries never reappear in the pending list. Auth is a
    per-user API token (creatable and revocable in the app UI) that grants ONLY outbox
    scope. Verify: full curl round trip with a token; the same token against a non-outbox
    endpoint (e.g. the subscriptions API) returns 401/403; revoke; the token then 401s on
    the outbox too.
25. `docs/outbox-api.md` documents the contract (auth, endpoints, entry shape, ack
    semantics, error codes) and a curl walkthrough reproduces the round trip end-to-end —
    this document is what the Obsidian plugin v0 will be built against. Verify: run the
    walkthrough verbatim on a fresh token.
26. All outbox and template operations are tenant-scoped: a token for user A never
    returns or acks user B's entries (covered by the AC 3 test matrix, extended to
    tokens). Verify: two-user token test in CI.

### Phase F — deploy

27. *(infrastructure)* CI builds a `linux/amd64` image, pushes to GHCR
    (`ghcr.io/nlvogel/riverbed`), and triggers the Dokploy
    deploy webhook; every job carries `timeout-minutes`. Verify: green run + image tag
    on GHCR + deployed container serving.
28. *(infrastructure)* Production runs on main-box against the shared Mongo (own database + user), env via
    Dokploy; magic-link email works from production. Verify: register/login on the
    deployed host.
29. *(infrastructure)* A Dokploy/system cron hits the poll route on schedule with `CRON_SECRET`; feeds
    poll without any interactive session for 48h. Verify: `lastPolledAt` advances across
    two days.
30. The operator runbook (`docs/runbook.md`) covers: reading poll health in admin,
    re-running a failed poll, rotating `CRON_SECRET` and outbox tokens, and the
    v4-fallback decision procedure (validate → write up → send to Payload team, per
    CLAUDE.md). Verify: doc exists and each procedure names the exact command/URL.

## Client / external dependencies

- **Resend account + API key** (Nick, provider decided 2026-07-18): Resend is generally
  available (not beta) and its free tier (3,000 emails/month, 100/day, one custom domain)
  covers v1 many times over. Sends go over its SMTP relay (`smtp.resend.com:465`, username
  `resend`, password = API key), so the app just sees SMTP and the existing provider-
  agnostic mailer needs no code change. Domain verification is SPF/DKIM records added to
  Cloudflare DNS. Needed before Phase F's real-mail AC; until then Phase B develops
  against Mailpit (local SMTP capture). *(Provider amended 2026-07-18 from Cloudflare
  Email Service to Resend: CF Email's advantage is its native Workers binding, which is
  only useful when sending FROM a Worker; Riverbed sends from the VPS, so CF Email would
  mean a paid REST/SMTP call of the same shape Resend gives free. No Workers Paid plan is
  needed for v1. If Resend's free tier is ever outgrown or stalls: any SMTP provider slots
  into the same env vars, Google Workspace as a fallback.)*
- **Domain** (Nick, decided 2026-07-17): `riverbedfeed.com` — Nick is purchasing.
  Registering it on Cloudflare keeps DNS and the mail-auth records (SPF/DKIM for Resend)
  on one platform. Needed by Phase F for the public host and as the mail sending domain.
  If late: deploy under a temporary subdomain on Nick's existing infra.
- **Feedly OPML export** (Nick): needed for AC 10; a synthetic OPML covers development
  until then.
- **Shared-Mongo database + user on main-box** (Nick/operator session over Tailscale):
  before Phase F.
- **GHCR pull credentials for Dokploy (classic PAT scoped to `read:packages`), Dokploy
  service + deploy-webhook URL, and a provisioned `CRON_SECRET`** (Nick/operator): needed
  before Phase F's CI and cron ACs; same provisioning pattern as the other apps on
  main-box. (Registry amended 2026-07-18 from Docker Hub to GHCR: Nick has GitHub Pro,
  CI pushes with the built-in `GITHUB_TOKEN`, and no separate registry account is
  needed — see the Phase 6 plan's Registry note.)
- **Nick's iPhone (iOS Safari)** for the manual halves of AC 7 and AC 15; scripted
  browser tests cover the rest.
- **Better Auth × Payload v4 compatibility** (engineering risk, not a person): Phase B
  starts with a timeboxed probe; if Better Auth cannot compose with the v4 internal build,
  fall back to magic-link/OTP built on Payload auth strategies, and the probe result goes
  in `docs/payload-v4-feedback.md` either way.

## Constraints

- Payload v4 internal build (`4.0.0-internal.7b031c8`) on TanStack Start; the v4 feedback
  discipline in CLAUDE.md is binding (every issue → `docs/payload-v4-feedback.md` with a
  verifiable repro). Fallback to Payload 3 + Next only via the validated-blocker procedure.
- `payload.config.ts` edits are NOT hot-reloaded (spike finding): restart dev before
  debugging "broken" config changes.
- Mongo adapter (`mongooseAdapter`), local dev on the `spike-mongo` container (:27019),
  prod on shared Mongo; no Postgres in this app.
- pnpm with `--ignore-workspace`; types via `pnpm generate:types`; user-scoped Local API
  calls pass `req` + `overrideAccess: false`; admin components referenced as strings.
- The mailer is provider-agnostic: nodemailer (or equivalent) over env-configured SMTP
  (`SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`MAIL_FROM`); switching providers is an
  env change, never a code change. Dev/test uses Mailpit. (Note: Payload ships
  `@payloadcms/email-resend`, but the login-critical magic-link/OTP mail is dispatched via
  the standalone `src/lib/mailer.ts` nodemailer path, NOT Payload's email adapter, so
  Resend via its SMTP relay keeps that path zero-code and provider-agnostic; the Payload
  adapter would only cover Payload-originated mail and is deliberately not adopted.)
- Canonical feed URL (dedupe key for `feeds` and OPML re-import): lowercase scheme and
  host, strip the fragment, strip a trailing slash, drop known tracking params (`utm_*`);
  path and remaining query are preserved. Redirect targets are stored alongside the
  entered URL, not substituted for it.
- Polling defaults: every feed hourly, per-feed override field, exponential backoff after
  consecutive failures (cap: daily). Rate limits (AC 8): 5 signups/hour/IP,
  5 OTP requests/15min/account, counted in a Mongo collection with a TTL index (survives
  restarts; no in-memory counters).
- Paywall policy: Riverbed never circumvents paywalls — no cookie pass-through, no
  archive-service laundering, no paywall-stripping user agents. Extraction fetches the
  public HTML as an honest anonymous client; when a source is paywalled, the reader
  shows the feed summary plus a link out (AC 19's fallback IS the paywall posture).
- Politeness: honor per-host fetch spacing and a Riverbed user-agent string with a
  contact URL; extraction fetches respect robots-style hostility by falling back, never
  hammering.
- Eng pipeline conventions (PIPELINE.md): work lands on `project/riverbed-v1`, per-phase
  review-code, one big PR to main; no AI mentions anywhere GitHub-visible; CI
  `timeout-minutes` on every job; tests must pass before commit.
- Operator visibility: structured logs (pino) to stdout, retained by Dokploy's log
  surface; auth, poll, and extraction failures log at warn+ with feed/user context.
  Alerting beyond logs is deferred to v2.
- Visual identity: deep blue primary (river) with earthy accents (sand/clay), applied
  to chrome and controls; the reading surface itself stays near-neutral in both light
  and dark modes so long-form text remains the priority. Final palette proposed at
  Phase D kickoff for Nick's approval.
- No em-dashes in any UI copy or user-facing text.
- Outbox retention (v1): unacked entries persist indefinitely; acked entries are kept
  (small documents) and growth is a runbook watch item, not an auto-purge. The `items`
  collection gets the same treatment: no auto-purge in v1, growth is a runbook watch
  item (a pruning policy is a v2 decision).
- Account recovery: losing both the mailbox and all passkeys is resolved by the operator
  updating the account email in Payload admin; no self-serve recovery in v1.
- Accessibility baseline for the reader: semantic landmarks/headings, labeled controls,
  and keyboard-operable triage actions. Spot-checked during Phase D review, not gated by
  an AC; a formal audit is out of scope for v1.
- Multi-tenancy ahead of a second user is a deliberate bet: tenant scoping is cheap at
  scaffold time and prohibitive to retrofit; the marginal v1 cost is accepted knowingly.

## Open questions

- **Better Auth integration shape** (owner: engineering, Phase B probe): Better Auth
  beside Payload (own Mongo collections, Payload trusts its session) vs the community
  `payload-auth` adapter. Probe decides; spec does not prescribe.
- **Resend send limits in the runbook** (owner: Nick): record Resend's current free-tier
  send limits (3,000/mo, 100/day at time of writing) in the runbook so the login-critical
  mail path has a known ceiling; the provider-agnostic SMTP constraint remains the hedge
  if the ceiling is ever hit. (The former Cloudflare Email beta-posture question is closed
  by the 2026-07-18 provider swap to Resend, which is GA.)
- **Capture-template variable set** (owner: engineering, proposed in Phase E plan for
  Nick's approval): minimum `{{title}}`, `{{url}}`, `{{source}}`, `{{published}}`,
  `{{why}}`, `{{savedAt}}`; the same tokens drive the per-user filename pattern (AC 21).
  The default template must reproduce the vault exemplar.

## Review log

- 2026-07-17 — changes requested — 6 blocking / 15 advisory (all resolved same day: river-mode threshold defined per Nick, AC 22 sequenced on template approval, AC 24 negative test added, AC 14 cited from S8, Phase F deps + extraction library named, advisories folded in)
- 2026-07-17 — changes requested (pass 2) — 1 blocking / 12 advisory (unsubscribe added as AC 31 + scope/S1; canonical-URL rule, 304 pin, override/backoff AC 32, WebAuthn dev-origin note, TTL rate-limit store, items retention, OPML rejection, logging, out-of-scope additions folded in; REGISTRATION_OPEN stays default-open per Nick with the flag as kill switch)
- 2026-07-17 — approved — 0 blocking / 0 new advisory (pass 3 verdict on the pass-2 fixes; unsubscribe AC 31 accepted, no new orphans or contradictions)
- 2026-07-17 — amendment (post-approval, per Nick): launch posture flipped to REGISTRATION_OPEN=false; AC 8 already tests both toggle states, so the AC contract is unchanged and no re-review is required
- 2026-07-17 — amendment batch (post-approval, per Nick) — refresh AC 33, layouts AC 34, light/dark AC 35 + S10; passkey prompt/banner in AC 7; manual-unread pin in AC 16; filename tokens in AC 21; paywall + visual-identity constraints; plugin start flag (AC 24+25 green); OG images out of scope. Review pass: 1 blocking (AC 35 a11y clause unverifiable) — fixed per reviewer option (a) — approved
- 2026-07-18 — amendment (post-approval, per Nick): production email provider swapped from Cloudflare Email Service to Resend (free tier, SMTP relay). Non-material, no re-review: the mailer is provider-agnostic per the standing Constraint, AC 6's verifiable behavior is unchanged (dev on Mailpit, prod on the configured SMTP provider), and Phase B's completed gates were run against Mailpit. Same handling as the 2026-07-18 Docker Hub → GHCR registry amendment. Removes the Workers Paid dependency from the deploy phase.
