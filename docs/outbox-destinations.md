# Outbox destinations: where a non-vault user's saves go

Status: exploration / decision input. Date: 2026-07-24.
Feeds the positioning decision (Asana `1216826810008270`, due 2026-08-01): what is the
reader worth to someone who never installs a bridge?

## The question

Riverbed's save writes to a pull-based **outbox** (`docs/outbox-api.md`). A bridge
client drains it into a destination. Today the only planned client is the Obsidian
companion, so the addressable market is people who run a vault. This doc surveys sync
destinations that serve **non-vault users**, scores them, and ends in a build order.

## What a save actually is (server-side)

Every save already holds, in Riverbed's own database, more than the outbox exposes:

- `why` — the reaction, required. This is the signal the whole product is built around.
- `item` (relationship) → `title`, `url`, `author`, `summary`, `publishedAt`,
  `extractedHtml` (the full reader article), and `feed` (the outlet).
- `renderedMarkdown` + `suggestedFilename` — the pre-flattened bridge format, rendered
  through the user's capture template.
- `ackedAt` — a single delivery pointer. `syncError` — the last failure reason.

Two facts about the outbox shape drive everything below.

### Fact 1: the outbox is single-consumer

There is exactly one `ackedAt` per save. An ack removes the entry from `GET
/app-outbox` for **every** reader of that token. So two clients draining the same
outbox race: whoever acks first hides the entry from the other. That is fine for one
Obsidian companion. It breaks the moment a save must reach **two** places at once (a
vault AND Notion, say), which is exactly the non-vault story once a user has any second
destination. Fan-out needs **per-destination delivery tracking**, not one pointer.

### Fact 2: the outbox is pull, and the data is already home

The outbox exists to hand data to a client running on the **user's** machine. But every
destination in this doc except a self-hosted vault is something **Riverbed's own server**
can push to. For those, the server does not need to poll its own outbox at all; it reads
`saves` directly in-process. This splits the destinations cleanly:

- **User-run bridges (pull):** Obsidian companion, a CLI daemon, git on the user's box.
  These are the existing lineage. They keep the outbox.
- **Riverbed-run managed integrations (push):** hosted view, email digest, Notion,
  managed GitHub. These read `saves` server-side. They do not touch the outbox contract,
  and each needs its own delivery bookkeeping (Fact 1) so it composes with the others.

The non-vault-user story lives almost entirely in the second column.

## Candidates

Scored on four axes. Reach = non-vault users served. Fit = whether it needs the
per-destination delivery change before it can ship alongside another destination.

| Destination | Reach | Build cost | Moat | Contract fit |
|---|---|---|---|---|
| Hosted read-later view | Highest | Low–med | High | No outbox, no dependency |
| Email digest | Highest | Low–med | Low | No outbox, no dependency |
| Notion | High | High | Med | Needs per-dest delivery |
| GitHub wiki / git | Low–med | Med | Low | Needs per-dest delivery |

### Hosted read-later view

Riverbed itself renders the user's saves as a browsable page. This is the literal answer
to "what is the reader worth with no vault and no bridge": the saves stay *in* Riverbed,
readable, searchable, with the `why` attached.

- **Reach:** highest. Serves everyone, including a user who links nothing. It converts
  the outbox from "a pipe into someone else's tool" into "a place your reading lives."
- **Build cost:** low to medium. The data is owned server-side and the reader
  presentational layer is already extracted and pure (`src/app/_frontend/reader/`:
  `ArticleView`, `ArticleCardBody`, `SavePrompt`). A new authed route renders the user's
  `saves` with that layer. No OAuth, no external API, no new transport.
- **Moat:** high. It makes Riverbed a complete product standalone rather than a router
  into Obsidian. It is also the surface every other destination references ("view it in
  Riverbed, or send it on").
- **Fit:** touches nothing in the outbox. Zero dependencies. Buildable now.

### Email digest

A periodic email of what you saved. `sendMail` already exists (`src/lib/mailer.ts`,
provider-agnostic SMTP, prod points at the same transport the magic-link auth uses), and
the jobs queue is proven (spike report). A scheduled job reads each user's recent `saves`
and sends a rendered digest.

- **Reach:** highest, tied. No account linking, no app to install. Works for literally
  anyone with an email, which every user already gave at signup.
- **Build cost:** low to medium. Reuse `sendMail` + a jobs-queue schedule. The hardest
  part is the render template and the cadence/opt-out settings, not infrastructure.
- **Moat:** low. It is a commodity feature. But it is a strong habit-former and a re-engagement
  channel that costs almost nothing to run.
- **Fit:** reads `saves` server-side. Does not touch the outbox. A digest is a read, not a
  delivery, so it does not even need the per-destination pointer. Buildable now.

### Notion

Push saves into a user's Notion database via the Notion API.

- **Reach:** high, and the biggest *new* audience: mainstream non-developers who live in
  Notion and would never run a vault. This is the clearest market expansion beyond the
  Obsidian crowd.
- **Build cost:** high. A Notion OAuth app, token storage and refresh, a Riverbed-run push
  worker, property mapping (title/url/why/outlet → a Notion database schema), and rate-limit
  handling. This is the first destination that is genuinely a project, not a feature.
- **Moat:** medium. It is a table-stakes integration that differentiates from a pure RSS
  reader but is not itself unique.
- **Fit:** needs per-destination delivery tracking (Fact 1) so a Notion sync and a vault
  bridge can both drain the same save without racing. Gated on that refactor.

### GitHub wiki / git

Commit rendered markdown into a repo or wiki.

- **Reach:** low to medium, and this is the catch: its audience (developers comfortable with
  git) **overlaps the vault audience this whole exploration is meant to reach past.** It does
  little to widen the market.
- **Build cost:** medium. GitHub App or OAuth, commits via API or a push.
- **Moat:** low. Cheap and developer-native, but undifferentiated.
- **Fit:** if managed, same per-destination delivery need as Notion. If left as a *user-run*
  bridge in the Obsidian-companion lineage, it needs nothing new and costs Riverbed no
  server work.

## Decision (2026-07-24, Nick)

Build three surfaces, defer one, drop one, park one:

- **Build: the Obsidian companion plugin.** This is the whole point for the first user (Nick):
  a vault user needs their saves to drain into Obsidian, and that is how Riverbed gets dogfooded
  into daily use. The outbox already exists for exactly this client; it does not yet exist as
  code (no repo on disk). It is the single consumer of the outbox, so the single-`ackedAt` model
  is fine and no delivery refactor is needed yet.
- **Build: the hosted read-later view.** The non-vault user's answer, and the standalone product
  surface everything else references.
- **Build: the email digest.** Highest-reach non-vault surface, cheap.
- **Defer: Notion, as a "Coming soon."** The direction is right but the mapping, OAuth, and push
  worker need real exploration. Ship it as a *coming soon* on `/features` marketing, not a build.
  When it graduates, the per-destination delivery refactor (Fact 1) is its true prerequisite and
  gets specced then.
- **Drop: managed GitHub / git.** Its audience overlaps the vault users we are reaching past, so
  it does not earn managed-integration cost. The dev/git story is served by **making Riverbed
  self-hostable** instead: a dev runs their own instance and wires whatever destination they want.
  No Riverbed-run git feature.
- **Park: AI sort-and-link.** Semantic sorting and auto-linking of saves only matters once there
  are real users to sort *for*. Revisit after the three build surfaces are live and have usage.

## Build order

Sequence so the dogfood surface lands first, then the non-vault surfaces:

1. **Obsidian companion plugin — spec first.** It is what makes the product usable for the first
   user, and it validates the outbox contract end-to-end against a real client. Net-new project
   (its own repo), so it runs the full eng pipeline as one project.
2. **Hosted read-later view.** Reuses the extracted reader layer (`_frontend/reader/`), no OAuth,
   no external API. Resolves the positioning question on evidence.
3. **Email digest.** Reuses `sendMail` + the jobs queue.

Deferred (not in this sequence): Notion (coming-soon placeholder), the per-destination delivery
refactor (its prerequisite), managed git (dropped in favor of self-hosting), AI sort-and-link
(parked until there are users).

### Verifiable chain

This doc → resolves positioning decision `1216826810008270` (the reader is worth a place your
reading lives + a digest to a no-vault user; the vault user gets the Obsidian bridge; Notion is a
coming-soon; devs self-host) → `create-spec` on the **Obsidian companion plugin** (step 1) →
`create-spec` on the **hosted read-later view** (step 2) → `create-spec` on the **email digest**
(step 3). Notion and its delivery refactor spec only when Notion graduates from coming-soon.
