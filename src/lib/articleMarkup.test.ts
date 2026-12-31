// @vitest-environment jsdom
//
// What `cleanArticleHtml` keeps in an article and what it leaves out, one element at a
// time. What a browser then does with the result is `scripts/gate-article-markup.mjs`.

import { describe, expect, it } from 'vitest'

import { cleanArticleHtml } from './articleMarkup'

/** The article as the reading pane would hold it. */
const shown = (html: string): HTMLElement => {
  const box = document.createElement('div')
  box.innerHTML = cleanArticleHtml(html)
  return box
}
const first = (html: string, selector: string): Element | null => shown(html).querySelector(selector)
/** Every attribute of the first match, as an object. */
const attributes = (html: string, selector: string): Record<string, string> | null => {
  const el = first(html, selector)
  return el && Object.fromEntries([...el.attributes].map((a) => [a.name, a.value]))
}

describe('an article keeps', () => {
  it.each([
    ['text', '<h2>A</h2><p>b <strong>c</strong> <em>d</em></p><blockquote>e</blockquote>'],
    ['lists', '<ol start="3"><li>a</li></ol><ul><li>b</li></ul><dl><dt>c</dt><dd>d</dd></dl>'],
    ['tables', '<table><caption>t</caption><thead><tr><th scope="col">a</th></tr></thead><tbody><tr><td colspan="2" rowspan="2">b</td></tr></tbody></table>'],
    ['code blocks', '<pre><code>const a = 1 &lt; 2\n  b()</code></pre>'],
    ['figures', '<figure><img alt="a" src="https://example.com/a.png"><figcaption>b</figcaption></figure>'],
    [
      'picture sizes and lazy loading',
      '<picture><source type="image/webp" srcset="https://example.com/a.webp 1x, https://example.com/b.webp 2x" media="(min-width: 1px)"><img src="https://example.com/a.png" srcset="https://example.com/a.png 400w" sizes="100vw" width="40" height="20" loading="lazy" decoding="async" alt=""></picture>',
    ],
    ['a picture inside its own address', '<img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'],
    ['sound and video files', '<video src="https://example.com/a.mp4" poster="https://example.com/a.png" controls=""></video><audio src="https://example.com/a.mp3" controls=""></audio>'],
    ['folded parts', '<details><summary>a</summary><p>b</p></details>'],
    ['drawings', '<svg viewBox="0 0 9 9" width="9"><path d="M0 0L9 9" fill="none" stroke="red"></path></svg>'],
    ['formulas', '<math><mfrac><mi>a</mi><mn>2</mn></mfrac></math>'],
    ['links in the same tab', '<a href="https://example.com/a?b=c#d">a</a><a href="mailto:a@example.com">b</a>'],
  ])('%s', (_name, html) => {
    expect(cleanArticleHtml(html)).toBe(html)
  })
})

describe('links inside the article', () => {
  it.each(['notes', 'title', 'images', 'body', 'constructor', 'café'])('reach the heading named %s', (name) => {
    const box = shown(`<a href="#${name}">go</a><h2 id="${name}">there</h2>`)
    const target = box.querySelector('a')!.getAttribute('href')!.slice(1)
    expect(target).not.toBe('')
    expect(box.querySelector('h2')!.id).toBe(target)
  })

  it('reach an older named anchor', () => {
    const box = shown('<a href="#s">go</a><a name="s">there</a>')
    expect(`#${box.querySelector('[name]')!.getAttribute('name')}`).toBe(box.querySelector('a')!.getAttribute('href'))
  })

  it('leave the page names of the app alone', () => {
    expect(first('<p id="app">a</p>', 'p')!.id).not.toBe('app')
  })

  it('keep a drawing pointed at its own parts, and a label at its text', () => {
    const box = shown('<svg><linearGradient id="g"></linearGradient><rect fill="url(#g)"></rect></svg><p id="n">x</p><b aria-describedby="n">y</b>')
    expect(box.querySelector('rect')!.getAttribute('fill')).toBe(`url(#${box.querySelector('linearGradient')!.id})`)
    expect(box.querySelector('b')!.getAttribute('aria-describedby')).toBe(box.querySelector('p')!.id)
  })
})

describe('a link that opens a tab', () => {
  it.each(['_blank', '_BLANK', 'other'])('gives the new page no way back (target %s)', (target) => {
    expect(attributes(`<a href="https://example.com/" target="${target}" rel="opener">a</a>`, 'a')).toEqual({
      href: 'https://example.com/',
      target: '_blank',
      rel: 'noopener noreferrer',
    })
  })

  it.each(['_self', '_top', '_parent', ''])('is not made from target "%s"', (target) => {
    expect(first(`<a href="https://example.com/" target="${target}">a</a>`, 'a')!.hasAttribute('target')).toBe(false)
  })
})

describe('video players', () => {
  it.each([
    'https://www.youtube.com/embed/a?start=3',
    'https://youtube.com/embed/a',
    'https://www.youtube-nocookie.com/embed/a',
    'https://player.vimeo.com/video/1',
    'https://www.dailymotion.com/embed/video/a',
    'https://v.qq.com/txp/iframe/player.html?vid=a',
    'https://archive.org/embed/a',
    'https://upload.wikimedia.org/a.webm',
    'https://player.twitch.tv/?video=1',
  ])('stay: %s', (src) => {
    expect(attributes(`<iframe src="${src.replace('&', '&amp;')}" title="t" width="560" height="315" allowfullscreen></iframe>`, 'iframe')).toEqual({
      src,
      title: 't',
      width: '560',
      height: '315',
      allowfullscreen: '',
      allow: 'encrypted-media; fullscreen; picture-in-picture',
    })
  })

  it('are read over https when the address names no protocol', () => {
    expect(first('<iframe src="//www.youtube.com/embed/a"></iframe>', 'iframe')!.getAttribute('src')).toBe('https://www.youtube.com/embed/a')
  })

  it('stay in the two older elements', () => {
    expect(first('<object data="https://www.youtube.com/embed/a" width="9"></object>', 'object')!.getAttribute('data')).toBe('https://www.youtube.com/embed/a')
    expect(first('<embed src="https://www.youtube.com/embed/a">', 'embed')!.getAttribute('src')).toBe('https://www.youtube.com/embed/a')
  })

  it.each([
    'http://www.youtube.com/embed/a',
    'https://example.com/embed/a',
    'https://www.youtube.com.example.com/embed/a',
    'https://example.com//www.youtube.com/embed/a',
    'https://www.youtube.com@example.com/embed/a',
    'https://www.youtube.com:8443/embed/a',
    '/embed/a',
    'about:blank',
    '',
  ])('from anywhere else do not: %s', (src) => {
    const box = shown(`<p>a</p><iframe src="${src}" title="//www.youtube.com/"></iframe><embed src="${src}"><object data="${src}"></object><p>b</p>`)
    expect(box.querySelectorAll('iframe, embed, object')).toHaveLength(0)
    expect(box.textContent).toBe('ab')
  })

  it('never carry a page of their own', () => {
    expect(first('<iframe srcdoc="<p>a</p>" title="//www.youtube.com/"></iframe>', 'iframe')).toBeNull()
    expect(first('<iframe srcdoc="<p>a</p>" src="https://www.youtube.com/embed/a"></iframe>', 'iframe')!.hasAttribute('srcdoc')).toBe(false)
  })
})

describe('an article leaves out', () => {
  // The words around the element stay, so a rule that dropped the whole article is red too.
  const around = (html: string) => shown(`<p>before</p>${html}<p>after</p>`)

  it.each([
    ['handlers', '<img src="x" onerror="a()" onload="a()"><p onclick="a()">b</p><svg onload="a()"></svg>'],
    ['code', '<script>a()</script><svg><script>a()</script></svg><noscript><p title="</noscript><img src=x onerror=a()>"></p></noscript>'],
    ['markup that changes when it is read twice', '<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=x onerror=a()&gt;"></table></mtext></math>'],
    ['page settings', '<base href="https://example.com/"><meta http-equiv="refresh" content="0"><link rel="stylesheet" href="https://example.com/a.css">'],
  ])('%s', (_name, html) => {
    const box = around(html)
    expect(box.textContent).toMatch(/^before.*after$/s)
    expect(box.querySelectorAll('script, noscript, base, meta, link, style')).toHaveLength(0)
    const handlers = [...box.querySelectorAll('*')].flatMap((el) => [...el.attributes]).filter((a) => a.name.startsWith('on'))
    expect(handlers.map((a) => a.name)).toEqual([])
  })

  it.each(['javascript:a()', ' java\nscript:a()', 'JaVaScRiPt:a()', '\u0001javascript:a()', 'data:text/html,a', 'vbscript:a'])(
    'a link address that is not a web address: %j',
    (href) => {
      const a = document.createElement('a')
      a.setAttribute('href', href)
      a.textContent = 'words'
      const link = around(a.outerHTML).querySelector('a')!
      expect(link.textContent).toBe('words')
      expect(link.hasAttribute('href')).toBe(false)
    },
  )

  it('styles, in every place one can be written', () => {
    const box = around('<style>p{position:fixed}</style><p style="position:fixed" class="fixed">a</p><svg style="position:fixed" overflow="visible"><style>a{}</style></svg>')
    expect(box.querySelector('style')).toBeNull()
    expect(box.querySelectorAll('[style], [class], [overflow]')).toHaveLength(0)
    expect(box.textContent).toBe('beforeaafter')
  })

  it('forms, but not their words', () => {
    const box = around('<form action="https://example.com/"><label>name</label><input name="a"><button formaction="/b">send</button><select><option>c</option></select><textarea>d</textarea></form>')
    expect(box.querySelectorAll('form, input, button, select, option, textarea')).toHaveLength(0)
    expect(box.textContent).toContain('name')
  })

  it('names the app reads', () => {
    expect(attributes('<p data-testid="save-prompt" data-item-id="1">a</p>', 'p')).toEqual({})
  })
})

it('gives the same article back when it is cleaned twice', () => {
  const once = cleanArticleHtml('<a href="#a" target="_blank">x</a><h2 id="a">y</h2><iframe src="//www.youtube.com/embed/a"></iframe>')
  expect(cleanArticleHtml(once)).toBe(once)
})
