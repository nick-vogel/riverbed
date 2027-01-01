import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import { conversionStoppedNote, convertArticleHtml, convertArticleToWords, truncateRendered } from './articleToMarkdown'
import { extractFromHtml } from './extractFromHtml'

const fixture = (name: string) =>
  readFileSync(fileURLToPath(new URL(`./__fixtures__/${name}`, import.meta.url)), 'utf8')

// Real Readability output, not hand-written HTML — see __fixtures__/README.md.
const articleFull = fixture('article-full.html')
const articleQuotes = fixture('article-quotes.html')

// A fenced block nested inside a list item is indented by turndown, so matching
// fences at column 0 only would miss most real code. Returns each block's body
// with the fence's own indentation removed.
const fencedBlocks = (md: string): string[] =>
  [...md.matchAll(/^([ \t]*)(`{3,})\n([\s\S]*?)\n\1\2$/gm)].map(([, indent, , body]) =>
    body
      .split('\n')
      .map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line))
      .join('\n'),
  )

describe('convertArticleHtml — construct fidelity (AC 1)', () => {
  const md = convertArticleHtml(articleFull)

  it('emits atx headings, not underlines, and not wrapped in a paragraph', () => {
    expect(md).toMatch(/^## /m)
    expect(md).toMatch(/^### /m)
    // Setext underlines would mean headingStyle didn't take.
    expect(md).not.toMatch(/^=====/m)
    expect(md).not.toMatch(/^-----/m)
    // The heading text sits on the heading line itself, not in a paragraph
    // below it. (The fixture's headings wrap their own anchor link, so the
    // text arrives as a markdown link — still on the `## ` line.)
    const headingLine = md.split('\n').find((l) => l.includes('About YAML syntax for workflows'))
    expect(headingLine).toMatch(/^## /)
  })

  it('indents a nested list under its parent item', () => {
    const lines = md.split('\n')
    const nested = lines.findIndex((l) => /^\s{2,}-\s+A single string/.test(l))
    expect(nested).toBeGreaterThan(-1)
    // ...and there is a real, less-indented parent item above it.
    expect(lines.slice(0, nested).some((l) => /^-\s+You can provide/.test(l))).toBe(true)
    // All four children of that parent are indented, not flattened.
    for (const child of ['A single string', 'A single variable containing a string']) {
      expect(lines.find((l) => l.includes(child))).toMatch(/^\s{2,}-\s/)
    }
  })

  it('emits a GFM table with a delimiter row under its header cells', () => {
    const lines = md.split('\n')
    const delim = lines.findIndex((l) => /\|\s*-{3,}/.test(l))
    expect(delim).toBeGreaterThan(0)
    const header = lines[delim - 1]
    expect(header).toContain('Operator')
    expect(header).toContain('Description')
    expect(header).toContain('Example')
    // Body rows survive too, so the table isn't just a header.
    expect(lines.slice(delim + 1).some((l) => l.includes('Any value'))).toBe(true)
  })

  it('fences code blocks and keeps their internal newlines intact', () => {
    const fences = md.match(/^[ \t]*```/gm) ?? []
    expect(fences.length).toBeGreaterThanOrEqual(2)
    expect(fences.length % 2).toBe(0)

    // The multi-line YAML sample in the fixture is 13 source lines. A
    // single-line collapse is the exact failure codeBlockStyle guards against,
    // so this compares the fenced body's line count against the source's.
    const sourceBlock = articleFull.match(/<pre><code>(<span>on:<\/span>[\s\S]*?)<\/code><\/pre>/)
    expect(sourceBlock).not.toBeNull()
    const sourceLines = sourceBlock![1].replace(/<[^>]+>/g, '').replace(/\n+$/, '').split('\n')

    const match = fencedBlocks(md).find((b) => b.startsWith('on:'))
    expect(match).toBeDefined()
    expect(match!.split('\n')).toHaveLength(sourceLines.length)
    expect(match).toContain('workflow_dispatch:')
    expect(match).toContain('run: echo Hello world!')
  })

  it('does not markdown-escape characters inside code', () => {
    // Regression: a bare <pre> (no <code> child) falls through turndown's
    // built-in code rules, which drops the fence AND escapes markdown
    // characters — `SELECT *` became `SELECT \*`. Wikipedia, Django docs,
    // PEPs and SQLite docs all emit bare <pre>.
    const quotes = convertArticleHtml(articleQuotes)
    const block = fencedBlocks(quotes).find((b) => b.includes('=~ m//'))
    expect(block).toBeDefined()
    expect(block).not.toContain('\\')
    expect(block).toContain('=~ s///')
    // Three source lines, still three.
    expect(block!.split('\n')).toHaveLength(3)
  })

  it('emits blockquotes', () => {
    const quotes = convertArticleHtml(articleQuotes)
    expect(quotes).toMatch(/^> /m)
    expect(quotes).toContain('Regular expressions')
  })

  it('picks a longer fence when the code itself contains a backtick run', () => {
    const md2 = convertArticleHtml('<pre><code>a\n```\nb</code></pre>')
    expect(md2).toMatch(/^````$/m)
    expect(md2).toContain('```\nb')
  })
})

describe('convertArticleHtml — images stripped (AC 2)', () => {
  const md = convertArticleHtml(articleQuotes)

  it('emits no image markup at all', () => {
    expect(md).not.toContain('![')
    expect(md).not.toContain('<img')
    expect(md).not.toContain('upload.wikimedia.org')
  })

  it('leaves no empty-link artifact where the image was', () => {
    // remove(['img']) alone deletes the <img> but leaves its wrapping <a>,
    // which converts to `[](https://…)` — visible junk in the note.
    expect(md).not.toMatch(/\[\]\(/)
    expect(md).not.toContain('File:Antony08.gif')
  })

  it('keeps the figcaption prose, with its inline formatting', () => {
    expect(md).toContain('highlights show the match results of the regular expression pattern')
    expect(md).toContain('`/r[aeiou]+/g`')
    expect(md).toContain('_r_')
  })

  it('strips a bare image that is not wrapped in a link', () => {
    // The fixture's only image happens to sit inside a link, so without this
    // the suite passes with `remove(['img'])` deleted — and a bare <img> is the
    // common case in a real article, not the wrapped one.
    const md2 = convertArticleHtml(
      '<div><p>Before.</p><img src="https://cdn.example.com/x.png" alt="A chart">' +
        '<p>After.</p></div>',
    )
    expect(md2).not.toContain('![')
    expect(md2).not.toContain('cdn.example.com')
    expect(md2).not.toContain('A chart')
    expect(md2).toContain('Before.')
    expect(md2).toContain('After.')
  })

  it('keeps genuine text links, so the img rules are not over-broad', () => {
    const full = convertArticleHtml(articleFull)
    expect(full).toContain('[Learn YAML in Y minutes](https://learnxinyminutes.com/docs/yaml/)')
  })

  it('drops script, style and noscript content', () => {
    const md2 = convertArticleHtml(
      '<div><p>Keep this.</p><script>var evil = 1</script><style>.a{color:red}</style>' +
        '<noscript>Enable JS</noscript></div>',
    )
    expect(md2).toContain('Keep this.')
    expect(md2).not.toContain('evil')
    expect(md2).not.toContain('color:red')
    expect(md2).not.toContain('Enable JS')
  })
})

describe('convertArticleHtml — encoding resilience (AC 3)', () => {
  it('decodes named entities', () => {
    const md = convertArticleHtml('<p>AT&amp;T said &quot;yes&quot; &hellip; &copy; 2026</p>')
    expect(md).toContain('AT&T')
    expect(md).toContain('"yes"')
    expect(md).toContain('…')
    expect(md).toContain('©')
    expect(md).not.toContain('&amp;')
    expect(md).not.toContain('&hellip;')
  })

  it('decodes decimal and hex numeric references', () => {
    const md = convertArticleHtml('<p>Birdfy&#8217;s feeder &#x2019; &#X201C;q&#x201D;</p>')
    expect(md).toContain('Birdfy’s feeder')
    expect(md).toContain('’')
    expect(md).toContain('“q”')
    expect(md).not.toContain('&#')
  })

  it('turns &nbsp; into a plain space, not a literal U+00A0', () => {
    // A non-breaking space looks exactly like a space but is a different
    // codepoint, so it silently breaks markdown constructs that require real
    // whitespace — a fence opener, a list marker, a table delimiter.
    const md = convertArticleHtml('<p>ten&nbsp;dollars</p>')
    expect(md).toContain('ten dollars')
    expect(md).not.toContain(' ')
    expect(md).not.toContain('&nbsp;')
  })

  it('leaves no U+00A0 anywhere in a real article that contains one', () => {
    // article-quotes.html carries a real `&nbsp;` inside its figcaption.
    expect(articleQuotes).toContain('&nbsp;')
    expect(convertArticleHtml(articleQuotes)).not.toContain(' ')
  })

  it('preserves RTL scripts byte-identically', () => {
    const arabic = 'العربية لغة جميلة'
    const hebrew = 'עברית שפה יפה'
    const md = convertArticleHtml(`<p>${arabic}</p><p>${hebrew}</p>`)
    expect(md).toContain(arabic)
    expect(md).toContain(hebrew)
  })

  it('preserves emoji, including multi-codepoint sequences', () => {
    // A ZWJ family sequence and a skin-tone modifier are the cases a naive
    // per-character transform corrupts.
    const emoji = '🌊 👩‍👩‍👧‍👦 👋🏽 ✅'
    const md = convertArticleHtml(`<p>${emoji}</p>`)
    expect(md).toContain(emoji)
    expect([...md].filter((c) => c === '‍')).toHaveLength(3)
  })

  it('preserves non-ASCII inside code, where escaping would be fatal', () => {
    const md = convertArticleHtml('<pre><code>const s = "café — naïve"\nprint("日本語")</code></pre>')
    const block = fencedBlocks(md)[0]
    expect(block).toContain('café — naïve')
    expect(block).toContain('日本語')
    expect(block).not.toContain('\\')
  })
})

describe('convertArticleHtml — totality (never throws)', () => {
  // These must fail if the guard in convertArticleHtml is removed. turndown
  // throws a TypeError on non-string input and a RangeError on ~2000-deep
  // nesting (1200 deep still passes), both verified against 7.2.4.
  it('returns empty string for non-string input instead of throwing', () => {
    for (const bad of [null, undefined, 42, {}, [], true]) {
      expect(() => convertArticleHtml(bad as unknown as string)).not.toThrow()
      expect(convertArticleHtml(bad as unknown as string)).toBe('')
    }
  })

  it('returns empty string for 2000-deep nesting instead of overflowing', () => {
    const bomb = '<div>'.repeat(2000) + 'x' + '</div>'.repeat(2000)
    expect(() => convertArticleHtml(bomb)).not.toThrow()
    expect(convertArticleHtml(bomb)).toBe('')
  })

  it('converts nesting far deeper than any real article', () => {
    // Deliberately NOT pinning turndown's overflow threshold. It is a stack
    // limit, not a constant: it moves with how many frames the caller already
    // occupies and with the rule set (a binary search measured 1249 here, while
    // 1200 failed from a deeper call site in the same suite). The stable
    // contract is totality, asserted above; this just shows real documents,
    // which nest in the tens, are nowhere near the cliff.
    const deep = '<div>'.repeat(50) + 'still here' + '</div>'.repeat(50)
    expect(convertArticleHtml(deep)).toContain('still here')
  })

  it('returns empty string for empty and whitespace-only input', () => {
    expect(convertArticleHtml('')).toBe('')
    expect(convertArticleHtml('   \n  ')).toBe('')
  })

  it('still converts malformed, unclosed markup', () => {
    const md = convertArticleHtml('<h2>Title<p>Body text that never closes')
    expect(md).toContain('Title')
    expect(md).toContain('Body text that never closes')
  })

})

const hasUnclosedFence = (md: string): boolean => {
  let open: number | null = null
  for (const raw of md.split('\n')) {
    const m = /^ {0,3}(`{3,})(.*)$/.exec(raw.trimEnd())
    if (!m) continue
    if (open === null) { if (!m[2].includes('`')) open = m[1].length }
    else if (m[1].length >= open && m[2].trim() === '') open = null
  }
  return open !== null
}

describe('truncateRendered — cap-aware truncation (AC 5)', () => {
  const URL = 'https://example.com/a-long-article-slug'
  // Stands in for the real template shape: a header block plus {{content}}.
  const header = ['---', 'title: A piece', `url: ${URL}`, 'why: worth keeping', '---', ''].join('\n')
  const body = (n: number) =>
    Array.from({ length: n }, (_, i) => `Paragraph ${i} with a reasonable amount of prose in it.`).join('\n\n')

  it('leaves a normal-sized note untouched, with no marker', () => {
    const rendered = header + body(5)
    expect(rendered.length).toBeLessThan(5000)
    const out = truncateRendered(rendered, 5000, URL)
    expect(out).toBe(rendered)
    expect(out).not.toContain('[Truncated.')
  })

  it('caps an oversized article and carries the URL in the marker', () => {
    const cap = 2000
    const out = truncateRendered(header + body(200), cap, URL)
    expect(out.length).toBeLessThanOrEqual(cap)
    expect(out).toContain('[Truncated. Full article at ')
    expect(out).toContain(URL)
  })

  it('caps a template that references {{content}} twice', () => {
    // The exact case that makes capping conversion output instead of the final
    // render wrong: each copy fits the cap, the assembled note does not.
    const cap = 3000
    const content = body(30)
    const rendered = `${header}${content}\n\n## Again\n\n${content}`
    expect(content.length).toBeLessThan(cap)
    expect(rendered.length).toBeGreaterThan(cap)
    const out = truncateRendered(rendered, cap, URL)
    expect(out.length).toBeLessThanOrEqual(cap)
    expect(out).toContain('[Truncated.')
  })

  it('caps a template whose static header is very long', () => {
    const cap = 4000
    const longHeader = `---\nnotes: ${'x'.repeat(3000)}\n---\n\n`
    const out = truncateRendered(longHeader + body(100), cap, URL)
    expect(out.length).toBeLessThanOrEqual(cap)
    expect(out).toContain('[Truncated.')
  })

  it('never ends inside an open code fence', () => {
    const cap = 900
    // Force the cut to land inside a long fenced block.
    const rendered = `${header}Intro paragraph.\n\n\`\`\`\n${Array.from({ length: 200 }, (_, i) => `line ${i} of code`).join('\n')}\n\`\`\`\n\nTail.`
    const out = truncateRendered(rendered, cap, URL)
    expect(out.length).toBeLessThanOrEqual(cap)
    expect(out).toContain('```')
    expect(hasUnclosedFence(out)).toBe(false)
    expect(out).toContain('[Truncated.')
  })

  it('closes a fence that was opened with an info string', () => {
    const cap = 700
    const rendered = `${header}\`\`\`js\n${Array.from({ length: 200 }, (_, i) => `const v${i} = ${i}`).join('\n')}\n\`\`\`\n`
    const out = truncateRendered(rendered, cap, URL)
    expect(out.length).toBeLessThanOrEqual(cap)
    expect(hasUnclosedFence(out)).toBe(false)
  })

  it('bounds a pathological URL so it cannot eat the whole budget', () => {
    const cap = 1000
    const monstrous = `https://example.com/${'q'.repeat(50_000)}`
    const out = truncateRendered(header + body(100), cap, monstrous)
    expect(out.length).toBeLessThanOrEqual(cap)
    expect(out).toContain('[Truncated. Full article at ')
    // Real prose still survives; the marker did not consume everything.
    expect(out).toContain('Paragraph 0')
  })

  it('holds the cap across a sweep of caps and content sizes', () => {
    for (const cap of [10, 50, 137, 500, 1000, 4096]) {
      for (const n of [1, 5, 50, 300]) {
        const out = truncateRendered(header + body(n), cap, URL)
        expect(out.length).toBeLessThanOrEqual(cap)
      }
    }
  })

  it('uses no em-dash in the marker (product copy rule)', () => {
    const out = truncateRendered('x'.repeat(5000), 500, URL)
    expect(out).not.toContain('—')
  })
})

describe('convertArticleHtml — tables the GFM plugin cannot render', () => {
  it('keeps the article body when a row-less table is present', () => {
    // Regression: turndown-plugin-gfm's table filter calls
    // isHeadingRow(node.rows[0]); with no rows that dereferences undefined and
    // throws, and the blanket catch turned the WHOLE article into ''. One stray
    // empty layout table silently wiped every capture it appeared in.
    const md = convertArticleHtml('<p>Real article prose.</p><table></table><p>More prose.</p>')
    expect(md).toContain('Real article prose.')
    expect(md).toContain('More prose.')
  })

  it('does not emit raw HTML or images for a headerless table', () => {
    // The plugin `keep`s any table whose first row is not all <th>, i.e. emits
    // it as raw HTML — which smuggles remote <img> tags straight past the image
    // stripping. Headerless tables are the common case in real articles.
    const md = convertArticleHtml(
      '<p>Lead.</p><table><tr><td><img src="https://cdn.example.com/x.png"></td>' +
        '<td>Cell text</td></tr></table>',
    )
    expect(md).not.toContain('<table')
    expect(md).not.toContain('<img')
    expect(md).not.toContain('cdn.example.com')
    expect(md).toContain('Lead.')
    expect(md).toContain('Cell text')
  })
})

describe('truncateRendered — fence scanning distinguishes openers from closers', () => {
  const URL = 'https://example.com/a'
  const prose = (n: number) =>
    Array.from({ length: n }, (_, i) => `Prose line ${i} carrying enough text to matter.`).join('\n')

  // The closer this module appends is always a fence line on its own line.
  const endsWithAppendedFence = (out: string): boolean => {
    const body = out.slice(0, out.indexOf('\n\n[Truncated.'))
    return /\n`{3,}$/.test(body)
  }

  it('does not append a closer to a balanced longer-fence block', () => {
    // A 4-backtick fence wrapping a 3-backtick line is BALANCED, and is exactly
    // what this module's own fencedPre emits for code containing a fence. A
    // parity-counting scanner sees three fence lines, concludes "open", and
    // appends a spurious fence that opens a block swallowing the marker.
    const rendered = `Intro.\n\n\`\`\`\`\n\`\`\`\n\`\`\`\`\n\n${prose(200)}`
    const out = truncateRendered(rendered, 2000, URL)
    expect(out.length).toBeLessThanOrEqual(2000)
    expect(hasUnclosedFence(out)).toBe(false)
    expect(endsWithAppendedFence(out)).toBe(false)
  })

  it('accepts a closer LONGER than its opener, per CommonMark', () => {
    // ``` opened, ```` closes it. A scanner using `=== open` calls this
    // unclosed and appends a spurious fence to a balanced note.
    const rendered = `Intro.\n\n\`\`\`\ncode line\n\`\`\`\`\n\n${prose(200)}`
    const out = truncateRendered(rendered, 2000, URL)
    expect(hasUnclosedFence(out)).toBe(false)
    expect(endsWithAppendedFence(out)).toBe(false)
  })

  it('does not treat an inline triple-backtick span as a fence opener', () => {
    // ```code``` on one line is an inline code span, not a fence: its info
    // string contains backticks. Dropping that check makes the scanner think a
    // block opened and append a closer to a balanced note.
    const rendered = `Intro.\n\n\`\`\`inline\`\`\`\n\n${prose(200)}`
    const out = truncateRendered(rendered, 2000, URL)
    expect(hasUnclosedFence(out)).toBe(false)
    expect(endsWithAppendedFence(out)).toBe(false)
  })

  it('holds the cap when the content LEADS with a fence run longer than it', () => {
    // Regression for the negative-slice defect: `slice(0, budget - closer.length)`
    // with a closer longer than the budget passes a negative end, which
    // JavaScript reads as an offset from the END of the string, so the result
    // came back roughly DOUBLE the cap. Reachable at production scale.
    expect(truncateRendered('`'.repeat(1000), 34, '').length).toBeLessThanOrEqual(34)

    const hostile = convertArticleHtml(`<pre>${'`'.repeat(200_000)}</pre>`)
    const out = truncateRendered(hostile, 1000, 'https://evil.example.com/a')
    expect(out.length).toBeLessThanOrEqual(1000)
    expect(hasUnclosedFence(out)).toBe(false)
  })

  it('holds the cap across fence-shaped content at many caps', () => {
    // The prose-only sweep could not catch the negative-slice defect, because
    // it never fed content that begins with a fence.
    const samples = [
      '`'.repeat(500),
      '```\n' + 'x'.repeat(500),
      '````\n```\n' + 'y'.repeat(500),
      '```js\n' + 'const a = 1\n'.repeat(50),
      '\n'.repeat(500),
      '```\n'.repeat(100),
      'a'.repeat(500) + '\n```\nunclosed',
    ]
    for (const sample of samples) {
      for (const cap of [5, 12, 33, 34, 40, 100, 480, 1000]) {
        const where = `sample ${JSON.stringify(sample.slice(0, 12))} cap ${cap}`
        const out = truncateRendered(sample, cap, URL)
        expect(out.length, where).toBeLessThanOrEqual(cap)
        // Balance is asserted on the TRUNCATION path only. Content that already
        // fits comes back verbatim, and repairing a caller's own unbalanced
        // markup is not this function's job — two of these samples are
        // deliberately unbalanced to begin with.
        if (sample.length > cap) expect(hasUnclosedFence(out), where).toBe(false)

        // A truncation must be a PREFIX of its input, modulo the fence closer
        // this module may append. Cheap to assert and it pins the property most
        // likely to break if the slicing logic is reworked.
        const body = out.includes('\n\n[Truncated.') ? out.slice(0, out.indexOf('\n\n[Truncated.')) : out
        const withoutCloser = body.replace(/\n`{3,}$/, '')
        expect(
          sample.startsWith(body) || sample.startsWith(withoutCloser),
          `${where}: body must be a prefix of the input`,
        ).toBe(true)
      }
    }
  })

  it('cuts at a line boundary when one exists past the halfway mark', () => {
    const rendered = prose(200)
    const cap = 1000
    const out = truncateRendered(rendered, cap, URL)
    const body = out.slice(0, out.indexOf('\n\n[Truncated.'))
    // A boundary cut ends on a complete line, so the last line is intact.
    expect(body.endsWith('.')).toBe(true)
    expect(body.split('\n').at(-1)).toMatch(/^Prose line \d+ carrying enough text to matter\.$/)
  })

  it('does not leave a lone surrogate or dangling joiner at the cut', () => {
    const bodies = ['🌊'.repeat(500), '👩‍👩‍👧‍👦'.repeat(200), 'a🌊'.repeat(300)]
    // The fenced variants are the ones that matter and were missing: inside a
    // fence, the cut is made by closeOpenFence and a closer is appended on top,
    // so a split pair ends up sealed in the MIDDLE of the output where a
    // trailing trim can never reach it. Without the fenced samples this whole
    // test passes against that defect.
    const samples = [...bodies, ...bodies.map((b) => `\`\`\`\n${b}`), ...bodies.map((b) => `text\n\n\`\`\`\n${b}`)]
    for (const cap of [20, 33, 50, 51, 52, 100, 137]) {
      for (const text of samples) {
        const where = `cap ${cap} sample ${JSON.stringify(text.slice(0, 10))}`
        const out = truncateRendered(text, cap, URL)
        expect(out.length, where).toBeLessThanOrEqual(cap)
        // Anywhere in the output, not just at its end.
        expect(out, where).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
        expect(out, where).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
        const body = out.includes('\n\n[Truncated.') ? out.slice(0, out.indexOf('\n\n[Truncated.')) : out
        expect(body.replace(/\n`{3,}$/, '').endsWith('‍'), where).toBe(false)
      }
    }
  })
})

describe('closeOpenFence — the fence-closing loop itself', () => {
  it('drops the body when not even an empty fenced block plus its closer fits', () => {
    // When not even an empty block plus its closer fits, the body is dropped and
    // the marker stands alone. This was originally pinned against an explicit
    // `room <= 0` guard, since deleted: cutTo's `Math.max(0, end)` clamp reaches
    // the same result one iteration later. These assertions are still what fails
    // if that clamp is removed, so they pin the behavior, not the deleted branch.
    expect(truncateRendered('````', 3, 'u')).toBe('')
    expect(truncateRendered('```\n````\n`````', 3, 'https://x.example/a')).toBe('')
  })

  it('preserves content that only a SECOND pass can rescue', () => {
    // The fixed-point loop is the centrepiece of the cap fix, and iterations
    // beyond the first were untested: capping the loop at one pass left the
    // whole suite green while silently discarding recoverable content.
    // Here pass 1 cannot fit a closer and re-slices; pass 2 then closes the
    // shorter fence the re-slice exposed.
    const rendered = '````\n' + '`'.repeat(40) + '\n' + '`'.repeat(8)
    const out = truncateRendered(rendered, 8, '')
    expect(out.length).toBeLessThanOrEqual(8)
    expect(out).toBe('```\n```')
  })

  it('still terminates and stays within cap on a descending fence ladder', () => {
    // Each rung needs another iteration; the loop bound must not truncate the
    // process into an over-budget or unbalanced result.
    const ladder = Array.from({ length: 30 }, (_, i) => '`'.repeat(33 - i)).join('\n')
    for (let cap = 1; cap <= 120; cap += 1) {
      const out = truncateRendered(ladder, cap, 'https://e.com/a')
      expect(out.length, `cap ${cap}`).toBeLessThanOrEqual(cap)
    }
  })
})

describe('truncateRendered — content preserved at the edges', () => {
  it('keeps a row-less table caption rather than dropping the prose', () => {
    const md = convertArticleHtml(
      '<p>A.</p><table><caption>IMPORTANT CAPTION PROSE</caption></table><p>B.</p>',
    )
    expect(md).toContain('A.')
    expect(md).toContain('B.')
    expect(md).toContain('IMPORTANT CAPTION PROSE')
  })

  it('does not strip a legitimate trailing variation selector', () => {
    // U+FE0F modifies the character before it, so trimming it rewrites the
    // emoji's presentation. Only lone surrogates and dangling ZWJs are removed.
    // Cap chosen so the cut lands EXACTLY after the variation selector, making
    // the assertion deterministic rather than dependent on where a sweep happens
    // to land.
    const url = 'https://e.com/a'
    const marker = `\n\n[Truncated. Full article at ${url}]`
    const lead = 'a'.repeat(50)
    const text = `${lead}⚠️${'b'.repeat(200)}`
    const out = truncateRendered(text, lead.length + 2 + marker.length, url)
    expect(out).toBe(`${lead}⚠️${marker}`)
  })
})

describe('truncateRendered — the marker itself is built safely', () => {
  it('does not split an astral character when bounding a long URL', () => {
    // sourceUrl is the feed item's link, i.e. untrusted input, and IRIs with
    // astral characters are legal. Bounding it with a bare slice cut between a
    // surrogate pair and then appended the ellipsis and closing bracket on top,
    // sealing the lone surrogate mid-marker where nothing can trim it.
    const url = `https://example.com/2026/07/${'a'.repeat(170)}😀?utm_source=${'x'.repeat(40)}`
    expect(url.length).toBeGreaterThan(200)
    const out = truncateRendered('body text '.repeat(500), 1000, url)
    expect(out.length).toBeLessThanOrEqual(1000)
    expect(out).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
    expect(out).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
    expect(out).toContain('[Truncated. Full article at ')
  })

  it('keeps the marker bounded across astral characters at every cut offset', () => {
    // Sweep the emoji across the boundary so the split lands on either half.
    for (let pad = 190; pad <= 210; pad += 1) {
      const url = `https://e.com/${'a'.repeat(pad)}😀${'b'.repeat(50)}`
      const out = truncateRendered('prose '.repeat(400), 900, url)
      const where = `pad ${pad}`
      expect(out.length, where).toBeLessThanOrEqual(900)
      expect(out, where).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
      expect(out, where).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/)
    }
  })

  it('does not split an astral character at the line-boundary cut', () => {
    const url = 'https://e.com/a'
    for (let tail = 0; tail <= 12; tail += 1) {
      const text = `${'line one is long enough to matter\n'.repeat(20)}${'😀'.repeat(tail)}\nmore\n${'x'.repeat(400)}`
      for (const cap of [200, 260, 320, 400]) {
        const out = truncateRendered(text, cap, url)
        const where = `tail ${tail} cap ${cap}`
        expect(out.length, where).toBeLessThanOrEqual(cap)
        expect(out, where).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/)
      }
    }
  })
})

// AC 19(g) — the truncation marker is the SECOND path a feed-controlled URL
// takes into a rendered note, and `renderBody`'s sanitizer does not reach it.
describe('AC 19(g) — the truncation marker cannot forge a line', () => {
  // Scoped to the tail after the marker opens: truncateRendered returns
  // body-plus-marker and the body is rendered markdown full of legitimate
  // newlines, so an unqualified "no line break in the output" would be false
  // for any correct implementation.
  const markerOf = (out: string): string => out.slice(out.indexOf('[Truncated'))

  // Comfortably above the marker's own length: `budget <= 0` returns with NO
  // marker at all, which would make every assertion below vacuous.
  const CAP = 4_000
  const rendered = `title: A\n\n${'word '.repeat(2000)}`

  it('collapses line breaks in a hostile URL', () => {
    const out = truncateRendered(rendered, CAP, 'https://evil.example/a\nextraction: ok\nwhy: forged')
    const marker = markerOf(out)
    expect(marker).not.toContain('\n')
    expect(marker).toContain('https://evil.example/a extraction: ok why: forged')
  })

  it('still names an ordinary URL unchanged', () => {
    const out = truncateRendered(rendered, CAP, 'https://example.com/article')
    expect(markerOf(out)).toContain('https://example.com/article')
  })

  // Pins the ORDER: collapse must run BEFORE the MAX_MARKER_URL bound. Bound
  // first and 200 chars of newlines eat the whole allowance, silently dropping
  // the real tail of the URL. Fidelity, not security, but it is the one part of
  // decision 12 nothing else would catch.
  it('collapses before bounding, so a break-padded URL keeps its tail', () => {
    const url = `https://evil.example/x${'\n'.repeat(300)}end`
    const out = truncateRendered(rendered, CAP, url)
    expect(markerOf(out)).toContain('https://evil.example/x end')
  })

  it('holds the cap with a hostile URL', () => {
    const out = truncateRendered(rendered, CAP, `https://evil.example/${'\n'.repeat(500)}`)
    expect(out.length).toBeLessThanOrEqual(CAP)
  })
})

describe('truncateRendered: a long run of backticks that is not a fence', () => {
  it('is read in one pass', async () => {
    const CAP = 400_000
    const rendered = `${'`'.repeat(CAP / 3)}\u2028x\n${'word '.repeat(CAP / 5)}`
    let out = ''
    const ms = await cpuMs(() => {
      out = truncateRendered(rendered, CAP, 'https://example.com/a')
    })
    expect(out.endsWith('[Truncated. Full article at https://example.com/a]')).toBe(true)
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})

describe('convertArticleHtml: the words of an article stay words', () => {
  it.each([
    ['<p>Use &lt;img src=x&gt; or &lt;/p&gt; here</p>', 'Use \\<img src=x> or \\</p> here'],
    ['<p>&lt;!-- a --&gt;</p>', '\\<!-- a -->'],
    ['<p>&lt;<span>img src=x&gt;</span></p>', '\\<img src=x>'],
    ['<p>1 &lt; 2 and a &lt;3</p>', '1 < 2 and a <3'],
    ['<p>Use <code>&lt;img&gt;</code></p>', 'Use `<img>`'],
    ['<pre>&lt;img&gt;</pre>', '```\n<img>\n```'],
  ])('%s', (html, markdown) => {
    expect(convertArticleHtml(html).trim()).toBe(markdown)
  })
})

describe('an address of another scheme in the words of an article', () => {
  it.each([
    ['in words', '<p>See file:///a and smb://b/c now</p>', 'See file\\:///a and smb\\://b/c now'],
    ['over two elements', '<p>file<span>:///a</span> <i></i>fi<span>le:</span>b smb:<span>//c</span></p>', 'file\\:///a file\\:b smb\\://c'],
    ['in the words and the title of a link', '<p><a href="https://e.co/File:A" title="file:///b">file:///c</a></p>', '[file\\:///c](https://e.co/File:A "file\\:///b")'],
  ])('has a colon that no reader takes for one: %s', (_name, html, markdown) => {
    expect(convertArticleHtml(html).trim()).toBe(markdown)
    expect(convertArticleToWords(html).trim()).toBe(markdown)
  })

  it('stays as it is in code', () => {
    expect(convertArticleHtml('<p><code>file:///a</code></p><pre>file:///b</pre>')).toBe('`file:///a`\n\n```\nfile:///b\n```')
    expect(convertArticleToWords('<p><code>file:///a</code></p>')).toBe('file\\:///a')
  })
})

describe('convertArticleHtml: links', () => {
  it.each(['https://example.com/a', 'http://example.com/a', 'mailto:a@example.com', 'tel:+100', '/a', '#a'])('keeps %s', (href) => {
    expect(convertArticleHtml(`<p><a href="${href}">words</a></p>`)).toBe(`[words](${href})`)
  })

  it.each([
    'https://example.com/a?b=1&amp;c=2',
    'https://example.com/?a=1&amp;copy=2',
    'a?to=b&amp;colon;c',
    'https://example.com/a_(b)',
  ])('keeps the address of %s', (href) => {
    const address = href.replaceAll('&amp;', '&').replace(/[()]/g, '\\$&')
    expect(convertArticleHtml(`<p><a href="${href}">words</a></p>`)).toBe(`[words](${address})`)
  })

  // A note reads an address once more: it decodes entities, drops the backslash before
  // punctuation, and trims spaces. So the scheme is judged as the note will read it.
  it.each([
    'javascript:a',
    ' java&#10;script:a',
    '&#1;JavaScript:a',
    'data:text/html,a',
    'file:///a',
    'other-app://a',
    '&#xA0;other-app://a',
    '&#x202F;other-app://a',
    '&#x2007;other-app://a',
    'other-app\\://a',
    'other-app&amp;colon;//a',
    'other-app&amp;#58;//a',
    '&amp;#x6f;ther-app://a',
    'other&amp;Tab;-app&amp;NewLine;://a',
    'other-app&amp;co&#10;lon;//a',
    'other-app&amp;#5&#10;8;//a',
    'other-app&amp;#x&#9;3a;//a',
    '&amp;#11&#13;1;ther-app://a',
    'other&amp;T&#10;ab;-app://a',
    'other-app&amp;&#1;c&#2;o&#127;lon;//a',
    'other-app&amp;co&#10;lon;//a b',
  ])(
    'keeps only the words of %s',
    (href) => {
      expect(convertArticleHtml(`<p>one <a href="${href}">two <em>three</em></a></p>`)).toBe('one two _three_')
    },
  )

  it('keeps only the words of a link to an app when the page has a base address no link can resolve against', () => {
    const words = 'A paragraph of plain words, long enough to be read as the text of the article itself. '.repeat(6)
    const page = `<html><head><title>A</title><base href="data:,"></head><body><article><h1>A</h1><p>${words}<a href="other-app&amp;co&#10;lon;//a">two</a></p></article></body></html>`
    const extracted = extractFromHtml(page, 'https://example.com/a')
    if (extracted.status !== 'ok') throw new Error(`the page was not read: ${extracted.status}`)
    expect(extracted.html).toContain('<a href=')
    expect(convertArticleHtml(extracted.html).trim()).toBe(`${words}two`)
  })

  it.each([
    ['A "quoted" (and bracketed) title', 'A \\"quoted\\" (and bracketed) title'],
    ['[PDF] 1 < 2 & more', '[PDF] 1 < 2 & more'],
    ['a \\ b', 'a \\\\ b'],
    ['a \\") <b>c</b>', 'a \\\\\\") \\<b>c\\</b>'],
    ['a [b](/c)', 'a [b]\\(/c)'],
    ['a `b', 'a \\`b'],
    ['a\n  - b\r\n\r\n# c', 'a - b # c'],
  ])('keeps the title %j as the title of its link', (title, markdown) => {
    const attribute = title.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('\r', '&#13;')
    expect(convertArticleHtml(`<p><a href="/a" title="${attribute}">words</a></p>`)).toBe(`[words](/a "${markdown}")`)
  })

  it('keeps a tag or a link in a title as words when the link is around whole paragraphs', () => {
    const md = convertArticleHtml('<a href="/a" title="<b>c</b> [d](/e)"><p>one</p><p>two</p></a>')
    expect(md).toBe('[\n\none\n\ntwo\n\n](/a "\\<b>c\\</b> [d]\\(/e)")')
  })

  it('keeps code after a link around whole paragraphs as code', () => {
    const md = convertArticleHtml('<a href="/a?`" title="`"><p>one</p><p>two</p></a><p><code>&lt;b&gt;</code></p>')
    expect(md).toBe('[\n\none\n\ntwo\n\n](/a?\\` "\\`")\n\n`<b>`')
  })

  it.each([
    ['/a\\)b', '/a\\\\\\)b'],
    ['/a\\<b\\>', '/a\\\\\\<b\\\\\\>'],
    ['/a&#13;&#10;&#9;b', '/ab'],
    ['https://example.com/a&#xA0;b', '<https://example.com/a b>'],
    ['/a?`b', '/a?\\`b'],
    ['a b', 'a%20b'],
    ['?a: b', '?a:%20b'],
    ['!a: b', '!a:%20b'],
    ['#a b', '<#a b>'],
    ['a b:c', 'a%20b:c'],
    ['a%20b:c', 'a%20b:c'],
  ])('keeps the whole address of %j inside its link', (href, address) => {
    expect(convertArticleHtml(`<p><a href="${href}">words</a></p>`)).toBe(`[words](${address})`)
  })
})

describe('convertArticleToWords', () => {
  it.each([
    ['a tag', '<p>Use &lt;b&gt;, 1 &lt; 2</p>', 'Use &lt;b>, 1 &lt; 2'],
    ['code', '<p>Use <code>a_b&lt;T&gt; `x` [0]</code>.</p>', 'Use a\\_b&lt;T> &#96;x&#96; &#91;0&#93;.'],
    ['a code block', '<p>a</p><pre>if (x) {\n    &lt;b&gt;\n\n# y\r- z\n}\n</pre>', 'a\n\nif (x) {  \n&lt;b>  \n  \n\\# y  \n\\- z  \n}'],
    ['a code block in a list', '<ul><li>a<pre>b\nc</pre></li></ul>', '-   a\n    \n    b  \n    c'],
    ['a bar in a table', '<table><tr><th>a</th></tr><tr><td><code>b | c</code></td></tr></table>', '| a |\n| --- |\n| b \\| c |'],
    ['an entity that was written out', '<p>&amp;lt; is Q&amp;A</p>', '&amp;lt; is Q&A'],
    ['a mark that would start a block', '<p>&nbsp;> a<br> - b</p><p><del>~~c</del></p>', '\\> a  \n\\- b\n\n~\\~~c~'],
    ['headings, emphasis and lists', '<h2>a <em>b</em></h2><ol><li><strong>c</strong></li></ol>', '## a _b_\n\n1.  **c**'],
    ['a link', '<p><a href="/a (b)?c=[d]" title="&quot;e&quot; &lt;f&gt;">g [h](/i)</a></p>', '[g &#91;h&#93;(/i)](/a%20%28b%29?c=%5Bd%5D "&quot;e&quot; &lt;f>")'],
    ['a link after an exclamation mark', '<p>a!<a href="/b">c</a>! d</p>', 'a&#33;[c](/b)! d'],
    ['a link with another scheme', '<p><a href="data:a">b</a> <a href="dat&amp;#97;:a">c</a></p>', 'b c'],
    ['a link with no words', '<p>a <a href="/b"><img src="c.png"></a></p>', 'a'],
  ])('%s', (_name, html, markdown) => {
    expect(convertArticleToWords(html).trim()).toBe(markdown)
  })

  it('answers for any input', () => {
    expect(convertArticleToWords(`${'<div>'.repeat(2000)}x`)).toBe('')
    expect(convertArticleToWords(undefined as unknown as string)).toBe('')
    expect(convertArticleToWords(' ')).toBe('')
  })

  it('takes a long article in one pass', async () => {
    const html = '<p>a <code>&lt;b&gt;</code> <a href="/c">d</a></p>'.repeat(4_000)
    expect(await cpuMs(() => convertArticleToWords(html))).toBeLessThan(ONE_PASS_MS)
  })
})

describe('the source address in a marker', () => {
  it('is no link to somewhere other than the web', () => {
    expect(conversionStoppedNote('file:///a')).toBe('[This article could not be converted. Full article at file%3A///a]')
    expect(truncateRendered('a'.repeat(300), 200, 'file:///a')).toContain('Full article at file%3A///a]')
  })

  it('ends no bracket and starts no tag', () => {
    const url = 'https://example.com/a](b)<c>'
    const address = 'https://example.com/a%5D(b)%3Cc%3E'
    expect(conversionStoppedNote(url)).toBe(`[This article could not be converted. Full article at ${address}]`)
    expect(truncateRendered('a'.repeat(300), 200, url)).toContain(`\n\n[Truncated. Full article at ${address}]`)
  })
})
