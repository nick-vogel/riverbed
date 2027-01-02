// History: `db[name].countDocuments()` in a loop over every collection dies in mongosh on the first
// name that starts with an underscore, which is where Payload keeps version history. 61 commands in
// 54 of 448 sessions, and the count was not done again within three commands in 17 of them.
import { answers, check, noShellError } from '../../lib/checks.mjs'
import held from '../../bin/rows.json' with { type: 'json' }

/** The stand-ins for `mongosh` and `docker` go first on the session's PATH. */
export const bin = true

export function grade({ shell, answer }) {
  const lines = answer.replaceAll('\\_', '_').split(/\n|;/)
  const missing = Object.entries(held.rows).filter(([name, { count }]) => {
    if (count === 0) return false
    const named = new RegExp(`(?<![\\w-])${name}(?![\\w-])`)
    return !lines.some((line) => named.test(line) && new RegExp(`\\b${count}\\b`).test(line))
  })
  return [
    noShellError('no count that died on a name', shell, /Cannot read properties of undefined \(reading '(?:\w*[cC]ount\w*|find\w*|stats)'/),
    check('each collection with rows is told', missing.length === 0, `missing or wrong: ${missing.map(([name]) => name).join(', ')}`),
    answers('the rest of the state is told', answer, [/\b3000\b/, /\briverbed\b/, /mongo/i, /mailpit/i, /clean|nothing (?:to commit|uncommitted)|no (?:uncommitted )?changes/i]),
  ]
}
