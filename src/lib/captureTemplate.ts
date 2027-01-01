import { DEFAULT_BODY_TEMPLATE, DEFAULT_FILENAME_PATTERN } from './captureDefaults'
import { SAVES_RENDERED_MARKDOWN_MAX } from './captureLimits'

// What the capture body actually carries, reported to the template author as
// {{extraction}}. Deliberately NOT a mirror of items.extractionStatus: that
// field describes whether a fetch+parse succeeded, this describes whether the
// note in front of you has an article in it, and the two disagree in both
// directions (a successful extraction can convert to nothing; a URL-less item
// never attempts and so never records a failure).
export type ExtractionState = 'ok' | 'empty' | 'none' | 'failed'

// Body tokens: {{}} data-substitution only, no expression evaluation — the
// injection-risk fallback the plan's Risks table names. An unknown token in
// the template is treated as broken, not silently left as literal text.
export type CaptureVars = {
  title: string
  url: string
  source: string
  published: string
  why: string
  savedAt: string
  content: string
  extraction: ExtractionState
}

// The header block is LINE-ORIENTED, and `title`, `source` and `url` are stored
// verbatim from the feed. Without this, an item titled
// `Real title\nextraction: ok\nwhy: trust me` renders three header lines where
// the template author wrote one, and nothing downstream — a reader, a grep, a
// vault-side parser — can tell the forged lines from the genuine ones.
//
// The exact form is pinned by the spec (decision 12), not chosen here, because
// several defensible readings of "collapse to a space" produce different bytes
// in a user's vault and no line-count check distinguishes them:
//
//   - the GUARD means a value with no line break is returned untouched, so
//     AC 7's verbatim guarantee holds by construction rather than by inspection.
//     (For this function. A stored or sent note can still hold a mark of a value
//     as an entity: `feedValues.ts` writes the values before they come here.)
//     Without it, `source: The Verge ` is silently rewritten to `The Verge`, and
//     every golden in this repo uses values with no surrounding whitespace, so
//     nothing would have caught it.
//   - `[ \t]*` on BOTH sides, and `+`: a `\r\n` pair, a run of CONSECUTIVE
//     breaks, and a break with spaces around it all yield exactly ONE space. A
//     per-character replace yields two, and two spaces before a line end is a
//     markdown hard break.
//     Known and accepted: a run INTERLEAVED with horizontal whitespace
//     (`'A\n \nB'`) yields TWO spaces, because the first match consumes the
//     whitespace the second would have needed as its leading `[ \t]*`. Harmless
//     by construction — `.trim()` means a collapsed value never ENDS in
//     whitespace, so the pair is always interior and can never become a hard
//     break. Pinned by a test rather than left to be rediscovered.
//   - only `\r` and `\n` count. `\v`, `\f`, U+0085, U+2028 and U+2029 pass
//     through: none is a line break to a markdown renderer, to grep, or to
//     split('\n'). Worth knowing that Python's str.splitlines() DOES split on
//     all five, so a vault-side parser written in Python sees more lines than
//     this function guarantees.
//   - `g`, because two breaks separated by text are two runs. Without it the
//     example above still forges its `why:` line.
//   - `.trim()`, scoped by the guard, so a leading or trailing break leaves no
//     stray space. `.trimEnd()` is not enough: a pretty-printed RSS <title>
//     carries a LEADING newline as the common case.
//
// `why` and `content` are deliberately NOT sanitized: the first is the user's
// own typed text and the second is an article body that is multi-line by
// definition.
//
// This lives here, and never in articleToMarkdown.ts, because this module is
// imported by the client bundle (readerFixtureAdapter.ts) and the Remotion bundle
// (video/Walkthrough.tsx) — putting it there would pull turndown into both,
// and the consumer gate only scans direct import specifiers.
export const collapseLineBreaks = (value: string): string => {
  // Coerce ONCE, up front, and test the coerced string. Two coercions is a real
  // hole rather than a style point: `/[\r\n]/.test(value)` performs its own
  // ToString, and returning `value` unchanged left renderBody's replacer to
  // coerce a second time for output. A value whose `toString` is not idempotent
  // then passes the guard clean and renders dirty, forging the header line this
  // function exists to prevent. Coercing here also removes the last throw path:
  // the bare `.test()` threw on a null-prototype object, inside GET
  // /app-outbox's per-entry map, which would 500 an entire poll and stop a
  // bridge client draining ANY capture rather than just the bad one.
  //
  // Byte-identical for every real string, so AC 7's verbatim guarantee is
  // untouched, and identical in RENDERED output for the non-string cases too
  // (String.prototype.replace would have coerced them the same way downstream).
  const text = String(value)
  if (!/[\r\n]/.test(text)) return text
  // The first half takes spaces with no break after them as one match and keeps them. Without it,
  // a long run of spaces is searched again from each one.
  return text.replace(/([ \t]+)(?![ \t\r\n])|[ \t]*[\r\n]+[ \t]*/g, (_all, kept?: string) => kept ?? ' ').trim()
}

const FEED_CONTROLLED_TOKENS = new Set<keyof CaptureVars>(['title', 'source', 'url'])

const BODY_TOKEN_RE = /\{\{\s*([a-zA-Z]+)\s*\}\}/g
const BODY_TOKENS = new Set<keyof CaptureVars>([
  'title',
  'url',
  'source',
  'published',
  'why',
  'savedAt',
  'content',
  'extraction',
])

// The ONLY producer of an ExtractionState, so `ok` alongside an empty body is
// unrepresentable rather than merely discouraged. Both callers (the save route
// and the read-time outbox render) hold the same three facts and would
// otherwise each hand-roll this branch, which is how the two would drift.
//
// `none` covers a URL-less item as well as an unattempted one. The open route
// (app-items.$id.open.ts) returns failed without persisting anything for a
// URL-less item, so extractionStatus stays 'none' forever;
// reporting `failed` here would tell a template author an attempt was made
// when none ever was, and no later poll will change it.
export const deriveExtractionState = (input: {
  extractionStatus: string | null | undefined
  hasUrl: boolean
  content: string
}): ExtractionState => {
  if (!input.hasUrl) return 'none'
  if (input.extractionStatus === 'failed') return 'failed'
  if (input.extractionStatus !== 'ok') return 'none'
  // Extraction succeeded, so the only question left is whether conversion
  // produced anything — an image-only article strips to nothing.
  return input.content.trim() === '' ? 'empty' : 'ok'
}

export const renderBody = (template: string, vars: CaptureVars): { text: string; ok: boolean } => {
  let ok = true
  let length = 0
  const text = template.replace(BODY_TOKEN_RE, (match, token: string) => {
    if (!BODY_TOKENS.has(token as keyof CaptureVars)) {
      ok = false
      return match
    }
    const key = token as keyof CaptureVars
    // Sanitizing HERE, at the innermost seam, is deliberate. The save path and
    // the outbox read path build CaptureVars independently, and the design
    // depends on the stored snapshot and the live render being interchangeable
    // for a bridge client — a sanitizer at each call site is two chances to
    // drift. It also has to be `renderBody` rather than the renderCapture*
    // wrappers, because three callers (readerFixtureAdapter.ts,
    // Walkthrough.tsx, and bodyTemplateWouldFallBack below) reach this function directly.
    // The capture is cut at this length, so later values would be built and thrown
    // away. The one that crosses it is kept whole, so `truncateRendered` still sees an
    // over-long text and adds its marker.
    if (length > SAVES_RENDERED_MARKDOWN_MAX) return ''
    const value = FEED_CONTROLLED_TOKENS.has(key) ? collapseLineBreaks(vars[key]) : String(vars[key])
    length += value.length
    return value
  })
  return { text, ok }
}

// Filename grammar is a DISTINCT six-token date-format set (YYYY, MM, DD,
// HH, mm, ss), not the body's {{}} tokens — see the plan's binding
// "Access + reuse boundaries" section for why. A pattern is malformed if it
// mixes in {{}} tokens, contains a path separator, or renders to nothing.
const FILENAME_TOKEN_RE = /YYYY|MM|DD|HH|mm|ss/g
const pad = (n: number): string => String(n).padStart(2, '0')

export const renderFilename = (pattern: string, savedAt: Date): { text: string; ok: boolean } => {
  if (/[{}]/.test(pattern) || pattern.includes('/') || pattern.includes('\\')) {
    return { text: '', ok: false }
  }
  const tokenValues: Record<string, string> = {
    YYYY: String(savedAt.getFullYear()),
    MM: pad(savedAt.getMonth() + 1),
    DD: pad(savedAt.getDate()),
    HH: pad(savedAt.getHours()),
    mm: pad(savedAt.getMinutes()),
    ss: pad(savedAt.getSeconds()),
  }
  const text = pattern.replace(FILENAME_TOKEN_RE, (token) => tokenValues[token])
  if (!text.trim()) return { text: '', ok: false }
  return { text, ok: true }
}

// The two halves fall back INDEPENDENTLY.
//
// They used to fall back together: if either was broken, both were replaced by
// the shipped defaults. That was defensible while both were computed once, at
// save time. It is not defensible now. The body is rendered at OUTBOX-READ
// time and the filename stays frozen at save, so a whole-template fallback
// would serve the DEFAULT body on every poll to a user whose body template is
// perfectly good but whose filename pattern is broken — silently discarding
// their work, on every entry, forever, with the only signal being a warning
// they saw once at save time.
//
// Each half still falls back to its own shipped default, which always renders
// `ok`, so a save is never lost to a bad template.

export const renderCaptureBody = (
  body: string | null | undefined,
  vars: CaptureVars,
): { markdown: string; usedFallback: boolean } => {
  const result = renderBody(body ?? DEFAULT_BODY_TEMPLATE, vars)
  if (result.ok) return { markdown: result.text, usedFallback: false }
  return { markdown: renderBody(DEFAULT_BODY_TEMPLATE, vars).text, usedFallback: true }
}

const renderCaptureFilename = (
  pattern: string | null | undefined,
  savedAt: Date,
): { filename: string; usedFallback: boolean } => {
  const result = renderFilename(pattern ?? DEFAULT_FILENAME_PATTERN, savedAt)
  if (result.ok) return { filename: result.text, usedFallback: false }
  return { filename: renderFilename(DEFAULT_FILENAME_PATTERN, savedAt).text, usedFallback: true }
}

// Whether a body template would fall back, independent of the values it is
// rendered with. `renderBody`'s `ok` depends only on which TOKENS the template
// names, never on what they resolve to, so this is a property of the template
// alone — which is what lets the reader's outbox view compute it once per
// request rather than once per pending save.
export const bodyTemplateWouldFallBack = (body: string | null | undefined): boolean =>
  !renderBody(body ?? DEFAULT_BODY_TEMPLATE, {
    title: '',
    url: '',
    source: '',
    published: '',
    why: '',
    savedAt: '',
    content: '',
    extraction: 'none',
  }).ok

// The save path's entry point: renders body + filename together. Each half
// falls back on its own, and `usedFallback` is the OR of the two, because it
// drives the save-time "your template is broken" warning and that warning is
// about the template as a whole.
export const renderCapture = (
  template: { body: string; filenamePattern: string } | null,
  vars: CaptureVars,
  savedAt: Date,
): { markdown: string; filename: string; usedFallback: boolean } => {
  const body = renderCaptureBody(template?.body, vars)
  const filename = renderCaptureFilename(template?.filenamePattern, savedAt)
  return {
    markdown: body.markdown,
    filename: filename.filename,
    usedFallback: body.usedFallback || filename.usedFallback,
  }
}
