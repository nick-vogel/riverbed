import { getArticleInWords, getLiveSpots } from './conversionCache'
import { type FeedValues, formsOf, isHarmless, LAST_FORM, quietFormOf } from './feedValues'
import { hasSpots, leavesNothingOpen, type Spot, spotsIn, withoutBareOtherAroundCode, withoutMarks, withoutSpots } from './noteCheck'

// The last step before a note is stored or sent. It reads the finished text, because what stands
// around an article in a template, and where the text is cut, both decide what a reader of the
// note finds live in it.

const areInPlace = (parts: Spot[], own: Spot[]): boolean => {
  const places = new Set(own.map(({ at, text }) => `${at} ${text}`))
  return parts.every(({ at, text }) => places.has(`${at} ${text}`))
}

/** For a note whose article is not known apart, so that no place in it can be compared. */
const areAsMany = (note: string, parts: Spot[], bare: string, own: Spot[]): boolean => {
  // The text of a spot is cut, and a tag can be longer.
  const left = own.map(({ at, text }) => ({ text, whole: text.startsWith('<') ? bare.slice(at, bare.indexOf('>', at) + 1) : text }))
  return parts.every((part) => {
    const at = left.findIndex(({ text, whole }) => text === part.text && note.startsWith(whole, part.at))
    if (at !== -1) left.splice(at, 1)
    return at !== -1
  })
}

/**
 * Whether the article is a block of its own at each of its places: at the start of the note or below
 * an empty line, and at the end of the note or above one. Right next to other text, readers do not
 * agree on what is still open. `other` is the note with other letters in the article, so the last
 * place where they differ is its end, also where the note is cut in it and goes on with the line of the cut.
 */
const standsAlone = (note: string, other: string, length: number): boolean => {
  let end = 0
  for (let at = 0; at < note.length; at += 1) {
    if (note[at] === other[at]) continue
    if (!/^\n*$/.test(note.slice(Math.max(at - 2, 0), at)) || !leavesNothingOpen(note.slice(end, at))) return false
    end = at + length
    while (note[end - 1] === other[end - 1]) end -= 1
    if (!/^\n*$/.test(note.slice(end, end + 2))) return false
    at = end - 1
  }
  return true
}

/** What is live in the template itself. What only may be live can be its own code, which an article can break open. */
const getOwn = async (bare: string, owner: string): Promise<Spot[] | undefined> => {
  if (!hasSpots(bare)) return []
  const spots = await getLiveSpots(bare, owner)
  return spots === undefined ? undefined : (spots ?? []).filter(({ isParsed }) => isParsed)
}

const isAsMeant = async (note: string, bare: string, owner: string): Promise<boolean | undefined> => {
  const parts = await getLiveSpots(note, owner)
  // A check that could not finish, or was not sure, says nothing good about the note.
  if (!parts) return parts === null ? false : undefined
  if (parts.length === 0) return true
  const own = await getOwn(bare, owner)
  return own && areInPlace(parts, own)
}

type Article = { markdown: string; html?: string | null; owner: string }
type Render = (article: string, values: FeedValues) => string

/**
 * The article as it goes in the note, in which the tags and addresses it writes about are words. Where the
 * note as converted is not sure to be read that way, the article goes in with its code as words, and
 * where that note still has a tag of the template, which may be in code, with no mark that can end there.
 */
const settleArticle = async ({ markdown, html, owner }: Article, render: (article: string) => string): Promise<string | undefined> => {
  const note = render(markdown)
  if (!markdown || !hasSpots(note)) return markdown
  // As long as the article, line by line, so that the template and the cut stand at the same places.
  const filler = markdown.replace(/[^\n]/g, 'x')
  const bare = render(filler)
  const other = render(`y${filler.slice(1).replaceAll('x', 'y')}`)
  const asMeant = standsAlone(bare, other, filler.length) && (await isAsMeant(note, bare, owner))
  if (asMeant !== false) return asMeant && markdown
  const inWords = html ? await getArticleInWords(html, owner) : null
  if (inWords === undefined) return undefined
  const words = withoutSpots(inWords || markdown)
  return hasSpots(render(words)) ? withoutMarks(words) : words
}

/** The note around an article that is settled, or `null` where the values of `form` are not harmless in it. */
const noteWith = (article: string, values: FeedValues, form: number, render: Render): string | null => {
  const note = render(article, values)
  return form === LAST_FORM || isHarmless(note, render(article, quietFormOf(values)), form) ? note : null
}

/** The finished note around an article that no check has to read, or around none. */
export const settleValues = (values: FeedValues, article: string, render: Render): string => {
  for (const [form, written] of formsOf(values).entries()) {
    const note = noteWith(article, written, form, render)
    if (note !== null) return note
  }
  return ''
}

const NO_VALUES: FeedValues = { title: '', url: '', source: '' }

/**
 * The finished note. What came from the article or from the feed's own values holds no live tag and no
 * link to somewhere else. `render` puts both in the template and cuts the result to length. The values are
 * asked about in the note as it is returned, because the article, and so the cut, can change in between.
 *
 * `undefined` means that the server was too busy to tell, and a later call may succeed.
 */
export const settleNote = async ({ values = NO_VALUES, ...given }: Article & { values?: FeedValues }, render: Render): Promise<string | undefined> => {
  // With no HTML the article is one that a save kept, and an older version can have converted it.
  const article = given.html ? given : { ...given, markdown: withoutBareOtherAroundCode(given.markdown, '\\:') }
  for (const [form, written] of formsOf(values).entries()) {
    if (form < LAST_FORM && noteWith(article.markdown, written, form, render) === null) continue
    const settled = await settleArticle(article, (content) => render(content, written))
    if (settled === undefined) return undefined
    const note = noteWith(settled, written, form, render)
    if (note !== null) return note
  }
}

/**
 * The same for a note that was stored whole. `bare` is what its template holds with no article, from
 * `settleValues`. Where the article and the values start in the note is not known, so all but the
 * template's own is written out.
 */
export const settleStoredNote = async (stored: string, bare: string, owner: string): Promise<string | undefined> => {
  const note = withoutBareOtherAroundCode(stored, '&#58;', bare)
  const parts = spotsIn(note)
  if (parts.length === 0) return note
  const own = await getOwn(bare, owner)
  return own && (areAsMany(note, parts, bare, own) ? note : withoutSpots(note))
}
