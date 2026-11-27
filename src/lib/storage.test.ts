import { describe, expect, it } from 'vitest'

import { buildFileURL, missingCloudStorageEnv } from './storage'

describe('buildFileURL', () => {
  it('joins the collection prefix and filename onto the public base', () => {
    expect(buildFileURL('https://images.example.com', 'a.png', 'media')).toBe('https://images.example.com/media/a.png')
  })

  it('strips trailing slashes off the base so there are no double slashes', () => {
    expect(buildFileURL('https://images.example.com//', 'a.png', 'favicons')).toBe(
      'https://images.example.com/favicons/a.png',
    )
  })

  it('omits the prefix segment when no prefix is given', () => {
    expect(buildFileURL('https://images.example.com', 'a.png')).toBe('https://images.example.com/a.png')
  })
})

describe('missingCloudStorageEnv', () => {
  it('reports nothing when the bucket is unset (local-disk mode)', () => {
    expect(missingCloudStorageEnv({})).toEqual([])
  })

  it('lists every required companion when only the bucket is set', () => {
    expect(missingCloudStorageEnv({ S3_BUCKET: 'b' })).toEqual([
      'S3_ENDPOINT',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'S3_PUBLIC_URL',
    ])
  })

  it('reports the single missing companion in an otherwise-complete config', () => {
    expect(
      missingCloudStorageEnv({
        S3_BUCKET: 'b',
        S3_ENDPOINT: 'e',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        // S3_PUBLIC_URL missing — the silent-404 case the guard exists for
      }),
    ).toEqual(['S3_PUBLIC_URL'])
  })

  it('reports nothing when the bucket and all companions are present', () => {
    expect(
      missingCloudStorageEnv({
        S3_BUCKET: 'b',
        S3_ENDPOINT: 'e',
        S3_ACCESS_KEY_ID: 'k',
        S3_SECRET_ACCESS_KEY: 's',
        S3_PUBLIC_URL: 'https://images.example.com',
      }),
    ).toEqual([])
  })
})
