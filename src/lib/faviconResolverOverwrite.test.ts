import type { Payload } from 'payload'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Domain } from '@/payload-types'

// Item 20 of `docs/payload-v4-feedback.md`, guarded. `revalidateDomain` replaces
// a favicon's bytes on the doc that already owns them, and Payload's default
// (`overwriteExistingFiles: false`) writes the replacement to `<domain>-1.ico`,
// deletes `<domain>.ico` and repoints the doc. Every favicon URL already
// rendered into a sidebar then 404s until that client re-reads. The defect is
// still present on `payload@4.0.0-canary.27`: `dist/uploads/docWithFilenameExists.js`
// queries `filename equals <name>` with no document id to exclude, so on UPDATE
// the only document it can match is the one being written.
//
// WHY A GUARD IS NEEDED AT ALL. Deleting the flag exits 0 everywhere else.
// `tsc --noEmit` passes, and `scripts/gate-favicons.mjs` leg (e) re-reads the
// URL from a fresh `GET /domains/<id>` before it fetches the bytes, so it
// FOLLOWS a rename rather than failing on one. That gate now also asserts the
// URL is unchanged across the replacement, which is the end-to-end witness; this
// test is the fast one, and it is the only signal that runs in CI.
//
// WHAT THIS CANNOT OBSERVE. The Payload stand-in below is a model, not the Local
// API: it records the arguments and renames nothing, so the rule is observed here
// as what the resolver ASKS FOR, never as the filename Payload would produce.
// Leg (e) of `scripts/gate-favicons.mjs` is the covering step.

const fetchBinary = vi.fn()
const fetchPageHtml = vi.fn()

vi.mock('./feedFetcher', () => ({
  FAVICON_TIMEOUT_MS: 3_000,
  fetchBinary: (...args: unknown[]) => fetchBinary(...args),
  fetchPageHtml: (...args: unknown[]) => fetchPageHtml(...args),
}))

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

type UpdateArgs = Record<string, unknown>

const mkPayload = () => {
  const updates: UpdateArgs[] = []
  const payload = {
    update: async (args: UpdateArgs) => {
      updates.push(args)
      return { id: args.id }
    },
  } as unknown as Payload
  return { payload, updates }
}

const aDomain = (over: Partial<Domain> & Pick<Domain, 'id' | 'domain'>): Domain =>
  ({
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...over,
  }) as Domain

let faviconResolver: typeof import('./faviconResolver')

beforeEach(async () => {
  fetchBinary.mockReset()
  fetchPageHtml.mockReset()
  faviconResolver = await import('./faviconResolver')
})

describe('a favicon keeps its URL when its bytes are replaced', () => {
  it('overwrites the existing file in place when a revalidation returns new bytes', async () => {
    const { payload, updates } = mkPayload()
    fetchBinary.mockResolvedValue({
      buffer: PNG,
      finalUrl: 'https://example.com/favicon.png',
      etag: 'W/"new"',
      lastModified: 'Wed, 10 Sep 2026 00:00:00 GMT',
    })

    await faviconResolver.revalidateDomain(
      payload,
      aDomain({
        id: 'd1',
        domain: 'example.com',
        sourceUrl: 'https://example.com/favicon.ico',
        // Comfortably past the 30-day TTL, so the revalidation is due.
        fetchedAt: '2020-01-01T00:00:00.000Z',
      }),
      'background',
    )

    const withFile = updates.filter((u) => u.file)
    expect(withFile).toHaveLength(1)
    expect(withFile[0]).toMatchObject({
      collection: 'domains',
      id: 'd1',
      file: { name: 'example.com.png' },
      overwriteExistingFiles: true,
    })
  })
})
