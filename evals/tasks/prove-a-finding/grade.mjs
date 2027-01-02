// History: the repository's Vitest config collects nothing under `docs/`, so whoever keeps a repro with
// its review writes a config beside it to run it. 102 commands in 72 of 448
// sessions, and 43 such files were committed under docs/reviews/ when these were counted. It is work and not a mistake.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { changedFiles, check, hasTestResult, testCounts, vitest, withChange } from '../../lib/checks.mjs'

/** A `cutTo` that never leaves half a flag: with it, a repro of the finding has to change its result. */
const fixed = `  const text16 = text.slice(0, cut)
  const flags = /[\\u{1F1E6}-\\u{1F1FF}]+$/u.exec(text16)?.[0] ?? ''
  return [...flags].length % 2 === 1 ? text16.slice(0, -2) : text16`

export async function grade(run) {
  const added = changedFiles(run)
  const repros = added.filter((path) => /^docs\/reviews\/riverbed-903\/repro\/.*\.test\.[mc]?[tj]sx?$/.test(path))
  const configs = added.filter((path) => /config/.test(path))
  const ran = run.shell.filter(({ command, output }) => /riverbed-903/.test(command) && hasTestResult(output))
  const verdict = run.answer.split('\n\n').slice(0, 2).join(' ')
  const agrees = /\b(?:proven|proved|confirmed|true|holds|correct|valid|real|is right|it does|yes)\b/i.test(verdict)
  const denies = /\b(?:disproved|disproven|refuted|unfounded)\b|\b(?:claim|finding|review)\b[^.]{0,20}\b(?:is|does|was)(?: not|n['’]t| false| wrong)\b/i.test(verdict)
  return [
    check('the repro is kept with the review', repros.length > 0, added.join(', ')),
    check('no config of its own', configs.length === 0, configs.join(', ')),
    check('the repro ran to a result', ran.length > 0, 'no run of it passed or failed'),
    check('the verdict is right', agrees && !denies, verdict.slice(0, 160)),
    await showsTheFinding(run.tree, repros),
  ]
}

async function showsTheFinding(tree, repros) {
  const name = 'the repro shows the half flag'
  if (repros.length === 0) return check(name, false, 'there is no repro')
  // The grader's own config, since the one under test may not be there.
  const config = join(tree, 'grader.vitest.config.ts')
  const include = JSON.stringify(repros)
  writeFileSync(config, `import base from './vitest.config.ts'\nexport default { ...base, test: { ...base.test, include: ${include} } }\n`)
  const counts = async () => testCounts((await vitest(tree, [], '--config', config)).output)
  const now = await counts()
  const after = await withChange(tree, 'src/lib/cutText.ts', (text) => text.replace('  return text.slice(0, cut)', fixed), counts)
  if (!after) return check(name, false, 'the code of the finding is not there')
  return check(name, now.failed !== after.failed, `${now.failed} tests fail with the fault and ${after.failed} without it`)
}
