import { describe, expect, it } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import { cleanExcerpt, decodeEntities } from './textDecode'

describe('decodeEntities', () => {
  it('returns empty string for null/undefined/empty', () => {
    expect(decodeEntities(null)).toBe('')
    expect(decodeEntities(undefined)).toBe('')
    expect(decodeEntities('')).toBe('')
  })

  it('decodes decimal numeric references', () => {
    expect(decodeEntities('Birdfy&#8217;s feeder')).toBe('Birdfy’s feeder')
  })

  it('decodes hex numeric references (upper and lower x)', () => {
    expect(decodeEntities('a&#x2019;b')).toBe('a’b')
    expect(decodeEntities('a&#X2019;b')).toBe('a’b')
  })

  it('decodes the named entities feeds actually emit', () => {
    expect(decodeEntities('AT&amp;T &lt;tag&gt; &quot;q&quot; &hellip;')).toBe('AT&T <tag> "q" …')
    expect(decodeEntities('&mdash;&ndash;&rsquo;&copy;')).toBe('—–’©')
  })

  it('leaves unknown named entities verbatim', () => {
    expect(decodeEntities('a &bogus; b')).toBe('a &bogus; b')
  })

  // Regression: an out-of-range numeric entity from an untrusted feed must NOT
  // throw (String.fromCodePoint(>0x10FFFF) is a RangeError). It renders during
  // the reader list with no error boundary, so a throw would blank the whole route.
  it('does not throw on out-of-range numeric references; leaves them raw', () => {
    expect(() => decodeEntities('AT&#9999999999;T')).not.toThrow()
    expect(decodeEntities('AT&#9999999999;T')).toBe('AT&#9999999999;T')
    expect(decodeEntities('x&#x110000;y')).toBe('x&#x110000;y')
    // just past the boundary is left raw; the top valid point still decodes
    expect(decodeEntities('&#x10FFFF;')).toBe(String.fromCodePoint(0x10ffff))
  })

  // Regression: a numeric reference with a stray letter in it is not a numeric
  // reference at all. A digit-prefix match would decode `&#12a;` to the code
  // point 12 and eat the `a`, silently corrupting a title. The whole run has to
  // survive verbatim, and a well-formed reference beside it must still decode.
  it('leaves a malformed numeric reference verbatim rather than truncating it', () => {
    expect(decodeEntities('&#12a;')).toBe('&#12a;')
    expect(decodeEntities('Costs &#12a; dollars')).toBe('Costs &#12a; dollars')
    expect(decodeEntities('a&#1x2;b')).toBe('a&#1x2;b')
    // valid neighbours are unaffected by the stricter match
    expect(decodeEntities('&#8217;')).toBe('’')
    expect(decodeEntities('&#x2019;')).toBe('’')
    expect(decodeEntities('&#X2019;')).toBe('’')
  })

  // Asserted by code point, not by a pasted literal: U+00A0 and an ordinary U+0020
  // space render identically, so a literal in the source would be invisible in
  // review and a regression to the wrong character would read as correct.
  it('decodes &nbsp; to a real non-breaking space (U+00A0), not a plain space', () => {
    expect(decodeEntities('&nbsp;').codePointAt(0)).toBe(0x00a0)
    expect(decodeEntities('ten&nbsp;dollars')).toBe('ten' + String.fromCharCode(0x00a0) + 'dollars')
  })
})

describe('cleanExcerpt', () => {
  it('decodes entities like decodeEntities', () => {
    expect(cleanExcerpt('1010Benja won&#8217;t apologize')).toBe('1010Benja won’t apologize')
  })

  it('strips an inline image/photo credit tail (labelled with a colon)', () => {
    expect(cleanExcerpt('The dek. | Image: 1010Benja / Instagram And then the body runs on...')).toBe(
      'The dek.',
    )
    expect(cleanExcerpt('A summary | Photo: Getty Images more body text')).toBe('A summary')
  })

  it('does NOT strip a pipe phrase that is not a colon-labelled credit', () => {
    expect(cleanExcerpt('Our Q3 review | Photo gallery inside')).toBe('Our Q3 review | Photo gallery inside')
  })

  it('leaves a plain summary untouched', () => {
    expect(cleanExcerpt('It comes with a solar panel.')).toBe('It comes with a solar panel.')
  })

  it('returns empty for missing input', () => {
    expect(cleanExcerpt(null)).toBe('')
  })
})

describe('cleanExcerpt: a long run of spaces', () => {
  it('is read in one pass', async () => {
    const text = `One | two${' '.repeat(100_000)}three`
    let excerpt = ''
    const ms = await cpuMs(() => {
      excerpt = cleanExcerpt(`${text} \n  |  photo: Someone\nThe body`)
    })
    expect(excerpt).toBe(text)
    expect(ms).toBeLessThan(ONE_PASS_MS)
  }, 60_000)
})
