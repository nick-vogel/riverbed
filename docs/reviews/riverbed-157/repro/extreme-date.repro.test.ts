import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { ArticleCardBody } from '../../../../src/app/_frontend/reader/ArticleCardBody'
import { relativeTime } from '../../../../src/app/_frontend/reader/shared'
import { fetchFeed } from '../../../../src/lib/feedFetcher'

const zone = process.env.TZ
afterEach(() => {
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

const plain = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

const publishedFrom = async (date: string): Promise<string> => {
  const body = `<?xml version="1.0"?><rss version="2.0"><channel><title>Feed</title><link>https://feeds.example.com</link><item><guid>1</guid><link>https://feeds.example.com/1</link><title>Old</title><pubDate>${date}</pubDate></item></channel></rss>`
  const result = await fetchFeed(
    { url: 'https://feeds.example.com/rss', scope: 'background' },
    {
      fetchImpl: async () => new Response(body, { status: 200 }),
      lookup: async () => ({ address: '93.184.216.34' }),
      now: () => 1_000_000,
      sleep: async () => {},
    },
  )
  return result.items![0].publishedAt!
}

it('renders a row whose feed date is the earliest one a Date can hold, west of UTC', async () => {
  const publishedAt = await publishedFrom('-271821-04-20T00:00:00Z')
  process.env.TZ = 'America/New_York'
  const row = () =>
    renderToString(
      createElement(ArticleCardBody, {
        title: 'Old', feedTitle: 'Feed', publishedAt, isRead: false, density: 'condensed', meta: '', source: '', reserveActions: '',
      }),
    )
  expect(row).not.toThrow()
  expect(row()).toContain(plain(publishedAt))
})

it('shows the real day for a feed date in the year 0', async () => {
  const publishedAt = await publishedFrom('0000-02-29T12:00:00Z')
  process.env.TZ = 'UTC'
  expect(relativeTime(publishedAt)).toBe(plain(publishedAt))
})
