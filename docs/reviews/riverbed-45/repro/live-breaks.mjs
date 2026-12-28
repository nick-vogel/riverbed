// Six breaks, each against this worktree's running app and its real database.
// Usage, from the repo root: PAYLOAD_SECRET=lane-only CRON_SECRET=lane node docs/reviews/riverbed-45/repro/live-breaks.mjs <case>
// Exit 1 while the break is there, 0 once it is fixed.
import { MongoClient, ObjectId } from 'mongodb'
import { chromium } from 'playwright'

import { onExitCleanupFixtures } from '../../../../scripts/_fixture-cleanup.mjs'
import { mongoUrl, requireLane } from '../../../../scripts/lib/lane.mjs'

const { base: BASE, mailpit: MAILPIT } = await requireLane({ server: true, mail: true })
const client = await new MongoClient(mongoUrl()).connect()
const db = client.db()
const tag = `live-breaks-${process.argv[2]}-${Date.now()}`
const cleanup = onExitCleanupFixtures({ feeds: new RegExp(tag), users: new RegExp(tag) })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
await db.collection('rateLimit').deleteMany({})
await db.collection('authOtpCounters').deleteMany({})

const browser = await chromium.launch()
const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })
const page = await context.newPage()

const signIn = async () => {
  const email = `${tag}@riverbed.test`
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' })
  await page.fill('#email', email)
  await page.click('button:text-is("Email me a code")')
  await page.waitForSelector('input[inputmode="numeric"]')
  let otp
  for (let i = 0; i < 20 && !otp; i++) {
    const found = await fetch(`${MAILPIT}/api/v1/search?query=to:${encodeURIComponent(email)}&limit=5`).then((r) => r.json())
    otp = (found.messages ?? []).find((m) => /sign-in code/i.test(m.Subject))?.Subject.match(/code: (\d+)/)?.[1]
    if (!otp) await sleep(300)
  }
  await page.fill('input[inputmode="numeric"]', otp)
  await page.click('button:text-is("Sign in")')
  await page.waitForURL(`${BASE}/reader`)
  return (await db.collection('users').findOne({ email }))._id
}

const seed = async (user, count) => {
  const now = new Date()
  const stamps = { createdAt: now, updatedAt: now }
  const feeds = Array.from({ length: count }, (_, i) => ({
    _id: new ObjectId(),
    title: `Feed ${i}`,
    url: `https://${tag}-${i}.invalid/f`,
    canonicalUrl: `${tag}-${i}.invalid/f`,
    ...stamps,
  }))
  await db.collection('feeds').insertMany(feeds)
  await db.collection('subscriptions').insertMany(feeds.map((f) => ({ user, feed: f._id, folder: null, ...stamps })))
  return feeds
}

const delay = (glob, ms) =>
  page.route(glob, async (route) => {
    await sleep(ms)
    await route.continue()
  })
const alerts = () => page.locator('[role="alert"]').allTextContents()

/** Each case answers { broken, saw }. */
const cases = {
  // Type an email and press the button before the page's scripts arrive.
  'early-press': async () => {
    let arrive
    const scripts = new Promise((r) => (arrive = r))
    await page.route('**/*', async (route) => {
      if (route.request().resourceType() === 'script') await scripts
      await route.continue()
    })
    const posts = []
    page.on('request', (r) => r.url().includes('/app-waitlist') && posts.push(r.postData()))
    await page.goto(`${BASE}/`, { waitUntil: 'commit' })
    const field = page.getByTestId('waitlist-email').first()
    await field.pressSequentially(`${tag}@example.com`)
    await field.press('Enter', { noWaitAfter: true })
    await sleep(700)
    arrive()
    await page.waitForLoadState('networkidle')
    await sleep(800)
    const kept = await field.inputValue({ timeout: 1000 }).catch(() => null)
    return { broken: kept === '' && posts.length === 0, saw: { kept, posts, url: page.url() } }
  },

  'passkey-twice': async () => {
    await signIn()
    const cdp = await context.newCDPSession(page)
    await cdp.send('WebAuthn.enable')
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    })
    await page.goto(`${BASE}/account`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: 'Add passkey' }).click()
    const remove = page.getByRole('button', { name: 'Remove' })
    await remove.waitFor()
    await delay('**/passkey/delete-passkey', 300)
    const answers = []
    page.on('response', (r) => r.url().includes('delete-passkey') && answers.push(r.status()))
    await remove.click()
    await sleep(120)
    await remove.click()
    await sleep(2000)
    const saysFailed = await page.getByText('Removal did not complete. Try again.').count()
    return { broken: answers.includes(200) && saysFailed > 0, saw: { answers, saysFailed, stillListed: await remove.count() } }
  },

  'unsubscribe-twice': async () => {
    await seed(await signIn(), 1)
    await page.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
    await delay('**/api/subscriptions/*', 300)
    await page.getByTestId('unsubscribe').dblclick()
    await sleep(2000)
    const saw = { rows: await page.getByTestId('sub-row').count(), alerts: await alerts() }
    return { broken: saw.rows === 0 && saw.alerts.some((a) => a.includes('Unsubscribe did not complete')), saw }
  },

  'rename-next': async () => {
    await seed(await signIn(), 2)
    await page.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
    await delay('**/api/subscriptions/*', 1200)
    await page.getByRole('button', { name: 'Rename Feed 0' }).click()
    await page.getByTestId('rename-input').fill('First')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Rename Feed 1' }).click()
    await page.getByTestId('rename-input').fill('Second, half typed')
    await sleep(2500)
    const editors = await page.getByTestId('rename-input').count()
    return { broken: editors === 0, saw: { editors } }
  },

  'late-move': async () => {
    const user = await signIn()
    await seed(user, 1)
    const { insertedId } = await db.collection('folders').insertOne({ user, name: 'Tech', createdAt: new Date(), updatedAt: new Date() })
    await page.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
    let sent = 0
    await page.route('**/api/subscriptions/*', async (route) => {
      if (++sent > 1) return route.continue()
      await sleep(1500)
      return route.abort()
    })
    const select = page.getByTestId('move-folder-select')
    await select.selectOption(String(insertedId))
    await select.selectOption(String(insertedId))
    await sleep(3000)
    const saw = { moved: await db.collection('subscriptions').countDocuments({ user, folder: insertedId }), alerts: await alerts() }
    return { broken: saw.moved === 1 && saw.alerts.some((a) => a.includes('Move did not save')), saw }
  },

  // Wait the minute the notice asks for, then press again.
  'refresh-window': async () => {
    const [feed] = await seed(await signIn(), 1)
    await page.goto(`${BASE}/feeds`, { waitUntil: 'networkidle' })
    const press = async () => {
      const answer = page.waitForResponse((r) => r.url().includes(`${feed._id}/refresh`))
      await page.getByTestId('refresh-feed').click()
      const status = (await answer).status()
      await page.getByText('Refreshing…').waitFor({ state: 'detached' })
      return status
    }
    const first = await press()
    await sleep(500)
    const tooSoon = await press()
    const notice = await page.getByTestId('manage-refresh-notice').textContent()
    await sleep(61_000)
    const afterAMinute = await press()
    return { broken: notice.includes('in a minute') && afterAMinute === 429, saw: { first, tooSoon, notice, afterAMinute } }
  },
}

const name = process.argv[2]
if (!cases[name]) throw new Error(`name one case: ${Object.keys(cases).join(', ')}`)
const { broken, saw } = await cases[name]()
console.log(`${broken ? 'BROKEN' : 'ok'} ${name} ${JSON.stringify(saw)}`)
await browser.close()
await client.close()
await cleanup?.()
process.exit(broken ? 1 : 0)
