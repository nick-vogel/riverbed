/**
 * The longest feed address the server takes, from the add form or an OPML file.
 *
 * Checked before the address is parsed.
 */
export const FEED_URL_MAX = 2_048

export const FEED_URL_TOO_LONG = 'That feed address is too long. The limit is 2,048 characters.'
