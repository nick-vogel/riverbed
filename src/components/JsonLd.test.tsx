// The blog writes its post data for search engines into a script tag. The browser
// ends that tag at the first `</script>`, also inside a post title, and would show
// the rest as text on the page (riverbed#61).

import { JSDOM } from 'jsdom'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { BlogIndex } from './BlogIndex'
import { BlogPost } from './BlogPost'

// The post functions import it for the queries, which no test here runs.
vi.mock('@payload-config', () => ({ default: {} }))

const TITLE = 'Where </script> goes'
const EXCERPT = 'A tag like </script><b>this</b> stays text.'

const post = {
  id: 'p1',
  slug: 'where',
  title: TITLE,
  excerpt: EXCERPT,
  category: 'Notes',
  author: 'Nick',
  authorRole: null,
  dateLabel: 'Dec 28, 2026',
  dateISO: '2026-12-28T00:00:00.000Z',
  dateModifiedISO: '2026-12-28T00:00:00.000Z',
  readMinutes: 1,
  motif: 'river',
  featured: false,
  bodyHtml: '<p>Body</p>',
  ogImageUrl: 'https://riverbed.test/og-default.png',
  url: 'https://riverbed.test/blog/where',
}

it.each([
  ['a post', <BlogPost post={post} />],
  ['the blog index', <BlogIndex posts={[post]} origin="https://riverbed.test" />],
])('%s keeps a title and an excerpt with a closing script tag in the data, and the data off the page', (_name, page) => {
  // The page as a browser reads it.
  const { body } = new JSDOM(renderToStaticMarkup(page)).window.document
  const script = body.querySelector('script[type="application/ld+json"]')!
  script.remove()
  expect(body.textContent).not.toContain('"headline"')
  expect(body.textContent).not.toContain('"description"')

  const data = JSON.parse(script.textContent!)
  expect(data.blogPost?.[0] ?? data).toMatchObject({ headline: TITLE, description: EXCERPT })
})
