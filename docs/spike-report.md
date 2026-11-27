# Phase 0 spike: Payload v4 + TanStack Start — GO

Date: 2026-07-17. Asana: "Try the Payload TanStack Start demo" (1216598334059923).
Decision input for the Feedly-replacement RSS reader (plan of 2026-07-17).

## Verdict

**GO — build v1 on Payload v4 + TanStack Start.** All five gates passed against the demo
(`payloadcms/payload-tanstack-demo` @ 09dd3f3, `payload@4.0.0-internal.7b031c8`).
Fallback to Payload 3 + Next stays on the table per plan, but nothing observed forces it.

## Gates

| Gate | Result | Evidence |
| --- | --- | --- |
| Admin panel renders + works in a real browser | PASS | Playwright: first-user flow, login, dashboard, Posts list, edit view (Lexical) via direct load AND client-side nav; zero page errors. Screenshots `spike-*.png` |
| Local API + custom endpoints | PASS | `POST /api/seed` (createLocalReq + Local API, uploads, relations) → `{"success":true}` in ~2s |
| REST API + auth | PASS | first-register, JWT login, authenticated reads (3 posts, 2 pages after seed) |
| Jobs queue (feed-polling mechanism) | PASS | `jobs.queue` + `jobs.run` from a custom endpoint → `status: success`; REST `GET /api/payload-jobs/run` works (external-cron pattern) |
| Mongo adapter | PASS | `mongooseAdapter@4.0.0-internal.7b031c8` against standalone MongoDB 7 (Docker): boot, first-register, seed, jobs, admin list + edit all pass. On branch `spike/mongo` |

## Friction found (all logged with repros in `payload-v4-feedback.md`)

1. `payload.config.ts` edits are NOT hot-reloaded — silent; full dev restart required. Biggest DX cost; plan around it.
2. `.env.example`/README mismatch (`DATABASE_URI` vs `POSTGRES_URL`, missing `PAYLOAD_SECRET`).
3. Vite RSC `optimizeDeps` warning spam from plugin-seo/plugin-search client components.
4. undici sourcemap ENOENT stack-trace noise in dev logs.
5. Demo's `/api/server-info` still assumes a SQLite file (libsql leftover).

## Not yet tested (carry into v1 implementation as early checks)

Production build + Docker deploy; generate:types round-trip; Better Auth composition;
jobs autorun in-process; Mongo migrations workflow.

## Reproduce this spike

- Repo: `~/Desktop/JavaScript/payload-tanstack-demo` (branch `spike/mongo` = Mongo swap + jobs probe; `main` = stock + jobs probe)
- Local DB: `payload_tanstack_demo` on Postgres.app :5432 (throwaway); Mongo: Docker container `spike-mongo` on :27019 (throwaway)
- `.env`: `POSTGRES_URL`, `PAYLOAD_SECRET`, `MONGODB_URL` (Mongo branch prefers Mongo when set)
- Probes: `spike-verify.mjs`, `spike-verify-mongo.mjs`; custom endpoint `POST /api/spike-job`; admin user `spike@nlvogel.com`

## Next (per approved plan)

Scaffold the real repo (name = Nick's call) from this demo shape, move
`payload-v4-feedback.md` into its `docs/`, then run `/eng:create-spec` for v1.
