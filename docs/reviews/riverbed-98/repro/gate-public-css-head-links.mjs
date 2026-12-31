import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO_ROOT = process.cwd()
const OUTPUT_DIR = join(REPO_ROOT, '.output')
if (!existsSync(join(OUTPUT_DIR, 'server')) || !existsSync(join(OUTPUT_DIR, 'public', 'assets'))) {
  console.error('repro: missing .output build. Run pnpm build first.')
  process.exit(2)
}

const tmp = mkdtempSync(join(tmpdir(), 'riverbed-98-gate-repro-'))
try {
  mkdirSync(join(tmp, 'scripts', 'lib'), { recursive: true })
  mkdirSync(join(tmp, '.output', 'public', 'assets'), { recursive: true })
  cpSync(join(REPO_ROOT, 'scripts', 'gate-public-css.mjs'), join(tmp, 'scripts', 'gate-public-css.mjs'))
  cpSync(join(REPO_ROOT, 'scripts', 'lib', 'repo-root.mjs'), join(tmp, 'scripts', 'lib', 'repo-root.mjs'))
  symlinkSync(join(OUTPUT_DIR, 'server'), join(tmp, '.output', 'server'))

  const assetsDir = join(OUTPUT_DIR, 'public', 'assets')
  const frontendBase = readdirSync(assetsDir).find((f) => /^frontend-base-.*\.css$/.test(f))
  if (!frontendBase) {
    console.error('repro: no frontend-base-*.css in .output/public/assets')
    process.exit(2)
  }

  for (const name of readdirSync(assetsDir)) {
    const src = join(assetsDir, name)
    const dst = join(tmp, '.output', 'public', 'assets', name)
    if (name === frontendBase) {
      const poisoned = readFileSync(src, 'utf8') + '\n[data-test=payload-ui-barrel-sentinel]{--payload-ui-barrel-loaded:1}\n'
      writeFileSync(dst, poisoned)
    } else {
      symlinkSync(src, dst)
    }
  }

  const res = spawnSync(process.execPath, [join(tmp, 'scripts', 'gate-public-css.mjs')], {
    cwd: tmp,
    encoding: 'utf8',
  })
  console.log(res.stdout)
  if (res.stderr) console.error(res.stderr)

  if (res.status === 0) {
    console.error(
      `REPRO CONFIRMED (RED): gate-public-css.mjs exited 0 even though ${frontendBase} (linked by /_frontend head()) contains payload-ui-barrel-sentinel.`,
    )
    process.exit(1)
  }

  console.log(`PASS (GREEN): gate-public-css.mjs caught payload-ui-barrel-sentinel inside ${frontendBase} (exit ${res.status}).`)
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
