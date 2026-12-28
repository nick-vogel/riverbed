import type { Feed, Folder, Subscription } from '../payload-types'

import { decodeEntities } from './textDecode'

// OPML 2.0 serializer for the subscription export.
//
// Pure and Payload-free on purpose: every structural rule, the ordering, and the
// round trip against the real `parseOpml` are provable without a database or a
// server. The route (app-feeds.export-opml.ts) adds only I/O and access control
// on top of output that is already tested.
//
// `dateCreated` is a PARAMETER rather than a `new Date()` inside, because AC 11
// requires byte-for-byte determinism and a self-supplied clock makes that
// untestable.

/** A subscription flattened to the strings the document needs. */
type ExportRow = {
  url: string
  title: string
  folder?: string
  htmlUrl?: string
}

// XML 1.0 forbids most C0 controls outright, plus U+FFFE/U+FFFF and unpaired
// surrogates. Escaping the five metacharacters does NOT cover them, and the
// blast radius is the whole document rather than one row: a single stray
// character makes the export unparseable by every reader it is meant for.
//
// Feed titles have a real path to such characters. `decodeEntities` deliberately
// returns out-of-range numeric references verbatim instead of throwing
// (`MAX_CODE_POINT` in textDecode.ts), so `&#1;` survives decoding as a literal control byte.
//
// Tab, newline and carriage return are the three controls XML does allow.
const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g
// A high surrogate NOT followed by a low one, or a low surrogate NOT preceded by
// a high one. Either alone is not a character and cannot be serialised.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g

// ⚠ **LONE SURROGATES FIRST, and the order is load-bearing.** Stripping illegal
// characters first can JOIN two lone surrogates that were separated by one, so a
// title containing `\uD800` + `\u0001` + `\uDC00` — three things, none of them a
// character — becomes the single astral character U+10000, which was never in
// the input and is then happily serialised. Removing the lone surrogates first
// leaves nothing to join. Neither order produces malformed XML, so no reader
// breaks either way; the defect is that the export claims the feed's title
// contains a character it does not.
const stripIllegal = (value: string): string => value.replace(LONE_SURROGATE, '').replace(XML_ILLEGAL, '')

/**
 * Escape a value for use in an XML attribute.
 *
 * `&` MUST be replaced first or the later replacements would be double-escaped.
 * `'` becomes `&#39;` rather than `&apos;` deliberately: `&apos;` is an XML
 * predefined entity but not an HTML one, and `parseOpml` -> `decodeEntities`
 * handles the numeric form on every path.
 */
export const escapeXmlAttr = (value: string): string =>
  stripIllegal(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

/**
 * A subscription as this module needs to see it, taken from the GENERATED
 * Payload types rather than restated.
 *
 * An earlier version declared `feed?: unknown; folder?: unknown` and read the
 * fields through `Record<string, unknown>` lookups. That typechecked, and it
 * silently defeated the compiler: renaming `Feeds.siteUrl` would have dropped
 * `htmlUrl` from every export, and renaming `Feed.url` would have made every row
 * look dangling and emptied the export — both with `pnpm typecheck` still green.
 * Picking from `Subscription` makes all four field reads compiler-checked.
 */
type SubscriptionForExport = Pick<Subscription, 'title' | 'feed' | 'folder'>

/**
 * Narrow a Payload relationship that may be an id or a populated doc.
 *
 * Same idiom as `floorsFromSubscriptions` in unreadSummary.ts, and it returns the DOC type rather than a
 * bare object, which is what makes the field reads below type-safe.
 */
const populated = <T>(value: string | T | null | undefined): T | null =>
  value && typeof value === 'object' ? (value as T) : null

/**
 * Whitespace-only counts as unset.
 *
 * A loop rather than `.find()`: `find` over a nullable array returns
 * `string | null | undefined`, which the predicate does not narrow, so the
 * caller would have to launder a `null` that cannot actually reach it.
 */
const firstNonBlank = (...candidates: (string | null | undefined)[]): string | undefined => {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate
  }
  return undefined
}

/**
 * Flatten subscription docs into `ExportRow`s.
 *
 * TWO resolutions happen here, and the folder one is easy to miss:
 *
 * 1. **Title** — `subscriptions.title` (a per-subscriber rename) beats
 *    `decodeEntities(feeds.title)` beats the url. The decode is the point:
 *    `feeds.title` is stored HTML-escaped, so exporting it raw would emit
 *    `Birdfy&amp;#8217;s AT&amp;amp;T` into other readers.
 *
 *    The blank check runs AFTER decoding. `&nbsp;` decodes to U+00A0
 *    here (`decodeEntities` in textDecode.ts, pinned by a phase 1 test), and
 *    `String.prototype.trim` strips U+00A0, so a title of `&nbsp;` is non-blank
 *    as stored and blank once decoded. Checking first would export a title that
 *    renders as nothing.
 *
 * 2. **Folder** — `Subscriptions.folder` is a RELATIONSHIP to `folders`, not
 *    free text (it was migrated from free text; see the `folder` field in Subscriptions.ts), so
 *    the display string lives at `folder.name`. Same narrowing idiom as
 *    `floorsFromSubscriptions` in unreadSummary.ts.
 *
 * A bare id (either relationship unpopulated) is treated as absent rather than
 * stringified — emitting an ObjectId hex as a folder name would look plausible
 * in the output and be very hard to spot. For `feed` that means the row is
 * SKIPPED, since without the feed there is no url to export at all.
 */
export const toExportRows = (subs: SubscriptionForExport[]): ExportRow[] => {
  const rows: ExportRow[] = []
  for (const sub of subs) {
    const feed = populated<Feed>(sub.feed)
    // No populated feed means no url, so there is nothing to export for this
    // row. Skipping beats throwing: one unreadable subscription must not cost
    // the user their whole backup.
    if (!feed?.url) continue
    const url = feed.url

    const feedTitle = feed.title ? decodeEntities(feed.title) : undefined
    const title = firstNonBlank(sub.title, feedTitle, url) ?? url

    // A folder whose name is blank is treated as NO folder, not as a folder
    // labelled "". The empty label would round-trip out of `buildOpml` and then
    // be dropped by `runOpmlImport`'s `entry.folder?.trim()` on the way back in,
    // so exporting it would promise a grouping that re-import cannot honour.
    const folder = firstNonBlank(populated<Folder>(sub.folder)?.name)

    const siteUrl = firstNonBlank(feed.siteUrl)

    rows.push({ url, title, folder, ...(siteUrl ? { htmlUrl: siteUrl } : {}) })
  }
  return rows
}

/**
 * The literal comparator AC 11 specifies.
 *
 * Deliberately NOT `localeCompare`: that is locale- and ICU-version-dependent,
 * so the same input could order differently on two machines and the
 * determinism gate would be checking nothing. This compares UTF-16 code units,
 * which is stable everywhere.
 */
export const compareLiteral = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

const attr = (name: string, value: string) => ` ${name}="${escapeXmlAttr(value)}"`

// `text` and `title` carry the same string, and both are emitted because
// different readers look for different ones. Note `parseOpml` takes whichever
// appears FIRST in the tag (its regex is `(?:title|text)=`), so this pair must
// stay in agreement — a phase 1 test pins that positional behavior.
const feedOutline = (row: ExportRow, indent: string): string =>
  `${indent}<outline type="rss"${attr('text', row.title)}${attr('title', row.title)}` +
  `${attr('xmlUrl', row.url)}${row.htmlUrl ? attr('htmlUrl', row.htmlUrl) : ''}/>`

/**
 * The `find` arguments the export route must use.
 *
 * Extracted so the two properties that carry the ACCESS-CONTROL guarantee are
 * unit-testable without a server, and so a later edit to the route cannot
 * quietly drop one.
 *
 * The two COMPLETENESS properties, `depth` and `pagination`, are proved against
 * a live server by `scripts/gate-opml-export.mjs` instead, each by the gate leg
 * named in the last two paragraphs of this block.
 *
 * **The owner `where` WAS the only tenancy guard here, and is now the second of
 * two. Do not read the old rationale as still describing the risk.** When this
 * was written `Subscriptions.read` was `adminOrOwner`, which returned a bare
 * `true` for an admin with no row constraint, and the first registered user is
 * the admin — so without this clause an admin's export contained every user's
 * subscriptions while a reader1-vs-reader2 test still passed. That hole was
 * closed on 2026-08-03: the rule is now `ownerOnly` (access/roles.ts) and it
 * injects `{ user: { equals: req.user.id } }` for every caller, admin included.
 *
 * ⚠ **So this clause no longer has an observable effect, and the mutation that
 * used to prove it cannot fail any more.** Deleting it leaves `gate-opml-export`
 * entirely green, because `overrideAccess: false` applies the identical
 * constraint one layer down. It is kept as a second independent layer — the
 * export is the one place where being wrong hands a whole account to the wrong
 * person — and `opmlExport.test.ts` pins its PRESENCE, which is honestly all a
 * test can do now. Anyone re-deriving its value from a mutation run will find
 * the mutant survives; that is expected, not a gap in the gate.
 *
 * `depth: 1` populates BOTH relationships this export reads (`feed` and
 * `folder`). Payload applies one depth to every relationship on the doc, so
 * they succeed or fail together; there is no per-field population in this
 * codebase. `gate-opml-export.mjs` requires the folder NAME in the exported
 * XML, which only a populated relationship can supply, so dropping this line
 * turns that gate red too.
 *
 * `pagination: false` because the default page size would silently truncate a
 * large account's export to the first page — a corrupt backup that looks fine.
 * `gate-opml-export.mjs` seeds 13 subscriptions against that default page of 10
 * and requires all 13 back, so dropping this line turns that gate red.
 */
export const buildExportQuery = (userId: string | number) =>
  ({
    collection: 'subscriptions' as const,
    where: { user: { equals: userId } },
    depth: 1,
    pagination: false as const,
    overrideAccess: false as const,
  })

/** `riverbed-subscriptions-YYYY-MM-DD.opml`, dated in UTC. */
export const exportFilename = (date: Date): string =>
  `riverbed-subscriptions-${date.toISOString().slice(0, 10)}.opml`

/**
 * Serialise rows to an OPML 2.0 document.
 *
 * Shape rules that are load-bearing rather than cosmetic:
 *   * feed outlines are SELF-CLOSING. A paired `<outline …></outline>` would be
 *     pushed onto `parseOpml`'s folder stack, so the next feed would inherit it
 *     as a folder — the corruption AC 7 exists to prevent, and phase 1 pinned
 *     that parser behavior in a test.
 *   * folder outlines are PAIRED, because they genuinely nest.
 *   * an empty account emits `<body></body>`, NOT `<body/>`. `parseOpml`'s guard
 *     is `/<body[\s>]/`, which does not match `<body/`, so a self-closing body
 *     would make the whole document parse as `null` — an export no reader,
 *     including Riverbed itself, could read back.
 */
export const buildOpml = (rows: ExportRow[], dateCreated: Date): string => {
  const grouped = new Map<string, ExportRow[]>()
  const loose: ExportRow[] = []
  for (const row of rows) {
    if (row.folder === undefined) loose.push(row)
    else {
      const bucket = grouped.get(row.folder)
      if (bucket) bucket.push(row)
      else grouped.set(row.folder, [row])
    }
  }

  // Within a group: resolved title, then url as the tie-break. Without the
  // second key, two feeds sharing a title order by insertion and the
  // determinism gate would pass while real output shuffled.
  const sortRows = (list: ExportRow[]) =>
    [...list].sort((a, b) => compareLiteral(a.title, b.title) || compareLiteral(a.url, b.url))

  const folderNames = [...grouped.keys()].sort(compareLiteral)

  const folderBlocks = folderNames.map((name) => {
    const inner = sortRows(grouped.get(name) ?? [])
      .map((row) => feedOutline(row, '      '))
      .join('\n')
    return (
      `    <outline${attr('text', name)}${attr('title', name)}>\n` + `${inner}\n` + `    </outline>`
    )
  })

  // Folderless feeds come after every folder (AC 11). Emitting them first would
  // also be deterministic, so this is a choice the gate pins rather than a
  // consequence of the sort.
  const looseBlocks = sortRows(loose).map((row) => feedOutline(row, '    '))
  const body = [...folderBlocks, ...looseBlocks].join('\n')

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<opml version="2.0">\n` +
    `  <head>\n` +
    `    <title>Riverbed subscriptions</title>\n` +
    `    <dateCreated>${escapeXmlAttr(dateCreated.toUTCString())}</dateCreated>\n` +
    `  </head>\n` +
    (body ? `  <body>\n${body}\n  </body>\n` : `  <body></body>\n`) +
    `</opml>\n`
  )
}
