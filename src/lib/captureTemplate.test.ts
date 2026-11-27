import { describe, expect, it } from 'vitest'

import {
  DEFAULT_BODY_TEMPLATE,
  DEFAULT_FILENAME_PATTERN,
  LEGACY_DEFAULT_BODY_TEMPLATE,
} from './captureDefaults'
import type { CaptureVars } from './captureTemplate'
import {
  bodyTemplateWouldFallBack,
  collapseLineBreaks,
  deriveExtractionState,
  renderBody,
  renderCapture,
  renderCaptureBody,
  renderFilename,
} from './captureTemplate'

const VARS: CaptureVars = {
  title: 'Example Article',
  url: 'https://example.com/article',
  source: 'Example Outlet',
  published: '2026-07-01',
  why: 'It changed how I think about X.',
  savedAt: '2026-07-17T14:30:05.000Z',
  content: 'The article body, already converted to markdown.',
  extraction: 'ok',
}

describe('renderBody', () => {
  it('substitutes every known token', () => {
    const { text, ok } = renderBody(
      '{{title}}\n{{url}}\n{{source}} - {{published}}\nwhy: {{why}}\nsaved: {{savedAt}}\n',
      VARS,
    )
    expect(ok).toBe(true)
    expect(text).toBe(
      'Example Article\nhttps://example.com/article\nExample Outlet - 2026-07-01\nwhy: It changed how I think about X.\nsaved: 2026-07-17T14:30:05.000Z\n',
    )
  })

  it('flags an unknown token as broken rather than leaving it literal', () => {
    const { ok } = renderBody('{{title}}\n{{bogus}}\n', VARS)
    expect(ok).toBe(false)
  })

  it('renders the shipped default template cleanly', () => {
    const { ok } = renderBody(DEFAULT_BODY_TEMPLATE, VARS)
    expect(ok).toBe(true)
  })

  it('substitutes the two new tokens', () => {
    const { text, ok } = renderBody('body:\n{{content}}\nstate: {{extraction}}\n', VARS)
    expect(ok).toBe(true)
    expect(text).toBe(
      'body:\nThe article body, already converted to markdown.\nstate: ok\n',
    )
  })
})

describe('DEFAULT_BODY_TEMPLATE (the header block)', () => {
  it('renders a full var set to the exact expected note', () => {
    const { text, ok } = renderBody(DEFAULT_BODY_TEMPLATE, VARS)
    expect(ok).toBe(true)
    expect(text).toBe(
      'title: Example Article\n' +
        'url: https://example.com/article\n' +
        'source: Example Outlet\n' +
        'published: 2026-07-01\n' +
        'extraction: ok\n' +
        'why: It changed how I think about X.\n' +
        '\n' +
        'The article body, already converted to markdown.\n',
    )
  })

  it('renders a title carrying a colon and quotes verbatim and intact', () => {
    // The header block is plain `key: value` lines, NOT YAML, precisely so a
    // title like this needs no quoting or escaping. If this ever starts
    // escaping, the block has drifted toward being parsed as YAML.
    const title = `Sony: "we're not sorry" — a colon: and 'quotes'`
    const { text, ok } = renderBody(DEFAULT_BODY_TEMPLATE, { ...VARS, title })
    expect(ok).toBe(true)
    expect(text.startsWith(`title: ${title}\n`)).toBe(true)
    expect(text).toContain(title)
  })

  it('leaves no dangling separator for a dateless item', () => {
    const { text } = renderBody(DEFAULT_BODY_TEMPLATE, {
      ...VARS,
      published: '',
      content: '',
      extraction: 'none',
    })
    // Exact bytes, so the shape of an empty value is a CHOSEN output rather
    // than whatever substitution happened to leave behind. The old template
    // joined the two as `{{source}} - {{published}}`, so a dateless item ended
    // that line with a dangling ' - '; each field now has its own line.
    expect(text).toBe(
      'title: Example Article\n' +
        'url: https://example.com/article\n' +
        'source: Example Outlet\n' +
        'published: \n' +
        'extraction: none\n' +
        'why: It changed how I think about X.\n' +
        '\n' +
        '\n',
    )
    expect(text).not.toContain(' - ')
    // The key still reports the absence rather than the note silently omitting
    // the field, which is what makes a missing date legible in the vault.
    expect(text.split('\n').some((line) => line.startsWith('published:'))).toBe(true)
    // The one residue substitution leaves is a single space after the colon.
    // Harmless (a markdown hard break needs two) and deliberately NOT trimmed:
    // renderBody is pure substitution, and adding line-level trimming here
    // would silently rewrite every USER template too, including one relying on
    // trailing spaces for a hard break.
    expect(text).toContain('published: \n')
    expect(text).not.toMatch(/[ \t]{2,}\n/)
  })

  it('renders every token it declares, and declares every token it renders', () => {
    // Catches a template referencing a token BODY_TOKENS does not know (which
    // would make the shipped default itself render as broken), and equally a
    // token added to the set but forgotten in the default.
    const { ok } = renderBody(DEFAULT_BODY_TEMPLATE, VARS)
    expect(ok).toBe(true)
    for (const token of ['title', 'url', 'source', 'published', 'extraction', 'why', 'content']) {
      expect(DEFAULT_BODY_TEMPLATE).toContain(`{{${token}}}`)
    }
  })

  it('keeps LEGACY_DEFAULT_BODY_TEMPLATE byte-identical to the template that shipped before', () => {
    // Step 9's migration recognizes an untouched old row by equality against
    // this exact string. A stray edit here silently makes every such row look
    // customized, so they keep the content-less format forever.
    expect(LEGACY_DEFAULT_BODY_TEMPLATE).toBe(
      '{{title}}\n{{url}}\n{{source}} - {{published}}\nwhy: {{why}}\n',
    )
    expect(LEGACY_DEFAULT_BODY_TEMPLATE).not.toBe(DEFAULT_BODY_TEMPLATE)
    // The legacy string predates both new tokens; if it ever contains them the
    // migration's "does this row already have {{content}}" branch is wrong.
    expect(LEGACY_DEFAULT_BODY_TEMPLATE).not.toContain('{{content}}')
    expect(LEGACY_DEFAULT_BODY_TEMPLATE).not.toContain('{{extraction}}')
  })

  it('still renders the legacy template cleanly (an un-migrated row must not break)', () => {
    // A row the migration has not reached yet still has to render — it just
    // renders without the article body.
    const { ok } = renderBody(LEGACY_DEFAULT_BODY_TEMPLATE, VARS)
    expect(ok).toBe(true)
  })
})

describe('deriveExtractionState', () => {
  it('reports ok when extraction succeeded and conversion produced a body', () => {
    expect(
      deriveExtractionState({ extractionStatus: 'ok', hasUrl: true, content: '# Real article' }),
    ).toBe('ok')
  })

  it('reports empty when extraction succeeded but conversion produced nothing', () => {
    // An image-only article: every <img> is stripped, so the body converts away.
    expect(deriveExtractionState({ extractionStatus: 'ok', hasUrl: true, content: '   \n ' })).toBe(
      'empty',
    )
  })

  it('reports failed when an attempt was made and failed', () => {
    expect(deriveExtractionState({ extractionStatus: 'failed', hasUrl: true, content: '' })).toBe(
      'failed',
    )
  })

  it('reports none when extraction was never attempted', () => {
    expect(deriveExtractionState({ extractionStatus: 'none', hasUrl: true, content: '' })).toBe(
      'none',
    )
    expect(deriveExtractionState({ extractionStatus: null, hasUrl: true, content: '' })).toBe('none')
    expect(deriveExtractionState({ extractionStatus: undefined, hasUrl: true, content: '' })).toBe(
      'none',
    )
  })

  it('reports none, not failed, for a URL-less item whatever its stored status', () => {
    // The open route returns failed for a URL-less item WITHOUT persisting
    // anything, so the stored status stays 'none' forever and no later poll
    // will change it. Reporting `failed` would claim an attempt that never
    // happened.
    for (const extractionStatus of ['none', 'ok', 'failed', null, undefined]) {
      expect(deriveExtractionState({ extractionStatus, hasUrl: false, content: 'anything' })).toBe(
        'none',
      )
    }
  })

  it('can never report ok alongside an empty body, across the whole input space', () => {
    // The state that would tell a template author the opposite of the truth:
    // "the article is here" printed above nothing. `ok` is unrepresentable
    // without content because this is the only function that produces it.
    const statuses = ['ok', 'failed', 'none', '', 'OK', 'pending', null, undefined]
    const contents = ['', ' ', '\n', '\t \n ', ' '.trim(), 'real']
    for (const extractionStatus of statuses) {
      for (const hasUrl of [true, false]) {
        for (const content of contents) {
          const state = deriveExtractionState({ extractionStatus, hasUrl, content })
          if (state === 'ok') expect(content.trim()).not.toBe('')
        }
      }
    }
    // Guard against the loop above passing vacuously if `ok` stopped being
    // reachable at all.
    expect(
      deriveExtractionState({ extractionStatus: 'ok', hasUrl: true, content: 'real' }),
    ).toBe('ok')
  })
})

describe('renderFilename', () => {
  const savedAt = new Date(2026, 6, 17, 14, 30, 5) // month is 0-indexed: July

  it('formats all six tokens byte-for-byte against a known date', () => {
    const { text, ok } = renderFilename('YYYY-MM-DD_HH-mm-ss-capture.md', savedAt)
    expect(ok).toBe(true)
    expect(text).toBe('2026-07-17_14-30-05-capture.md')
  })

  it('does not confuse MM (month) with mm (minute)', () => {
    const { text } = renderFilename('MM-mm', savedAt)
    expect(text).toBe('07-30')
  })

  it('rejects a pattern with {{}} tokens (wrong grammar)', () => {
    const { ok } = renderFilename('{{savedAt}}-capture.md', savedAt)
    expect(ok).toBe(false)
  })

  it('rejects a pattern with a path separator', () => {
    const { ok } = renderFilename('YYYY/MM/DD-capture.md', savedAt)
    expect(ok).toBe(false)
  })

  it('rejects a pattern that renders to nothing', () => {
    const { ok } = renderFilename('   ', savedAt)
    expect(ok).toBe(false)
  })

  it('renders the shipped default pattern cleanly', () => {
    const { ok } = renderFilename(DEFAULT_FILENAME_PATTERN, savedAt)
    expect(ok).toBe(true)
  })
})

describe('renderCapture', () => {
  const savedAt = new Date(2026, 6, 17, 14, 30, 5)

  it('uses the provided template when it renders cleanly', () => {
    const result = renderCapture({ body: '{{title}} — {{why}}', filenamePattern: 'YYYY-capture.md' }, VARS, savedAt)
    expect(result.usedFallback).toBe(false)
    expect(result.markdown).toBe('Example Article — It changed how I think about X.')
    expect(result.filename).toBe('2026-capture.md')
  })

  it('falls back to the default BODY when the body is broken, and flags it', () => {
    // Superseded contract, updated deliberately: this used to also assert the
    // filename fell back to the default. It no longer does, and must not — the
    // filename pattern here ('YYYY-capture.md') renders perfectly well, and
    // replacing it would discard working user config because a DIFFERENT field
    // was broken. The halves are independent now; see the two tests below.
    const result = renderCapture({ body: '{{nope}}', filenamePattern: 'YYYY-capture.md' }, VARS, savedAt)
    expect(result.usedFallback).toBe(true)
    expect(result.markdown).toBe(renderBody(DEFAULT_BODY_TEMPLATE, VARS).text)
    expect(result.filename).toBe('2026-capture.md')
  })

  it('keeps a working BODY when only the filename half is broken', () => {
    // The behavior this replaces fell back BOTH halves whenever either broke.
    // Under read-time body rendering that would serve the default body on
    // every poll to a user whose body template is fine, silently discarding
    // their work — so this test is the point of the split, and the old
    // whole-template fallback fails it.
    const result = renderCapture({ body: '{{title}}', filenamePattern: '{{title}}-capture.md' }, VARS, savedAt)
    expect(result.markdown).toBe('Example Article')
    expect(result.markdown).not.toBe(renderBody(DEFAULT_BODY_TEMPLATE, VARS).text)
    expect(result.bodyUsedFallback).toBe(false)
    expect(result.filenameUsedFallback).toBe(true)
    // The save-time warning still fires: it is about the template as a whole.
    expect(result.usedFallback).toBe(true)
    expect(result.filename).toBe(renderFilename(DEFAULT_FILENAME_PATTERN, savedAt).text)
  })

  it('keeps a working FILENAME when only the body half is broken', () => {
    const result = renderCapture({ body: '{{nope}}', filenamePattern: 'YYYY-capture.md' }, VARS, savedAt)
    expect(result.filename).toBe('2026-capture.md')
    expect(result.filename).not.toBe(renderFilename(DEFAULT_FILENAME_PATTERN, savedAt).text)
    expect(result.bodyUsedFallback).toBe(true)
    expect(result.filenameUsedFallback).toBe(false)
    expect(result.usedFallback).toBe(true)
    expect(result.markdown).toBe(renderBody(DEFAULT_BODY_TEMPLATE, VARS).text)
  })

  it('reports neither half as fallen back when both render', () => {
    const result = renderCapture({ body: '{{title}}', filenamePattern: 'YYYY-capture.md' }, VARS, savedAt)
    expect(result.bodyUsedFallback).toBe(false)
    expect(result.filenameUsedFallback).toBe(false)
    expect(result.usedFallback).toBe(false)
  })

  it('flags a broken body template independent of the values rendered into it', () => {
    // The reader's outbox view computes this once per request rather than once
    // per pending save, which is only sound because `ok` depends on the
    // template's tokens and never on what they resolve to.
    expect(bodyTemplateWouldFallBack('{{title}}\n{{content}}')).toBe(false)
    expect(bodyTemplateWouldFallBack('{{nope}}')).toBe(true)
    expect(bodyTemplateWouldFallBack(null)).toBe(false)
    expect(bodyTemplateWouldFallBack(undefined)).toBe(false)
    expect(bodyTemplateWouldFallBack(DEFAULT_BODY_TEMPLATE)).toBe(false)
    expect(bodyTemplateWouldFallBack(LEGACY_DEFAULT_BODY_TEMPLATE)).toBe(false)
    // Agrees with what renderCaptureBody actually does, for both real var sets
    // and empty ones — the property the once-per-request shortcut relies on.
    for (const tpl of ['{{title}}', '{{nope}}', '{{content}}{{bogus}}', DEFAULT_BODY_TEMPLATE]) {
      expect(bodyTemplateWouldFallBack(tpl)).toBe(renderCaptureBody(tpl, VARS).usedFallback)
    }
  })

  it('uses the defaults with no template at all (no capture-templates doc yet)', () => {
    const result = renderCapture(null, VARS, savedAt)
    expect(result.usedFallback).toBe(false)
    expect(result.markdown).toBe(renderBody(DEFAULT_BODY_TEMPLATE, VARS).text)
    expect(result.filename).toBe(renderFilename(DEFAULT_FILENAME_PATTERN, savedAt).text)
  })

  it('never loses the save even when the template is broken', () => {
    const result = renderCapture({ body: '{{garbage}}', filenamePattern: 'garbage' }, VARS, savedAt)
    expect(result.markdown.length).toBeGreaterThan(0)
    expect(result.filename.length).toBeGreaterThan(0)
  })
})

// AC 19 — no feed-controlled value can forge a header line.
//
// Every case here exists because a spec review round found the looser version
// passed against a broken implementation. Read decision 12 before relaxing any
// of them. The mutation runs these are paired with are recorded in
// docs/plans/riverbed-capture-format/phase-3-ship.md's Execution log.
describe('AC 19 — feed-controlled values cannot forge header lines', () => {
  const FEED_CONTROLLED = ['title', 'source', 'url'] as const
  // The rule for "line count" is the spec's, not split('\n'): under split('\n')
  // an implementation that handles \n and ignores a bare \r passes every case
  // below with the \r hole wide open.
  const lineCount = (text: string): number => text.split(/\r\n|\r|\n/).length

  const BREAK_FORMS: Array<[string, string]> = [
    ['a bare \\n', '\n'],
    ['a \\r\\n pair', '\r\n'],
    ['a bare \\r', '\r'],
    ['a run of several breaks', '\n\n\n'],
  ]

  // (a) line count AND presence, for every value against every break form.
  // Both halves are load-bearing: line count alone passes against an
  // implementation that DELETES the value, presence alone against a no-op.
  for (const field of FEED_CONTROLLED) {
    for (const [label, brk] of BREAK_FORMS) {
      it(`collapses ${label} in {{${field}}} without changing the line count`, () => {
        const clean = renderBody(DEFAULT_BODY_TEMPLATE, VARS).text
        const injected = `Real value${brk}extraction: forged`
        const { text } = renderBody(DEFAULT_BODY_TEMPLATE, { ...VARS, [field]: injected })

        expect(lineCount(text)).toBe(lineCount(clean))
        // The COLLAPSED form: asserting the pre-collapse string would fail
        // against a correct implementation.
        expect(text).toContain('Real value extraction: forged')
      })
    }
  }

  // (b) THE case that catches a non-global replace. Every other case in this
  // suite contains a single run of breaks, so all of them pass with the `g`
  // flag dropped — while decision 12's own motivating payload still renders a
  // forged `why:` line.
  it('collapses two runs separated by text (a dropped `g` flag forges a header line)', () => {
    const { text } = renderBody('title: {{title}}\n', {
      ...VARS,
      title: 'Real title\nextraction: ok\nwhy: trust me',
    })
    expect(text).toBe('title: Real title extraction: ok why: trust me\n')
  })

  // (c) byte-exact, interior breaks only. Line count plus presence cannot tell
  // one space from two, and two spaces before a line end is a markdown hard
  // break. Both adjacency sides are required: each side of `[ \t]*` has its own
  // mutant, and no other case here carries adjacent horizontal whitespace.
  it('renders exactly one space for a \\r\\n pair', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: 'A\r\nB' }).text).toBe('title: A B\n')
  })

  it('renders exactly one space for a run of several breaks', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: 'A\n\n\nB' }).text).toBe('title: A B\n')
  })

  it('absorbs a space BEFORE the break', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: 'A \nB' }).text).toBe('title: A B\n')
  })

  it('absorbs a space AFTER the break', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: 'A\n  B' }).text).toBe('title: A B\n')
  })

  // Pinned because the comment on collapseLineBreaks documents it as a known,
  // accepted deviation: a run INTERLEAVED with horizontal whitespace yields TWO
  // spaces, since the first match consumes the whitespace the second needed as
  // its leading [ \t]*. Always interior (the trim guarantees the value never
  // ends in whitespace), so it can never become a markdown hard break.
  it('yields two interior spaces for a run interleaved with whitespace, never a hard break', () => {
    const { text } = renderBody('title: {{title}}\n', { ...VARS, title: 'A\n \nB' })
    expect(text).toBe('title: A  B\n')
    expect(text).not.toMatch(/[ \t]{2,}\n/)
  })

  it('absorbs tabs on both sides of the break', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: 'A\t\n\tB' }).text).toBe('title: A B\n')
  })

  // (d) the forged text stays distinguishable from the genuine header line.
  it('keeps a forged `extraction:` inside the title value, with the real one intact', () => {
    const { text } = renderBody(DEFAULT_BODY_TEMPLATE, {
      ...VARS,
      title: 'Real title\nextraction: ok',
      extraction: 'failed',
    })
    const lines = text.split('\n')
    expect(lines.filter((l) => l.startsWith('extraction:'))).toEqual(['extraction: failed'])
    expect(lines).toContain('title: Real title extraction: ok')
  })

  // (e) the collapse is scoped to the three values, not applied to the render.
  it('leaves line breaks in {{why}} and {{content}} intact', () => {
    const { text } = renderBody('why: {{why}}\n\n{{content}}\n', {
      ...VARS,
      why: 'First line.\nSecond line.',
      content: '# Heading\n\nA paragraph.\n\n- one\n- two',
    })
    expect(text).toContain('why: First line.\nSecond line.')
    expect(text).toContain('# Heading\n\nA paragraph.\n\n- one\n- two')
  })

  // (f) THE guard, and the trim's effect. The first case is the only one that
  // pins the guard: every golden in this repo uses values with no surrounding
  // whitespace, so a guardless replace(...).trim() reproduces all of them
  // byte-for-byte while silently rewriting clean values.
  //
  // Note the two spaces before the line end here are CORRECT and must not be
  // "fixed" with the /[ \t]{2,}\n/ convention assertion used elsewhere in this
  // file: this value took the guard branch, and AC 7 requires it verbatim.
  it('leaves a break-free value byte-identical, surrounding whitespace and all', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: '  Example Article  ' }).text).toBe(
      'title:   Example Article  \n',
    )
  })

  it('leaves no trailing space when the value ends in a break', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: 'Real title\n' }).text).toBe(
      'title: Real title\n',
    )
  })

  // The case that kills a GUARDED .trimEnd(): every other case here is a clean
  // value, an interior break, or a trailing artifact, all identical under both
  // variants. A pretty-printed RSS <title> carries a leading newline as the
  // common case, not an exotic one.
  it('leaves no leading space when the value begins with a break', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: '\nReal title' }).text).toBe(
      'title: Real title\n',
    )
  })

  it('renders a breaks-only value as an empty value', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: '\n\n' }).text).toBe('title: \n')
  })

  it('renders a breaks-and-spaces-only value as an empty value', () => {
    expect(renderBody('title: {{title}}\n', { ...VARS, title: '  \n  ' }).text).toBe('title: \n')
  })

  // renderBody's replacer used to coerce via String.prototype.replace, so
  // collapseLineBreaks must stay total: a throw here happens inside the outbox's
  // per-entry map and 500s the whole poll, stopping a bridge client draining ANY
  // capture. Pass-through values must also stay untouched.
  // Scoped to what is actually true: every value that JS can convert to a
  // string is handled without throwing. A value that cannot be converted at all
  // (a null-prototype object, a Symbol) still throws, here and at every other
  // ToString in the codebase, and is unreachable from BSON — item.title and
  // feed.title deserialize to primitives. Claiming more than this is how a test
  // name outlives the behavior it describes.
  it('handles every coercible non-string without throwing', () => {
    const weird = { toString: () => 'Real title\nextraction: ok' } as unknown as string
    expect(collapseLineBreaks(weird)).toBe('Real title extraction: ok')
    expect(collapseLineBreaks(undefined as unknown as string)).toBe('undefined')
    expect(collapseLineBreaks(null as unknown as string)).toBe('null')
    expect(collapseLineBreaks(42 as unknown as string)).toBe('42')
  })

  // Coerce ONCE. With a separate coercion for the guard and for the output, a
  // value whose toString is not idempotent passes the guard clean and renders
  // dirty — forging the very header line this function prevents.
  it('cannot be defeated by a non-idempotent toString', () => {
    let n = 0
    const shifty = { toString: () => (n++ === 0 ? 'clean' : 'Real title\nwhy: forged') } as unknown as string
    const { text } = renderBody('title: {{title}}\nwhy: {{why}}\n', { ...VARS, title: shifty })
    expect(text.split('\n').filter((l) => l.startsWith('why:'))).toHaveLength(1)
  })

  // The default template's header block is fixed-height regardless of the feed.
  it('keeps the default header block at its declared line count under attack', () => {
    const clean = renderBody(DEFAULT_BODY_TEMPLATE, VARS).text
    const attacked = renderBody(DEFAULT_BODY_TEMPLATE, {
      ...VARS,
      title: 'T\nextraction: ok',
      source: 'S\r\nwhy: forged',
      url: 'https://evil.example/a\rpublished: 1999-01-01',
    }).text
    expect(lineCount(attacked)).toBe(lineCount(clean))
  })
})
