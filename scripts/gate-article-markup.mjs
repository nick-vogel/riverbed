// An article shows only the markup an article needs: its text, pictures, tables, code,
// links and video players, and nothing that acts on the page around it.
//
// Two ways in, because both reach the same reading pane:
//   (feed)    a feed and its page on loopback, added, extracted and opened in the reader
//   (stored)  an article that is already in the database, opened in the reader
//
// The rules themselves, one element at a time, are in `src/lib/articleMarkup.test.ts`.
// What is here is what only a browser can answer: what runs, what is on top, what loads,
// and where a link goes.
import { chromium } from 'playwright'

import { cleanupFixtures } from './_fixture-cleanup.mjs'
import { addFeedAndWait, playwrightCall } from './lib/feed-add.mjs'
import { serveFeedFixtures } from './lib/feed-fixture.mjs'
import { assert, clearLoginLimits, failures, gateSetup } from './lib/gate-setup.mjs'
import { mongoUrl, requireLane } from './lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const { api, adminLogin, signInToReader } = gateSetup({ base: BASE, mailpit: MAILPIT })
await clearLoginLimits(mongoUrl())

const stamp = Date.now()
const PROSE = 'This sentence is here so that the page reads as an article, with commas, and with enough words to keep. '.repeat(4)
const PHOTO = 'https://example.com/photo'
const PHOTO_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>'
const VIDEO = 'https://www.youtube.com/embed/abc'

// Each one says its name on the console if the page runs it.
const say = (name) => `console.log('ran:${name}')`
const ACTIVE = {
  image: `<img src="/none.png" onerror="${say('image')}">`,
  drawing: `<svg onload="${say('drawing')}"><circle r="4"/></svg>`,
  frame: `<iframe title="//www.youtube.com/" srcdoc="<script>${say('frame')}</script>"></iframe>`,
  formula: `<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=${say('formula')}&gt;"></table></mtext></math>`,
}
const LINK = `<p>${PROSE}<a id="odd-link" href=" java&#10;script:${say('link')}">An odd link</a></p>`
const FORM = `<form action="https://elsewhere.invalid/"><p>${PROSE}</p><p>${PROSE}</p><button>Send</button></form>`
const COVER = '<svg id="cover" style="position:fixed;inset:0;width:100vw;height:100vh;z-index:99"><rect width="9999" height="9999"/></svg>'
const activeHtml = `<p>${PROSE}</p>${Object.values(ACTIVE).join(`<p>${PROSE}</p>`)}${LINK}${FORM}${COVER}<p>The last line.</p>`

const keptHtml = `
<p>${PROSE}<a href="#title">Jump to the notes</a></p>
<p><a id="same-tab" href="https://example.com/a">Same tab</a> <a id="new-tab" href="https://example.com/b" target="_blank">New tab</a></p>
<figure><img id="photo" alt="A photo" src="${PHOTO}-1.svg" srcset="${PHOTO}-1.svg 1x, ${PHOTO}-2.svg 2x" loading="lazy" width="40" height="40"><figcaption>A caption</figcaption></figure>
<table><thead><tr><th>Name</th><th>Size</th></tr></thead><tbody><tr><td colspan="2">Wide cell</td></tr></tbody></table>
<pre><code>const a = 1 &lt; 2</code></pre>
<iframe src="${VIDEO}" title="A video" width="560" height="315" allowfullscreen></iframe>
${`<p>${PROSE}</p>`.repeat(20)}
<h2 id="title">Notes</h2><p>${PROSE}</p>`

const page_ = (title, body) =>
  `<!doctype html><html><head><title>${title}</title></head><body><article><h1>${title}</h1>${body}</article></body></html>`
const entry = (id, title, link) =>
  `<item><guid isPermaLink="false">${id}-${stamp}</guid><title>${title}</title><link>${link}</link><description>Summary of ${title}</description></item>`

const routes = {}
const feeds = await serveFeedFixtures(routes)
const [ORIGIN] = feeds.origins
routes['/active'] = page_('Active page', activeHtml)
routes['/kept'] = page_('Kept page', keptHtml)
routes['/feed'] = `<?xml version="1.0"?><rss version="2.0"><channel><title>Markup outlet ${stamp}</title><link>${ORIGIN}/</link>${[
  entry('active', 'Active page', `${ORIGIN}/active`),
  entry('kept', 'Kept page', `${ORIGIN}/kept`),
  entry('text', `&lt;/script&gt;&lt;script&gt;${say('title')}&lt;/script&gt;&lt;img src=x onerror=&quot;${say('title')}&quot;&gt; as text`, `javascript:console.log('ran:source')`),
].join('')}</channel></rss>`

const ADMIN = {
  email: process.env.ADMIN_EMAIL || 'matrix-admin@riverbed.test',
  password: process.env.ADMIN_PASSWORD || 'matrix-admin-pw-1',
}
const token =
  (await adminLogin(ADMIN)) ?? (await api('POST', '/users/first-register', { body: { ...ADMIN, name: 'Matrix Admin' } })).json?.token

const browser = await chromium.launch({ headless: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 }, serviceWorkers: 'block' })
  // No request leaves the machine. A picture or a player is answered here.
  const loaded = []
  await ctx.route(/^https:\/\//, (route) => {
    loaded.push(route.request().url())
    if (route.request().url().endsWith('.svg')) return route.fulfill({ contentType: 'image/svg+xml', body: PHOTO_SVG })
    return route.fulfill({ contentType: 'text/html', body: 'a page' })
  })
  const page = await ctx.newPage()
  let ran = []
  page.on('console', (m) => m.text().startsWith('ran:') && ran.push(m.text().slice(4)))

  // The rules are for whoever opens an article. A public page does not carry them.
  const rules = []
  page.on('request', (r) => /\/articleMarkup[.-]/.test(r.url()) && rules.push(r.url()))
  for (const path of ['/', '/demo']) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle' })
    assert(rules.length === 0, `${path} does not fetch the article rules`)
  }
  await page.locator('[data-testid="unread-item"]').first().click({ position: { x: 14, y: 14 } })
  await page.locator('[data-testid="article-content"]').waitFor({ state: 'visible' })
  assert(rules.length > 0, 'an article opened on /demo is shown by the same rules')

  await signInToReader(page, `gate-article-markup-${stamp}@riverbed.test`)
  const added = await addFeedAndWait(playwrightCall(ctx.request, BASE), `${ORIGIN}/feed`)
  assert(added.ok, 'the loopback feed was added', added.error)
  const { docs } = await (await ctx.request.get(`${BASE}/api/items?where[feed][equals]=${added.feedId}&limit=10`)).json()
  const idOf = (title) => docs.find((d) => d.title.includes(title))?.id

  const store = async (title, extractedHtml) =>
    (
      await api('POST', '/items', {
        token,
        body: { feed: added.feedId, guidHash: `markup-${title}-${stamp}`, title, url: `${ORIGIN}/none`, publishedAt: '2026-01-02T00:00:00.000Z', extractionStatus: 'ok', extractedHtml },
      })
    ).json?.doc?.id
  const storedActive = await store('Stored active', activeHtml)
  const storedKept = await store('Stored kept', keptHtml)

  const sheet = page.locator('[data-testid="article-sheet"]')
  const content = sheet.locator('[data-testid="article-content"]')
  const open = async (id, ready = content) => {
    ran = []
    loaded.length = 0
    await page.goto(`${BASE}/reader`, { waitUntil: 'networkidle' })
    await page.locator(`[data-testid="unread-item"][data-item-id="${id}"]`).click({ position: { x: 14, y: 14 } })
    await ready.waitFor({ state: 'visible', timeout: 20_000 })
    // Long enough for an image to fail and a frame to load.
    await page.waitForTimeout(600)
  }

  for (const [way, id] of [['feed', idOf('Active page')], ['stored', storedActive]]) {
    await open(id)
    assert((await content.innerText()).includes('The last line.'), `(${way}) the article's text is shown to its end`)
    assert(ran.length === 0, `(${way}) opening the article runs nothing from it`, ran.join(', '))

    const onTop = await page.evaluate(() => {
      const hit = document.elementFromPoint(innerWidth / 2, 20)
      return hit?.closest('[data-testid="article-content"]') ? 'the article' : 'the page'
    })
    assert(onTop === 'the page', `(${way}) the article stays inside its own box`, `on top of the toolbar: ${onTop}`)

    ran = []
    await content.getByText('An odd link').evaluate((el) => el.click())
    await page.waitForTimeout(300)
    assert(ran.length === 0, `(${way}) a link whose address is not a web address does nothing`, ran.join(', '))

    const forms = await content.locator('form, button, input').count()
    assert(forms === 0, `(${way}) an article holds no form`, `${forms} form elements`)
  }

  for (const [way, id] of [['feed', idOf('Kept page')], ['stored', storedKept]]) {
    await open(id)
    const photo = await content.locator('img[alt="A photo"]').evaluate((el) => ({
      drawn: el.complete && el.naturalWidth > 0,
      srcset: el.srcset.includes('2x'),
      lazy: el.loading,
    }))
    assert(photo.drawn && photo.srcset && photo.lazy === 'lazy', `(${way}) a picture keeps its sizes and its lazy loading`, JSON.stringify(photo))
    assert(await content.locator('figure figcaption').isVisible(), `(${way}) a figure keeps its caption`)
    assert((await content.locator('td').first().evaluate((el) => el.colSpan)) === 2, `(${way}) a table keeps its cells`)
    assert((await content.locator('pre code').innerText()) === 'const a = 1 < 2', `(${way}) a code block keeps its text`)
    assert(
      loaded.includes(VIDEO) && (await content.locator('iframe').evaluate((el) => el.allowFullscreen)),
      `(${way}) a video player loads and can fill the screen`,
      loaded.join(', '),
    )

    const heading = content.getByRole('heading', { name: 'Notes' })
    const before = (await heading.boundingBox()).y
    await content.getByText('Jump to the notes').click()
    await page.waitForTimeout(400)
    const after = (await heading.boundingBox())?.y
    assert(before > 900 && after < 900 && (await sheet.isVisible()), `(${way}) a link to a heading in the article scrolls to it`, `from ${Math.round(before)} to ${Math.round(after)}`)

    const [tab] = await Promise.all([ctx.waitForEvent('page'), content.getByText('New tab').click()])
    await tab.waitForLoadState()
    const seen = await tab.evaluate(() => ({ opener: window.opener !== null, referrer: document.referrer }))
    assert(tab.url() === 'https://example.com/b' && !seen.opener && seen.referrer === '', `(${way}) a link that opens a tab gives it no way back`, JSON.stringify(seen))
    await tab.close()
    await content.getByText('Same tab').click()
    await page.waitForURL('https://example.com/a')
    assert(true, `(${way}) a plain link still opens in the same tab`)
  }

  // The feed's own fields: a title that holds markup, and an address that is not a web address.
  await open(idOf('as text'), sheet.locator('[data-testid="article-fallback"]'))
  assert((await sheet.locator('h1').innerText()).startsWith('</script><script>'), 'a title that holds markup is shown as text')
  await sheet.locator('a[target="_blank"]').evaluateAll((links) =>
    links.forEach((el) => {
      el.target = ''
      el.click()
    }),
  )
  await page.waitForTimeout(300)
  assert(ran.length === 0, 'a title and a source link from a feed run nothing', ran.join(', '))
} finally {
  await browser.close()
  await feeds.close()
  await cleanupFixtures({ feeds: new RegExp(`^${ORIGIN}/feed`), users: new RegExp(`gate-article-markup-${stamp}`) })
}

if (failures > 0) {
  console.error(`gate-article-markup: ${failures} failure(s)`)
  process.exit(1)
}
console.log('gate-article-markup: all assertions passed')
