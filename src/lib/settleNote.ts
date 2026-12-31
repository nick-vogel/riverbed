import { getArticleInWords, getLiveSpots } from './conversionCache'
import { hasSpots, type Spot, withoutSpots } from './noteCheck'

// The last step before a note is stored or sent. It reads the finished text, because what stands
// around an article in a template, and where the text is cut, both decide what a reader of the
// note finds live in it.

type AreOwn = (parts: Spot[], own: Spot[]) => boolean

const areInPlace: AreOwn = (parts, own) => {
  const places = new Set(own.map(({ at, text }) => `${at} ${text}`))
  return parts.every(({ at, text }) => places.has(`${at} ${text}`))
}

/** For a note whose article is not known apart, so that no place in it can be compared. */
const areAsMany: AreOwn = (parts, own) => {
  const left = own.map(({ text }) => text)
  return parts.every(({ text }) => {
    const at = left.indexOf(text)
    if (at !== -1) left.splice(at, 1)
    return at !== -1
  })
}

const isAsMeant = async (
  note: string,
  owner: string,
  getBare: () => string,
  areOwn: AreOwn,
): Promise<boolean | undefined> => {
  if (!hasSpots(note)) return true
  const parts = await getLiveSpots(note, owner)
  // A check that could not finish, or was not sure, says nothing good about the note.
  if (!parts) return parts === null ? false : undefined
  if (parts.length === 0) return true
  const bare = getBare()
  if (!hasSpots(bare)) return false
  const own = await getLiveSpots(bare, owner)
  // What only may be live in the template can be its own code, which an article can break open.
  return own ? areOwn(parts, own.filter(({ isParsed }) => isParsed)) : own === null ? false : undefined
}

/**
 * The finished note, in which the tags and addresses an article writes about are words. Where the
 * note as converted is not sure to be read that way, the article goes in with its code as words.
 *
 * `render` puts an article in the template and cuts the result to length. `undefined` means that
 * the server was too busy to tell, and a later call may succeed.
 */
export const settleNote = async (
  { markdown, html, owner }: { markdown: string; html?: string | null; owner: string },
  render: (article: string) => string,
): Promise<string | undefined> => {
  const note = render(markdown)
  // As long as the article, line by line, so that the template and the cut stand at the same places.
  const getBare = () => render(markdown.replace(/[^\n]/g, 'x'))
  const asMeant = await isAsMeant(note, owner, getBare, areInPlace)
  if (asMeant !== false) return asMeant && note
  const inWords = html ? await getArticleInWords(html, owner) : null
  if (inWords === undefined) return undefined
  return render(withoutSpots(inWords || markdown))
}

/** The same for a note that was stored whole. `bare` is what its template holds with no article. */
export const settleStoredNote = async (
  note: string,
  bare: string,
  owner: string,
): Promise<string | undefined> => {
  const asMeant = await isAsMeant(note, owner, () => bare, areAsMany)
  return asMeant === false ? withoutSpots(note) : asMeant && note
}
