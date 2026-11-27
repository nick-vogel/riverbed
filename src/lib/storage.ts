// Single source of truth for cloud upload storage (Cloudflare R2 over the
// S3-compatible API). Imported by both payload.config.ts (adapter registration)
// and the media/domains afterRead hooks, so "is the adapter active" is decided in
// ONE place — the two can't drift apart on the raw env var.
//
// Import-safe on purpose: nothing here throws at module load, so it's usable from
// unit tests. The fail-loud check is `assertCloudStorageConfig()`, called
// explicitly from payload.config.ts at config-build time.

// When S3_BUCKET is set, the adapter also needs these; missing any of them is a
// silent prod breakage (uploads 201 but every URL is wrong, or the PUT targets
// real AWS instead of R2), so we surface it as a startup error.
const REQUIRED_WHEN_ENABLED = ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_URL'] as const

export const isCloudStorageEnabled = Boolean(process.env.S3_BUCKET)

// Pure + testable: which required companions are missing given an env. Returns []
// when the bucket is unset (local-disk mode) or when everything is present.
export const missingCloudStorageEnv = (env: Record<string, string | undefined> = process.env): string[] =>
  env.S3_BUCKET ? REQUIRED_WHEN_ENABLED.filter((k) => !env[k]) : []

export const assertCloudStorageConfig = (): void => {
  const missing = missingCloudStorageEnv()
  if (missing.length) {
    throw new Error(
      `S3_BUCKET is set but cloud storage is misconfigured — missing: ${missing.join(', ')}. ` +
        `Set all of them (see .env.example) or unset S3_BUCKET to use local disk.`,
    )
  }
}

// Pure + testable URL join: strips trailing slashes off the base, inserts the
// collection prefix when present. Filenames already carry any image-size suffix.
export const buildFileURL = (publicBase: string, filename: string, prefix?: string): string =>
  `${publicBase.replace(/\/+$/, '')}/${prefix ? `${prefix}/` : ''}${filename}`

// The `generateFileURL` the storage adapter calls per file/size. R2's S3 API
// endpoint is not publicly readable, so files are served from the bucket's public
// base (a custom domain or r2.dev) instead of the adapter's default endpoint URL.
export const s3FileURL = ({ filename, prefix }: { filename: string; prefix?: string }): string =>
  buildFileURL(process.env.S3_PUBLIC_URL ?? '', filename, prefix)
