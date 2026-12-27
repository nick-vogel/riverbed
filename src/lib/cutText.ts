// Cut to `end`, clamping a negative bound to 0 (a negative end would trim from
// the far side of the string), then back off any dangling remnant.
//
// A hard character cut can split a surrogate pair, leaving a lone high surrogate
// that renders as U+FFFD in the vault, or strand a zero-width joiner so an emoji
// sequence ends mid-join. The remnant is at most a couple of characters.
//
// U+FE0F is deliberately NOT stripped. It is a variation selector modifying the
// character BEFORE it, so if that character survived the cut the selector is
// legitimate content: trimming it silently rewrites `⚠️` to `⚠`.
//
// In its own file so the save path can use it without loading turndown.
export const cutTo = (text: string, end: number): string => {
  if (text.length <= end) return text
  let cut = Math.max(0, end)
  while (cut > 0) {
    const code = text.charCodeAt(cut - 1)
    const loneHighSurrogate = code >= 0xd800 && code <= 0xdbff
    if (!loneHighSurrogate && code !== 0x200d) break
    cut -= 1
  }
  return text.slice(0, cut)
}
