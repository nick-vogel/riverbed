import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repoRoot = resolve(process.cwd())
const arg = process.argv[2]

const MUTANTS = {
  'scoped-states': {
    label: 'drop item: { $in: ... } filter from unreadIdsInFeeds',
    target: '{ user: states.toId(user.id), item: { $in: inScope.map((row) => row._id) }, readAt: { $ne: null } }',
    replacement: '{ user: states.toId(user.id), readAt: { $ne: null } }',
  },
  'swallow-history': {
    label: 'swallow early history rejection into []',
    target:
      'const history = isScoped ? null : readActedItemIds({ payload, req, user })\n' +
      '  // It is awaited below. This is for when the subscriptions fail first.\n' +
      '  history?.catch(() => {})',
    replacement: 'const history = isScoped ? null : readActedItemIds({ payload, req, user }).catch(() => [])',
  },
}

const selected = arg ? [arg] : Object.keys(MUTANTS)
for (const name of selected) {
  if (!(name in MUTANTS)) {
    console.error(`Unknown mutant "${name}". Expected one of: ${Object.keys(MUTANTS).join(', ')}`)
    process.exit(2)
  }
}

let survived = 0
for (const name of selected) {
  const { label, target, replacement } = MUTANTS[name]
  const tmp = mkdtempSync(join(tmpdir(), `rvbd101-${name}-`))
  try {
    symlinkSync(join(repoRoot, 'node_modules'), join(tmp, 'node_modules'))
    mkdirSync(join(tmp, 'src/lib/__fixtures__'), { recursive: true })
    mkdirSync(join(tmp, 'src/app'), { recursive: true })
    for (const rel of [
      'src/lib/readScope.ts',
      'src/lib/relId.ts',
      'src/lib/unreadOrder.ts',
      'src/lib/feedHealth.ts',
      'src/lib/ungroupedFolder.ts',
      'src/lib/bulkItemStates.ts',
      'src/lib/appRouteAuth.ts',
      'src/lib/unreadSummary.ts',
      'src/lib/__fixtures__/payloadStandIn.ts',
      'src/lib/unreadSummaryAggregation.test.ts',
      'src/app/app-items.mark.ts',
      'src/app/app-items.mark-all.ts',
      'src/app/app-items.mark-all.test.ts',
    ]) {
      cpSync(join(repoRoot, rel), join(tmp, rel))
    }
    writeFileSync(
      join(tmp, 'vitest.config.ts'),
      `import { fileURLToPath } from 'node:url'\nimport { defineConfig } from 'vitest/config'\nexport default defineConfig({ resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } }, test: { environment: 'node' } })\n`,
    )
    const file = join(tmp, 'src/lib/unreadSummary.ts')
    const src = readFileSync(file, 'utf8')
    if (!src.includes(target)) {
      console.error(`[${name}] target snippet not found in src/lib/unreadSummary.ts`)
      process.exit(2)
    }
    writeFileSync(file, src.replace(target, replacement))

    try {
      execFileSync('pnpm', ['exec', 'vitest', 'run', '--root', tmp, '--config', join(tmp, 'vitest.config.ts')], {
        cwd: repoRoot,
        stdio: 'pipe',
      })
      console.error(`SURVIVED [${name}] (${label}): all tests passed despite mutant`)
      survived += 1
    } catch {
      console.log(`KILLED [${name}] (${label}): tests failed on mutant as expected`)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

process.exit(survived > 0 ? 1 : 0)
