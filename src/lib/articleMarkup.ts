import DOMPurify, { type Config } from 'dompurify'

// Which markup of an article the reading pane shows. BROWSER ONLY: load it through
// `articleMarkupLoader.ts`, never with a plain import, so no public page carries it.
//
// It runs where an article is shown and not where it is stored, so it holds for every
// article in the database, whichever version of the app stored it.
//
// Options and hooks: https://github.com/cure53/DOMPurify (README, 3.5.2).

/** The hosts whose players Readability keeps (`REGEXPS.videos` in 0.6.0). An exact list: it matches a part of any attribute. */
const VIDEO_HOSTS = new Set([
  'archive.org',
  'dailymotion.com',
  'player.twitch.tv',
  'player.vimeo.com',
  'upload.wikimedia.org',
  'v.qq.com',
  'youtube-nocookie.com',
  'youtube.com',
])

/** The elements that hold a player, and the attribute that names its address. */
const PLAYERS: Record<string, string> = { iframe: 'src', embed: 'src', object: 'data' }

/** What DOMPurify puts before each `id` and `name`, so an article cannot take a name the app uses. */
const ID_PREFIX = 'user-content-'

const CONFIG: Config = {
  ADD_TAGS: Object.keys(PLAYERS),
  ADD_ATTR: (attribute, tag) =>
    (tag === 'a' && attribute === 'target') ||
    (tag === 'iframe' && (attribute === 'allow' || attribute === 'allowfullscreen')) ||
    (tag === 'object' && attribute === 'data'),
  SANITIZE_NAMED_PROPS: true,
  // The pane has its own type and layout, and the extractor drops classes already.
  FORBID_ATTR: ['style', 'class', 'overflow'],
  // An article is read, not filled in.
  FORBID_TAGS: ['style', 'template', 'dialog', 'form', 'input', 'button', 'select', 'option', 'optgroup', 'datalist', 'textarea'],
  // Attributes the app reads from its own elements.
  ALLOW_DATA_ATTR: false,
}

/** The https address of a player, or null when it is not on a host in the list. */
const playerAddress = (address: string | null): string | null => {
  // The base only gives `//host/path` a protocol. Its own host is not in the list.
  const base = 'https://article.invalid'
  if (!address || !URL.canParse(address, base)) return null
  const url = new URL(address, base)
  const known = url.protocol === 'https:' && VIDEO_HOSTS.has(url.host.replace(/^www\./, ''))
  return known ? url.href : null
}

const prefixed = (id: string): string => (!id || id.startsWith(ID_PREFIX) ? id : ID_PREFIX + id)

// An instance of its own, so these hooks belong to articles only.
const purifier = DOMPurify(window)

purifier.addHook('uponSanitizeElement', (node, { tagName }) => {
  const attribute = Object.hasOwn(PLAYERS, tagName) ? PLAYERS[tagName] : undefined
  if (!attribute) return
  const player = node as Element
  const address = playerAddress(player.getAttribute(attribute))
  if (!address) return player.remove()
  player.setAttribute(attribute, address)
  // In place of the article's own list, which can ask for more than a player needs.
  if (tagName === 'iframe') player.setAttribute('allow', 'encrypted-media; fullscreen; picture-in-picture')
})

// DOMPurify prefixes the names. These are the places that point at one.
purifier.addHook('uponSanitizeAttribute', (_node, attribute) => {
  const { attrName, attrValue } = attribute
  if (attrName === 'href' || attrName === 'xlink:href') {
    if (attrValue.startsWith('#')) attribute.attrValue = `#${prefixed(attrValue.slice(1))}`
  } else if (attrName === 'aria-labelledby' || attrName === 'aria-describedby') {
    attribute.attrValue = attrValue.split(/\s+/).map(prefixed).join(' ')
  } else if (attrValue.startsWith('url(#')) {
    attribute.attrValue = `url(#${prefixed(attrValue.slice('url(#'.length))}`
  }
})

purifier.addHook('afterSanitizeAttributes', (node) => {
  const target = node.getAttribute('target')
  if (target === null) return
  // Any name but these four opens a tab.
  if (/^(?:_self|_top|_parent)?$/i.test(target)) return node.removeAttribute('target')
  node.setAttribute('target', '_blank')
  node.setAttribute('rel', 'noopener noreferrer')
})

/** The article as the reading pane may show it. Throws where it cannot be cleaned, and never gives the input back as it came. */
export const cleanArticleHtml = (html: string): string => {
  // Without a full DOM the library returns its input unchanged.
  if (!purifier.isSupported) throw new Error('this browser cannot clean an article')
  return purifier.sanitize(html, CONFIG)
}
