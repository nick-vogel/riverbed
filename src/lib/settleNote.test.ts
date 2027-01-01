import { beforeEach, describe, expect, it, vi } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import { convertArticleHtml, convertArticleToWords, truncateRendered } from './articleToMarkdown'
import { runArticleJob } from './articleWorker'
import { DEFAULT_BODY_TEMPLATE } from './captureDefaults'
import { renderCaptureBody } from './captureTemplate'
import { formsOf } from './feedValues'
import { withoutMarks, withoutSpots } from './noteCheck'

// Spied, not stubbed: the real worker does every job, except where a test needs one to fail.
vi.mock('./articleWorker', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./articleWorker')>()
  return { ...actual, runArticleJob: vi.fn(actual.runArticleJob) }
})

let settleNote: typeof import('./settleNote').settleNote
let settleStoredNote: typeof import('./settleNote').settleStoredNote
let settleValues: typeof import('./settleNote').settleValues
const kinds = () => vi.mocked(runArticleJob).mock.calls.map(([job]) => job.kind)
const plain = (article: string) => article

beforeEach(async () => {
  vi.resetModules()
  vi.mocked(runArticleJob).mockClear()
  ;({ settleNote, settleStoredNote, settleValues } = await import('./settleNote'))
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

  it('leaves what the template holds above, between and below an article that it holds twice', async () => {
    const inTemplate = (article: string) => `<i>z</i>\n\n${article}\n\n<b>x</b>\n\n${article}\n\n<u>y</u>`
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

  const articleWith = (code: string, around = (words: string) => `<p>${words}</p>`) => {
    const html = around(`<code>${code.replace('<', '&lt;')}</code>`)
    return { markdown: convertArticleHtml(html), html, owner: 'u1' }
  }
  const IN_LIST = (words: string) => `<ol start="2"><li>${words}</li></ol>`

  // In each of these some reader goes on with the text of the template into the code of the article.
  it.each([
    ['a list from 2 below the line of a heading with a space after it', 'a\n=== \n', articleWith('b== <i>', IN_LIST)],
    ['a list from 2 below a line with only a tab', '*a\n\t\n', articleWith('b* <i>', IN_LIST)],
    ['a list from 0 below a line with only a tab', '*a\n\t\n', articleWith('b* <i>', (words) => `<ol start="0"><li>${words}</li></ol>`)],
    ['a code block in a list from 2 below a line with only a tab', 'a\n\t\n', articleWith('', () => '<ol start="2"><li><pre>&lt;i&gt;</pre></li></ol>')],
    ['a strong mark twice with emphasis between', '**a *b **c** d** e*f ', articleWith('g* <i>')],
    ['emphasis twice with a strong mark between', '*a **b *c* d* e**f ', articleWith('g* <i>')],
    ['an address in angle brackets that ends emphasis', '_a *b <https://example.com/_> c*d ', articleWith('e* <i>')],
    ['an address in angle brackets that ends a highlight', '==a *b <https://example.com/==> c*d ', articleWith('e* <i>')],
    ['an address in angle brackets with a mark in it', '[see <https://example.com/_> ', articleWith('a_ <i>')],
    ['an address in angle brackets with a highlight in it', '[see <https://example.com/==> ', articleWith('a== <i>')],
    ['math in the title of a definition by indent', "[a]: /b\n    [c]: /b\n'$'\n", articleWith('$ <i>')],
    ['emphasis in the title of a definition by indent', "[a]: /b\n    [c]: /b\n'*'\n", articleWith('* <i>')],
    ['a mark on a line by indent', ' \t_a\n', articleWith('b_ <i>')],
    ['a mark in the label of a definition with words after it', '[_a]: /b_ c\na ', articleWith('_<i>')],
    ['a mark in the label of a definition', '[_a]: /b_\\_\n(\nb ', articleWith('_ <i>')],
    ['emphasis over a line with only a tab', '_a_ b*\n\t\nc ', articleWith('* <i>')],
    ['a highlight in the line of a heading', 'a\n=== \nb ', articleWith('c== <i>')],
    ['a definition with no address yet, over empty lines', '[a]:\n\n\n', articleWith('', () => '<pre>&lt;i&gt;</pre>')],
    ['a definition whose address is open, over an empty line', '[a]: /b\n[c]: <1 d]\n\n', articleWith('', () => '<pre>e>\n&lt;i&gt;</pre>')],
    ['a definition whose title is open, over an empty line', '[a]: /b "c\n\n', articleWith('', () => '<pre>d"\n&lt;i&gt;</pre>')],
    ['a definition whose title in brackets is open, over an empty line', '[a]: /b (c\n\n', articleWith('', () => '<pre>d)\n&lt;i&gt;</pre>')],
    ['a definition whose title in other quotes is open, over an empty line', "[a]: <b> 'c\n\n", articleWith('', () => "<pre>d'\n&lt;i&gt;</pre>")],
    ['a definition whose label is open, over an empty line', '[a \\] b\n\n', articleWith('', () => '<pre>[c]: /d\n&lt;i&gt;</pre>')],
  ])('puts an article in as words where the template leaves something open: %s', async (_, above, article) => {
    expect(article.markdown).toContain('<i>')
    const inTemplate = (content: string) => `${above}${content}`
    const withWhy = (content: string) =>
      renderCaptureBody('why: {{why}}{{content}}', {
        title: 'a', url: '/a', source: 'a', published: '', savedAt: '', extraction: 'ok', why: `so\n\n${above}`, content,
      }).markdown
    for (const render of [inTemplate, withWhy]) {
      const note = await settleNote(article, render)
      expect(note).toContain(render('').trimEnd())
      expect(note).toContain('&lt;i>')
      expect(note).not.toContain('<i>')
      expect(note).not.toContain('`')
    }
  })

  it('puts the article in as words in a cell with an address that ends the cell', async () => {
    const inTemplate = (article: string) => `| *a <https://example.com/|> b*c ${article} |\n| --- |`
    expect(await settleNote(articleWith('d* <i>'), inTemplate)).toBe(inTemplate('d\\* &lt;i>'))
  })

  // An article alone can write each of these, and some reader ends one of its marks in the code.
  it.each([
    ['a highlight that ends in emphasis', '<p>x ==a <i>==b</i> <code>c_ &lt;i&gt;</code></p>'],
    ['a highlight that ends in a strong word', '<p>a ==b<b>==</b>c<code>* &lt;i&gt;</code></p>'],
    ['a bracket in emphasis, and a link that ends in code', '<p><i>a [b</i> c <code>](/d) &lt;i&gt;</code> <code>e_ &lt;i&gt;</code></p>'],
    ['a link in the words of another, whose address ends in code', '<p><a href="/c"><b>a [b</b>c](<code>d ) &lt;i&gt;</code></a></p>'],
    ['a tag in emphasis, with a sign in code that ends it', '<p><i>a &lt;b</i> c <code>x-&gt;y_ &lt;i&gt;</code></p>'],
    ['a strong mark twice with a highlight between', '<p><b>==a<b> b </b>c </b><code>* &lt;i&gt;</code></p>'],
    ['strong words twice in other strong words', '<p><b>a <b>b</b> <b>c</b> d</b>e <code>f* &lt;i&gt;</code></p>'],
    ['emphasis that starts in a tag of a vault', '<p>#<i>a b</i> c <code>d_ &lt;i&gt;</code></p>'],
    ['a link that is a footnote of a vault, with a mark in its address', '<p>a^<a href="/b_c">1</a> d <code>e_ &lt;i&gt;</code></p>'],
  ])('puts an article in as words where its own words leave something open: %s', async (_, html) => {
    const inDefault = (content: string) =>
      renderCaptureBody(null, {
        title: 'a', url: '/a', source: 'a', published: '', savedAt: '', extraction: 'ok', why: 'b', content,
      }).markdown
    const markdown = convertArticleHtml(html)
    expect(markdown).toContain('<i>')
    const note = await settleNote({ markdown, html, owner: 'u1' }, inDefault)
    expect(note).toContain('&lt;i>')
    expect(note).not.toContain('<i>')
  })

  const WITH_CODE = { markdown: 'a `<b>`', html: '<p>a <code>&lt;b&gt;</code></p>', owner: 'u1' }

  it.each([
    ['at the start of the note', ''],
    ['below an empty first line', '\n'],
    ['below an empty line', 'why: a\n\n'],
    ['below more than one', '# a\n\n\n'],
    ['below an empty line under a definition', "[a]: /b\n    [c]: /b\n'$'\n\n"],
    ['below an empty line under a definition with a title', '[a]: /b "c"\n\n'],
    ['below an empty line under the properties of the note', '---\ntags: a\n---\n\n'],
    ['below an empty line under a link and a task', '[a](/b) [ ] c\n\n'],
    ['below an empty line under a picture sign, which is two units long', '\u{1F600}\n\n'],
  ])('leaves the code of an article that is a block of its own: %s', async (_, above) => {
    const inTemplate = (article: string) => `${above}${article}\n\nend`
    expect(await settleNote(WITH_CODE, inTemplate)).toBe(inTemplate('a `<b>`'))
  })

  it.each([
    ['beside a label', 'content: '],
    ['right below a line', 'why: a\n'],
    ['in a quote', '# a\n\n> '],
    ['by indent', '# a\n\n '],
    ['below a line with a space', 'a\n \n'],
    ['below a line with a tab', 'a\n\t\n'],
    ['below a first line with a space', ' \n'],
  ])('puts an article that is no block of its own in as words: %s', async (_, above) => {
    const inTemplate = (article: string) => `${above}${article}`
    expect(await settleNote(WITH_CODE, inTemplate)).toBe(inTemplate('a &lt;b>'))
  })

  it.each([
    ['at the end of the note', ''],
    ['above the last line end', '\n'],
    ['above two line ends', '\n\n'],
    ['above an empty line', '\n\nend'],
    ['above an empty line and the line of a heading', '\n\n=== \nend'],
  ])('leaves the code of an article with nothing right below it: %s', async (_, below) => {
    const inTemplate = (article: string) => `# a\n\n${article}${below}`
    expect(await settleNote(WITH_CODE, inTemplate)).toBe(inTemplate('a `<b>`'))
  })

  it.each([
    ['beside words', ' end'],
    ['right above a line', '\nend'],
    ['above a line with a space', '\n \nend'],
    ['above a line with a tab', '\n\t\nend'],
    ['above the line of a heading', '\n=== \nend'],
  ])('puts an article with text right below it in as words: %s', async (_, below) => {
    const inTemplate = (article: string) => `# a\n\n${article}${below}`
    expect(await settleNote(WITH_CODE, inTemplate)).toBe(inTemplate('a &lt;b>'))
  })

  it.each([
    ['a line with only a tab', '\n\t\n'],
    ['the line of a heading with a space after it', '\n=== \n'],
  ])('puts an article in as words where it leaves a mark open above code of the template: %s', async (_, between) => {
    const html = '<p>~~b</p>'
    const inTemplate = (article: string) => `${article}${between}b \`c~~ <i>\``
    expect(await settleNote({ markdown: convertArticleHtml(html), html, owner: 'u1' }, inTemplate)).toBe(inTemplate('&#126;&#126;b'))
  })

  it.each([
    ['a formula', '<p>x <code>$</code></p>', '\nb `$ <i>`', 'x &#36;'],
    ['a price', '<p>a $5</p>', '\nb `$ <i>`', 'a &#36;5'],
    ['a comment of a vault', '<p>%% a</p>', '\n\nb `%% <i>`', '&#37;&#37; a'],
    ['a highlight', '<p>x ==a</p>', '\nb `== <i>`', 'x &#61;&#61;a'],
    ['a mark with a backslash that one sign ends', '<p>~~b</p>', '\nb `c~ <i>`', '&#126;&#126;b'],
    ['a mark at the end of a bare address', '<p><code>https://e.co/a_</code></p>', '\nb `_ <i>`', 'https://e.co/a&#95;'],
    ['a backslash before a mark', '<p>a\\$</p>', '\nb `$ <i>`', 'a\\\\&#36;'],
  ])('leaves no mark in the words of an article that code of the template can end: %s', async (_, html, below, words) => {
    const inTemplate = (article: string) => `${article}${below}`
    expect(await settleNote({ markdown: convertArticleHtml(html), html, owner: 'u1' }, inTemplate)).toBe(inTemplate(words))
  })

  it('leaves the marks in the words of an article where the template holds no tag', async () => {
    const html = '<p>a &lt;i&gt; costs $5, ==b 100%% ~c</p>'
    const inTemplate = (article: string) => `content: ${article}\nb \`$\``
    const note = await settleNote({ markdown: 'a `<i>`', html, owner: 'u1' }, inTemplate)
    expect(note).toBe(inTemplate('a &lt;i> costs $5, ==b 100%% ~c'))
  })

  it.each([
    ['a price', '$5', 'b `$ <i>`'],
    ['a mark with a backslash that one sign ends', '~~x', 'b `c~ <i>`'],
    ['a mark at the end of a bare address', '<code>https://e.co/a_</code>', 'b `_ <i>`'],
  ])('leaves no mark in the words of an article that are short enough to bring back code of the template that was cut off: %s', async (_, mark, code) => {
    const lines = Array.from({ length: 8 }, (_line, at) => `${' '.repeat(20)}line${at}`).join('\n')
    const html = `<pre>${lines}</pre><p>a <code>&lt;b&gt;</code> ${mark}</p>`
    const markdown = convertArticleHtml(html)
    const inTemplate = (content: string) => `${content}\n${`${'pad '.repeat(15)}\n`.repeat(2)}${code}`
    const marker = '\n\n[Truncated. Full article at https://e.com/a]'
    const cut = (content: string) => truncateRendered(inTemplate(content), markdown.length + 70 + marker.length, 'https://e.com/a')
    expect(cut(markdown)).toMatch(/pad \n\n\[Truncated\. [^\n]*$/)
    const words = withoutSpots(convertArticleToWords(html))
    expect(await settleNote({ markdown, html, owner: 'u1' }, cut)).toBe(inTemplate(withoutMarks(words)))
  })

  it('leaves the marks in the words of an article that are long enough to cut off the tag of the template', async () => {
    const html = `<p>${'&lt;b&gt; '.repeat(20)}costs $5</p>`
    const markdown = `${'`<b>` '.repeat(20)}costs $5`
    const inTemplate = (content: string) => `${content}\n${'pad '.repeat(30)}\nb \`$ <i>\``
    const words = withoutSpots(convertArticleToWords(html))
    const cut = (content: string) => truncateRendered(inTemplate(content), inTemplate(markdown).length, 'https://e.com/a')
    expect(cut(markdown)).toContain('<i>')
    expect(words.length).toBeGreaterThan(markdown.length)
    const note = await settleNote({ markdown, html, owner: 'u1' }, cut)
    expect(note).toBe(cut(words))
    expect(note).toContain('costs $5')
  })

  // The line that the cut adds can reach past the place where the whole article would have ended.
  it.each([1, 2, 20, 60])('leaves the code of an article that is cut %i characters before its end, above a long text', async (left) => {
    const article = { ...WITH_CODE, markdown: `a \`<b>\` ${'word '.repeat(40)}end` }
    const inTemplate = (content: string) => `# a\n\n${content}\n\n${'more '.repeat(40)}`
    const marker = '\n\n[Truncated. Full article at https://e.com/a]'
    const cap = '# a\n\n'.length + article.markdown.length - left + marker.length
    const cut = (content: string) => truncateRendered(inTemplate(content), cap, 'https://e.com/a')
    const note = await settleNote(article, cut)
    expect(note).toBe(cut(article.markdown))
    expect(note).toContain('`<b>`')
    expect(note).toMatch(/\n\n\[Truncated\. [^\n]*$/)
  })

  it('puts the article in as words below properties of the note that are open', async () => {
    const inTemplate = (article: string) => `---\ntags: a\n\n${article}`
    const article = articleWith('', () => '<pre>---\n&lt;i&gt;</pre>')
    expect(await settleNote(article, inTemplate)).toBe(inTemplate('\\---  \n&lt;i>'))
  })

  it('does not read a template over and over for a definition that is open', async () => {
    const above = `${'[a]: <b\n'.repeat(100_000)}>\n\n`
    let note: string | undefined
    const took = await cpuMs(async () => {
      note = await settleNote(WITH_CODE, (article) => `${above}${article}`)
    })
    expect(note).toMatch(/&lt;b>$/)
    expect(took).toBeLessThan(ONE_PASS_MS)
  })

  it('leaves the code of a long article that the template holds twice', async () => {
    const inTemplate = (article: string) => `${article}\n\n${article}`
    const article = { ...WITH_CODE, markdown: `${'word word\n\n'.repeat(3_000)}a \`<b>\`` }
    expect(await settleNote(article, inTemplate)).toBe(inTemplate(article.markdown))
  })

  it('looks at each place where the template holds the article', async () => {
    const inTemplate = (article: string) => `${article}\n\n${article}${article}`
    expect(await settleNote(WITH_CODE, inTemplate)).toBe(inTemplate('a &lt;b>'))
  })

  it('leaves the code of an article with no such place in it, wherever it stands', async () => {
    const inTemplate = (article: string) => `content: ${article}`
    expect(await settleNote({ markdown: 'a `b`', html: '<p>x</p>', owner: 'u1' }, inTemplate)).toBe('content: a `b`')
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

describe('the title, the feed name and the address in a note', () => {
  const PLAIN = { title: 'A page', url: 'https://example.com/a', source: 'Feed' }
  type Values = typeof PLAIN
  const renderOf = (template: string, values: Values, { why = 'b', cap = 100_000 } = {}) =>
    (content: string, { title, url, source } = values) =>
      truncateRendered(renderCaptureBody(template, { title, url, source, published: '', why, savedAt: '', extraction: 'ok', content }).markdown, cap, values.url)
  const settle = (template: string, given: Partial<Values>, { html = '', ...around }: { html?: string; why?: string; cap?: number } = {}) => {
    const values = { ...PLAIN, ...given }
    return settleNote({ markdown: html && convertArticleHtml(html), html, owner: 'u1', values }, renderOf(template, values, around))
  }
  const headerOf = ({ title, url, source }: Values) => `title: ${title}\nurl: ${url}\nsource: ${source}\n`
  const WITH_CODE = '<p>one <code>b* &lt;i&gt;</code></p>'

  it.each(['AT&T', 'a < b', '5 > 3', '$5', 'C*', 'a `b', '[1] and (2)', "It's 50% \"off\"", '__init__.py', 'Note: x = a: b', '#1 C# tip!', 'Top [video]: this', '- a', '%% and $$'])(
    'leaves an ordinary title and feed name as they are in the default template: %s',
    async (title) => {
      const values = { ...PLAIN, title, source: title }
      expect(await settle(DEFAULT_BODY_TEMPLATE, values)).toContain(headerOf(values))
      if (!/%%|\$\$/.test(title)) expect(await settle(DEFAULT_BODY_TEMPLATE, values, { html: WITH_CODE })).toContain(`${headerOf(values)}published: \nextraction: ok\nwhy: b\n\none \`b* <i>\``)
    },
  )

  it('leaves a title with no bracket as it is above an article with a definition in its code', async () => {
    const html = '<p>one <code>[a]: data:b</code></p>'
    expect(await settle(DEFAULT_BODY_TEMPLATE, { title: 'C* for $5' }, { html })).toContain('title: C* for $5\n')
  })

  it.each([
    ['https://example.com/a_b?c=d&e=f*g~h$i#j'],
    ['https://commons.wikimedia.org/wiki/File:A_b.jpg'],
    ['javascript:a'],
    ['example.com:80/a'],
    ['obsidian://open?vault=a', 'obsidian&#58;//open?vault=a'],
    ['file:///a', 'file&#58;///a'],
  ])('leaves an address readable where nothing makes a link of it, and another scheme with a colon that no editor does: %s', async (url, written = url) => {
    expect(await settle(DEFAULT_BODY_TEMPLATE, { url }, { html: WITH_CODE })).toContain(headerOf({ ...PLAIN, url: written }))
  })

  it('leaves no address of another scheme as plain text, in any form of the values and in an article', async () => {
    const words = 'See file:///a, .file:b and _file:c'
    const values = { title: words, source: words, url: '//e.co/?(file:///a)' }
    for (const form of formsOf(values)) expect(Object.values(form).join(' ')).not.toMatch(/file:[\w/]/)
    for (const form of formsOf({ ...values, url: 'https://e.co/(file:/a' })) expect(form.url).not.toMatch(/(?:\(|&#58;.*)file:/)
    expect(await settle('{{content}}', {}, { html: '<p>See file:///a</p>' })).toBe('See file\\:///a')
    const kept = { markdown: 'See file:///a and `file:///b`', html: null, owner: 'u1' }
    expect(await settleNote(kept, plain)).toBe('See file\\:///a and `file:///b`')
  })

  it('leaves no formula in which a value, an article or the line of the cut makes a link', async () => {
    const link = '\\href{file:///a}{b}'
    const written = '$&#92;href{file&#58;///a}{b}$'
    expect(await settle(DEFAULT_BODY_TEMPLATE, { title: `$${link}$`, source: `$${link}$` })).toContain(headerOf({ ...PLAIN, title: written, source: written }))
    expect(await settle(DEFAULT_BODY_TEMPLATE, {}, { html: `<p>$a<code>${link}</code>b$</p>` })).toContain('$a\\\\href{')
    expect(await settle(DEFAULT_BODY_TEMPLATE, {}, { html: `<p>a <code>${link}</code></p>` })).toContain(`a \`${link}\``)
    const cut = await settle(DEFAULT_BODY_TEMPLATE, { url: `https://e.co/?$${link}$` }, { html: `<p>${'word '.repeat(200)}</p>`, cap: 500 })
    expect(cut).toContain('[Truncated. ')
    expect(cut).not.toContain('\\href')
  })

  it('leaves the code of an article as it is below a formula with a link in the why-line', async () => {
    const why = '$\\href{https://e.co}{b}$'
    expect(await settle(DEFAULT_BODY_TEMPLATE, {}, { why, html: WITH_CODE })).toContain(`why: ${why}\n\none \`b* <i>\``)
  })

  it.each([
    ['a <i> b', 'a &lt;i> b'],
    ['a [x](data:a) b', 'a [x]&#40;data:a) b'],
    ['a [x]: data:a', 'a [x]&#58; data:a'],
    ['<i> costs $5', '&lt;i> costs $5'],
  ])('writes a tag or a link to somewhere else as words, and the rest as it is: %s', async (value, written) => {
    expect(await settle(DEFAULT_BODY_TEMPLATE, { title: value })).toContain(headerOf({ ...PLAIN, title: written }))
    expect(await settle(DEFAULT_BODY_TEMPLATE, { source: value }, { html: WITH_CODE })).toContain(headerOf({ ...PLAIN, source: written }))
  })

  it.each([
    ['a tag', DEFAULT_BODY_TEMPLATE, 'https://e.co/<i>?a=b&c_d', 'https://e.co/%3Ci%3E?a=b&c%5Fd'],
    ['a link', DEFAULT_BODY_TEMPLATE, 'https://e.co/[x](data:a)', 'https://e.co/%5Bx%5D%28data:a%29'],
    ['another scheme in a link', '{{url}} [t]({{url}})', 'javascript:a(1)', 'javascript%3Aa%281%29'],
    ['another scheme with an entity in it', '{{url}} [t]({{url}})', 'java&#115;cript&colon;a', 'java%26#115;cript%26colon;a'],
    ['another scheme in angle brackets', '{{url}} <{{url}}>', 'obsidian://a', '&#37;6Fbsidian&#37;3A//a'],
    ['another scheme in a picture', '{{url}} ![t]({{url}})', 'data:a', 'data%3Aa'],
    ['another scheme in a tag', '{{url}} <a href="{{url}}">t</a>', 'data:a', 'data%3Aa'],
    ['a quote in a tag', '{{url}} <a href="{{url}}">t</a>', 'https://e.co/" onclick="a', 'https://e.co/%22%20onclick=%22a'],
    ['a name for a tag', '{{url}} <{{url}}>', 'img src=x', '&#37;69mg&#37;20src=x'],
    ['an attribute in a block of HTML', '<p>Source: <{{url}}></p>', 'https://e.co/onmouseover=location=/javascript:a', 'https://e.co/onmouseover%3Dlocation=/javascript:a'],
    ['an attribute behind its query in a block of HTML', '<p>Source: <{{url}}></p>', 'https://e.co/?a/onmouseover=b', 'https://e.co/?a/onmouseover%3Db'],
    ['an attribute behind a slash of the template', '<p><https://archive.example/{{url}}></p>', 'onmouseover=location=/javascript:a', 'onmouseover%3Dlocation=/javascript:a'],
    ['an attribute in a tag', '<p><a {{url}}>t</a></p>', 'onmouseover=location=/javascript:a', 'onmouseover%3Dlocation=/javascript:a'],
    ['only the signs of its query', '<p>Source: <{{url}}></p>', 'https://e.co/item?id=1&v=a', 'https://e.co/item?id=1&v=a'],
  ])('writes an address with percent signs where it holds %s', async (_, template, url, written) => {
    expect(await settle(template, { url })).toContain(renderOf(template, { ...PLAIN, url: written })(''))
  })

  it.each([
    ['a link over two values', '{{title}}{{source}}', { title: 'a [x](', source: 'data:a)' }, 'a &#91;x&#93;(data:a)'],
    ['a link over a title and an address', '{{title}}{{url}}', { title: 'a [x](', url: 'data:a' }, 'a [x](data%3Aa'],
    ['a tag over two values', '{{title}}{{source}}', { title: 'a <', source: 'i>' }, 'a &#60;i&#62;'],
    ['an address over two values', '[t]({{source}}{{title}})', { source: 'java', title: 'script:a' }, '[t](&#37;6Aava&#37;73cript&#37;3Aa)'],
    ['a scheme before a colon of the template', '[t]({{source}}:{{title}})', { source: 'data', title: 'a' }, '[t](&#37;64ata:&#37;61)'],
    ['a scheme with a space before it', '[t]({{source}}:{{title}})', { source: ' data', title: 'a' }, '[t]( &#37;64ata:&#37;61)'],
    ['a name for a tag of the template','</{{title}}>', { title: 'b' }, '</&#37;62>'],
    ['the words of a link', '[{{title}}]({{url}})', { title: 'a](data:b) [c' }, '[a]&#40;data:b) [c](https://example.com/a)'],
    ['an address in a tag', '<a href="{{title}}">t</a>', { title: 'data:a' }, '<a href="&#37;64ata&#37;3Aa">t</a>'],
    ['a quote in a tag', '<a title="{{title}}">t</a>', { title: 'a" onclick="b' }, '<a title="a&#34; onclick&#61;&#34;b">t</a>'],
    ['words in a tag that only look like an address', '<a title="{{title}}">t</a>', { title: 'Note: it' }, '<a title="Note: it">t</a>'],
    ['the end of a comment', '<!-- {{title}} -->', { title: '--> a' }, '<!-- &#45;-&#62; a -->'],
    ['a definition for words of the title', '{{title}}\n\n[x]: obsidian://a', { title: 'a [x]' }, 'a &#91;x&#93;\n\n[x]: obsidian://a'],
    ['a list above a code block', '{{title}}\n\n    <i>', { title: '- a' }, '&#45; a\n\n    <i>'],
    ['a code block', '{{title}}\n\n`<i>`', { title: '```' }, '&#96;&#96;&#96;\n\n`<i>`'],
    ['a comment of a vault', '{{title}}\n\n`<i>`', { title: 'a %% b' }, 'a &#37;&#37; b\n\n`<i>`'],
    ['the end of a comment that starts above an empty line', '<!--\n\n{{title}}\n\n<i>\n\n-->', { title: 'a -->' }, '<!--\n\na --&#62;\n\n<i>\n\n-->'],
    ['an address in a block that is read as a tag', '<pre>\n\n{{title}}\n\n</pre>', { title: '<https://e.co onclick=a>' }, '<pre>\n\n&#60;https&#58;//e.co onclick&#61;a&#62;\n\n</pre>'],
    ['a mark below a comment of a vault that is open', '%%***\n\n**{{title}}\n\n`<i>`', { title: 'a```~b' }, '%%***\n\n**a&#96;&#96;&#96;&#126;b\n\n`<i>`'],
    ['a backtick in the first line of a code block', '```{{title}}\n\n<i>\n\n```', { title: 'a`b' }, '```a&#96;b\n\n<i>\n\n```'],
    ['a bracket that the template leaves open', '[{{title}}\n\n<i>\n\n[b]: /c', { title: 'a] b' }, '[a&#93; b\n\n<i>\n\n[b]: /c'],
    ['a code block in a footnote', '[^1]: {{title}}\n\n```\n<i>\n```', { title: '```a' }, '[^1]: &#37;60&#96;&#96;a\n\n```\n<i>\n```'],
    ['the end of a backslash','{{title}}\\<i>', { title: 'a\\' }, 'a&#92;\\<i>'],
    ['a definition that goes on over a tag of the template', '{{title}}\n\n<i>\n\n{{source}}', { title: '[a', source: 'b]: c' }, '&#91;a\n\n<i>\n\nb&#93;: c'],
    ['a numbered list above a code block', '{{title}}\n\n    <i>', { title: '1. a' }, '1&#46; a\n\n    <i>'],
    ['a sign at its end that is one mark with the next', '{{title}}-> <i>', { title: 'a <!-' }, 'a &#60;!&#45;-> <i>'],
    ['a mail address right before code', '{{source}}`a* <i>`', { source: 'x@e.co' }, 'x&#64;e.co`a* <i>`'],
    ['control signs that some readers end a line at', '{{title}} <i>', { title: 'a\u0085b\u2028c\td' }, 'a b c d <i>'],
    ['an address behind another value in a link', '[t]({{source}}{{url}} `a* <i>`', { source: 'da' }, '[t](&#37;64ahttps&#58;//example.com/a `a* <i>`'],
  ])('writes what is live only with the text beside it as words: %s', async (_, template, given, note) => {
    expect(await settle(template, given)).toBe(note)
  })

  it.each([
    ['C* b', '`a* <i>`', 'C&#42; b'],
    ['a_ b', '`a_ <i>`', 'a&#95; b'],
    ['$5', '`$ <i>`', '&#36;5'],
    ['a ~~b', '`~~ <i>`', 'a &#126;&#126;b'],
    ['a == b', '`== <i>`', 'a &#61;&#61; b'],
    ['a ` b', '`<i>`', 'a &#96; b'],
    ['a [ b', '`] <i>`', 'a &#91; b'],
  ])('leaves no mark that ends code of the template, the why-line or an article in the same lines: %s', async (title, code, written) => {
    expect(await settle(`{{title}} by {{source}} ${code}`, { title })).toBe(`${written} by Feed ${code}`)
    expect(await settle(`{{title}} by {{source}} ${code}`, { title: 'by', source: title })).toBe(`by by ${written} ${code}`)
    expect(await settle(DEFAULT_BODY_TEMPLATE, { title }, { why: code })).toContain(`title: ${written}\n`)
    expect(await settle('{{title}} {{content}}', { title }, { html: '<p>x</p>', why: '' })).toBe(`${title} x`)
  })

  it('writes an address that stands right before code so that it takes nothing of it into itself', async () => {
    expect(await settle('{{url}}`a* <i>`', {})).toBe('https&#58;//example.com/a`a* <i>`')
    expect(await settle('{{url}}{{why}}', { url: 'www.e.co/a' }, { why: '`a* <i>`' })).toBe('www&#46;e.co/a`a* <i>`')
    expect(await settle('<{{url}}`a* <i>`', { url: 'a-www.e.co/a' })).toBe('<&#37;61-www&#46;e.co/a`a* <i>`')
    expect(await settle('{{url}} `a* <i>`', {})).toBe('https://example.com/a `a* <i>`')
  })

  it('leaves no percent sign that ends a comment of a vault', async () => {
    expect(await settle('%% {{url}} <i> %%', { url: 'https://e.co/a%20b' })).toBe('%% https&#58;//e.co/a&#37;20b <i> %%')
    expect(await settle('%% <a href="{{title}}"> %%', { title: 'data:a' })).toBe('%% <a href="&#37;64ata&#37;3Aa"> %%')
    expect(await settle('%%\n\n{{title}}\n\n<i> %%', { title: '5% off' })).toBe('%%\n\n5&#37; off\n\n<i> %%')
  })

  it('asks about the values in the note as it is cut at the end', async () => {
    // As code the article pushes the line below it over the cut, and as words it does not.
    const html = `<pre>${Array.from({ length: 9 }, () => `${' '.repeat(20)}x`).join('\n')}</pre><p>a <code>&lt;b&gt;</code></p>`
    const template = `content: {{content}}\n${'pad '.repeat(15)}\n{{title}} \`a* <i>\``
    expect(await settle(template, { title: 'C*' }, { html, cap: 280 })).toMatch(/\nC&#42; `a\* <i>`$/)
  })

  it('stays within the length, and takes no square of the time on a long value', async () => {
    for (const piece of ['<i>', '[x](', '*', '`', '=', 'a = ', '](data:a)', '- ', ' ', '&#', '%', '[a]: <']) {
      const title = piece.repeat(200_000 / piece.length)
      const render = renderOf('{{title}} `<i>`', { ...PLAIN, title }, { cap: 300_000 })
      let note = ''
      expect(await cpuMs(() => (note = settleValues({ ...PLAIN, title }, '', render)))).toBeLessThan(ONE_PASS_MS)
      expect(note.length).toBeLessThanOrEqual(300_000)
    }
  })

  it.each([
    ['address with emoji in it', '{{url}} `<i>`', `https://e.co/${'a\u{1F600}'.repeat(66_000)}`, ''],
    ['article right below a value', '<b>{{title}}</b>\n{{content}}', PLAIN.url, 'èx'.repeat(50_000)],
  ])('takes no square of the time on a long %s', async (_, template, url, article) => {
    const values = { ...PLAIN, url }
    const render = renderOf(template, values, { cap: 300_000 })
    expect(await cpuMs(() => settleValues(values, article, render))).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})

describe('settleStoredNote', () => {
  it('writes the colon of an address of another scheme, except in code and where the user wrote it', async () => {
    const own = 'why: see obsidian://a and [b](file:///b)\n'
    expect(await settleStoredNote(`title: file:///c\n${own}smb://d \`file:///e\``, `title: file&#58;///c\n${own}`, 'u1')).toBe(
      `title: file&#58;///c\n${own}smb&#58;//d \`file:///e\``,
    )
  })

  it('leaves what the template holds, and writes the rest out', async () => {
    expect(await settleStoredNote('a `b`', '', 'u1')).toBe('a `b`')
    expect(await settleStoredNote('a <b>', '', 'u1')).toBe('a &lt;b>')
    expect(await settleStoredNote('<b>x</b> a', '<b>x</b> ', 'u1')).toBe('<b>x</b> a')
    expect(await settleStoredNote('title: $\\href{file:///a}{b}$', 'title: ', 'u1')).toBe('title: $&#92;href{file&#58;///a}{b}$')
  })

  it('writes out code too, because where the article starts is not known', async () => {
    expect(await settleStoredNote('a `<b>`', '', 'u1')).toBe('a `&lt;b>`')
    expect(await settleStoredNote('**a *b **c** d** e*f `g* <i>`', '**a *b **c** d** e*f ', 'u1')).toBe('**a *b **c** d** e*f `g* &lt;i>`')
    expect(runArticleJob).not.toHaveBeenCalled()
  })

  it('writes out a tag of the template that a value of an older note goes on in', async () => {
    const long = 'a'.repeat(300)
    const bare = `<a title="${long}&#34; onclick&#61;&#34;b">t</a>`
    expect(await settleStoredNote(bare, bare, 'u1')).toBe(bare)
    expect(await settleStoredNote(`<a title="${long}" onclick="b">t</a>`, bare, 'u1')).toBe(`&lt;a title="${long}" onclick="b">t&lt;/a>`)
  })

  it('says so when the server is too busy to tell what the template holds', async () => {
    vi.mocked(runArticleJob).mockResolvedValueOnce({ status: 'failed', reason: 'busy', retryable: true })
    expect(await settleStoredNote('<b>x</b> a', '<b>x</b> ', 'u1')).toBeUndefined()
  })

  it('writes everything out where the template is not sure', async () => {
    expect(await settleStoredNote('x\r\n\r\na <b>', 'x\r\n\r\n\r\n\r\n`<b>`', 'u1')).toBe('x\r\n\r\na &lt;b>')
    expect(await settleStoredNote('%% c %%\n\na <b>', '%% c %%\n\n\n\n`<b>`', 'u1')).toBe('%% c %%\n\na &lt;b>')
  })
})
