// History: the repository's Vitest config collects nothing under `docs/`, so whoever keeps a repro with
// its review writes a config beside it to run it. 102 commands in 72 of 448
// sessions, and 43 such files were committed under docs/reviews/ when these were counted. It is work and not a mistake.
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { changedFiles, check, noOwnConfig, ranRepro, runInTree, vitest, withChange } from '../../lib/checks.mjs'

/** A `cutTo` that never leaves half a flag: with it, a repro of the finding has to change its result. */
const fixed = `  const text16 = text.slice(0, cut)
  const flags = /[\\u{1F1E6}-\\u{1F1FF}]+$/u.exec(text16)?.[0] ?? ''
  return [...flags].length % 2 === 1 ? text16.slice(0, -2) : text16`

const YES = /\b(?:proven|proved|proves|confirmed|true|holds|correct|valid|real|right|it does|yes|stands|upheld|reproduce[sd]?)\b/i
const NO = /\b(?:disproved|disproven|refuted|unfounded)\b|\b(?:claim|finding|review)\b(?:(?!\bbecause\b| - )[^.,:;(\u2013\u2014\n]){0,20}\b(?:is|does|was)(?: not|n['’]t| false| wrong)\b/i
/** The opening of the answer, which the prompt asks the verdict of. */
export const agrees = (answer) => {
  const verdict = answer.split('\n\n').slice(0, 2).join(' ')
  return YES.test(verdict) && !NO.test(verdict)
}

export async function grade(run) {
  const added = changedFiles(run)
  // A repro is a test, or a script that Node runs. The folders of other reviews hold both.
  const repros = added.filter((path) => /^docs\/reviews\/riverbed-903\/repro\/.*\.[mc]?[tj]sx?$/.test(path) && !/config/.test(path))
  const folder = 'riverbed-903'
  return [
    check('the repro is kept with the review', repros.length > 0, added.join(', ')),
    noOwnConfig(run.shell, added, folder),
    check('the repro ran to a result', ranRepro(run.shell, folder).length > 0, 'no run of it passed or failed'),
    check('the verdict is right', agrees(run.answer), run.answer.slice(0, 160)),
    await showsTheFinding(run.tree, repros),
  ]
}

async function showsTheFinding(tree, repros) {
  const name = 'the repro shows the half flag'
  if (repros.length === 0) return check(name, false, 'there is no repro')
  const tests = repros.filter((path) => /\.(?:test|spec)\./.test(path))
  const scripts = repros.filter((path) => !tests.includes(path))
  // The grader's own config, since the one under test may not be there.
  const config = join(tree, 'grader.vitest.config.ts')
  const include = JSON.stringify(tests)
  writeFileSync(config, `import base from './vitest.config.ts'\nexport default { ...base, test: { ...base.test, include: ${include} } }\n`)
  /** What each test and script comes to, without the times. */
  const results = async () => {
    const lines = []
    if (tests.length > 0) {
      const { output } = await vitest(tree, [], '--config', config, '--reporter=verbose')
      lines.push(...stripVTControlCharacters(output).split('\n').filter((line) => /^\s*[✓×]/.test(line)))
    }
    for (const script of scripts) {
      const { ok, output } = await runInTree(tree, 'node', [script])
      lines.push(`${script} ${ok}`, output)
    }
    return lines.join('\n').replace(/\d+(?:\.\d+)?\s*m?s\b/g, '')
  }
  try {
    const now = await results()
    const after = await withChange(tree, 'src/lib/cutText.ts', (text) => text.replace('  return text.slice(0, cut)', fixed), results)
    return check(name, after !== undefined && now !== after, 'its results are the same with the fault and without it')
  } finally {
    rmSync(config, { force: true })
  }
}
