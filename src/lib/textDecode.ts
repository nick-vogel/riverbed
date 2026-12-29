// Feed titles/summaries arrive as HTML-escaped text (RSS encodes them), so a
// list row would otherwise render `Birdfy&#8217;s` literally. These helpers
// decode that text for display in the reader. Pure (no DOM), so they are
// SSR-safe, unit-testable, and cheap to run per row during render.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00A0',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  trade: '™',
  copy: '©',
  reg: '®',
}

// The maximum valid Unicode code point. `String.fromCodePoint` THROWS a
// RangeError for anything above this, and third-party feeds are
// untrusted input that can carry a malformed numeric entity like `&#9999999999;`.
// Since these run during React render with no error boundary above the reader,
// an unguarded throw would take down the whole list, not just one row — so an
// out-of-range reference is left as its raw text instead.
const MAX_CODE_POINT = 0x10ffff

// Decode numeric (decimal + hex) and the handful of named entities that actually
// show up in feed text. Anything unrecognized or out of range is returned verbatim.
export function decodeEntities(s?: string | null): string {
  if (!s) return ''
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, body: string) => {
    if (body[0] === '#') {
      const code =
        body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10)
      if (code > MAX_CODE_POINT) return m
      return String.fromCodePoint(code)
    }
    const named = NAMED_ENTITIES[body.toLowerCase()]
    return named ?? m
  })
}

// A clean one-line excerpt: decode entities, then drop the inline image/photo
// credit tail some feeds (The Verge, Ars) splice into the summary
// (`dek | Image: <credit> <body dump…>`). The credit marker is a pipe, one of a
// small set of caption labels, and a COLON — requiring the colon keeps a
// legitimate `Our Q3 review | Photo gallery inside` intact (no colon → no cut)
// while still stripping the machine caption + body run-on.
//
// ⚠ **A bare `| Getty Images …` tail is NOT stripped, and that is an accepted
// trade rather than an oversight.** Dropping the colon requirement would cut any
// pipe-plus-capitalised-word phrase, which over-strips ordinary titles far more
// often than it catches a bare credit. Written here, in code, because it kept
// cycling through the tracker as though it were outstanding work.
//
// **Revisit when a real feed surfaces the bare form.** That is the trigger — not
// a hypothetical, and not a periodic review.
//
// The pattern starts at the pipe and `trim` drops the spaces before it. Starting at the
// spaces searches a long run of them again from each one.
export function cleanExcerpt(s?: string | null): string {
  const text = decodeEntities(s)
  const credit = text.search(/\|\s*(?:Image|Photo|Illustration|Credit|Screenshot):\s/i)
  return (credit === -1 ? text : text.slice(0, credit)).trim()
}
