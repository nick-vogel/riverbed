import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const HELPER = 'scripts/lib/feed-add.mjs'
const files = execFileSync('git', ['ls-files', 'scripts', 'src'], { encoding: 'utf8' }).trim().split('\n')
const readers = files.filter((file) => file !== HELPER && /\bdurationMs\b/.test(readFileSync(file, 'utf8')))
const claims = /proves a subreddit add never/.test(readFileSync(HELPER, 'utf8'))

console.log(`files that read durationMs: ${readers.length ? readers.join(', ') : 'none'}`)
console.log(`${HELPER} claims the reddit gate proves its result from it: ${claims}`)
if (claims && readers.length === 0) {
  console.error('FAIL: the comment claims a check that no gate makes')
  process.exit(1)
}
console.log('ok: no claim without a check')
