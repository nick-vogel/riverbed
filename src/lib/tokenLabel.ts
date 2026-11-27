// The suggestion shown as the PLACEHOLDER of the API-token name field.
//
// A token is identified only by its name once it is in the list, so an
// unlabeled one makes revocation guesswork as soon as there is more than one.
// The name is therefore required, and this string is only an example of a good
// one — never the field's value.
//
// **It was briefly a pre-filled value, and that was wrong** (changed the same
// day, 2026-08-04, on Nick's call). Pre-filling removes the friction but also
// removes the reading: a name the user can accept without looking at is barely
// better than no name, and it reintroduces the original defect in a politer
// form. As a placeholder it still teaches the shape of a useful name while the
// user has to type one.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * A coarse client name from a user-agent string.
 *
 * Deliberately coarse: this names the DEVICE the token is going to live on so
 * the user can tell two tokens apart later, and "iPhone" does that job while a
 * full UA string does not.
 *
 * **The order is load-bearing.** Every iOS user-agent contains the literal
 * string "like Mac OS X", which the Mac branch below matches, so checking Mac
 * first would label every iPhone and iPad as a Mac. Pinned by a test.
 *
 * Known limit, also pinned: iPadOS in desktop mode sends a user-agent
 * byte-identical to Safari on a Mac, with no iPad token in it, so it comes back
 * as 'Mac'. Unfixable from the UA alone, and harmless — this is a placeholder
 * the user can overtype.
 *
 * Falls back to 'Browser' rather than throwing or emitting an empty string: an
 * unrecognized UA still has to produce a usable label.
 */
export const clientFromUserAgent = (userAgent: string | null | undefined): string => {
  const ua = userAgent ?? ''
  if (/iPhone/i.test(ua)) return 'iPhone'
  if (/iPad/i.test(ua)) return 'iPad'
  if (/Android/i.test(ua)) return 'Android'
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac'
  if (/Windows/i.test(ua)) return 'Windows'
  if (/Linux|X11/i.test(ua)) return 'Linux'
  return 'Browser'
}

/**
 * `<client>, <D Mon YYYY>` — e.g. `Mac, 4 Aug 2026`.
 *
 * Formatted by hand rather than through `toLocaleDateString` so the output does
 * not move with the runtime's locale or ICU data: this string is a stable
 * identifier the user reads back weeks later, and a test that pins it must pin
 * the same thing CI produces.
 *
 * The separator is a comma, not an em-dash, per the repo's copy rule.
 */
export const defaultTokenLabel = (userAgent: string | null | undefined, now: Date): string =>
  `${clientFromUserAgent(userAgent)}, ${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}`
