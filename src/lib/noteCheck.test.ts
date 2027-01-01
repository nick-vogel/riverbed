import { describe, expect, it } from 'vitest'

import { cpuMs, ONE_PASS_MS } from './__fixtures__/cpuTime'
import { hasSpots, livePartsOf, withoutBareOther, withoutBareOtherAroundCode, withoutSpots } from './noteCheck'

const FENCE = '```'

describe('livePartsOf: code that every reader takes as code', () => {
  it.each([
    ['inline', 'Use `<div>` and `</p>` here.'],
    ['a type', 'It returns `Array<string>` or `string | Array<string>`.'],
    ['after a link and emphasis', 'See _this_ [page](https://example.com/a_b) and **that**, then `my_map<K>`.'],
    ['in emphasis', '_an `<b>`_ and **`<i>`**'],
    ['in the words of a link', 'See [the `<b>` tag](/b).'],
    ['beside a sign that a price or a comparison has', 'It costs $5, and 1 < 2, so `<b>`.'],
    ['a code block', `one\n\n${FENCE}\n<b>\n\n<i>\n${FENCE}\n\ntwo`],
    ['a code block in a list', `-   one\n    \n    ${FENCE}\n    <b>\n    ${FENCE}\n-   ${FENCE}\n    <i>\n    ${FENCE}`],
    ['a code block in a quote', `> one\n> \n> ${FENCE}\n> <b>\n> ${FENCE}`],
    ['in a table', '| a | b |\n| --- | --- |\n| `<b>` | _x_ `<i>` |'],
    ['a tag written with a backslash', 'Use \\<div> or Array\\<string>.'],
    ['a web address in angle brackets', '[a](<https://example.com/a b>)'],
    ['a note after a number in brackets', '[1]: Note: that, and \\[2\\](see: this)'],
    ['with an underscore inside a word, in emphasis', '_the `my_map<K>` of [a](/b_c)_'],
    ['after a bare address with an underscore', 'https://example.com/a\\_b and `my_map<K>`'],
    ['with a star, in bold', '**the `*args`** and `<b>`'],
    ['with a star, in bold that ends in a word', '**the `*args` list** and `<b>`'],
    ['that shows a link, in the words of a link', '[the `[a](b)` form](/c) and `<b>`'],
    ['after a link whose address has an underscore', '[a](/b_\\(c\\)) and `d_ <i>`'],
    ['after emphasis on a mail address, and such a link', '_a@example.com_ [b](/c_\\(d\\))\n\n`<i>`'],
    ['blocks after code that is not sure', '_a `b_`\n\n`<i>`'],
    ['with a dollar sign before a number, after a price', 'It costs $5, and `$1<b>`'],
    ['after emphasis on a bare address', '_https://example.com/b_ and `c_ <i>`'],
    ['with an underscore at the end of a word, after an address', 'https://example.com/a\\_b and `c_ <i>`'],
    ['with a dollar sign, after no price', '`$a` and `$b<i>`'],
    ['after a note in brackets, with a list and a call in code', 'see \\[1\\] and `x[0]`, `f(x)` and `<b>`'],
    ['after a comparison, with a tag and a sign in code', 'a < b, so `<b>` and `x => y`'],
    ['after a tag of a vault in emphasis', '_see #tag_ and `d_ <b>`'],
    ['a list of attributes', 'x[0] and `<a href="/x" data-y="a_b">`'],
    ['with a star, below a line break and bold', 'one\\\n**two** and `*args` and `<b>`'],
    ['right below a heading', '# A _new_ page\nIt has `my_map<K>` and `_ <b>`.'],
    ['in a list, after a price above', '-   costs $5\n-   see `$HOME` and `<b>`'],
    ['below a definition and an empty line', '[a]: /b "_c"\n\n`d_ <b>`'],
  ])('%s', (_name, note) => {
    expect(livePartsOf(note)).toEqual([])
  })
})

describe('livePartsOf: what some reader may take as a tag or an address', () => {
  it.each([
    ['a plain tag', 'a <b> c', ['<b>']],
    ['a tag in a block of its own', '<div class="a">\n\nx', ['<div class="a">']],
    ['a tag that has no end', 'a <img src=x', ['<img src=x']],
    ['a link to another scheme', '[a](data:text)', ['](data:text']],
    ['a scheme written with an entity', '[a](dat&#97;:text)', ['](dat&#97;:text']],
    ['a scheme with a backslash and a line break', '[a](\ndata\\:text)', ['](data\\:text']],
    ['a picture from another scheme', '![a](data:text)', ['](data:text']],
    ['a definition with another scheme', '[a]: data:text', [']:data:text']],
    ['a definition that starts blocks earlier and ends in code', '[a\n\n`b]: data:text`', [']:data:text`']],
    ['emphasis that is open and ends in the code', '*a `b* <i>`', ['<i>']],
    ['a strong mark that is open and ends in the code', '**a `b* <i>`', ['<i>']],
    ['an underscore that is open and ends in the code', '_a `b_ <i>`', ['<i>']],
    ['struck-out text that ends in the code', '~a `b~ <i>`', ['<i>']],
    ['math that ends in the code', 'costs $5 `a$ <i>`', ['<i>']],
    ['math that starts before a thin space', '$\u2009`a$ <i>`', ['<i>']],
    ['math that starts before an em space', '$\u2003`a$ <i>`', ['<i>']],
    ['math that starts before a space', '$ `a$ <i>`', ['<i>']],
    ['math that starts at the end of a line', 'a $\n`b$ <i>`', ['<i>']],
    ['math that ends after a thin space in the code', '$a `b\u2009$ <i>`', ['<i>']],
    ['math that ends after an em space in the code', '$a `b\u2003$ <i>`', ['<i>']],
    ['math that ends after a space in the code', '$a `b $ <i>`', ['<i>']],
    ['math that starts in an address', '*[a*](/b$) `c$ <i>`', ['<i>']],
    ['math that starts in a title', '[a [b](/c "$") `d$ <i>`](/e)', ['<i>']],
    ['math that ends in an address, with emphasis that starts in it', '$a _b [c](/d$) e_ `f_ <i>`', ['<i>']],
    ['math that ends in an address in angle brackets, with emphasis that starts in it', '$a _b <https://example.com/$> c_ `d_ <i>`', ['<i>']],
    ['math that starts in an address in angle brackets', '[a <https://example.com/$> `b$ <i>`](/c)', ['<i>']],
    ['a highlight that ends in the code', '==a `b== <i>`', ['<i>']],
    ['a comment that ends in the code', '%%a `b%% <i>`', ['<i>']],
    ['a comment over many blocks', `%% a\n\n${FENCE}\n<i>\n${FENCE}`, ['<i>']],
    ['a formula over many blocks', `$$ a\n\n${FENCE}\n<i>\n${FENCE}`, ['<i>']],
    ['a quote right below a list', `-   > a\n> \n> ${FENCE}\n> <i>\n> ${FENCE}`, ['<i>']],
    ['code above a quote right below a list', '-   > `<i>`\n> a', ['<i>']],
    ['a code block that holds its own fence', `${FENCE}\na\n${FENCE}~\n<i>\n${FENCE}`, ['<i>']],
    ['a mark in a bare address that a later one does not close', '_https://example.com/a\\__ `b_ <i>`', ['<i>']],
    ['an address that is cut after its scheme', '[a]: data:', [']:data:']],
    ['the words of a link that end in the code', '[a `](/b) <i>`', ['<i>']],
    ['the words of a link that end in code before it', '[a `](/b)` and `<i>`', ['<i>']],
    ['a bracket in code in the words of a link', '[`[` a](/b) `](/c) <i>`', ['<i>']],
    ['a backtick with no pair, right above', '# a \\`\n`<i>`', ['<i>']],
    ['a strong mark that starts nothing', 'a@**\n**`b* <i>`**', ['<i>']],
    ['a mark after a space, which ends nothing', '_ _`b_ <i>`', ['<i>']],
    ['a strong mark inside another', '**a **b** `c** <i>`', ['<i>']],
    ['a strong mark with only one after a space below it', '**`b* <i>` **c**', ['<i>']],
    ['a strong mark with only one after a backslash below it', '**a `* <i>` \\**', ['<i>']],
    ['a strong mark with only one after a backslash in code below it', '**a `* <i>` `\\**`', ['<i>']],
    ['a strong mark with only one after another sign below it', '**a `* <i>` b)**', ['<i>']],
    ['two strong marks with one after them', '**b **b** **`* <i>` c** d**', ['<i>']],
    ['a strong mark that is not sure to be closed, with one after it', '**\\*\\***b!** **`* <i>`**', ['<i>']],
    ['a strong mark in the words of a link, with one after them', '[**a `* <i>` b](/c) d**', ['<i>']],
    ['a strong mark in emphasis, with one after it', '_**a `* <i>` b_ c**', ['<i>']],
    ['a strong mark in struck-out text, with one after it', '~~**a `* <i>` b~~ c**', ['<i>']],
    ['a strong mark in a highlight, with one after it', '==**a `* <i>` b== c**', ['<i>']],
    ['a strong mark with one below an empty list item', '**a `* <i>`\n+\nb**', ['<i>']],
    ['a mark between two signs', '_a!_`b_ <i>`', ['<i>']],
    ['a star in a title', '[a](/b "**") `c* <i>`', ['<i>']],
    ['a mark that starts in a formula', '$a _b$ c_ `d_ <i>`', ['<i>']],
    ['a strong mark that goes on in another cell', '| **a | b** `c* <i>` |\n| --- | --- |', ['<i>']],
    ['a cell that ends in the code, with no bar in front', 'a `b | <i>` |\n| --- |', ['<i>']],
    ['two strong marks, of which one can end', '**a **b `c** <i>`', ['<i>']],
    ['a mark after a backslash at the end of an address', '_https://example.com/a\\*_ `b_ <i>`', ['<i>']],
    ['a link that starts in a bare address', 'https://example.com/[a b](/c) `d] <i>`', ['<i>']],
    ['a bracket with a backslash in a bare address', 'https://example.com/\\[a b `c] <i>`', ['<i>']],
    ['a tilde in an address', '[a](/b~c) `d~ <i>`', ['<i>']],
    ['a comment that starts in code that is not sure', '*a `b* %%`\n\n`<i>`', ['<i>']],
    ['a run of four stars', '****a **b** c**** `d* <i>`', ['<i>']],
    ['a star with a backslash in a bare address', 'https://example.com/a\\*_ `b* <i>`', ['<i>']],
    ['a mark right after the same one with a backslash', '_x a\\__ `b_ <i>`', ['<i>']],
    ['emphasis that ends right before a letter', '_a_b `c_ <i>`', ['<i>']],
    ['a mark that a mail address may hold', '_a@example.com(b_ `c_ <i>`', ['<i>']],
    ['emphasis that is open and ends in an address', '*a [b](/c*d) `e` `<i>`', ['<i>']],
    ['a link right after a bare address', 'https://example.com/[a](/b)`c] <i>`', ['<i>']],
    ['a star in an address inside the words of a link', '[[a](/b*c) `d* <i>`](/e)', ['<i>']],
    ['the words of a link around another link', '[a [b](/c) `](/d) <i>`', ['<i>']],
    ['struck-out text that starts in a title', '[a](/b "~") `c~ <i>`', ['<i>']],
    ['a formula in a title', '[a](/b "$$") `<i>`', ['<i>']],
    ['a table of one row with no bar in front', '`<i>|`\n:|-', ['<i>']],
    ['a table whose second row looks like a list item', 'a `<i>|`\n-   |', ['<i>']],
    ['a code block below an empty list item', `-   \n    - ${FENCE}\n      <i>\n      ${FENCE}`, ['<i>']],
    ['a carriage return that stands alone', '-   a\r`<i>`', ['<i>']],
    ['a bracket with a backslash in code, after an open one', '[a `\\[b] <i>`', ['<i>']],
    ['code right below a table', '| a |\n| --- |\n- `<i>`', ['<i>']],
    ['a strong mark that ends in another cell', '| **a `b* <i>` | c** |\n| --- | --- |', ['<i>']],
    ['an angle bracket in emphasis, with a sign in the code that ends it', '_a 1 < 2_ c `x => y_ <i>`', ['<i>']],
    ['an angle bracket that touches the code', '1 <3:`b> <i>`', ['<i>']],
    ['a cell that ends in the code', '| a |\n| --- |\n| `b | <i>` |', ['<i>']],
    ['a backtick that is open', 'a \\` b `<i>`', ['<i>']],
    ['code that holds a backtick', 'a `` b`c `` and `<i>`', ['<i>']],
    ['code on two lines', 'a `b\n<i>`', ['<i>']],
    ['a mark right before the code', 'a ~`<i>`', ['<i>']],
    ['a mark right after the code', 'a `<i>`~', ['<i>']],
    ['code at the end of a bare address', 'https://example.com/`<i>`', ['<i>']],
    ['a backslash in a bare address', 'https://example.com/\\<i>', ['<i>']],
    ['code right below a table, with carriage returns', '| a |\r\n| --- |\r\n- `<i>`', ['<i>']],
    ['a code block below an empty list item, with carriage returns', `-   \r\n    - ${FENCE}\r\n      <i>\r\n      ${FENCE}`, ['<i>']],
    ['a quote below an empty list item, with carriage returns', `1.  \r\n    - > ${FENCE}\r\n      > <i>\r\n      > ${FENCE}`, ['<i>']],
    ['a carriage return in a code block', `${FENCE}\na\r<i>\n${FENCE}`, ['<i>']],
    ['a code block right below words', `a ${FENCE}\nb\n${FENCE}\n\n\`<i>\``, ['<i>']],
    ['code below a table row with no bar in front', '| a |\n| --- |\n b |\n\n`<i>`', ['<i>']],
    ['code by indent', 'a\n\n    <i>', ['<i>']],
    ['a strong mark with one below an empty list item, before the code', '**a\n+\nb** `* <i>`', ['<i>']],
    ['a mark in the label of a definition that holds a bracket', '[_b[a]: /b\nc_ `d_ <i>`', ['<i>']],
    ['the words of a link around an empty list item', '[a\n+\nb](/c*d) `e* <i>`', ['<i>']],
    ['a highlight that ends in a strong mark', 'a ==b **c== d** e `f* <i>`', ['<i>']],
    ['a strong mark that starts in a highlight', '==a**==**b`* <i>`', ['<i>']],
    ['a formula in an address in angle brackets', 'a <https://example.com/$$>\n\n`<i>`', ['<i>']],
    ['a strong mark in the words of a link that ends the one before them', '**[**b](/c*) `* <i>`', ['<i>']],
  ])('%s', (_name, note, parts) => {
    expect(livePartsOf(note)).toEqual(parts)
  })

  it('reads each note afresh', () => {
    const note = `-   a\n\n${FENCE}\n<b>\n${FENCE}`
    livePartsOf('> a\nb\nc\nd `<b>`')
    expect(livePartsOf(note)).toEqual([])
  })

  it('does not trust a paragraph that no person wrote', () => {
    expect(livePartsOf(`${'word '.repeat(10_001)}\`<b>\``)).toEqual(['<b>'])
    expect(livePartsOf(`${'word\n\n'.repeat(10_001)}\`<b>\``)).toEqual([])
    expect(livePartsOf(`${'- word word\n'.repeat(5_001)}\n\`<b>\``)).toEqual([])
    expect(livePartsOf(`${FENCE}\n${'<b>\n'.repeat(13_000)}${FENCE}`)).toEqual([])
  })
})

describe('an address that a reader can take to be of another scheme', () => {
  it.each([
    ['with a space, in angle brackets', '[a](<&#x64;ata: b>)'],
    ['with a tab, in angle brackets', '[a](<&#x64;ata:\tb>)'],
    ['after a space, in angle brackets', '[a](< data:b>)'],
    ['after a tab, in angle brackets', '[a](<\tdata:b>)'],
    ['after a space that is an entity', '[a](<&#x20; data:b>)'],
    ['of a picture', '![a](<&#x64;ata: b>)'],
    ['of a definition', '[a]: <&#x64;ata: b>'],
    ['that is only a scheme, before a title', '[a](data: "b")'],
    ['that is only a scheme, before a title in single quotes', "[a](data: 'b')"],
    ['that is only a scheme, before a title in round brackets', '[a](data: (b))'],
    ['that is only a scheme, before a space', '[a](data: )'],
    ['that is only a scheme, before many spaces and a title', '[a](data:   "b")'],
    ['of a definition with a title', '[a]: data: "b"'],
    ['of a definition with spaces after it', '[a]: data:   \n'],
    ['on the next line of a quote', '> [a](\n> data:b)'],
    ['of a definition, on the next line of a quote', '> [a]:\n>data:b'],
    ['that goes on after a line end', '[a](da\\\nta:b)'],
    ['that goes on after a line end, in angle brackets', '[a](< da\nta:b>)'],
    ['of a definition, after an empty pair of angle brackets', '[a]: <>data:b'],
    ['with an entity that not every reader knows', '[a](&#x0000064;ata:b)'],
    ['with a backslash in an entity', '[a](&\\#100;ata:b)'],
    ['with a backslash at the end of an entity', '[a](data&colon\\;b)'],
    ['with a backslash before an entity', '[a](\\&#10;data:b)'],
    ['that stands alone and starts with an entity', '<&#x64;ata:b>'],
    ['that stands alone and starts with a control character', '<\x01data:b>'],
  ])('%s', (_name, note) => {
    expect(livePartsOf(note)).not.toEqual([])
    expect(hasSpots(withoutSpots(note))).toBe(false)
  })

  it('is none that starts with a path, or with a scheme a note may open', () => {
    expect(hasSpots('[a](/b?c&d) [e](#f&g) [m](n&) [o](p&q) [h](https://example.com/?i&j) [k](<https://example.com/l: m>)')).toBe(false)
    expect(hasSpots('[a](<#b c>) and [1]: Note: that, and [2](see:  this)')).toBe(false)
  })

  it('is looked for in one pass', async () => {
    const took = await cpuMs(() => {
      for (const part of ['](', '](<', '](< a', ']:>>', ']:<>', '](a: ', '](\\\n']) hasSpots(part.repeat(60_000))
      for (const part of [' ', '>', '<>', ':', 'a:', '\\\n', '&', '&a']) hasSpots(`](${part.repeat(180_000)} a`)
    })
    expect(took).toBeLessThan(ONE_PASS_MS)
  })
})

describe('a command that makes a link in a formula', () => {
  const LINK = '\\href{file:///a}{b}'

  it.each([
    ['in a formula', `$${LINK}$`],
    ['with its address as an attribute', '$\\mmlToken{mi}[href="file:///a"]{b}$'],
    ['behind the end of a line of the formula', `$a\\\\${LINK}$`],
    ['behind a command that takes half of the end of a line', `$\\verb\\a\\${LINK}$`],
    ['behind a command of its own that does', `$\\def\\a#1\\{b}\\a c\\${LINK}$`],
    ['in code with a dollar sign open before it', `$a\`${LINK}\`b$`],
    ['in code with such a sign in another cell', `| $a | \`${LINK}\` |\n| --- | --- |`],
    ['in a code block between two formula signs', `$$\n\n${FENCE}\n${LINK}\n${FENCE}\n\n$$`],
  ])('is live %s', (_name, note) => {
    expect(livePartsOf(note)).not.toEqual([])
    expect(hasSpots(withoutSpots(note))).toBe(false)
  })

  it.each([
    ['in code', `use \`${LINK}\``],
    ['in a code block', `${FENCE}\n${LINK}\n${FENCE}`],
    ['in code below a price', `It costs $5.\n\nuse \`${LINK}\``],
    ['in a code block below a formula', `so $x$ is\n\n${FENCE}\n\\def\\a{b}\n${FENCE}`],
    ['as words of an article', `$\\${LINK}$`],
    ['as a part of a longer name', '$\\hrefs \\define \\alpha$'],
  ])('is not live %s', (_name, note) => {
    expect(livePartsOf(note)).toEqual([])
  })

  it('is looked for in one pass', async () => {
    const took = await cpuMs(() => {
      for (const part of ['\\', '\\href', '\\\\href', '\\verb ', 'href']) withoutSpots(part.repeat(900_000 / part.length))
    })
    expect(took).toBeLessThan(ONE_PASS_MS)
  })
})

describe('withoutSpots', () => {
  it.each([
    ['$\\href{a}{b} \\alpha$', '$&#92;href{a}{b} \\alpha$'],
    ['a <b> `c <i>`', 'a &lt;b> `c &lt;i>`'],
    ['[a](data:x) ![b](data:y) [c](/d)', '[a]&#40;data:x) ![b]&#40;data:y) [c](/d)'],
    ['[a]: data:x', '[a]&#58; data:x'],
    ['a <<b>', 'a <&lt;b>'],
    ['[a]: <b>c', '[a]: &lt;b>c'],
    ['[a](b<c>)', '[a](b&lt;c>)'],
    ['[a]: <[b]:&#x64;ata:c>', '[a]: <[b]&#58;&#x64;ata:c>'],
    ['1 < 2 [a](https://example.com) [b](mailto:a@example.com)', '1 < 2 [a](https://example.com) [b](mailto:a@example.com)'],
  ])('%s', (text, expected) => {
    expect(withoutSpots(text)).toBe(expected)
    expect(hasSpots(withoutSpots(text))).toBe(false)
  })
})

describe('withoutBareOther', () => {
  it.each([
    ['See file:///a now', 'See file&#58;///a now'],
    ['file:a/b and file:%2Fa', 'file&#58;a/b and file&#58;%2Fa'],
    ['FILE:/a smb://b/c (git://d)', 'FILE&#58;/a smb&#58;//b/c (git&#58;//d)'],
    ['.file:///a -file:b 1+file:///c d_file:e', '.file&#58;///a -file&#58;b 1+file&#58;///c d_file&#58;e'],
    ['view-source:file:///a', 'view-source:file&#58;///a'],
    ['https://e.co/(file:///a', 'https://e.co/(file&#58;///a'],
    ['$a https://e.co/$file:///b', '$a https://e.co/$file&#58;///b'],
    ['%%a https://e.co/%%file:///b', '%%a https://e.co/%%file&#58;///b'],
    ['#a/https://e.co/file:///b', '#a/https://e.co/file&#58;///b'],
    ['a\u00a0https://e.co/file:///b', 'a\u00a0https://e.co/file&#58;///b'],
    ['[a](https://e.co/(b)file:///c', '[a](https://e.co/(b)file&#58;///c'],
    ["[a](b 'https://e.co/(c)/_smb://d", "[a](b 'https://e.co/(c)/_smb&#58;//d"],
    ["[a]: https://e.co/ 'https://e.co/b'file:///c", "[a]: https://e.co/ 'https://e.co/b'file&#58;///c"],
    ['[a]: https://e.co/ https://e.co/é_file:///b', '[a]: https://e.co/ https://e.co/é_file&#58;///b'],
    ['[a]: https://e.co/ https://e.co/!smb://b', '[a]: https://e.co/ https://e.co/!smb&#58;//b'],
    ['#a_https://e.co/_file:///b', '#a_https://e.co/_file&#58;///b'],
    ['#\\_\\*https://e.co/#file:///b', '#\\_\\*https://e.co/#file&#58;///b'],
    ['#\\"_https://e.co/_file:///b', '#\\"_https://e.co/_file&#58;///b'],
    ['#\\(https://e.co/_file:///b', '#\\(https://e.co/_file&#58;///b'],
    ["#_https://e.co/'file:///b", "#_https://e.co/'file&#58;///b"],
  ])('writes the colon of an address of another scheme: %s', (text, written) => {
    expect(withoutBareOther(text, '&#58;')).toBe(written)
  })

  it.each([
    'Note:this and Note: that', 'C:\\Users', 'TCP/IP: a/b', 'Ratio 3:/4', 'Profile:a and Dockerfile:12', 'The file: a', 'news:2024',
    'https://e.co/a:b/c=d', 'https://commons.wikimedia.org/wiki/File:A_b.jpg?c=d&e=%20f', 'See (http://e.co/ftp://f).', 'mailto:a@b.co tel:/1',
    'https://en.wikipedia.org/wiki/Mercury_(planet)#/media/File:Mercury.jpg', "https://en.wikipedia.org/wiki/Halley's_Comet#/media/File:Halley.jpg",
    'https://en.wikipedia.org/wiki/Köln#/media/File:Dom.jpg', 'https://e.co/#!/a/file:b', 'https://e.co/w?title=File:A_(b).jpg',
    '"https://e.co/w?title=File:A.jpg"', "'https://e.co/File:A.jpg'", '*https://e.co/File:A.jpg*', '_https://e.co/File:A.jpg_', '**_https://e.co/File:A.jpg_**',
  ])('leaves words and a web address as they are: %s', (text) => {
    expect(withoutBareOther(text, '&#58;')).toBe(text)
  })

  it('takes a text in one pass', async () => {
    const took = await cpuMs(() => {
      for (const part of ['\\', ':', 'file:', 'a', 'a-', 'a:/', 'file:/', 'https://', 'https://a:/', 'https://a(', 'https://a(b)', '(a', "'a", 'é', '`', '``a` ', '- ']) {
        withoutBareOther(part.repeat(900_000 / part.length), '&#58;')
        withoutBareOtherAroundCode(part.repeat(900_000 / part.length), '&#58;')
      }
      withoutBareOtherAroundCode(Array.from({ length: 1_300 }, (_, n) => '`'.repeat(n + 1)).join('a'), '&#58;')
    })
    expect(took).toBeLessThan(2 * ONE_PASS_MS)
  })
})

describe('withoutBareOtherAroundCode', () => {
  const LINK = 'file:///a'
  const WRITTEN = 'file\\:///a'

  it.each([
    ['code', 'a `file:///a` b'],
    ['code with a mark in it', 'a ``b` file:///a`` c'],
    ['code behind a backslash', 'a \\\\`file:///a` b'],
    ['a code block', FENCE + '\n\nfile:///a\n- `\n' + FENCE],
    ['a code block with a name, in a list', '- a\n\n  - ' + FENCE + 'sh\n    file:///a\n    ' + FENCE],
  ])('leaves %s as it is', (_name, note) => {
    expect(withoutBareOtherAroundCode(note + '\n' + LINK, '\\:')).toBe(note + '\n' + WRITTEN)
  })

  it.each([
    ['between two kinds of code', 'a `b` file:///a `c`'],
    ['behind a mark that is words', 'a \\` file:///a \\`'],
    ['behind a mark that is words, right before code', '\\``b` file:///a `c`'],
    ['behind code with another line end in it', '`b\u2028c` file:///a `d`'],
    ['behind a longer mark than is read', '`'.repeat(21) + 'a`b' + '`'.repeat(21) + ' file:///a `c`'],
    ['below a mark that no line ends', 'a `` b\nfile:///a `` c'],
  ])('writes it %s', (_name, note) => {
    expect(withoutBareOtherAroundCode(note, '\\:')).toBe(note.replace(LINK, WRITTEN))
  })

  it('leaves the addresses that the user wrote', () => {
    const own = '[a](obsidian://open?vault=b) file:///c'
    expect(withoutBareOtherAroundCode(own + '\nfile:///d obsidian://e', '&#58;', own)).toBe(own + '\nfile&#58;///d obsidian&#58;//e')
  })
})
