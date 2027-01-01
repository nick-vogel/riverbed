import { type CaptureVars, collapseLineBreaks } from './captureTemplate'
import { canOpenOther, hasSpots, leavesNothingOpen, spotsIn, withoutBareOther, withoutSpots } from './noteCheck'

// SERVER-ONLY, as `noteCheck.ts` is.
//
// The title, the feed name and the address of an item, written so that nothing in them is a tag or a link
// to somewhere else, and so that no mark of theirs ends code of the template, the why-line or the article.
// A value stays as the feed wrote it wherever the finished note shows that it is harmless there.

/** The values of a note that come from the feed. */
export type FeedValues = Pick<CaptureVars, 'title' | 'url' | 'source'>

const entityOf = (sign: string): string => `&#${sign.charCodeAt(0)};`
const percentOf = (sign: string): string =>
  sign.charCodeAt(0) < 128 ? `%${sign.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(sign)

// A sign at the end of a value can be one mark with what stands beside it, a number or a sign at the start
// can start a list or a heading, and a bare address takes what stands beside it into itself.
const SPACE = /[\p{Cc}\u2028\u2029]+|^\s+/gu
const MARK = /[*_~=$%`[\]<>\\|^{}@]|(?<=^ ?)[-+#!]|[-+#!]$|(?<=^ ?\d{1,9})[.)]|:(?=\/)|(?<=file):(?=\S)|(?<=www)\./gi
const MARK_OR_QUOTE = new RegExp(`["'()&]|${MARK.source}`, 'gi')
const ADDRESS_MARK = /[\s\p{Cc}"'()*<>[\\\]^`{|}~_$!]|%(?![\dA-F]{2})|&(?=#|\w+;)|^[%=#+-]|=(?==|$)|(?<==)=|(?<=(?:^|\/)[a-z][\w:.-]*)=|(?<=^\d{1,9})\./giu

const withoutMarks = (text: string): string => text.replace(SPACE, ' ').replace(MARK, entityOf)
const withoutQuotes = (text: string): string => text.replace(SPACE, ' ').replace(MARK_OR_QUOTE, entityOf)
// A percent sign is an entity here, because to a vault a single one ends a comment.
const notBare = (address: string): string => address.replace(/%|:(?=\/)|(?<=file):(?=\S)|(?<=www)\.|@/gi, entityOf)
// With its first sign as a percent sign it starts no scheme and no tag.
const asPartOfAddress = (text: string): string =>
  notBare(
    text
      .replaceAll(':', '%3A')
      .replace(/^(\s*)(?:&#(\d+);|([!-$&-~]))/, (_all, space: string, code: string | undefined, sign: string) =>
        space + percentOf(code ? String.fromCharCode(Number(code)) : sign)),
  )

// Percent signs keep an address usable where an entity would only do so in a link. With no scheme that a
// reader knows, one with another scheme is words, and in a link it leads nowhere.
const addressWithoutMarks = (url: string): string =>
  (canOpenOther(url) ? url.replaceAll(':', '%3A') : withoutBareOther(url, '%3A')).replace(ADDRESS_MARK, percentOf)
const addressNotBare = (url: string): string => notBare(addressWithoutMarks(url))
const addressInWords = (url: string): string => (hasSpots(url) || canOpenOther(url) ? addressWithoutMarks(url) : url)

const written = ({ title, url, source }: FeedValues, text: (value: string) => string, address: (value: string) => string): FeedValues => ({
  title: text(title),
  url: address(url),
  source: text(source),
})

const notLinked = (text: string): string => withoutBareOther(text, '&#58;')

/** Every way to write the values, the closest to the feed's own first. Nothing can be live in the last one. */
export const formsOf = (values: FeedValues): FeedValues[] => {
  const own = written(values, collapseLineBreaks, collapseLineBreaks)
  return [
    written(own, notLinked, notLinked),
    written(own, (text) => notLinked(withoutSpots(text)), (url) => notLinked(addressInWords(url))),
    written(own, withoutMarks, addressWithoutMarks),
    written(own, withoutQuotes, addressWithoutMarks),
    written(own, withoutQuotes, addressNotBare),
    written(own, (text) => asPartOfAddress(withoutQuotes(text)), (url) =>
      /^https?:/i.test(url) ? addressNotBare(url) : asPartOfAddress(addressWithoutMarks(url))),
  ]
}
const MARKS_ARE_WORDS = 2
const QUOTES_ARE_WORDS = 3
const NO_BARE_ADDRESS = 4
export const LAST_FORM = 5

// Letters that start no scheme and no tag. The two halves of a sign stay, so that a cut keeps them together.
const quietOf = (letter: string) => (value: string): string => value.replace(/[^\uD800-\uDFFF]/g, letter)
/** The same values as plain letters, of the same length, so that the rest of a note stands at the same places. */
export const quietFormOf = (form: FeedValues): FeedValues => written(form, quietOf('é'), quietOf('è'))
const isValueBehind = (signs: RegExp, quiet: string): boolean => {
  const at = quiet.search(signs)
  return at !== -1 && at < Math.max(quiet.lastIndexOf('é'), quiet.lastIndexOf('è'))
}
const NAME_OF_TAG = /<[/!][éè]/
// A bare address goes on to the next space, and takes a mark of the template or the why-line into itself.
const ADDRESS_BESIDE_MARK = /è(?!è)(?<!`è+)[^\s`\\*_~=$\]|è]*[`\\*_~=$\]|]/

// In a tag of the template an address needs no bracket. What only shows words is no address.
const ADDRESS_IN_TAG = /(?<!\b(?:title|alt))=\s*["']?([^"'>=]*)/gi
const addressesIn = (part: string): number[] =>
  [...part.matchAll(ADDRESS_IN_TAG)].filter(([, address]) => canOpenOther(address)).map(({ index }) => index)
const placesIn = (note: string): number[] => spotsIn(note).map(({ at }) => at)
const areAllIn = (places: number[], quiet: number[]): boolean => {
  const own = new Set(quiet)
  return places.every((at) => own.has(at))
}

// Over an empty line a reader goes on with a list, a code block, properties, a footnote or a definition
// that a line starts, and with a comment, a tag around plain text, or a formula of a vault.
const LINE_START = /^(?:[ \t>]|(?:[-+*]|\d+[.)])(?=[ \t]|$)|\[[^\n]*?\]:)*(?:`{3}|~{3}|-{3})?/gm
const GOES_ON = /%%|\$\$|<(?:[!?]|(?:pre|script|style|textarea)\b)/i
const startsOf = (part: string): string => (part.match(LINE_START) ?? []).join('\n')
// A backtick in the first line of a code block makes it none.
const isBehindFence = (quiet: string): boolean => quiet.split('\n').some((line) => isValueBehind(/`{3}/, line))
const isApart = (part: string, quiet: string): boolean =>
  !isBehindFence(quiet) &&
  !hasSpots(part) &&
  !GOES_ON.test(part) &&
  startsOf(part) === startsOf(quiet) &&
  leavesNothingOpen(part) &&
  leavesNothingOpen(quiet)

/**
 * Whether the values of `form` make nothing live in this note. `quiet` is the note with their quiet form.
 * Nothing that is open in a line goes on over an empty line, so a mark is harmless in a part with no place
 * in it where a tag or such a link could start.
 */
export const isHarmless = (note: string, quiet: string, form: number): boolean => {
  const places = placesIn(note)
  if (places.length === 0) return true
  // Of another length, the two are not cut at the same place.
  if (note.length !== quiet.length || !areAllIn(places, placesIn(quiet))) return false
  const hasDefinition = places.some((at) => note.startsWith(']:', at))
  const quietParts = quiet.split('\n\n')
  const openAt = quietParts.findIndex((part) => GOES_ON.test(part))
  const commentAt = quietParts.findIndex((part) => part.includes('%%'))
  return note.split('\n\n').every((part, index) => {
    const quietPart = quietParts[index] ?? ''
    if (part === quietPart) return true
    // A single percent sign ends a comment of a vault.
    if (form < NO_BARE_ADDRESS && commentAt !== -1 && index >= commentAt && part.includes('%')) return false
    // A definition gives its address to the same words anywhere.
    const isReached = (openAt !== -1 && index >= openAt) || (hasDefinition && part.includes('['))
    if (!isReached && isApart(part, quietPart)) return true
    if (form < MARKS_ARE_WORDS || NAME_OF_TAG.test(quietPart) || !areAllIn(addressesIn(part), addressesIn(quietPart))) return false
    if (form < NO_BARE_ADDRESS && ADDRESS_BESIDE_MARK.test(quietPart)) return false
    // A quote or a bracket ends only what stands in a tag or behind the words of a link.
    return form >= QUOTES_ARE_WORDS || !isValueBehind(/[<\]]/, quietPart)
  })
}
