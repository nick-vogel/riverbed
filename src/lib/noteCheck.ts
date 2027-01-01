import { parse, postprocess, preprocess } from 'micromark'
import { decodeString } from 'micromark-util-decode-string'

// SERVER-ONLY, as `articleToMarkdown.ts` is: a markdown parser does not belong in the reader's bundle.

// A link the note can open: a web page, a mail address, a phone number, or an address with no
// scheme of its own.
const NOTE_SCHEMES = /^(?:https?|mailto|tel):/i
const hasOtherScheme = (address: string): boolean => {
  const seen = decodeString(address).replace(/[\0-\x20\x7F-\x9F\s]+/g, '')
  return /^[a-z][a-z\d+.-]*:/i.test(seen) && !NOTE_SCHEMES.test(seen)
}

/** A place where a tag or a link can start, whatever stands around it. `isParsed`: the parser has one there. */
export type Spot = { at: number; text: string; isParsed?: boolean }

// "[1]: Note: that" is words, so an address that is only a scheme does not count before a word.
// In a formula of a vault two commands make a link, and two can take one backslash of a pair. Any other
// pair is a line end there, with words behind it. The pairs are counted from the command, because
// counted from each backslash a long run takes the square of the time.
const SPOT =
  /<(?=[a-z/!?\0-\x08\x0E-\x1F]|&(?!lt;))(?!(?:https?|mailto|tel):)|\\(?=(?:href|mmlToken|def|verb)(?![a-z]))(?<=(?<!\\)(?:\\\\)*\\)|\][(:](?=(?:[\s>]|<>)*(?:<([^<>]*)|((?:\\[\r\n]|[^\s()\]])*)(?<!:(?=[ \t]+\w))))/gi
// Readers do not agree on which entities they know, nor on an address that goes on after a line end, so
// neither may come where a scheme can still follow. `&lt;` is in no scheme, and `withoutSpots` writes it.
const UNSURE_SCHEME = /^[a-z\d+.\-\\\0-\x20\x7F-\x9F\s]*(?:[\r\n]|&(?:\\?#|(?!lt;)[a-z\d]+\\?;))/i
/** Whether an address leads, for some reader, to somewhere other than the web, mail or a phone number. */
export const canOpenOther = (address: string): boolean => UNSURE_SCHEME.test(address) || hasOtherScheme(address)
export const spotsIn = (note: string): Spot[] =>
  [...note.matchAll(SPOT)]
    .map(({ 0: found, 1: angled, 2: plain, index }) => ({ found, address: angled ?? plain, index }))
    .filter(({ address }) => address === undefined || canOpenOther(address))
    .map(({ found, address, index }) => ({
      at: index,
      text: address === undefined ? note.slice(index, index + 200).replace(found === '<' ? />[^]*/ : /\n[^]*/, found === '<' ? '>' : '') : found + address,
    }))

// Obsidian reads a note with a fork of remark's parser from before that was micromark. The two agree
// on blocks, and not on what is inside a line: there emphasis or the words of a link can end inside
// code, other readers end a bare address or struck-out text there, and a vault adds math,
// highlights and comments. So emphasis is not left to the parser (its way also takes the square of
// the time on a long paragraph): code is sure only while nothing that is open before it has its
// other half in it. That holds for a reader that is not known here too.
// The sign of a vault's tag too, where the tag holds an underscore: one that starts there is no mark.
const MARK = /#(?=[^\s!-,.:-@[-^`{-~]*_)|\*+|_+|%%|\$\$|==|[`~$|[<]/g
const isEmphasis = (mark: string): boolean => /^[*_]/.test(mark)
const WORD = /[\p{L}\p{N}]/u
const WORDS_TO_STRONG = /(?:[\p{L}\p{N} ]*[\p{L}\p{N}])?\*\*/uy
const withoutPairs = (code: string): string => code.replace(/(?<!\\)\[[^[\]]*\]/g, '')
const otherHalfIn = (code: string, mark: string): boolean => {
  if (mark === '[') return withoutPairs(code).includes(']')
  // Inside a word an underscore ends nothing.
  if (mark === '_') return /_(?![\p{L}\p{N}])/u.test(code)
  if (mark === '$') return /\$(?!\d)/.test(code)
  // From one that is open to the first after it, a reader can skip all but another one.
  if (mark === '<') return /^[^<]*>/.test(code)
  return code.includes(mark)
}

// The name in a mail address has a limit, so that a long word is not read again from each letter.
const BARE_ADDRESS = /(?:www\.|:\/\/|[\w.+-]{0,64}@)\S*/gi
const OWN_BLOCK = new Set(['paragraph', 'atxHeading', 'setextHeading'])

// To the parser a table is a paragraph, and a bar in code may end a cell of it.
const BAR_AT_AN_END = /^[ \t>]*\||\|[ \t]*$|^[ \t>:-]*\|[ \t|:-]*$/m
const ROW_WITH_NO_BAR_IN_FRONT = /\n(?![ \t>]*\|)/
// "- |" below words: a list item, or the second row of a table.
const RULE_WITH_NO_BAR_IN_FRONT = /^[ \t>]*[:-][ \t>|:-]*\|[ \t>|:-]*(?:\n|$)/

// The parser takes the square of the time on one paragraph or table, so one that no person wrote is
// not read. A list item starts a paragraph of its own, and a code block is no paragraph.
const PARAGRAPH_MAX = 50_000
const NEXT_PARAGRAPH = /\n(?:[ \t>]*\n|(?=[ \t>]*(?:[-*+]|\d+[.)]) ))/
const PLAIN_ADDRESS = /^\((?:[^\s<>"'()\\]|\\[()])*\)$/
const EMPTY_ITEM = /^[ \t>]*(?:[-*+]|\d+[.)])[ \t]*$/
const STARTS_WITH_FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*```/
const hasHugeParagraph = (note: string): boolean =>
  note.length > PARAGRAPH_MAX &&
  note.split(NEXT_PARAGRAPH).some((part) => part.length > PARAGRAPH_MAX && !STARTS_WITH_FENCE.test(part))

/** Whether anything in this note could start a tag or such a link. `false` is true for every reader. */
export const hasSpots = (note: string): boolean => spotsIn(note).length > 0

const ENTITY_OF: Record<string, string> = { '<': '&lt;', '\\': '&#92;', '](': ']&#40;', ']:': ']&#58;' }

/**
 * The same text with every such place written as an entity, so that no reader finds a tag or such a
 * link in it, whatever is put around it and wherever it is cut. In code the entity shows as it is
 * written, so this is for text that cannot be converted again.
 */
export const withoutSpots = (text: string): string => {
  let end = 0
  let out = ''
  for (const { at } of spotsIn(text)) {
    const spot = text[at] === ']' ? text.slice(at, at + 2) : text[at]
    out += text.slice(end, at) + ENTITY_OF[spot]
    end = at + spot.length
  }
  return out + text.slice(end)
}

// The editor of a vault makes a link of an address with another scheme where it is plain text too: before
// a slash, and for `file:` before a letter as well. One inside a web address is a part of that one, which
// starts behind a plain space, a bracket, a quote or an emphasis mark, and ends at the signs not listed
// here. An underscore, or any sign behind a backslash, can also be in a tag (`#a_https://`, `#\*https://`),
// which ends in the address. A scheme is looked for in the 31 signs before a colon, so that a long word is
// not read again from each of them.
const IN_WEB_ADDRESS = String.raw`(?:[\w./?#&:@+,;-]|=(?!=)|%(?!%)|~(?!~))`
const LETTER_OR_QUOTE = String.raw`(?:[!']|(?!\s)[\u00C0-\u1FFF\u2C00-\uFFEF])`
// Behind a link, its title or a definition the editor can read an address as words, or end inside it. So
// behind one of these signs or a bracket it goes on only until a scheme stands where a new word starts.
const NO_SCHEME_AS_WORD = String.raw`(?!(?<=[#!'()_:=%~])[a-z][a-z\d+.-]{0,30}:)`
const BEHIND_QUOTE = `(?:${NO_SCHEME_AS_WORD}${IN_WEB_ADDRESS}|${LETTER_OR_QUOTE})*`
const WEB_ADDRESS =
  String.raw`(?<![^ ("'*_]|[^ ("'*]_|\\[^]_?)https?:\/\/${IN_WEB_ADDRESS}*` +
  String.raw`(?:(?:${LETTER_OR_QUOTE}|\(${BEHIND_QUOTE}\))${BEHIND_QUOTE})*`
const COLON_OF_OTHER =
  /(?<=[a-z][a-z\d+.-]{0,30})(?<!(?<![a-z\d])(?:https?|mailto|tel)):(?=\/)|(?<=(?<![a-z\d])file):(?=[a-z\d%/])/
const BARE_OTHER = new RegExp(`${WEB_ADDRESS}|${COLON_OF_OTHER.source}`, 'gi')

/** The same text with `colon` for the colon of each such address, so that it is there to be read and is no link. */
export const withoutBareOther = (text: string, colon: string): string =>
  text.replace(BARE_OTHER, (found) => (found === ':' ? colon : found))

const addressAround = (text: string, colonAt: number): string => {
  const [scheme] = /[a-z\d+.-]*$/i.exec(text.slice(Math.max(colonAt - 31, 0), colonAt)) ?? ['']
  const [rest] = /^[^\s"'<>()]*/.exec(text.slice(colonAt, colonAt + 200)) ?? ['']
  return scheme + rest
}

const FENCE_LINE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)*(`{3,})([^`]*)$/
// A longer mark than this is looked up in no line, and what stands behind it counts as words.
const CODE_IN_LINE = /\\[^]|(`{1,20})(?!`)[^]*?(?<!`)\1(?!`)|`{21,}[^]*|`+/g

/** The same for a note or an article, in which code stays as it is, and so does each address that `own` holds. */
export const withoutBareOtherAroundCode = (note: string, colon: string, own = ''): string => {
  const ownAddresses = new Set([...own.matchAll(BARE_OTHER)].map(({ index }) => addressAround(own, index)))
  let fence = ''
  const withoutThem = (line: string): string => {
    const [, mark = '', name = ''] = FENCE_LINE.exec(line) ?? []
    if (fence) {
      if (mark.length >= fence.length && !name.trim()) fence = ''
      return line
    }
    if (mark) {
      fence = mark
      return line
    }
    const code = [...line.matchAll(CODE_IN_LINE)].filter(({ 1: codeMark }) => codeMark)
    let next = 0
    return line.replace(BARE_OTHER, (found, at: number) => {
      while (next < code.length && code[next].index + code[next][0].length <= at) next += 1
      const isInCode = next < code.length && code[next].index < at
      return found !== ':' || isInCode || ownAddresses.has(addressAround(line, at)) ? found : colon
    })
  }
  return note.split('\n').map(withoutThem).join('\n')
}

// Over empty lines too, some readers go on with a definition until its label, its address and its title
// are closed, and with the properties at the top of a note.
const OPEN_DEFINITION = /(?:^|\n)[ \t]*\[[^\]]*(?:\]:\s*(?:<[^>]*|(?:<[^>]*>|\S+)\s+(?:"[^"]*|'[^']*|\([^)]*))?)?$/
// A definition can be read to the end from each line, so a longer text is not read. A why-line has at
// most 10,000 characters (`Saves.ts`).
const ABOVE_MAX = 12_000
/** Whether a definition or the properties of a note are closed where this text ends. */
export const leavesNothingOpen = (above: string): boolean =>
  above.length <= ABOVE_MAX &&
  !OPEN_DEFINITION.test(above.replace(/\\[^]/g, '')) &&
  !(/^---[ \t]*\n/.test(above) && !above.includes('\n---\n', 3))

// A backslash is not enough: one `~` can end `\~~`, and a bare address can take `\_` into itself.
const MARK_IN_WORDS = /\\([^])|==+|%%+|[$~]/g

/** An article in words with the marks that are left in it as entities, so that no text around it ends one. */
export const withoutMarks = (words: string): string =>
  words.replace(MARK_IN_WORDS, (found, escaped?: string) =>
    escaped && !/[*_~=$%]/.test(escaped) ? found : (escaped ?? found).replace(/./g, (mark) => `&#${mark.charCodeAt(0)};`),
  )

/**
 * The tags, and the links to somewhere other than the web or mail, that some reader of this note
 * may find live. Every spot counts as live until it is shown that it is not, so a shape that is
 * not known here counts too. `null` is a note that is not sure as a whole.
 */
export const liveSpotsOf = (note: string): Spot[] | null => {
  const spots = spotsIn(note)
  if (spots.length === 0) return []
  // The line ends looked for below are line feeds, and not every reader ends a line at a carriage return.
  if (note.includes('\r') || hasHugeParagraph(note)) return null

  const inert = new Set<Spot>()
  let next = 0
  const markInert = (from: number, to: number, isInFormula = false): void => {
    while (next < spots.length && spots[next].at < from) next += 1
    // The label of a definition can start blocks earlier and end in code. A formula is read before code.
    for (; next < spots.length && spots[next].at < to; next += 1) {
      const { text } = spots[next]
      if (!text.startsWith(']:') && !(isInFormula && text.startsWith('\\'))) inert.add(spots[next])
    }
  }

  const parsedAt = new Set<number>()
  const addresses = [...note.matchAll(BARE_ADDRESS)].map(({ 0: { length }, index }) => ({ from: index, to: index + length }))
  let nextAddress = 0
  const isInAddress = (at: number): boolean => {
    while (nextAddress < addresses.length && addresses[nextAddress].to < at) nextAddress += 1
    return nextAddress < addresses.length && addresses[nextAddress].from <= at
  }

  const isBelowLine = (at: number): boolean => {
    const above = note.lastIndexOf('\n', at - 1)
    return above > 0 && /[^\s>]/.test(note.slice(note.lastIndexOf('\n', above - 1) + 1, above))
  }

  const isBelowWords = (at: number): boolean => {
    const line = note.lastIndexOf('\n', at - 1)
    // Right after the marker of a list item it stands on its own, but not below an empty item.
    if (!/[^\s>]/.test(note.slice(line + 1, at))) return isBelowLine(at)
    return EMPTY_ITEM.test(note.slice(note.lastIndexOf('\n', line - 1) + 1, Math.max(line, 0)))
  }

  // Below a comment or a formula of a vault, which can run over many blocks, and below a link that
  // is none, nothing is sure.
  let isLost = false
  // How often each mark is open, in the order they were opened in: what ends one inside another does
  // not end the one around it.
  let open = new Map<string, number>()
  const start = (mark: string): void => {
    // To some readers the first half that can end the one before it does, so the next can start a pair.
    if (open.has(mark)) lose()
    open.set(mark, (open.get(mark) ?? 0) + 1)
  }
  const close = (mark: string): void => {
    // It crosses what was opened after it.
    if ([...open.keys()].pop() !== mark) lose()
    const left = (open.get(mark) ?? 0) - 1
    if (left > 0) open.set(mark, left)
    else open.delete(mark)
  }
  // Marks whose other half does not close them. A bare address may have taken emphasis into itself,
  // and then what was to end it can start a pair. In the words of a link, a bracket in code counts.
  let stuck = new Set<string>()
  // Readers do not agree on where a block, a cell or a pair of marks ends. So at each place where one
  // could end, a line end too, what is open is not sure to be closed after it.
  const lose = (): void => {
    for (const mark of open.keys()) stuck.add(mark)
  }
  let lastStrong = 0
  const readAddress = (address: string): void => {
    if (/%%|\$\$/.test(address)) isLost = true
    if (!address.includes('$')) return
    lose()
    start('$')
  }
  const read = (from: number, to: number): void => {
    for (const { 0: mark, index } of note.slice(from, to).matchAll(MARK)) {
      const at = from + index
      // A mark at the end of an address is left out of it, unless a backslash is right before.
      const endsAddress = note[at - 2] !== '\\' && /^\W?(?:\s|$)/.test(note.slice(at + mark.length, at + mark.length + 2))
      const after = note[at + mark.length] ?? ' '
      if (mark === '%%' || mark === '$$') isLost = true
      // Each cell is read on its own, so what is open at a bar is not closed after it.
      if (mark === '|') lose()
      if (!isEmphasis(mark)) {
        if (mark !== '#') start(mark)
        else if (!open.has('_')) stuck.add('_')
        continue
      }
      // Before a space a strong mark starts nothing, and its second half can. A longer run can be
      // taken apart in more than one way.
      if (mark.length > 2 || (!open.has(mark) && /\s/.test(after))) stuck.add(mark[0])
      if (isInAddress(at) && !(open.has(mark) && endsAddress)) stuck.add(mark)
      // Right after the same mark with a backslash it ends nothing, nor does an underscore right
      // before a letter, and it can start a pair.
      else if (note[at - 2] === '\\' && note[at - 1] === mark[0]) stuck.add(mark)
      else if (mark[0] === '_' && open.has(mark) && WORD.test(after)) stuck.add(mark)
      // After a space it can only start a pair, so the one before it is still open.
      else if (!open.has(mark) || /\s/.test(note[at - 1] ?? ' ')) start(mark)
      else {
        close(mark)
        // Between two signs it can start a pair as well.
        if (!/\s/.test(after) && !WORD.test(after) && !WORD.test(note[at - 1])) stuck.add(mark)
      }
    }
  }
  // A strong mark that is not closed can be read as two single ones. The words of a link, emphasis or a
  // block can end before the next one, so only plain words may stand between the code and that one.
  const closesStrong = (end: number): boolean => {
    if (open.get('**') !== 1 || stuck.has('**') || lastStrong < end) return false
    WORDS_TO_STRONG.lastIndex = end
    return WORDS_TO_STRONG.test(note)
  }
  const halfOf = (mark: string, end: number): string =>
    isEmphasis(mark) && !(mark === '**' && closesStrong(end)) ? mark[0] : mark
  const canEndIn = (code: string, end: number): boolean =>
    [...open.keys(), ...stuck].some((mark) => otherHalfIn(code, halfOf(mark, end)))

  // Readers part ways, above it too, at a table row with no bar in front, at anything right below a
  // table, at a quote or a code block right below words, and at a code block with its own fence in
  // it. The converter writes none of them on purpose, so there the whole note is not sure
  // (`return null`).
  let until = 0
  let addressEnd = 0
  const extensions = [{ disable: { null: ['attention'] } }]
  // A parser holds what it learned of one document, so each note gets its own.
  for (const [step, token] of postprocess(parse({ extensions }).document().write(preprocess()(note, undefined, true)))) {
    const { type, start: { offset: from }, end: { offset: to } } = token
    if (step === 'exit') {
      if (type === 'label' && to >= until) close('[')
      continue
    }
    if (from < until) continue
    if (type === 'resource' || type === 'definitionMarker') parsedAt.add(from - 1)
    // One with no scheme reads as a tag once an article breaks the link.
    if (/DestinationLiteral$/.test(type) && /^<[a-z][a-z\d+.-]*:/i.test(note.slice(from, to))) parsedAt.add(from)
    if (type === 'htmlFlow' || type === 'htmlText' || type === 'autolink') {
      for (const { 0: start, index } of note.slice(from, to).matchAll(/<[!?]?/g)) {
        parsedAt.add(from + index)
        // What stands in a comment is no tag.
        if (start !== '<') break
      }
    }
    if (OWN_BLOCK.has(type)) {
      // Some readers go on with the block above when no empty line is between them.
      const isOneWithAbove = open.has('`') && isBelowLine(from)
      const block = note.slice(from, to)
      const hasRows = BAR_AT_AN_END.test(block)
      if (block.startsWith('|') && isBelowLine(from)) {
        if (RULE_WITH_NO_BAR_IN_FRONT.test(note.slice(note.lastIndexOf('\n', from - 1) + 1, to))) return null
      }
      if (hasRows && (ROW_WITH_NO_BAR_IN_FRONT.test(block) || /^[ \t]*\n[ \t>]*[^\s>]/.test(note.slice(to, to + 200)))) return null
      if (!isOneWithAbove) {
        open = new Map()
        stuck = new Set()
      }
      if (hasRows) start('|')
      // In a table its other half can be in another cell.
      lastStrong = hasRows ? -1 : from + block.lastIndexOf('**')
    } else if (type === 'label') {
      start('[')
      // "^[a](/b)": a vault has a footnote there, and the address is words.
      if (isInAddress(from) || note[from - 1] === '^') stuck.add('[')
    } else if (type === 'blockQuote' && isBelowWords(from)) return null
    else if (type === 'resource') {
      // What is open can end in an address or a title too, and then the link is none.
      const address = note.slice(from, to)
      if ([...open.keys()].some((mark) => otherHalfIn(address, halfOf(mark, to)))) isLost = true
      // A plain address with nothing open around it is a link to every reader, so a star in it is no mark.
      const isLink = open.size + stuck.size === 0 && PLAIN_ADDRESS.test(address)
      for (const [mark] of address.matchAll(isLink ? /~|==/g : /~|==|\*+|_+/g)) stuck.add(mark)
      readAddress(address)
      addressEnd = to
    } else if (type === 'autolink') {
      readAddress(note.slice(from, to))
    } else if (type === 'lineEnding') {
      lose()
    } else if (type === 'data') {
      for (const { index } of note.slice(from, to).matchAll(/\\(?=[a-z])/gi)) parsedAt.add(from + index)
      if (from >= addressEnd) read(from, to)
      until = to
    } else if (type === 'characterEscape') {
      const mark = note[from + 1]
      const isTaken = isInAddress(from)
      // Some readers look for the end of a link, a tag or a highlight with no regard to a backslash.
      if (/[`[<]/.test(mark)) start(mark)
      if (mark === ']' && note[to] === '(') start(')')
      if (mark === '=') read(from + 1, to + 1)
      if (isEmphasis(mark) && isTaken && !WORD.test(note[to] ?? '')) stuck.add(mark)
      if (mark === '<' && !isTaken) markInert(from, to)
      until = to
    } else if (type === 'codeFenced') {
      const block = note.slice(from, to)
      const [fence] = /^`*/.exec(block) ?? ['']
      const code = block.slice(fence.length).replace(/\n[ \t>]*`+[ \t]*$/, '')
      if (isBelowWords(from) || code.includes(fence)) return null
      if (!isLost) markInert(from, to)
      until = to
    } else if (type === 'codeText') {
      const code = note.slice(from, to).replace(/^`+|`+$/g, '')
      const isSure =
        !isLost &&
        !open.has('`') &&
        !/[`\n]/.test(code) &&
        !/[`~]/.test(`${note[from - 1]}${note[to]}`) &&
        !isInAddress(from) &&
        !canEndIn(code, to)
      if (isSure) markInert(from, to, open.has('$') || stuck.has('$'))
      else {
        start('`')
        if (/%%|\$\$/.test(code)) isLost = true
      }
      if (open.has('[') && withoutPairs(code).includes('[')) stuck.add('[')
      until = to
    }
  }
  return spots.filter((spot) => !inert.has(spot)).map((spot) => ({ ...spot, isParsed: parsedAt.has(spot.at) }))
}

export const livePartsOf = (note: string): string[] => (liveSpotsOf(note) ?? spotsIn(note)).map(({ text }) => text)
