import { describe, expect, it } from 'vitest'

import { devTrustedOrigins } from './devTrustedOrigins'

// The point of these is the DOUBLE GATE. Either half alone must not open the
// origin check, because that is what makes this safe to ship at all — the same
// shape `ALLOW_LOOPBACK_FETCH` uses for the SSRF guard.
describe('devTrustedOrigins', () => {
  it('is empty in production even when the env var is set', () => {
    expect(
      devTrustedOrigins({ NODE_ENV: 'production', DEV_TRUSTED_ORIGINS: 'http://192.0.2.10:3000' }),
    ).toEqual([])
  })

  it('is empty outside production when the env var is absent', () => {
    expect(devTrustedOrigins({ NODE_ENV: 'development' })).toEqual([])
  })

  // ⚠ THE CASE THIS FILE SHIPPED WITHOUT, AND THE ONE THAT MATTERS.
  //
  // The guard was written as `if (env.NODE_ENV === 'production') return []` — a
  // DENYLIST. Every test above passes against it, because none of them omits
  // `NODE_ENV`. An unset or misspelled value read as non-production and the
  // origin check opened on the env var alone.
  //
  // Concrete scenario: a deploy that does not bake `NODE_ENV` (a bare
  // `node .output/server/index.mjs` outside the Docker image, which is the only
  // place `ENV NODE_ENV=production` is set) with `DEV_TRUSTED_ORIGINS` still in
  // the environment from device testing. Those origins reach Better Auth's
  // `trustedOrigins` and its CSRF origin check accepts them on any
  // cookie-bearing request.
  //
  // `feedFetcher.ts` removed this exact shape one day earlier for the same
  // reason. These four cases are what stop it coming back.
  it.each([
    ['unset', undefined],
    ['empty', ''],
    ['a typo', 'prod'],
    ['a case mismatch', 'Development'],
  ])('FAILS CLOSED when NODE_ENV is %s, even with the env var set', (_label, nodeEnv) => {
    expect(devTrustedOrigins({ NODE_ENV: nodeEnv, DEV_TRUSTED_ORIGINS: 'http://192.0.2.10:3000' })).toEqual([])
  })

  it('opens for test as well as development, matching LOOPBACK_FETCH_ENVS', () => {
    expect(devTrustedOrigins({ NODE_ENV: 'test', DEV_TRUSTED_ORIGINS: 'http://a.test:3000' })).toEqual([
      'http://a.test:3000',
    ])
  })

  it('parses a comma-separated list outside production', () => {
    expect(
      devTrustedOrigins({
        NODE_ENV: 'development',
        DEV_TRUSTED_ORIGINS: 'http://192.0.2.10:3000,http://198.51.100.20:3000',
      }),
    ).toEqual(['http://192.0.2.10:3000', 'http://198.51.100.20:3000'])
  })

  it('tolerates the spacing and trailing commas a human types', () => {
    expect(
      devTrustedOrigins({
        NODE_ENV: 'development',
        DEV_TRUSTED_ORIGINS: ' http://a.test:3000 , http://b.test:3000 , ',
      }),
    ).toEqual(['http://a.test:3000', 'http://b.test:3000'])
  })

  it('never yields an empty-string origin, which would match nothing and confuse the log line', () => {
    expect(devTrustedOrigins({ NODE_ENV: 'development', DEV_TRUSTED_ORIGINS: ',,' })).toEqual([])
  })
})
