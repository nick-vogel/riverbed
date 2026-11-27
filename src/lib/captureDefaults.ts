// Vault-convention defaults: raw markdown, no frontmatter, why-line last.
// Zero-runtime module (no imports at all) — deliberately split out of
// src/collections/CaptureTemplates.ts, which pulls in a Payload
// `CollectionConfig` type plus `ownerOnly`/`forceOwnUser`. Those were
// already type-only imports (safe, erased at build) at the time this split
// happened, but these two constants are read from the browser bundle and from
// the Remotion bundle as well as from the collection, and none of those
// consumers has any reason to depend on a collection config file. A future
// edit to CaptureTemplates.ts that added a real value import from 'payload'
// would have silently broken that bundle purity with no gate catching it. This
// module can never have that problem: it has nothing to import, and
// `scripts/gate-demo.mjs` fails if an import ever appears here.
//
// The consumers are deliberately NOT enumerated here. Nothing keeps a list in a
// comment true, and the one that stood here was wrong in both directions at
// once: it named a file that had never imported this module and missed two that
// did. Grep the constant names for the callers; the gated property above is the
// part that is load-bearing.
// A header block of plain `key: value` lines, NOT real YAML and deliberately
// not fenced as frontmatter — a value is substituted verbatim, so a title
// containing a colon or a quote would make this invalid YAML, and a vault that
// parsed it would then be reading a broken document rather than a note. Plain
// lines are legible to a human and to grep either way.
//
// Every field sits on its own line, which is also why `source` and `published`
// are no longer joined by ` - `: with a dateless item that separator was left
// dangling at the end of the line with nothing after it.
export const DEFAULT_BODY_TEMPLATE = `title: {{title}}
url: {{url}}
source: {{source}}
published: {{published}}
extraction: {{extraction}}
why: {{why}}

{{content}}
`

// The template shipped before the header block, kept because the migration
// (phase 2 step 9) has to recognize a row that is an untouched save-through of
// the old default and rewrite it, while leaving a genuinely customized row
// alone. The migration and its gate both need to compare against this exact
// string; without one shared constant each would hand-copy it, which is
// precisely the drift AC 8 exists to police. Do not edit — its only job is to
// equal what used to ship.
export const LEGACY_DEFAULT_BODY_TEMPLATE = `{{title}}
{{url}}
{{source}} - {{published}}
why: {{why}}
`

// Uppercase MM = month, lowercase mm/ss = minute/second (day.js/moment
// casing convention) — the filename grammar is a distinct six-token
// date-format set, not the body's {{}} substitution; see captureTemplate.ts.
export const DEFAULT_FILENAME_PATTERN = 'YYYY-MM-DD_HH-mm-ss-capture.md'
