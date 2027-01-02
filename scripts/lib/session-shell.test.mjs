import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

// What `.claude/hooks/session-shell.sh` gives each shell command of an agent, and the `timeout` it puts
// on the PATH.
//
// WHAT THIS CANNOT OBSERVE. Nothing here starts Claude Code, so it does not prove that the hook is run or
// that its file is read before a command. CI has no zsh, so the glob case runs on a Mac alone.

const ROOT = resolve(import.meta.dirname, '../..')
const HOOK = join(ROOT, '.claude/hooks/session-shell.sh')
const TIMEOUT = join(ROOT, '.claude/bin/timeout')
const dir = mkdtempSync(join(tmpdir(), 'session-shell-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const hook = (file) => spawnSync(HOOK, { env: { PATH: process.env.PATH, CLAUDE_ENV_FILE: file }, encoding: 'utf8' })

describe('the session shell hook', () => {
  it('writes its lines once, after what another hook left without a line break', () => {
    const file = join(dir, 'twice')
    writeFileSync(file, 'export A=1')
    hook(file)
    hook(file)
    const lines = readFileSync(file, 'utf8').split('\n')
    expect(lines[0]).toBe('export A=1')
    expect(lines.filter((line) => line.includes('NO_NOMATCH'))).toHaveLength(1)
    expect(lines.filter((line) => line.startsWith('export PATH='))).toHaveLength(1)
  })

  it('does nothing where Claude Code names no file', () => {
    const { status, stdout, stderr } = spawnSync(HOOK, { env: { PATH: process.env.PATH }, encoding: 'utf8' })
    expect([status, stdout, stderr]).toEqual([0, '', ''])
  })

  it.skipIf(!existsSync('/bin/zsh'))('lets zsh run a search whose glob matches no file', () => {
    const file = join(dir, 'zsh')
    hook(file)
    writeFileSync(join(dir, 'a.ts'), 'needle\n')
    const search = `cd ${dir}; grep -rl needle --include=*.ts .`
    const zsh = (command) => spawnSync('/bin/zsh', ['-fc', command], { encoding: 'utf8' })
    expect(zsh(search).stderr).toContain('no matches found')
    expect(zsh(`source ${file}; ${search}`).stdout.trim()).toMatch(/a\.ts$/)
  })

  it('leaves a bash with no error, and puts its own folder behind the rest of the PATH', () => {
    const file = join(dir, 'bash')
    hook(file)
    const { stdout, stderr } = spawnSync('/bin/bash', ['-c', `. ${file}; echo "$PATH"`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    expect(stderr).toBe('')
    expect(stdout.trim()).toBe(`/usr/bin:/bin:${join(ROOT, '.claude/bin')}`)
  })

  it('takes the path of the checkout as it is, whatever characters it has', () => {
    const odd = join(dir, `it's $HOME \`echo no\``)
    for (const part of ['hooks', 'bin']) {
      mkdirSync(join(odd, part), { recursive: true })
      cpSync(join(ROOT, '.claude', part), join(odd, part), { recursive: true })
    }
    const file = join(dir, 'odd')
    spawnSync(join(odd, 'hooks/session-shell.sh'), { env: { PATH: process.env.PATH, CLAUDE_ENV_FILE: file } })
    const { stdout } = spawnSync('/bin/bash', ['-c', `. ${file}; echo "$PATH"`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } })
    expect(stdout.trim()).toMatch(/^\/usr\/bin:\/bin:.*it's \$HOME `echo no`\/bin$/)
  })
})

describe('timeout', () => {
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(TIMEOUT, args, { encoding: 'utf8', timeout: 15_000 })
    return { status, stdout, stderr }
  }

  it("answers with the command's own output and exit code when it ends in time", () => {
    expect(run('10', 'sh', '-c', 'echo out; echo err >&2; exit 7')).toEqual({ status: 7, stdout: 'out\n', stderr: 'err\n' })
  })

  it('exits with 124 and ends what the command started when the time runs out', () => {
    const pidFile = join(dir, 'pid')
    expect(run('0.5s', 'sh', '-c', `sleep 30 & echo $! > ${pidFile}; wait`).status).toBe(124)
    expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow('ESRCH')
  })

  it('kills a command that stays after the first signal', () => {
    expect(run('-k', '0.3', '0.3', 'sh', '-c', "trap '' TERM; while :; do sleep 0.1; done").status).toBe(137)
  })

  it('passes on the signal it was asked to send', () => {
    expect(run('-s', 'INT', '0.3', 'sh', '-c', "trap 'echo got INT; exit 0' INT; while :; do sleep 0.1; done")).toMatchObject({
      status: 124,
      stdout: 'got INT\n',
    })
  })

  it('knows a signal by its name in any case or by its number', () => {
    for (const signal of ['term', 'SIGTERM', '15']) {
      expect(run('-s', signal, '0.3', 'sh', '-c', "trap 'echo got it; exit 0' TERM; while :; do sleep 0.1; done"), signal).toMatchObject({
        status: 124,
        stdout: 'got it\n',
      })
    }
  })

  it('starts nothing when it does not know the signal, or an option has no value', () => {
    const started = join(dir, 'started')
    for (const options of [['-s', 'BOGUS'], ['-s=TERM'], ['--signal='], ['--signal', '0'], ['-s', '200'], ['-s', '999999999999999999999'], ['--kill-after=']]) {
      expect(run(...options, '5', 'touch', started).status, options.join(' ')).toBe(125)
    }
    expect(existsSync(started)).toBe(false)
  })

  it('ends the command alone with --foreground', async () => {
    const left = (name) => `(sleep 1; echo on > ${join(dir, name)}) >/dev/null 2>&1 & wait`
    expect(run('--foreground', '0.3', 'sh', '-c', left('with')).status).toBe(124)
    expect(run('0.3', 'sh', '-c', left('without')).status).toBe(124)
    await vi.waitFor(() => expect(existsSync(join(dir, 'with'))).toBe(true), { timeout: 10_000 })
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    expect(existsSync(join(dir, 'without'))).toBe(false)
  })

  it('refuses a duration it cannot read, and names a command that is not there', () => {
    expect(run('soon', 'true')).toMatchObject({ status: 125, stderr: 'timeout: invalid time interval soon\n' })
    expect(run('5', 'no-such-command')).toMatchObject({ status: 127, stderr: 'timeout: cannot run no-such-command: No such file or directory\n' })
  })
})
