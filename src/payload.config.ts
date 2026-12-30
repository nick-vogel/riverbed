import { vercelPostgresAdapter } from '@payloadcms/db-vercel-postgres'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { s3Storage } from '@payloadcms/storage-s3'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import sharp from 'sharp'
import path from 'path'
import { buildConfig, PayloadRequest } from 'payload'
import { fileURLToPath } from 'url'

import { isAdmin } from './access/roles'
import { ApiTokens } from './collections/ApiTokens'
import { CaptureTemplates } from './collections/CaptureTemplates'
import { Domains } from './collections/Domains'
import { FeedAdds } from './collections/FeedAdds'
import { Feeds } from './collections/Feeds'
import { Folders } from './collections/Folders'
import { ItemStates } from './collections/ItemStates'
import { Items } from './collections/Items'
import { MarketingPages } from './collections/MarketingPages'
import { Media } from './collections/Media'
import { OpmlImports } from './collections/OpmlImports'
import { PollOutcomes } from './collections/PollOutcomes'
import { Posts } from './collections/Posts'
import { RefreshOutcomes } from './collections/RefreshOutcomes'
import { Saves } from './collections/Saves'
import { Subscriptions } from './collections/Subscriptions'
import { Users } from './collections/Users'
import { Waitlist } from './collections/Waitlist'
import { defaultLexical } from '@/fields/defaultLexical'
import { health } from './endpoints/health'
import { addFeedHandler, importOpmlHandler, pollFeedsHandler, scopeRefreshHandler } from './lib/jobTasks'
import { PROCESSING_LEASE_MS } from './lib/pollJobRecovery'
import { trackRunningWork } from './lib/runningWork'
import { getServerSideURL } from './utilities/getURL'
import { chooseDbAdapter } from './lib/dbAdapterChoice'
import { assertCloudStorageConfig, isCloudStorageEnabled, s3FileURL } from './lib/storage'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

// Fail loud at config build on a partial cloud-storage config (S3_BUCKET set but
// endpoint / creds / public base missing) rather than 201-ing uploads to the wrong
// place in prod. Uploads otherwise land on the container's ephemeral filesystem and
// 404 after a redeploy, which is the whole reason this storage work exists.
assertCloudStorageConfig()

// Resolved before `buildConfig` so an environment naming no database is a named
// error at boot, not a Postgres pool built from `undefined`. See
// `src/lib/dbAdapterChoice.ts` for the corruption that shape caused.
const dbChoice = chooseDbAdapter()

export default buildConfig({
  admin: {
    importMap: {
      baseDir: path.resolve(dirname),
      // TanStack Start keeps its import map at `src/importMap.js` (there's no
      // Next.js `app/(payload)/admin` folder for the CLI to discover), so point
      // `payload generate:importmap` at it explicitly.
      importMapFile: path.resolve(dirname, 'importMap.js'),
    },
    user: Users.slug,
  },
  editor: defaultLexical,
  db:
    dbChoice.kind === 'mongo'
      ? mongooseAdapter({ url: dbChoice.url })
      : vercelPostgresAdapter({ pool: { connectionString: dbChoice.connectionString } }),
  collections: [Users, Feeds, Domains, Folders, Subscriptions, Items, Saves, CaptureTemplates, OpmlImports, FeedAdds, ItemStates, RefreshOutcomes, PollOutcomes, Media, ApiTokens, MarketingPages, Posts, Waitlist],
  cors: [getServerSideURL()].filter(Boolean),
  // GET /api/health — the container's liveness probe. See src/endpoints/health.ts
  // for why it is registered here rather than as a route file.
  endpoints: [health],
  secret: process.env.PAYLOAD_SECRET || 'supersecretkey',
  // Image resizing left Payload core. The same Sharp build is passed in, and the
  // media sizes that used to live on the collection's `imageSizes` are `variants`
  // here. Request-time resizing stays off, so a file is still the original plus
  // these pre-generated sizes.
  upload: {
    transformers: [
      sharpTransformer({
        sharp,
        collections: {
          media: {
            focalPoint: true,
            variants: [
              { name: 'thumbnail', width: 300 },
              { name: 'square', width: 500, height: 500 },
              { name: 'small', width: 600 },
              { name: 'medium', width: 900 },
              { name: 'large', width: 1400 },
              { name: 'xlarge', width: 1920 },
              { name: 'og', width: 1200, height: 630, position: 'center' },
            ],
          },
        },
      }),
    ],
  },
  // This internal Payload v4 build registers storage adapters on the top-level
  // `storage` config field, not `plugins` (they run before plugins; there's a
  // `migrate-storage-adapters-to-config` codemod for the old shape).
  //
  // The adapter is ALWAYS registered, gated by `enabled` rather than by presence in
  // the array. The hidden `prefix` field is inserted on every configured upload
  // collection whether or not the adapter is enabled, so `generate:types` produces
  // the same output with or without S3 creds (no env-dependent type drift in CI /
  // fresh clones). When `enabled` is false (no S3_BUCKET, i.e. dev) the adapter is
  // inert and uploads stay on each collection's local `staticDir`.
  storage: [
    s3Storage({
      enabled: isCloudStorageEnabled,
      collections: {
        // Public, browser-loaded uploads: read is `anyone` on both, so files are
        // served straight from the public bucket base (no Payload access gate on
        // the file route, which 404s in this Vite/Nitro setup anyway).
        media: { prefix: 'media', disablePayloadAccessControl: true, generateFileURL: s3FileURL },
        domains: { prefix: 'favicons', disablePayloadAccessControl: true, generateFileURL: s3FileURL },
      },
      bucket: process.env.S3_BUCKET || '',
      config: {
        endpoint: process.env.S3_ENDPOINT,
        region: process.env.S3_REGION || 'auto',
        forcePathStyle: true,
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
        },
      },
    }),
  ],
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  jobs: {
    // RECOVERY FOR A CONTAINER KILLED MID-JOB IS NOW PAYLOAD'S, NOT OURS.
    //
    // Until `4.0.0-canary.27` the queue had no lease: `runJobs` claimed a job by
    // setting `processing: true`, nothing ever reset it, and a container killed
    // mid-poll wedged that job forever. This repo carried a hand-rolled fix for
    // it (a heartbeat threaded through every phase of every long task, plus an
    // age-based reclaim). All of that is deleted. Payload now stamps
    // `processingUntil` + `processingToken` when it claims, heartbeats the lease
    // from inside the runner, and treats an expired lease as selectable.
    //
    // The duration is NOT written inline here. It lives beside its derivation in
    // `pollJobRecovery.ts`, where a test pins it against the cron cadence — the
    // same test the deleted workaround carried, retargeted at the mechanism that
    // replaced it. Payload's own default (20 minutes) fails that bound.
    processingLease: { duration: PROCESSING_LEASE_MS },
    access: {
      run: ({ req }: { req: PayloadRequest }): boolean => {
        if (req.user) return true

        const secret = process.env.CRON_SECRET
        if (!secret) return false

        // With no logged-in user, an external cron may authorize with the
        // CRON_SECRET as a bearer token:
        const authHeader = req.headers.get('authorization')
        return authHeader === `Bearer ${secret}`
      },
    },
    // The built-in queue→run split (spiked for OPML) leaves nothing to
    // periodically re-queue pollFeeds. Rather than the untested
    // schedule/handleSchedules cron machinery (Risks: "only queue→run
    // spiked"), the cron-hit /run endpoint self-heals: queue a pollFeeds
    // job iff none is already pending, then fall through to Payload's own
    // runner. Same URL, same access fn, one request does queue-then-run.
    jobsCollectionOverrides: ({ defaultJobsCollection }) => ({
      ...defaultJobsCollection,
      // LOCK THE JOBS TABLE AGAINST AUTHENTICATED USERS.
      //
      // Payload's default access on this collection is "any authenticated
      // user", which is a side door around every endpoint that authorizes a
      // job before queueing it. Phase 3 made that door exploitable: the
      // `scopeRefresh` task carries a bare `userId` in its input and acts on
      // it, so `POST /api/payload-jobs` with someone else's id, followed by a
      // `/run` hit, drove fetches across that user's whole subscription scope
      // and overwrote their `refresh-outcomes` row. The kick endpoint's own
      // 403 was never reached, because the attacker never called it.
      //
      // Nothing legitimate regresses: every internal caller goes through the
      // Local API (`payload.jobs.queue`, `runByID`, the runner itself) with
      // `overrideAccess: true`. Payload 4 defaults that flag to false, so the
      // callers pass it themselves. This
      // only closes the REST surface.
      //
      // `read` is admin-only for the same reason — the table exposed every
      // user's job input and output (`{status, feeds, newItems}`) to anyone
      // logged in.
      access: {
        create: () => false,
        read: isAdmin,
        update: () => false,
        delete: () => false,
      },
      endpoints: (defaultJobsCollection.endpoints || []).map((endpoint) =>
        endpoint.path === '/run'
          ? {
              ...endpoint,
              handler: async (req: PayloadRequest) => {
                const accessFn = req.payload.config.jobs.access?.run ?? ((): boolean => true)
                if (await accessFn({ req })) {
                  // Enqueues a pollFeeds job iff none is pending, then falls through
                  // to Payload's own runner. It no longer reclaims anything: the
                  // processing lease above handles a job whose process died.
                  // `recoverBeforeRun` cannot throw — that is a tested property, not
                  // a hoped-for one — so the fall-through below is unconditional.
                  const { recoverBeforeRun } = await import('./lib/pollJobRecovery')
                  await recoverBeforeRun(req.payload, req)
                }
                // Tracked, because the caller can hang up while the poll still runs, and a
                // server that is told to stop would then see no open request.
                return trackRunningWork(Promise.resolve(endpoint.handler(req)))
              },
            }
          : endpoint,
      ),
    }),
    // Handlers live in `./lib/jobTasks` so they are reachable from vitest.
    // Inline here they could not be tested at all.
    //
    // NO `as never` ON THESE. The handlers take a hand-narrowed `TaskArgs`, and
    // assigning them here unsuppressed is the ONLY thing checking that shape
    // against Payload's own `TaskHandler`. jobTasks.test.ts cannot do it — it
    // builds its args from the same hand-written type, so it would agree with a
    // drifted shape. This repo pins an internal Payload prerelease, so a bump
    // that reshapes the handler args is a live risk; unsuppressed it is a
    // compile error, cast it is green tests and a task that throws on the first
    // cron hit, which stops polling silently.
    tasks: [
      { slug: 'pollFeeds', handler: pollFeedsHandler },
      {
        slug: 'importOpml',
        inputSchema: [{ name: 'importId', type: 'text', required: true }],
        handler: importOpmlHandler,
      },
      {
        // The single-URL sibling of `importOpml`. The input is the `feed-adds`
        // doc id and nothing else: the URL, the post limit and the owner all
        // live on that doc, so the job survives the request that queued it and
        // the doc is also the handle the client polls for the result.
        slug: 'addFeed',
        inputSchema: [{ name: 'addId', type: 'text', required: true }],
        handler: addFeedHandler,
      },
      {
        // Stays on the `default` queue deliberately (phase 3, Step 1). The
        // targeting guarantee AC 14 requires comes from triggering with
        // `runByID`, NOT from a dedicated queue — and staying on `default` is
        // what lets the ordinary cron `/run` recover a wedged kick for free,
        // because a dedicated queue is unreachable by the cron.
        //
        // That recovery used to have two halves, this repo's own reclaim and the
        // cron. The reclaim is gone; the cron half now carries it alone and is
        // sufficient, because Payload's processing lease is what makes the
        // abandoned job selectable again and the cron hit is what runs it.
        slug: 'scopeRefresh',
        inputSchema: [
          { name: 'userId', type: 'text', required: true },
          { name: 'feed', type: 'text' },
          { name: 'folder', type: 'text' },
        ],
        handler: scopeRefreshHandler,
      },
    ],
  },
})
