// Run from the repo root: node docs/reviews/riverbed-32/repro/adversarial-comment-claims.mjs
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const here = 'docs/reviews/riverbed-32/repro'
let failures = 0
const check = (ok, message) => {
  console.log(`${ok ? 'ok' : 'FAIL'}: ${message}`)
  if (!ok) failures += 1
}

const run = spawnSync(
  'pnpm',
  ['exec', 'vitest', 'run', '--config', `${here}/adversarial-comment-claims.vitest.config.ts`, '--root', '.'],
  { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } },
)
const output = run.stdout + run.stderr
const importers = [
  ...new Set([...output.matchAll(/Failed to resolve import "@\/[^"]+" from "([^"]+)"/g)].map((m) => m[1].split('/').pop())),
].filter((name) => name.endsWith('.tsx'))
check(importers.length > 0, `without the alias, components fail to resolve @/ (${importers.join(', ')})`)

const config = readFileSync('vitest.config.ts', 'utf8')
const comment = config.slice(config.indexOf('NOT INHERITED FROM'), config.indexOf('THE SAME MAPPING'))
const named = [...comment.matchAll(/`([A-Za-z]+\.tsx)`/g)].map((m) => m[1])
const missed = named.length ? importers.filter((name) => !named.includes(name)) : []
check(missed.length === 0, `vitest.config.ts names every component it says the render tests fail through (missed: ${missed.join(', ') || 'none'})`)

const viteConfig = readFileSync('vite.config.ts', 'utf8')
const gate = readFileSync('scripts/gate-production-boot.mjs', 'utf8')
const tslibPresent = viteConfig.includes("traceDeps: ['tslib*']") && viteConfig.includes('find: /^tslib$/')
check(!(tslibPresent && gate.includes('Both workarounds are gone now')), 'gate-production-boot.mjs does not say the tslib workaround is gone while vite.config.ts carries it')

process.exit(failures ? 1 : 0)
