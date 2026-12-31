import { beforeEach, describe, expect, it, vi } from 'vitest'

import { truncateRendered } from './articleToMarkdown'
import { runArticleJob } from './articleWorker'

// Spied, not stubbed: the real worker does every job, except where a test needs one to fail.
vi.mock('./articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob) }
})

let settleNote: typeof import('./settleNote').settleNote
let settleStoredNote: typeof import('./settleNote').settleStoredNote
const kinds = () => vi.mocked(runArticleJob).mock.calls.map(([job]) => job.kind)
const plain = (article: string) => article

beforeEach(async () => {
  vi.resetModules()
  vi.mocked(runArticleJob).mockClear()
  ;({ settleNote, settleStoredNote } = await import('./settleNote'))
})

describe('settleNote', () => {
  it('asks no worker about a note with nothing in it that could be a tag', async () => {
    const markdown = 'a `b` [c](https://example.com) 1 < 2'
    expect(await settleNote({ markdown, html: '<p>x</p>', owner: 'u1' }, plain)).toBe(markdown)
    expect(runArticleJob).not.toHaveBeenCalled()
  })

  it('reads the same note once', async () => {
    const article = { markdown: 'a `<b>`', html: '<p>x</p>', owner: 'u1' }
    expect(await settleNote(article, plain)).toBe('a `<b>`')
    expect(await settleNote(article, plain)).toBe('a `<b>`')
    expect(kinds()).toEqual(['check'])
  })

  it('reads the note as it is cut', async () => {
    // Whole, the struck-out words end after the code. Cut, their mark stays open.
    const html = `<p>one <del><code>&lt;b&gt;</code></del> ${'word '.repeat(20)}</p>`
    const markdown = 'one **`<b> x`** word word word word word word word word word word word word'
    const cut = (article: string) => truncateRendered(article, 57, 'https://e.com/a')
    expect(cut(markdown)).toContain('<b>')
    expect(await settleNote({ markdown, html, owner: 'u1' }, plain)).toBe(markdown)
    const note = await settleNote({ markdown, html, owner: 'u1' }, cut)
    expect(note).toMatch(/^one ~&lt;/)
    expect(note?.length).toBeLessThanOrEqual(57)
  })

  it('leaves what the template itself holds, and counts one more of the same as the article\'s', async () => {
    const inTemplate = (article: string) => `<b>x</b>\n\n${article}`
    expect(await settleNote({ markdown: 'a `<i>`', html: '', owner: 'u1' }, inTemplate)).toBe('<b>x</b>\n\na `<i>`')
    expect(await settleNote({ markdown: 'a <b>', html: '<p>a &lt;b&gt;</p>', owner: 'u1' }, inTemplate)).toBe('<b>x</b>\n\na &lt;b>')
  })

  it('counts a tag of the article as its own where the same one of the template is not read as a tag', async () => {
    // The block that the article leaves open goes on over the end of the template.
    const markdown = 'a ```\n<b>\n\n \n```'
    const note = await settleNote({ markdown, html: '<p>a &lt;b&gt;</p>', owner: 'u1' }, (article) => `${article}\n\n<b>end</b>`)
    expect(note).toBe('a &lt;b>\n\n<b>end</b>')
  })

  it('counts a tag of the article as its own where the same one of the template is cut off', async () => {
    const inTemplate = (article: string) => truncateRendered(`<i>\n\n${article}\n\n</i>`, 90, 'https://e.com/a')
    const markdown = `a </i> ${'word '.repeat(20)}`
    const html = `<p>a &lt;/i&gt; ${'word '.repeat(20)}</p>`
    const note = await settleNote({ markdown, html, owner: 'u1' }, inTemplate)
    expect(note).toMatch(/^<i>\n\na &lt;\/i> word/)
    expect(note).not.toContain('</i>')
  })

  it('leaves what the template holds around, between and after an article that it holds twice', async () => {
    const inTemplate = (article: string) => `<i>${article}</i>\n\n<b>x</b>\n\n${article}\n\n<u>y</u>`
    const markdown = 'one \u{1F600}\n\na `<b>` c'
    expect(await settleNote({ markdown, html: '', owner: 'u1' }, inTemplate)).toBe(inTemplate(markdown))
    const bad = await settleNote({ markdown: 'a <u>', html: '', owner: 'u1' }, inTemplate)
    expect(bad).toBe(inTemplate('a &lt;u>'))
  })

  it('leaves a tag of the template that says whether there is an article', async () => {
    const inTemplate = (article: string) => `<b class="${article ? 'ok' : 'empty'}">x</b>\n\n${article}`
    expect(await settleNote({ markdown: 'a `<i>`', html: '<p>x</p>', owner: 'u1' }, inTemplate)).toBe(inTemplate('a `<i>`'))
  })

  // The article leaves a block open, and the fence of the template's own code ends it.
  const OPEN = 'a ```\nx\n\n \n```'
  const IN_CODE = '```\n<i>\n```'
  it.each([
    ['a long list', `${'- word word\n'.repeat(5_001)}\n${OPEN}`, (article: string) => `${article}\n\n${IN_CODE}`],
    ['a long code block', `\`\`\`\n${'word word\n'.repeat(5_001)}\`\`\`\n\n${OPEN}`, (article: string) => `${article}\n\n${IN_CODE}`],
    ['a table right above', OPEN, (article: string) => `| a |\n| --- |\n${article}\n\n${IN_CODE}`],
    ['carriage returns in the template', OPEN, (article: string) => `a\r\n\r\n${article}\r\n\r\n${IN_CODE.replaceAll('\n', '\r\n')}`],
    ['carriage returns in the why-line', OPEN, (article: string) => `why\r\nso\n\n${article}\n\n${IN_CODE}`],
    ['a comment of a vault', OPEN, (article: string) => `%% why %%\n\n${article}\n\n${IN_CODE}`],
    ['a price in the why-line', OPEN, (article: string) => `50%% off\n\n${article}\n\n${IN_CODE}`],
    ['a formula', OPEN, (article: string) => `$$x$$\n\n${article}\n\n${IN_CODE}`],
    ['an address in the code', OPEN, (article: string) => `${article}\n\n\`\`\`\n[a]: data:b\n\n\`\`\``],
    ['code in a tag that is a comment', OPEN, (article: string) => `${article}\n\n<!--\n${IN_CODE}\n-->`],
    ['a link that reads as a tag once it is broken', '\\', (article: string) => `${article}[a](<img src=x>)`],
    ['a mark that is open before the code', '\\`', (article: string) => `${article} [\`<i>\`~`],
  ])('does not count what the template holds in code as its tag where the template is not sure: %s', async (_, markdown, inTemplate) => {
    expect(await settleNote({ markdown, html: '<p>a x</p>', owner: 'u1' }, inTemplate)).toBe(inTemplate('a x'))
  })

  it('leaves an article as it is under a template with a comment of a vault and tags and links of its own', async () => {
    const inTemplate = (article: string) =>
      `%% why %%\n\n<div><b>x</b></div>\n\n<i>y</i> [o](obsidian://a) <obsidian://b>\n\n[d]: obsidian://c\n\n[p](<obsidian://e f>)\n\n[g]: <obsidian://h i>\n\n${article}`
    expect(await settleNote({ markdown: 'a `b`', html: '<p>x</p>', owner: 'u1' }, inTemplate)).toBe(inTemplate('a `b`'))
  })

  it('leaves the tags of a template that is not sure, and puts the article in as words', async () => {
    const inTemplate = (article: string) => `<b>x</b>\r\n\r\n${article}`
    const article = { markdown: 'a `b`', html: '<p>a <code>b</code></p>', owner: 'u1' }
    expect(await settleNote(article, inTemplate)).toBe(inTemplate('a b'))
  })

  it('has a form for an article that cannot be converted to words', async () => {
    const real = vi.mocked(runArticleJob).getMockImplementation()
    vi.mocked(runArticleJob).mockImplementation(async (job, options) =>
      job.kind === 'words' || !real ? { status: 'failed', reason: 'too long', retryable: false } : real(job, options),
    )
    expect(await settleNote({ markdown: 'a <b> [c](data:d)', html: '<p>x</p>', owner: 'u1' }, plain)).toBe('a &lt;b> [c]&#40;data:d)')
    if (real) vi.mocked(runArticleJob).mockImplementation(real)
  })

  it('does not trust a note that no check can finish', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'timed out', retryable: false })
    expect(await settleNote({ markdown: 'a `<b>`', html: '<p>a <code>&lt;b&gt;</code></p>', owner: 'u1' }, plain)).toBe('a &lt;b>')
  })

  it('says so when the server is too busy to write the article in words', async () => {
    const article = { markdown: 'a <b>', html: '<p>a &lt;b&gt;</p>', owner: 'u1' }
    const real = vi.mocked(runArticleJob).getMockImplementation()
    vi.mocked(runArticleJob).mockImplementation(async (job, options) =>
      job.kind === 'words' || !real ? { status: 'failed', reason: 'busy', retryable: true } : real(job, options),
    )
    expect(await settleNote(article, plain)).toBeUndefined()
    if (real) vi.mocked(runArticleJob).mockImplementation(real)
  })

  it('says so when the server is too busy to tell', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'busy', retryable: true })
    const article = { markdown: 'a `<b>`', html: '<p>x</p>', owner: 'u1' }
    expect(await settleNote(article, plain)).toBeUndefined()
    expect(await settleNote(article, plain)).toBe('a `<b>`')
  })
})

describe('settleStoredNote', () => {
  it('keeps a note that reads as it is meant, and writes the rest out', async () => {
    expect(await settleStoredNote('a `<b>`', '', 'u1')).toBe('a `<b>`')
    expect(await settleStoredNote('a <b>', '', 'u1')).toBe('a &lt;b>')
    expect(await settleStoredNote('<b>x</b> a', '<b>x</b> ', 'u1')).toBe('<b>x</b> a')
  })

  it('writes everything out where the template is not sure', async () => {
    expect(await settleStoredNote('x\r\n\r\na <b>', 'x\r\n\r\n\r\n\r\n`<b>`', 'u1')).toBe('x\r\n\r\na &lt;b>')
    expect(await settleStoredNote('%% c %%\n\na <b>', '%% c %%\n\n\n\n`<b>`', 'u1')).toBe('%% c %%\n\na &lt;b>')
  })
})
