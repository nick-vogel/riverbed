# syntax=docker/dockerfile:1

# Riverbed production image. Shape decided in
# docs/plans/riverbed-v1-phase-6-deploy.md Step 3 — the reasoning, in short:
#
#   * glibc (node:24-bookworm-slim), NOT Alpine/musl. sharp's prebuilt binary and
#     its libvips sidecar are cleanest on glibc; another Payload site lost a deploy day
#     to `sharp` + `libvips-cpp.so` under a tracing build
#     (Knowsmore infra/2026-07-11-sharp-musl-standalone-dokploy.md).
#   * Build IN-IMAGE and ship real node_modules alongside .output, rather than
#     trusting a file tracer. This repo has had two proven trace misses: a partial
#     tslib copy that crashed the built server at boot, and @aws-sdk/* unresolvable
#     from the generated payload.config chunk. The @aws-sdk one is fixed upstream and
#     its workaround is gone (docs/payload-v4-feedback.md). The tslib one is still
#     worked around in vite.config.ts and package.json, and the built server fails
#     without it. The rule stands regardless of those two: sharp is worse still, a
#     native dlopen no JS tracer can follow. Shipping node_modules sidesteps the
#     whole category.
#   * `CMD node .output/server/index.mjs`, from .output/nitro.json
#     (preset: node-server, serverEntry: server/index.mjs). NOT `pnpm start`, which
#     is `vite preview` — a dev preview server that must never be the container
#     command.
#
# NO SECRET is baked into a layer, and the build needs no database. Almost every
# value the app reads is supplied at RUN time (the full contract is in .env.example).
#
# ⚠ The rule is "no SECRET in a layer", not "no build arg". It was written as the
# latter back when nothing needed one, and read as absolute it would break analytics:
# the `build` stage below takes exactly two args, `VITE_OPENPANEL_CLIENT_ID` and
# `VITE_OPENPANEL_API_URL`. Those cannot be run-time values. Vite inlines `VITE_*`
# into the CLIENT BUNDLE at `pnpm build`, so a value set on the Dokploy application
# reaches `process.env` inside the container and never reaches the already-baked
# JavaScript a browser downloads — the site would deploy, look correct, and report
# nothing. Neither is a secret: a public analytics client id and a public API URL,
# both visible in the shipped bundle by design, which is why they are GitHub
# repository *variables* and not secrets. Anything genuinely secret still must not
# come in this way.

# payload@4.0.0-beta.15 declares `engines.node` as `^24.22.3 || >=26.13.1`.
# npm/pnpm only WARN on an engines mismatch, so an older base image builds and
# boots and then fails on whatever newer runtime API Payload actually uses.
FROM node:24.24.0-bookworm-slim AS base
WORKDIR /app

# pnpm lives in its own stage so the RUNNER does not inherit it — the production
# image has no use for a package manager, and shipping one is surface for nothing.
# From npm rather than corepack: the node image's corepack ships signing keys too
# old to verify current pnpm ("Cannot find matching keyid").
FROM base AS pnpm
RUN npm install -g pnpm@10

# ---- deps: the full install, dev dependencies included; the build needs them ----
FROM pnpm AS deps
COPY package.json pnpm-lock.yaml ./
# --ignore-workspace matches CI: this repo is deliberately not a workspace member.
RUN pnpm install --ignore-workspace --frozen-lockfile

# ---- build: compile the app ----
FROM deps AS build
# The two build-time values, per the note at the top of this file. ARG alone is not
# enough — Vite reads `VITE_*` from the process environment, and an ARG is only a
# build-time substitution variable, so each needs an ENV to actually be in the
# environment `pnpm build` runs under. Declared BEFORE `COPY . .` so a change to
# either does not invalidate the source-copy layer's cache more than it must.
#
# Empty is a legal value here on purpose: a local `docker build` with no args still
# works and simply ships analytics inert (`op.ts` constructs `disabled` without a
# client id). Production is protected by scripts/gate-analytics-inlined.mjs in CI,
# not by breaking the build for everyone else.
ARG VITE_OPENPANEL_CLIENT_ID=""
ARG VITE_OPENPANEL_API_URL=""
ENV VITE_OPENPANEL_CLIENT_ID=$VITE_OPENPANEL_CLIENT_ID
ENV VITE_OPENPANEL_API_URL=$VITE_OPENPANEL_API_URL
COPY . .
RUN pnpm build

# ---- prod-deps: the same lockfile, pruned to runtime dependencies ----
# A separate stage rather than an in-place prune, so the runtime tree is resolved
# from the lockfile alone and can never inherit build-stage state. The dev half is
# most of the weight here (remotion, playwright) and none of it is reachable at
# runtime.
FROM pnpm AS prod-deps
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --ignore-workspace --frozen-lockfile --prod

# ---- runner ----
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
# How long a stopping server waits for open requests and running jobs, in seconds. Nitro's
# default is 5. Docker kills the container after 10, so this stays under that (riverbed#126).
ENV SERVER_SHUTDOWN_TIMEOUT=8

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.output ./.output
COPY --chown=node:node package.json ./

# Uploads go to R2 in production (S3_* in .env.example). These directories exist so
# that an environment WITHOUT S3 configured degrades to writable local disk instead
# of crashing on EACCES — Media/Domains resolve their staticDir from process.cwd().
RUN mkdir -p public/media public/favicons && chown -R node:node public

USER node
EXPOSE 3000

# Node 24 has global fetch, so this needs no curl in the image. 127.0.0.1, not
# localhost: the container may resolve localhost to ::1 before the server binds it.
HEALTHCHECK --interval=30s --timeout=5s --start-period=45s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", ".output/server/index.mjs"]
