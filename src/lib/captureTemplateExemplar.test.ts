// AC 22 — the vault-capture exemplar diff.
//
// This is the criterion Phase 5 deferred and Phase 6 Step 10 owns: prove the
// DEFAULT capture template renders the shape a capture actually has in Nick's
// Obsidian vault.
//
// The committed exemplar is SYNTHETIC (nick-vogel/riverbed#220). It replaced a
// real 2026-07-26 vault capture of a news article, which could not ship in a
// public repository. It was written by hand in that capture's shape: the same
// header grammar, the same `  |  ` byline and stray ` | ` line the converter
// emits, curly quotes, escaped brackets and a trailing heading. What this file
// cannot observe on its own is whether a capture the Obsidian plugin delivers
// TODAY still has that shape. That is the human step: point
// `VAULT_EXEMPLAR_PATH` at a fresh real capture and run
// `node scripts/gate-templates.mjs`.
//
// The check is a ROUND TRIP, and its direction matters. It parses the exemplar
// back into `CaptureVars` using the grammar the default template writes, renders
// `DEFAULT_BODY_TEMPLATE` from those vars, and asserts the result is byte-identical
// to the exemplar. That is deliberately NOT vacuous: the values come from the
// file, so nothing here can pass by echoing itself — every structural property of
// the template (which keys, in which order, with which labels and separators, the
// blank line before the body, the single trailing newline) has to match the
// exemplar file or the diff fails. Editing the template without re-supplying an exemplar is
// exactly the change this is here to catch, and per the plan the template is what
// yields: the vault convention is the source of truth.
//
// `scripts/gate-templates.mjs` runs this file. Until 2026-07-26 it SKIPPED this
// assertion whenever `VAULT_EXEMPLAR_PATH` was unset, which is the shape of check
// this repo has been bitten by repeatedly — an unset env var read as a pass. The
// exemplar is now committed, so the assertion always runs; the env var remains as
// an override for pointing at a fresher capture, and a path that is set but missing
// FAILS rather than falling back to the fixture.
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { SAVES_RENDERED_MARKDOWN_MAX } from './captureLimits'
import { DEFAULT_FILENAME_PATTERN } from './captureDefaults'
import { renderCaptureBody, renderFilename, type CaptureVars, type ExtractionState } from './captureTemplate'
import { truncateRendered } from './articleToMarkdown'

const FIXTURE_PATH = fileURLToPath(
  new URL('./__fixtures__/2026-11-24_10-15-42-capture.md', import.meta.url),
)

const envPath = process.env.VAULT_EXEMPLAR_PATH?.trim()
const exemplarPath = envPath ? envPath : FIXTURE_PATH
const usingOverride = Boolean(envPath)

// The header keys the default template writes, in the order it writes them. A
// second copy of that shape, and intentionally so: if the template gains, loses
// or reorders a field, this parse and the render disagree and the diff fails,
// which is the signal that a new exemplar is needed.
const HEADER_KEYS = ['title', 'url', 'source', 'published', 'extraction', 'why'] as const

const EXTRACTION_STATES = ['ok', 'empty', 'none', 'failed'] satisfies readonly ExtractionState[]

type Parsed = { values: Record<(typeof HEADER_KEYS)[number], string>; content: string }

const parseExemplar = (raw: string): Parsed => {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const values = {} as Parsed['values']

  HEADER_KEYS.forEach((key, i) => {
    const line = lines[i] ?? ''
    const prefix = `${key}: `
    if (!line.startsWith(prefix)) {
      throw new Error(
        `exemplar header line ${i + 1} does not start with ${JSON.stringify(prefix)}: ${JSON.stringify(line)}`,
      )
    }
    values[key] = line.slice(prefix.length)
  })

  if (lines[HEADER_KEYS.length] !== '') {
    throw new Error(
      `exemplar line ${HEADER_KEYS.length + 1} should be the blank line separating the header from the body, got ${JSON.stringify(lines[HEADER_KEYS.length])}`,
    )
  }

  const body = lines.slice(HEADER_KEYS.length + 1).join('\n')
  // The template is `…{{content}}\n`, so the file carries exactly one newline
  // that the content itself does not own. Strip that one and no more.
  if (!body.endsWith('\n')) throw new Error('exemplar does not end with a newline')

  return { values, content: body.slice(0, -1) }
}

describe('AC 22: default capture template vs a vault-shaped capture', () => {
  it('resolves to an exemplar that exists', () => {
    expect(
      existsSync(exemplarPath),
      usingOverride
        ? `VAULT_EXEMPLAR_PATH is set to ${exemplarPath} but no such file exists`
        : `the committed exemplar is missing at ${exemplarPath}`,
    ).toBe(true)
  })

  // The diff below cannot see any of this. Body text is parsed out of the
  // exemplar and rendered back into it, so ANY body — including an empty one —
  // round trips clean. That is correct for the diff, whose subject is the
  // template's structure, and it means the exemplar could rot into a
  // content-less stub while AC 22 stayed green. Content-less captures are the
  // exact defect the capture-format project existed to fix, so the exemplar's
  // own substance is asserted here instead.
  //
  // `extraction` is asserted to BE 'ok' rather than branched on. An earlier
  // version wrote `if (values.extraction === 'ok')`, which read its own
  // condition out of the file under test: flipping the fixture to
  // `extraction: none` and deleting the article body left the whole gate green,
  // which is precisely the rot this test claims to prevent. A capture whose
  // extraction did not succeed is not a valid subject for AC 22 — it cannot
  // demonstrate the body half of the format — so a non-'ok' exemplar is a
  // failure, not a skip.
  it('is a full-article capture, not a stub', () => {
    const { values, content } = parseExemplar(readFileSync(exemplarPath, 'utf8').replace(/\r\n/g, '\n'))

    // Only `toBe('ok')` here — a `toContain(EXTRACTION_STATES)` alongside it can
    // never be the ONLY failure, so it added nothing. The copy in the diff test
    // below IS load-bearing: it guards the `as ExtractionState` cast.
    expect(values.extraction).toBe('ok')
    expect(values.title.trim().length).toBeGreaterThan(0)
    expect(values.url).toMatch(/^https?:\/\//)
    // AC 21 and AC 22 both name the why-line as required output, and it is the
    // one field the user types, so an exemplar without one does not exercise it.
    expect(values.why.trim().length).toBeGreaterThan(0)
    // `source` and `published` are the two fields the vault convention exists to
    // carry beyond the article itself, and they had NO assertion until a review
    // round mutated the fixture to a blank source and `published: banana` and
    // watched everything pass. `published` may legitimately be empty — a dateless
    // item renders an empty value rather than a placeholder — but it may not be
    // something other than a date.
    expect(values.source.trim().length).toBeGreaterThan(0)
    // Round-tripped through Date rather than regex-matched: `/^\d{4}-\d{2}-\d{2}$/`
    // alone accepts `1999-99-99`, which passed a first version of this assertion.
    // The outbox renders this field with `toISOString().slice(0, 10)`, so a real
    // value always survives the round trip exactly.
    const publishedAsDate = new Date(`${values.published}T00:00:00.000Z`)
    const publishedIsDate =
      /^\d{4}-\d{2}-\d{2}$/.test(values.published) &&
      // Short-circuit before toISOString(), which THROWS `Invalid time value` on
      // an Invalid Date. The test failed either way, but a RangeError instead of
      // an assertion message told the reader nothing about what was wrong.
      !Number.isNaN(publishedAsDate.getTime()) &&
      publishedAsDate.toISOString().slice(0, 10) === values.published
    expect(values.published === '' || publishedIsDate).toBe(true)
    // deriveExtractionState makes `ok` alongside an empty body unrepresentable
    // at the source; an exemplar claiming otherwise is not a valid capture.
    expect(content.trim().length).toBeGreaterThan(1000)
    expect(content.split('\n').length).toBeGreaterThan(10)

    // The blank line separating header from body, and the single trailing
    // newline, are BOUNDARIES of the parse rather than things the diff can see:
    // a second blank line becomes content's first character and extra trailing
    // newlines become its last, so both round trip green. Verified by mutation.
    // They are asserted here so the template's one-blank-line, one-trailing-
    // newline shape is actually pinned by something.
    expect(content.startsWith('\n')).toBe(false)
    expect(content.endsWith('\n')).toBe(false)
  })

  it('renders byte-identically to the exemplar', () => {
    const raw = readFileSync(exemplarPath, 'utf8').replace(/\r\n/g, '\n')
    const { values, content } = parseExemplar(raw)

    expect(EXTRACTION_STATES).toContain(values.extraction)

    const vars: CaptureVars = {
      title: values.title,
      url: values.url,
      source: values.source,
      published: values.published,
      why: values.why,
      extraction: values.extraction as ExtractionState,
      content,
      // Not a token in the default template, so it cannot reach the output. Set
      // to a value that would be conspicuous in a diff if that ever changes.
      savedAt: 'SAVED_AT_SHOULD_NOT_APPEAR',
    }

    // Rendered through the SHIPPED seam, not through `renderBody` directly:
    // GET /app-outbox builds `renderCaptureBody(...)` at src/app/app-outbox.ts:203
    // and wraps it in `truncateRendered(markdown, cap, url)` at :229. A diff
    // against a different function than the one producing bytes for a bridge
    // client is a diff against the wrong thing. `renderCaptureBody(null, …)`
    // selects the default template by the same fallback path a user with no
    // saved template takes. `truncateRendered` is a pass-through at this size
    // (under 3KB against a 1,000,000 cap). It is here because it is in the real path,
    // not because this exercises truncation, which has its own suite.
    const { markdown, usedFallback } = renderCaptureBody(null, vars)
    const shipped = truncateRendered(markdown, SAVES_RENDERED_MARKDOWN_MAX, vars.url)

    // `usedFallback` marks a BROKEN stored template, not the null-template
    // path, so the default must render clean.
    expect(usedFallback).toBe(false)
    expect(shipped).toBe(raw)
  })

  // Two assertions, because the obvious one is not enough. Deriving a regex from
  // DEFAULT_FILENAME_PATTERN collapses MM/DD/HH/mm/ss to an identical `\d{2}`,
  // so token IDENTITY is invisible to it: changing the pattern's minute slot to
  // MM (month) produces a byte-identical regex, every capture is then named with
  // the month twice, and two captures in the same second-of-month collide — with
  // the whole suite green. Verified by mutation. The golden below is what pins
  // identity; the shape check is what ties the exemplar to the pattern.
  it('renders the default filename pattern token for token', () => {
    // Every field distinct, so no two slots can be confused for each other. The
    // date is written here rather than read from the exemplar's name, because a
    // fixture whose month and minute happen to match cannot tell them apart.
    const savedAt = new Date(2033, 0, 2, 3, 4, 5)
    const { text, ok } = renderFilename(DEFAULT_FILENAME_PATTERN, savedAt)

    expect(ok).toBe(true)
    expect(text).toBe('2033-01-02_03-04-05-capture.md')
  })

  it('is named by the default filename grammar', () => {
    const source = DEFAULT_FILENAME_PATTERN.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/YYYY/g, '\\d{4}')
      .replace(/MM|DD|HH|mm|ss/g, '\\d{2}')
    expect(basename(exemplarPath)).toMatch(new RegExp(`^${source}$`))
  })
})
