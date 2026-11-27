import { createRequire } from 'node:module'
import type TurndownServiceType from 'turndown'

import { collapseLineBreaks } from './captureTemplate'

// SERVER-ONLY. Do not import this module from a client bundle.
//
// turndown's package.json carries a `browser` field (remapping
// @mixmark-io/domino to false and swapping in browser builds) but NO `exports`
// field, so which build a bundler picks depends entirely on the conditions it
// applies — and Vite does not apply the `browser` condition on its SSR/RSC
// pass. Rather than depend on that resolving correctly, nothing client-side
// imports this: the demo gets markdown pre-converted in Node at build time.
//
// Loaded through createRequire, NOT a bare `import`, for the same reason
// extraction.ts loads jsdom that way. With a plain ESM import Vite's
// server-route module runner resolves turndown's `module` entry
// (lib/turndown.es.js), whose `createHTMLParser` calls
// `require('@mixmark-io/domino')` when no DOM is present — and there is no
// `require` binding in that runner, so the FIRST conversion on a server route
// dies with `ReferenceError: require is not defined`.
//
// This is invisible to unit tests: vitest runs the same file happily, because
// its module graph does provide a require shim. Phase 1 built and tested this
// module in isolation, so the failure only appeared when a server route
// imported it for real (the save path, phase 2 step 6). createRequire hands
// the resolution to Node itself, which picks the CJS build and lets domino
// load normally.
const nativeRequire = createRequire(import.meta.url)
const TurndownService = nativeRequire('turndown') as typeof TurndownServiceType
const { strikethrough, tables, taskListItems } = nativeRequire(
  'turndown-plugin-gfm',
) as typeof import('turndown-plugin-gfm')

// One service for the whole module. Construction is not free and this module is
// imported per request; turndown holds no per-conversion state on the service,
// so reuse is safe. Every .use()/.addRule()/.remove() call stays at module
// scope so a re-import under Vite HMR cannot accumulate duplicate rules.
//
// No `codeBlockStyle` here on purpose. It selects between turndown's
// fencedCodeBlock and indentedCodeBlock rules, and BOTH are filtered on
// `pre > code` — which the fencedPre rule below overrides for every <pre>, so
// neither ever runs. Setting it would be inert config that reads as
// load-bearing: flipping it to 'indented' leaves output byte-identical
// (verified against both fixtures), so a future reader chasing an unfenced
// code bug would change it, see nothing happen, and be misled. Fencing is
// owned by fencedPre and pinned by its own test.
const service = new TurndownService({
  headingStyle: 'atx',
  bulletListMarker: '-',
})

service.use([tables, strikethrough, taskListItems])

// Never useful in a vault note, and Readability does not always strip them.
service.remove(['script', 'style', 'noscript'])

// Tables the GFM plugin will not render itself are handled here. Registered
// AFTER .use() on purpose: addRule unshifts, so this is consulted before both
// the plugin's own `table` rule and its `keep`.
//
// Two distinct problems, one rule:
//
// 1. A row-less <table> CRASHES the plugin. Its filter is
//    `isHeadingRow(node.rows[0])`, and with no rows that is `isHeadingRow(undefined)`,
//    which dereferences `.parentNode` and throws a TypeError. The blanket catch in
//    convertArticleHtml then turns the whole article into '' — so one stray empty
//    layout table silently wipes the entire capture body, and the caller reports
//    `extraction: 'empty'`, indistinguishable from an article that genuinely had
//    no content.
// 2. A table with rows but no heading row is `keep`-ed by the plugin, i.e. emitted
//    as RAW HTML. That drags remote <img> tags (and anything else inside) into the
//    note verbatim, straight past the image stripping above. Headerless tables are
//    common in real articles, so this is the normal case, not an exotic one.
//
// Both cases emit the table's already-converted children, which routes its cells
// through every rule here (images included) instead of bypassing them as raw
// markup. A genuinely empty table converts to nothing on its own, so it needs no
// special case — and going through `content` means a row-less table that still
// carries a <caption> keeps that prose rather than dropping it.
//
// This predicate is deliberately WEAKER than the plugin's: anything it calls a
// heading row, the plugin does too, so no table can slip back to the raw-HTML
// keep path. Where they disagree (a table opening with an empty <thead>), the
// output is byte-identical anyway, because the plugin's tableRow rule emits the
// delimiter independently of which rule owns the table.
const isHeadingRow = (row: Element | null | undefined): boolean => {
  const parent = row?.parentNode as Element | null
  if (!row || !parent) return false
  if (parent.nodeName === 'THEAD') return true
  if (parent.firstChild !== row) return false
  if (parent.nodeName !== 'TABLE' && !(parent.nodeName === 'TBODY' && !parent.previousSibling)) {
    return false
  }
  return Array.from(row.childNodes).every((cell) => cell.nodeName === 'TH')
}

service.addRule('tablesTheGfmPluginCannotRender', {
  filter: (node) =>
    node.nodeName === 'TABLE' && !isHeadingRow((node as HTMLTableElement).rows?.[0]),
  replacement: (content) => (content.trim() ? `\n\n${content.trim()}\n\n` : ''),
})

// Images are stripped: a vault holds markdown, not binaries, and a remote
// image URL in a note rots the moment the source does.
//
// This is an addRule, NOT service.remove(['img']), which silently does nothing
// here. turndown resolves a node against its rule array (built-in commonmark
// rules plus anything added via addRule) BEFORE consulting the removal list, so
// the built-in `image` rule matches every <img> first and the removal never
// runs. A caught regression, not a hypothetical: `remove(['img'])` left
// `![A chart](https://…)` in the output.
service.addRule('stripImages', {
  filter: 'img',
  replacement: () => '',
})

// An image wrapped in a link is the real hazard. `remove(['img'])` deletes the
// <img> but leaves the <a> around it, and an <a> with no text converts to the
// empty-link artifact `[](https://…)` — visible junk in the note. This drops
// any link whose only content was the image, while leaving genuine text links
// alone.
service.addRule('imageOnlyLink', {
  filter: (node) =>
    node.nodeName === 'A' &&
    node.querySelector('img') !== null &&
    (node.textContent ?? '').trim() === '',
  replacement: () => '',
})

// No <figure> rule is needed, and deliberately so. Once the <img> and its
// wrapping link are gone, a <figure>'s remaining children convert on their own,
// so the <figcaption> survives as prose with its inline code and emphasis
// intact — better than a rule that flattens it to plain text. A rule here would
// also have to re-enter service.turndown() mid-conversion to render the
// caption's own markup, which is worth avoiding.

// Every <pre> becomes a fenced block, not just `pre > code`.
//
// turndown's built-in fencedCodeBlock/indentedCodeBlock rules BOTH require a
// `<code>` first child. A bare <pre> matches neither, so it falls through to
// ordinary block handling — which does two bad things, verified against 7.2.4:
// the fence is dropped entirely, and turndown markdown-ESCAPES the content,
// turning a real code sample into corrupted prose (`SELECT *` came out as
// `SELECT \*`). Bare <pre> is not an edge case: it is what Wikipedia, Django's
// docs, PEPs and SQLite's docs all emit, since syntax highlighters wrap tokens
// in <span>s inside <pre> without a <code> wrapper.
//
// Rules registered with addRule take precedence over the built-in commonmark
// rules, so this one rule handles every <pre> uniformly. textContent flattens
// the highlighter's <span>s to the code's real text.
service.addRule('fencedPre', {
  filter: 'pre',
  replacement: (_content, node) => {
    const code = (node as HTMLElement).textContent ?? ''
    if (!code.trim()) return '\n\n'
    // A body containing its own backtick run would break out of a 3-backtick
    // fence, so the fence is always longer than the longest run inside.
    const longestRun = (code.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0)
    const fence = '`'.repeat(Math.max(3, longestRun + 1))
    return `\n\n${fence}\n${code.replace(/\n+$/, '')}\n${fence}\n\n`
  },
})

// Entities decode through turndown's DOM, which is correct HTML semantics but
// leaves `&nbsp;` as a literal U+00A0. That character LOOKS like a space and is
// not one, so it silently breaks every markdown construct that needs real
// whitespace — a fence opener, a list marker, a table delimiter row — and the
// break is invisible in a diff. The no-break space family is normalized to
// plain spaces; zero-width characters are deliberately NOT touched, since U+200D
// is load-bearing inside emoji sequences.
const NO_BREAK_SPACES = /[\u00A0\u202F\u2007]/g

// Convert Readability-cleaned article HTML to markdown.
//
// TOTAL BY CONTRACT, meaning it must never throw for any input. turndown genuinely
// does: a TypeError on non-string input, and a RangeError (call-stack overflow)
// on deeply nested elements, which real malformed HTML reaches even though a
// normal article is nowhere near it. Phase 2 renders the outbox by looping over
// every pending entry, so one throwing article would 500 the whole response and
// stop a bridge client draining ANY capture, not just the offending one. It
// would also break the spec's promise that a save never fails.
//
// On any failure the result is '', which the caller's `extraction: 'empty'`
// state already describes honestly.
export const convertArticleHtml = (html: string): string => {
  if (typeof html !== 'string' || html.trim() === '') return ''
  try {
    return service.turndown(html).replace(NO_BREAK_SPACES, ' ')
  } catch {
    return ''
  }
}

// A pathological source URL could eat the whole budget on its own, so the part
// of the marker that varies with input is bounded before anything else.
const MAX_MARKER_URL = 200

const buildMarker = (sourceUrl: string): string => {
  // Collapsed BEFORE the bound, so MAX_MARKER_URL counts real characters.
  // `sourceUrl` is the feed item's link and this marker is appended into the
  // rendered note on its own line: interpolated raw, a URL carrying
  // `\nextraction: ok` states a fact about the capture the template author
  // never wrote. Same helper, same reason, as the {{url}} token itself.
  const url = collapseLineBreaks(typeof sourceUrl === 'string' ? sourceUrl : '')
  // Through cutTo, not a bare slice: `sourceUrl` is the feed item's link, so it
  // is untrusted input, and an IRI containing an astral character split here
  // would seal a lone surrogate mid-marker where nothing downstream can trim it.
  const bounded = url.length > MAX_MARKER_URL ? `${cutTo(url, MAX_MARKER_URL - 1)}…` : url
  return `\n\n[Truncated. Full article at ${bounded}]`
}

// Truncate the FINAL rendered markdown to `cap`, appending a marker pointing at
// the source.
//
// This operates on the whole rendered note, not on conversion output, because
// the header block and the article body share one 1,000,000-char field
// (`Saves.renderedMarkdown`). Capping the content alone would be wrong under any
// template that references {{content}} more than once, or that carries a long
// static header — in both cases the assembled string exceeds the cap while the
// content on its own does not.
//
// `length <= cap` is the invariant that must never break: exceeding it is a
// Payload validation error, which would 500 the save.
export const truncateRendered = (rendered: string, cap: number, sourceUrl: string): string => {
  if (typeof rendered !== 'string') return ''
  if (!Number.isFinite(cap) || cap <= 0) return ''
  if (rendered.length <= cap) return rendered

  const marker = buildMarker(sourceUrl)

  // The marker is appended AFTER cutting, so its own length comes out of the
  // budget first — otherwise the result lands back over the cap.
  const budget = cap - marker.length

  // Not even the marker fits (a pathological template, or an absurdly small
  // cap). Defined, not accidental: the rendered string is still cut to the cap,
  // and still balanced, so this branch cannot emit an unclosed fence either.
  if (budget <= 0) return closeOpenFence(rendered, cap)

  let body = cutTo(rendered, budget)

  // Prefer a line boundary so the cut never lands mid-construct, but only if
  // one exists reasonably near the end — on a single enormous line, falling
  // back to the hard cut beats discarding most of the budget.
  const lastNewline = body.lastIndexOf('\n')
  if (lastNewline > budget * 0.5) body = cutTo(body, lastNewline)

  body = closeOpenFence(body, budget)

  const out = body + marker
  // Belt and braces. Everything above is meant to keep `out` within cap; this
  // makes the invariant structural rather than emergent, because breaking it is
  // a Payload validation error that 500s a save and no future edit to the logic
  // above should be able to reintroduce that.
  return out.length <= cap ? out : cutTo(out, cap)
}

// Return `body`, no longer than `budget`, with no fenced block left open.
//
// Both halves of that are load-bearing and they fight each other: appending a
// closer can push past the budget, and re-slicing to make room can cut into the
// opening fence and leave a DIFFERENT block open. So this iterates to a fixed
// point rather than doing one pass.
//
// The naive one-pass version had a real defect: `body.slice(0, budget - closer.length)`
// with a closer longer than the budget passes a NEGATIVE end to String.slice,
// which trims that many characters off the END instead of cutting to a length.
// The closer was then appended anyway, unconditionally, so the result ran far
// LONGER than the cap. Reachable at production scale from a hostile article
// whose backtick run exceeds the budget.
//
// The cuts this function makes internally are the ones a caller cannot repair
// afterwards: the closer gets appended on top, so a split surrogate pair ends up
// sealed in the MIDDLE of the output where a trailing trim can no longer see it.
// Hence cutTo, never a bare slice.
const closeOpenFence = (body: string, budget: number): string => {
  let current = cutTo(body, budget)

  // Each iteration either closes the fence or strictly shortens `current`, so
  // this terminates; the bound is a backstop, not the mechanism.
  for (let i = 0; i < 8; i += 1) {
    const open = scanFences(current)
    if (open === null) return current

    const closer = `\n${'`'.repeat(open)}`
    if (current.length + closer.length <= budget) {
      const closed = current + closer
      // The closer is always its own line of exactly `open` backticks with no
      // info string, so it always closes and this re-check never fails in
      // practice. Kept as a backstop: it is what makes the loop a genuine fixed
      // point rather than an assumption about scanFences' behavior.
      if (scanFences(closed) === null) return closed
      current = closed
      continue
    }

    // When not even an empty block plus its closer fits, `room` goes negative,
    // cutTo clamps it to 0, and the next iteration returns '' — the body is
    // dropped and the marker stands alone. That used to be an explicit
    // `if (room <= 0) return ''`, which cutTo's clamp made dead: a 300,000-case
    // differential fuzz found zero outputs where the two differ.
    current = cutTo(current, budget - closer.length)
  }

  // Unreachable for the same reason as the re-check above; a backstop, not live
  // logic, so the budget can never be exceeded by falling out of the loop.
  return scanFences(current) === null ? current : ''
}

// The single cutting primitive. Cuts to `end`, clamping a negative bound to 0
// (a negative end would otherwise trim from the far side of the string), then
// backs off any dangling remnant. Every length-reducing cut in this module goes
// through it — the marker's URL bound and the line-boundary cut included, both
// of which were bare slices until a review found the first one splitting an
// astral character in an attacker-supplied URL.
const cutTo = (text: string, end: number): string =>
  text.length <= end ? text : trimDanglingCodepoint(text.slice(0, Math.max(0, end)))

// A hard character cut can split a surrogate pair, leaving a lone high surrogate
// that renders as U+FFFD in the vault, or strand a zero-width joiner so an emoji
// sequence ends mid-join. Drop the dangling remnant, which is at most a couple of
// characters and always at the end of whatever was just cut. Call it through
// cutTo rather than directly, so it lands on every cut and not just the last one.
//
// U+FE0F is deliberately NOT stripped. It is a variation selector modifying the
// character BEFORE it, so if that character survived the cut the selector is
// legitimate content — trimming it silently rewrites `⚠️` to `⚠`.
const trimDanglingCodepoint = (text: string): string => {
  let end = text.length
  while (end > 0) {
    const code = text.charCodeAt(end - 1)
    const isLoneHighSurrogate = code >= 0xd800 && code <= 0xdbff
    const isDanglingJoiner = code === 0x200d
    if (!isLoneHighSurrogate && !isDanglingJoiner) break
    end -= 1
  }
  return end === text.length ? text : text.slice(0, end)
}

// Tracks fenced blocks the way a markdown renderer does, returning the backtick
// count of a block left open at the end, or null if everything is balanced.
//
// The opener/closer asymmetry matters: an OPENING fence may carry an info string
// (```js), a CLOSING fence may not, and a block opened with N backticks is only
// closed by a run of N or more. Treating every backtick run as interchangeable
// would miss an unclosed ```js block, which is reachable through a user's own
// template even though this module's converter never emits a language.
const scanFences = (text: string): number | null => {
  let open: number | null = null
  for (const raw of text.split('\n')) {
    const match = /^ {0,3}(`{3,})(.*)$/.exec(raw.trimEnd())
    if (!match) continue
    const [, ticks, info] = match
    if (open === null) {
      // An info string cannot itself contain a backtick.
      if (!info.includes('`')) open = ticks.length
    } else if (ticks.length >= open && info.trim() === '') {
      open = null
    }
  }
  return open
}

