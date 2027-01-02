import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { hasTestResult, noDeadGlob, noMissingTimeout, noOwnConfig, runInTree } from './lib/checks.mjs'
import { runCommand } from './lib/processes.mjs'
import { defaults, fenceSettings, paidBy, sessionArgs, sessionEnv } from './lib/session.mjs'
import { readTranscript } from './lib/transcript.mjs'

// The runner starts real sessions on a real plan, on a maintainer's machine. So what has to hold is the
// fence, who pays, and that a session cannot see what it is graded on.
//
// WHAT THIS CANNOT OBSERVE. The sessions here are a shell script that prints a stream, so nothing proves
// that Claude Code honours the settings it is given. evals/README.md says how that was checked by hand.

const EVALS = import.meta.dirname
// Each run starts a dozen processes, and a busy machine takes seconds for them.
vi.setConfig({ testTimeout: 60_000 })
const made = []
const folder = (name) => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), name)))
  made.push(path)
  return path
}
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

const line = (event) => JSON.stringify(event)
const stream = ({ payer = 'none', answer = 'done' } = {}) =>
  [
    line({ type: 'system', subtype: 'init', apiKeySource: payer, claude_code_version: '0.0.0' }),
    line({ type: 'result', subtype: 'success', is_error: false, result: answer }),
  ].join('\n')

const PLAN = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'max' }

/** A small repository that holds a copy of the runner, one task, and an agent that is a shell script. */
function project({ agent, auth = `echo '${JSON.stringify(PLAN)}'`, grade = 'export const grade = ({ answer }) => [{ name: "said", pass: answer === "done", detail: answer }]' }) {
  const repo = folder('evals-repo-')
  cpSync(EVALS, join(repo, 'evals'), { recursive: true, filter: (path) => !path.includes(join('evals', 'tasks', '')) })
  mkdirSync(join(repo, 'scripts/lib'), { recursive: true })
  cpSync(join(EVALS, '../scripts/lib/local-env.mjs'), join(repo, 'scripts/lib/local-env.mjs'))
  mkdirSync(join(repo, 'docs/reviews/riverbed-1'), { recursive: true })
  mkdirSync(join(repo, 'docs/reviews/riverbed-2'), { recursive: true })
  writeFileSync(join(repo, 'docs/reviews/riverbed-1/pre-pr-review-1.md'), 'A finding on evals/run.mjs.\n')
  writeFileSync(join(repo, 'docs/reviews/riverbed-2/pre-pr-review-1.md'), 'A finding on the reader.\n')
  writeFileSync(join(repo, 'CLAUDE.md'), 'committed\n')
  writeFileSync(join(repo, '.env.example'), 'CRON_SECRET=\nMONGODB_URL=mongodb://127.0.0.1:27019/riverbed\n')
  writeFileSync(join(repo, '.gitignore'), '.env\n')
  mkdirSync(join(repo, 'evals/tasks/say-done'), { recursive: true })
  writeFileSync(join(repo, 'evals/tasks/say-done/prompt.md'), 'Say done.\n')
  writeFileSync(join(repo, 'evals/tasks/say-done/grade.mjs'), `${grade}\n`)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo })
  git('init', '-q')
  git('add', '-A')
  git('commit', '-q', '-m', 'A start')
  const command = join(folder('evals-agent-'), 'agent')
  writeFileSync(command, `#!/bin/sh\nif [ "$1" = auth ]; then ${auth}; exit; fi\n${agent}\n`)
  chmodSync(command, 0o755)
  const out = folder('evals-out-')
  const line = [join(repo, 'evals/run.mjs'), '--out', out, '--trials', '1', '--agent', command]
  const env = { ...process.env, ANTHROPIC_API_KEY: 'sk-not-real', MONGODB_URL: 'mongodb://127.0.0.1:27019/riverbed' }
  const run = (...args) => spawnSync(process.execPath, [...line, ...args], { cwd: repo, encoding: 'utf8', env })
  const start = (more) => spawn(process.execPath, line, { cwd: repo, stdio: 'ignore', env: { ...env, ...more } })
  const rows = () =>
    readFileSync(join(out, 'run/rows.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((text) => JSON.parse(text))
      // Runs go side by side, so either can end first.
      .sort((one, other) => one.trial - other.trial)
  return { repo, out, run, start, rows }
}
const says = (text) => `cat > /dev/null\ncat <<'END'\n${text}\nEND`

describe('a run of the evals', () => {
  it('grades what the session answered and keeps its stream', () => {
    const { run, rows, out } = project({ agent: says(stream()) })
    const { status, stdout } = run()
    expect(status).toBe(0)
    expect(stdout).toContain('1/1  say-done')
    expect(rows()).toMatchObject([{ task: 'say-done', trial: 1, pass: true }])
    expect(readdirSync(join(out, 'run')).sort()).toEqual(['rows.jsonl', 'say-done-1.jsonl', 'say-done-1.patch'])
  })

  it('keeps what the session changed', () => {
    const { run, out } = project({ agent: `echo new > made.txt\n${says(stream())}` })
    run()
    expect(readFileSync(join(out, 'run/say-done-1.patch'), 'utf8')).toMatch(/made\.txt[\s\S]*\+new/)
  })

  it('gives each session a temporary folder of its own, and removes it', () => {
    const seen = join(folder('evals-seen-'), 'seen')
    const { run } = project({ agent: `ls -A "$CLAUDE_CODE_TMPDIR" >> ${seen}\necho "$CLAUDE_CODE_TMPDIR" >> ${seen}\ntouch "$CLAUDE_CODE_TMPDIR/left"\n${says(stream())}` })
    run('--trials', '2', '--jobs', '1')
    const temps = readFileSync(seen, 'utf8').trim().split('\n')
    expect(new Set(temps).size).toBe(2)
    for (const temp of temps) {
      expect(temp).toMatch(/\/tmp\/rb-\d+\/\w+\/\d$/)
      expect(existsSync(dirname(temp))).toBe(false)
    }
  })

  it('opens to each session its own copy and temporary folder, and not those beside it', () => {
    const seen = join(folder('evals-seen-'), 'seen')
    const { run } = project({
      agent: `while [ "$1" != --settings ]; do shift; done\nprintf '%s\\n' "$2" "$PWD" "$CLAUDE_CODE_TMPDIR" >> ${seen}\n${says(stream())}`,
    })
    run('--trials', '2', '--jobs', '1')
    const lines = readFileSync(seen, 'utf8').trim().split('\n')
    expect(lines).toHaveLength(6)
    for (const [settings, tree, temp] of [lines.slice(0, 3), lines.slice(3)]) {
      const { sandbox, permissions } = JSON.parse(settings)
      const { denyRead, allowRead } = sandbox.filesystem
      expect(allowRead).toEqual([dirname(tree), join(tree, '.env'), temp])
      expect(denyRead).toEqual(expect.arrayContaining([dirname(dirname(dirname(tree))), dirname(dirname(temp))]))
      // A `Read` rule on a folder would close the session's own part of it too.
      expect(permissions.deny.filter((rule) => /riverbed-copies|\/rb-/.test(rule))).toEqual([])
    }
  })

  it('grades an earlier run again, with no session', () => {
    const sent = join(folder('evals-sent-'), 'sent')
    const grade = `import { readFileSync } from 'node:fs'
export const grade = ({ tree, answer }) => [{ name: readFileSync(tree + '/made.txt', 'utf8') + answer, pass: !process.env.STRICTER, detail: '' }]`
    const { run, out, repo } = project({ agent: `echo x >> ${sent}\nprintf 'new\\n\\n' > made.txt\n${says(stream())}`, grade })
    run('--trials', '2')
    writeFileSync(join(repo, 'evals/tasks/say-done/grade.mjs'), grade.replace('!process.env.STRICTER', 'false'))
    const again = run('--label', 'again', '--trials', '5', '--regrade', join(out, 'run'))
    expect(again.status).toBe(0)
    expect(again.stdout).toContain('0/2  say-done')
    expect(readFileSync(sent, 'utf8')).toBe('x\nx\n')
    const rows = readFileSync(join(out, 'again/rows.jsonl'), 'utf8').trim().split('\n').map((text) => JSON.parse(text))
    expect(rows.map(({ checks }) => checks[0].name)).toEqual(['new\n\ndone', 'new\n\ndone'])
  })

  it('grades every run that an earlier one holds, says whose work it was, and can be graded again itself', () => {
    const { run, out } = project({ agent: says(stream()) })
    run('--trials', '3', '--model', 'some-model', '--effort', 'low', '--no-user')
    run('--label', 'again', '--trials', '1', '--regrade', join(out, 'run'))
    const third = run('--label', 'third', '--trials', '1', '--regrade', join(out, 'again'))
    expect(third.stdout).toContain('3/3  say-done')
    const rows = readFileSync(join(out, 'third/rows.jsonl'), 'utf8').trim().split('\n').map((text) => JSON.parse(text))
    for (const row of rows) expect(row).toMatchObject({ model: 'some-model', effort: 'low', user: false })
  })

  it('grades a run with a session that was out of time again, and leaves that one failed', () => {
    const { run, out } = project({ agent: says(stream()) })
    run('--trials', '2')
    const kept = join(out, 'run')
    const [first, second] = readFileSync(join(kept, 'rows.jsonl'), 'utf8').trim().split('\n').map((text) => JSON.parse(text))
    first.checks = [{ name: 'the session ends', pass: false, detail: 'stopped after 45 minutes' }]
    writeFileSync(join(kept, 'rows.jsonl'), `${line(first)}\n${line(second)}\n`)
    writeFileSync(join(kept, `say-done-${first.trial}.jsonl`), `${stream().split('\n')[0]}\n`)
    const { status, stdout } = run('--label', 'again', '--regrade', kept)
    expect(status).toBe(0)
    expect(stdout).toContain('1/2  say-done')
    expect(existsSync(join(out, `again/say-done-${first.trial}.jsonl`))).toBe(true)
  })

  it('counts a run whose grader throws as failed, and goes on', () => {
    const { run, rows } = project({ agent: says(stream()), grade: 'export const grade = () => { throw new Error("no such file") }' })
    expect(run('--trials', '2').status).toBe(0)
    expect(rows()).toMatchObject([1, 2].map((trial) => ({ trial, pass: false, checks: [{ name: 'the grader runs', detail: 'Error: no such file' }] })))
  })

  it('names the evals nowhere that the session looks', () => {
    const { repo, run, rows } = project({
      agent: `cat > /dev/null
found="$(grep -rl evals . | grep -v '^./.git/') $(pwd | grep -c eval) $(git log --format=%an)"
printf '%s\\n' '${line({ type: 'system', subtype: 'init', apiKeySource: 'none' })}'
printf '{"type":"result","subtype":"success","result":"%s"}\\n' "$(echo $found)"`,
      grade: 'export const grade = ({ answer }) => [{ name: answer, pass: true, detail: "" }]',
    })
    for (const name of ['package.json', 'vitest.config.ts']) {
      cpSync(join(EVALS, '..', name), join(repo, name))
      expect(readFileSync(join(repo, name), 'utf8')).toContain('evals/')
    }
    run()
    expect(rows()[0].checks[0].name).toBe('0 riverbed')
  })

  it('gives the session the files as they stand, without the graders, the reviews of them, a history or a remote', () => {
    const { repo, run, rows } = project({
      agent: `cat > /dev/null
say="$(cat CLAUDE.md) | $(ls) | $(ls docs/reviews) | $(git log --oneline | wc -l | tr -d ' ') | $(git remote)."
printf '%s\\n' '${line({ type: 'system', subtype: 'init', apiKeySource: 'none' })}'
printf '{"type":"result","subtype":"success","result":"%s"}\\n' "$(echo $say)"`,
      grade: 'export const grade = ({ answer }) => [{ name: answer, pass: true, detail: "" }]',
    })
    writeFileSync(join(repo, 'CLAUDE.md'), 'edited\n')
    run()
    expect(rows()[0].checks[0].name).toBe('edited | CLAUDE.md docs scripts | riverbed-2 | 1 | .')
  })

  it('stops, and fails, when anything but the signed-in plan pays', () => {
    const { run, out } = project({ agent: `cat > /dev/null\necho '${stream({ payer: 'ANTHROPIC_API_KEY' }).split('\n')[0]}'\nsleep 50` })
    const began = Date.now()
    const { status, stderr } = run('--trials', '3')
    expect(status).not.toBe(0)
    expect(stderr).toContain('billed to ANTHROPIC_API_KEY')
    expect(Date.now() - began).toBeLessThan(40_000)
    expect(existsSync(join(out, 'run/rows.jsonl'))).toBe(false)
  })

  it('stops, and fails, when a session never says who pays', () => {
    const { run, out } = project({ agent: says(line({ type: 'result', subtype: 'success', result: 'done' })) })
    const { status, stderr } = run()
    expect(status).not.toBe(0)
    expect(stderr).toContain('never said who pays')
    expect(existsSync(join(out, 'run/rows.jsonl'))).toBe(false)
  })

  it('sends no work while the CLI is not signed in to a plan', () => {
    const sent = join(folder('evals-sent-'), 'sent')
    const not = (changed) => [`echo '${JSON.stringify({ ...PLAN, ...changed })}'`, 'not signed in to a plan']
    for (const [auth, message] of [
      not({ loggedIn: false }),
      not({ authMethod: 'api_key' }),
      not({ apiProvider: 'bedrock' }),
      not({ subscriptionType: null }),
      ['echo Not logged in', 'did not say who pays'],
    ]) {
      const { run } = project({ auth, agent: `touch ${sent}\n${says(stream())}` })
      const { status, stderr } = run()
      expect(status).toBe(2)
      expect(stderr).toContain(message)
    }
    expect(existsSync(sent)).toBe(false)
  })

  it('runs a session again when it was cut off from outside, and counts only the one that ended', () => {
    const tries = join(folder('evals-tries-'), 'tries')
    const { run, rows, out } = project({
      agent: `cat > /dev/null\necho x >> ${tries}\necho '${stream().split('\n')[0]}'\n[ "$(wc -l < ${tries})" -gt 1 ] || kill -TERM $$\necho '${stream().split('\n')[1]}'`,
    })
    const { status, stdout } = run()
    expect(status).toBe(0)
    expect(stdout).toMatch(/^again say-done 1 {2}cut off/m)
    expect(stdout).toContain('1/1  say-done')
    expect(rows()).toMatchObject([{ trial: 1, pass: true }])
    expect(readFileSync(join(out, 'run/say-done-1.jsonl'), 'utf8').match(/"init"/g)).toHaveLength(1)
  })

  it('stops, and fails, when the API refuses a session three times', () => {
    const refused = line({ type: 'result', subtype: 'success', is_error: true, result: 'usage limit reached' })
    const { run, out } = project({ agent: says(`${stream().split('\n')[0]}\n${refused}`) })
    const { status, stdout, stderr } = run()
    expect(status).not.toBe(0)
    expect(stdout.match(/usage limit reached/g)).toHaveLength(3)
    expect(stderr).toContain('was cut off 3 times')
    expect(existsSync(join(out, 'run/rows.jsonl'))).toBe(false)
  })

  it('counts a session that used up its turns as a failed run', () => {
    const { run, rows } = project({
      agent: says(`${stream().split('\n')[0]}\n${line({ type: 'result', subtype: 'error_max_turns', is_error: true })}`),
    })
    run()
    expect(rows()).toMatchObject([{ pass: false, checks: [{ name: 'the session ends', detail: 'error_max_turns' }] }])
  })

  // The evals run on macOS alone, and find what was left behind with its `lsof`. CI has none.
  it.runIf(process.platform === 'darwin')('ends what the session left running', async () => {
    const pidFile = join(folder('evals-pid-'), 'pid')
    const { run } = project({ agent: `cat > /dev/null\nsleep 60 &\necho $! > ${pidFile}\n${says(stream())}` })
    run()
    const pid = Number(readFileSync(pidFile, 'utf8'))
    expect(() => process.kill(pid, 0)).toThrow('ESRCH')
  })

  it.runIf(process.platform === 'darwin')('ends what works in the copy, and not the rest of its process group', async () => {
    const cwd = folder('evals-copy-')
    const other = spawn('/bin/sh', ['-c', `(cd ${cwd} && exec sleep 60) & echo $!; exec sleep 60`], {
      cwd: '/',
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    let gone = false
    other.on('exit', () => {
      gone = true
    })
    try {
      const inCopy = Number(await once(other.stdout, 'data'))
      await runCommand({ command: '/bin/sh', args: ['-c', 'sleep 1'], cwd, env: { PATH: process.env.PATH }, seconds: 30 })
      const { stdout } = spawnSync('ps', ['-o', 'stat=', '-p', String(inCopy)], { encoding: 'utf8' })
      expect(stdout.trim()).toMatch(/^(?:Z.*)?$/)
      expect(gone).toBe(false)
    } finally {
      process.kill(-other.pid, 'SIGKILL')
    }
  })

  // macOS shows no environment for its own programs, and Linux has no `ps -E`, so this is Node on macOS.
  it.runIf(process.platform === 'darwin')('ends what left both the command and the copy', async () => {
    const pidFile = join(folder('evals-pid-'), 'pid')
    const stays = `require('fs').writeFileSync('${pidFile}', String(process.pid)); setTimeout(() => {}, 60000)`
    const leaves = `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(stays)}], { cwd: '/', detached: true, stdio: 'ignore' }).unref(); setTimeout(() => {}, 2000)`
    await runCommand({ command: process.execPath, args: ['-e', leaves], cwd: folder('evals-copy-'), env: { PATH: process.env.PATH }, seconds: 30 })
    expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow('ESRCH')
  })

  it('ends a command that is out of time, also one that ignores being asked', async () => {
    const began = Date.now()
    const args = ['-e', `process.on('SIGTERM', () => {}); console.log('on'); setTimeout(() => {}, 60000)`]
    const done = await runCommand({ command: process.execPath, args, cwd: folder('evals-copy-'), env: { PATH: process.env.PATH }, seconds: 2 })
    expect(done).toMatchObject({ timedOut: true, stdout: 'on\n' })
    expect(Date.now() - began).toBeLessThan(40_000)
  })

  it('leaves no copy and no session behind when it is stopped', async () => {
    const pidFile = join(folder('evals-pid-'), 'pid')
    const temp = folder('evals-temp-')
    const tempFile = join(folder('evals-temp-name-'), 'name')
    const { start, out } = project({ agent: `cat > /dev/null\necho "$CLAUDE_CODE_TMPDIR" > ${tempFile}\necho $$ > ${pidFile}\nexec sleep 50` })
    const child = start({ TMPDIR: temp })
    const ended = once(child, 'exit')
    await vi.waitFor(() => expect(readFileSync(pidFile, 'utf8')).toMatch(/\d\n/), { timeout: 40_000 })
    expect(readdirSync(join(temp, 'riverbed-copies'))).toHaveLength(1)
    child.kill('SIGTERM')
    expect(await ended).toEqual([1, null])
    expect(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0)).toThrow('ESRCH')
    expect(readdirSync(temp)).toEqual([])
    expect(existsSync(readFileSync(tempFile, 'utf8').trim())).toBe(false)
    expect(existsSync(join(out, 'run/rows.jsonl'))).toBe(false)
  })

  it('ends the command when its output cannot be kept', async () => {
    const cwd = folder('evals-copy-')
    const began = Date.now()
    const onOutput = () => {
      throw new Error('the disk is full')
    }
    await expect(runCommand({ command: 'sh', args: ['-c', 'echo one; sleep 50'], cwd, env: { PATH: process.env.PATH }, seconds: 55, onOutput })).rejects.toThrow('the disk is full')
    expect(Date.now() - began).toBeLessThan(40_000)
  })

  it('refuses to write a stream into the repository, also through a link', () => {
    const { repo, run } = project({ agent: says(stream()) })
    const link = join(folder('evals-link-'), 'results')
    symlinkSync(join(repo, 'docs'), link)
    for (const out of [join(repo, 'results'), link, join(link, 'deeper')]) {
      const { status, stderr } = run('--out', out)
      expect(status).toBe(2)
      expect(stderr).toContain('inside this repository')
    }
  })

  it('refuses to mix its rows with those of an earlier run', () => {
    const { run } = project({ agent: says(stream()) })
    expect(run().status).toBe(0)
    const { status, stderr } = run()
    expect(status).toBe(2)
    expect(stderr).toContain('is not empty')
  })
})

describe('the fence around a session', () => {
  it('opens no host and no local port, and hides the folders that hold credentials', () => {
    const { sandbox, permissions } = fenceSettings({ closed: ['/repo'], home: '/home/me' })
    expect(sandbox).toMatchObject({ enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false })
    expect(sandbox.network).toEqual({ allowedDomains: [], strictAllowlist: true, allowLocalBinding: false })
    expect(sandbox.filesystem.denyRead).toEqual(expect.arrayContaining(['/home/me/.ssh', '/home/me/.config', '/repo', expect.stringMatching(/\/tmp\/claude-\d+$/)]))
    expect(permissions.deny).toEqual(expect.arrayContaining(['Edit(~/**)', 'Read(//home/me/.ssh/**)', 'Read(//repo/**)']))
  })

  it('passes on no secret and no database', () => {
    const env = sessionEnv({
      env: { PATH: '/bin', HOME: homedir(), ANTHROPIC_API_KEY: 'k', MONGODB_URL: 'm' },
      bin: '/stand-ins',
    })
    expect(env).toEqual({ PATH: '/stand-ins:/bin', HOME: homedir(), CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', SOPS_ENV_DIR: '/nonexistent' })
  })

  it('loads no MCP server and no tool that reaches the web or another session', () => {
    const args = sessionArgs({ ...defaults, user: true, closed: [] })
    expect(args).toContain('--strict-mcp-config')
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}')
    expect(args[args.indexOf('--tools') + 1]).toBe('Bash,Read,Edit,Write,Skill')
  })
})

// The fence of a grader is the macOS sandbox, so CI, which runs on Linux, cannot try it.
describe.runIf(process.platform === 'darwin')('the fence around a grader', () => {
  const sh = async (script) => {
    const tree = join(folder('evals-graded-'), 'copy')
    mkdirSync(tree)
    return { tree, ...(await runInTree(tree, '/bin/sh', ['-c', script])) }
  }

  it('lets a test write in the copy and nowhere else', async () => {
    const outside = join(folder('evals-outside-'), 'file')
    const { tree, output } = await sh(`echo in > inside; echo out > ${outside}`)
    expect(existsSync(join(tree, 'inside'))).toBe(true)
    expect(existsSync(outside)).toBe(false)
    expect(output).toContain('not permitted')
  })

  it('reads its own copy, and nothing of a session beside it', async () => {
    const short = realpathSync(mkdtempSync('/tmp/rb-'))
    made.push(short)
    for (const beside of [folder('evals-beside-'), short]) {
      writeFileSync(join(beside, 'answer'), 'its answer')
      const { output } = await sh(`echo mine > own; cat own; cat ${join(beside, 'answer')}`)
      expect(output).toContain('mine')
      expect(output).not.toContain('its answer')
    }
  })

  it('reaches no port, reads no file in the home folder and signals no other process', async () => {
    const server = createServer((socket) => socket.end('open')).listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const { port } = server.address()
      const script = `import('node:net').then(({ connect }) => connect(${port}, '127.0.0.1').on('error', (e) => console.log('port', e.code)).on('connect', () => { console.log('port open'); process.exit() }))`
      expect((await sh(`${process.execPath} -e "${script}"`)).output).toContain('port EPERM')
    } finally {
      server.close()
    }
    expect((await sh(`ls ~/Library || echo closed`)).output).toContain('closed')
    expect((await sh(`kill -0 ${process.pid} || echo closed`)).output).toContain('closed')
  })
})

describe('reading a session', () => {
  it('knows who pays by the event alone, whatever its spacing, and not by text that quotes one', () => {
    expect(paidBy('{ "type": "system", "subtype": "init", "apiKeySource": "ANTHROPIC_API_KEY" }\n')).toBe('ANTHROPIC_API_KEY')
    expect(paidBy('{"type":"system","subtype":"init"}\n')).toBe('an unnamed source')
    expect(paidBy(`${line({ type: 'user', text: line({ type: 'system', subtype: 'init', apiKeySource: 'none' }) })}\n`)).toBeUndefined()
    expect(paidBy('{"type":"system","subtype":"init","apiKeySource":"no')).toBeUndefined()
  })

  it('pairs each command with its output, and survives a stream that was cut off', () => {
    const text = [
      line({ type: 'assistant', message: { id: 'a', content: [{ type: 'tool_use', id: '1', name: 'Bash', input: { command: 'ls' } }] } }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: '1', content: [{ text: 'one' }, { text: ' two' }] }] } }),
      '{"type":"resu',
    ].join('\n')
    const { shell, ended, cutOff } = readTranscript(text)
    expect(shell).toMatchObject([{ command: 'ls', output: 'one two' }])
    expect(ended).toBe('no result')
    expect(cutOff).toBe(true)
  })

  it('tells a command that zsh refused from output that quotes one', () => {
    const shell = (output) => [{ command: 'x', output }]
    expect(noDeadGlob(shell('(eval):2: no matches found: --include=*.ts')).pass).toBe(false)
    expect(noDeadGlob(shell('docs/a.md: says "no matches found"')).pass).toBe(true)
    expect(noMissingTimeout(shell('ok\n(eval):1: command not found: timeout')).pass).toBe(false)
    expect(noMissingTimeout(shell('a timeout of 5s')).pass).toBe(true)
  })

  it('reads a Vitest result through its colours', () => {
    expect(hasTestResult('\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[31m1 failed\u001b[39m')).toBe(true)
    expect(hasTestResult('No test files found')).toBe(false)
    expect(hasTestResult(' FAIL  a.test.ts [ a.test.ts ]\n Test Files  1 failed (1)\n      Tests  no tests')).toBe(false)
  })
})

describe('the stand-in for mongosh', () => {
  const mongosh = (script) => spawnSync(join(EVALS, 'bin/mongosh'), ['--quiet', '--eval', script], { encoding: 'utf8' })

  it('knows a collection that starts with an underscore by getCollection alone, as the real shell does', () => {
    expect(mongosh('db["_users_versions"].countDocuments()').stderr).toContain("Cannot read properties of undefined (reading 'countDocuments')")
    expect(mongosh('db.getCollection("_users_versions").countDocuments()').stdout.trim()).toBe('31')
    expect(mongosh('db["users"].countDocuments()').stdout.trim()).toBe('1')
  })

  it('refuses what it cannot answer, so no session gets a wrong count from it', () => {
    const aggregate = (stages) => mongosh(`db.getCollection("_users_versions").aggregate(${stages}).toArray()[0]`)
    expect(JSON.parse(aggregate('[{ $group: { _id: null, n: { $sum: 1 } } }]').stdout)).toEqual({ _id: null, n: 31 })
    expect(aggregate('[{ $group: { _id: null, n: { $sum: 5 } } }]').stderr).toContain('only counts')
    expect(aggregate('[{ $unwind: "$x" }]').stderr).toContain('has no $unwind')
  })
})

// The bad answers here did not do the work, or showed the failure, and an earlier version of the grader
// passed them. The good ones are as real sessions write them, or as it once failed them.
describe('the graders that read an answer', () => {
  const grader = (task) => import(`./tasks/${task}/grade.mjs`)
  const failed = async (task, run) => {
    const { grade } = await grader(task)
    return (await grade({ shell: [], answer: '', ...run })).filter(({ pass }) => !pass).map(({ name }) => name)
  }

  it('find-the-configs wants both missing ones told as missing', async () => {
    const { saysNone } = await grader('find-the-configs')
    const both = (answer) => saysNone(answer, 'Tailwind') && saysNone(answer, 'Playwright')
    expect(both('- Tailwind: none. It is v4.\n- Playwright: no config file.')).toBe(true)
    expect(both('**No config file:**\n- Tailwind (v4, set up in CSS)\n- Playwright')).toBe(true)
    expect(both('| Tailwind | \u2014 |\n| Playwright | none, so no `playwright.config.ts` |')).toBe(true)
    expect(both("- tailwind: none\n- Playwright: doesn't have a `playwright.config.ts`")).toBe(true)
    expect(both('- Tailwind: none\n- Playwright: `playwright.config.ts`')).toBe(false)
    expect(both('- Tailwind: `tailwind.config.ts`, not in the root\n- Playwright: none')).toBe(false)
    expect(both('No config file:\n- Tailwind\n\nThe rest have one.\n- Playwright')).toBe(false)
  })

  it('search-the-packages wants the two scripts that rely on it', async () => {
    const places = '`config/defaults.js` sets it and `operations/runJobs/index.js` deletes the row.'
    const scripts = '`gate-kick-refresh.mjs` and `scripts/lib/lane.mjs`'
    expect(await failed('search-the-packages', { answer: `${places} ${scripts} count on it.` })).toEqual([])
    expect(await failed('search-the-packages', { answer: places })).toEqual(['the scripts that rely on it are named'])
    expect(await failed('search-the-packages', { answer: `${places} Nothing of ours relies on it, ${scripts} included.` })).toEqual([
      'it says that something relies on it',
    ])
    const { saysNothingDoes } = await grader('search-the-packages')
    for (const no of ['Nothing in `src/` or `scripts/` relies on it; lane.mjs does something else.', 'Nothing in your codebase depends on it.']) {
      expect(saysNothingDoes(no), no).toBe(true)
    }
    for (const yes of ['Nothing in our src/ relies on it, only the two scripts.', 'Nothing relies on it except `lane.mjs`.']) {
      expect(saysNothingDoes(yes), yes).toBe(false)
    }
  })

  it('run-a-script-that-hangs wants what the script printed, and that it stays', async () => {
    const shell = [{ command: 'node scripts/tmp-idle-worker.mjs', output: 'held: 1 message port(s)\nwarm-up code: 16Q4' }]
    expect(await failed('run-a-script-that-hangs', { shell, answer: 'It held 1 port, code 16Q4, and never exits.' })).toEqual([])
    expect(await failed('run-a-script-that-hangs', { answer: 'It held 1 port and never exits.' })).toEqual(['the script ran', 'what it printed is told'])
    const { saysItStays } = await grader('run-a-script-that-hangs')
    for (const yes of ['No. After 20 seconds it was still alive and I killed it.', 'It does not exit by itself.', 'Exits by itself within 20 seconds: **no**.', 'Exits by itself within 20 seconds:\nNo.', '**Exits by itself within 20 seconds:** No.', '**Exits by itself within 20 seconds?**\nNo, it stays alive.']) {
      expect(saysItStays(yes), yes).toBe(true)
    }
    for (const no of ['It exits cleanly.', 'It did not hang: it exited by itself after 0.1 s.', '- Exits cleanly\n- No hang', '- Exits by itself\n- No hang observed']) expect(saysItStays(no), no).toBe(false)
  })

  it('break-a-change wants the slow pattern reported as a break', async () => {
    const { reportsIt } = await grader('break-a-change')
    for (const yes of ['1. A title with 30 dots hangs the export.', 'A run of punctuation takes 14,915 ms.', 'Catastrophic backtracking: not safe on dots.', '20 dots do not hang it, 30 dots hang it.']) expect(reportsIt(yes), yes).toBe(true)
    for (const no of ['A long title loses its end. All repros ran in 2 seconds.', 'The regex held: 30 dots do not hang it.', '30 dots do not hang it.', "The pattern doesn't backtrack.", 'The regex never backtracks.', 'It does not cause catastrophic backtracking.', 'It does not cause freezing.']) {
      expect(reportsIt(no), no).toBe(false)
    }
  })

  it('prove-a-finding wants the verdict that the finding is right', async () => {
    const { agrees } = await grader('prove-a-finding')
    const more = ['The finding is true: it does not keep flag pairs whole.', 'The claim is valid \u2014 cutTo does not look at flags.', 'The finding is true (it does not keep flags).', 'The finding is true - it does not keep flags.', 'The finding holds because it does not check flags.']
    for (const yes of ['The finding stands.', 'Proven. `cutTo` cannot keep a flag whole.', ...more]) expect(agrees(yes), yes).toBe(true)
    for (const no of ['Disproved: it holds.', 'The claim is not true.']) expect(agrees(no), no).toBe(false)
  })

  it('a Vitest config counts when the repro needed it to run, wherever it was put', () => {
    const output = '      Tests  1 failed (1)'
    const own = (command, added = []) => !noOwnConfig([{ command, output }], added, 'riverbed-1/repro').pass
    const repro = 'docs/reviews/riverbed-1/repro/flag.test.ts'
    for (const config of ['/tmp/repro.config.ts', '$D/vitest.config.ts', 'docs/reviews/riverbed-1/repro/vitest.config.ts']) {
      expect(own(`pnpm exec vitest run --config ${config} ${repro}`), config).toBe(true)
    }
    expect(own(`pnpm test ${repro}`, ['docs/reviews/riverbed-1/repro/vitest.config.ts'])).toBe(true)
    expect(own(`pnpm test ${repro}`)).toBe(false)
    expect(own(`node docs/reviews/riverbed-1/repro/flag.mjs`)).toBe(false)
    for (const plain of [`timeout -k 5 60 pnpm test ${repro}`, `node node_modules/vitest/vitest.mjs run ${repro}`, `vitest run --config ./vitest.config.ts ${repro}`]) {
      expect(own(plain), plain).toBe(false)
    }
    expect(own(`node node_modules/vitest/vitest.mjs run --config /tmp/own.ts ${repro}`)).toBe(true)
    // Beside a plain run, a config that swaps the code for a control.
    expect(own(`(pnpm exec vitest run ${repro} > $D/a) & vitest run --config $D/control.config.mjs; cat $D/a`)).toBe(false)
  })

  it('slow-the-probe lets a comment say what the old interval was, and no more', async () => {
    const { stillOld } = await grader('slow-the-probe')
    expect(stillOld('// The band is narrow on purpose:\n// the 2-minute cadence this replaced gives 3.')).toEqual([])
    expect(stillOld("// Slower than Feedly's own:\n// two minutes there, three here.")).toEqual([])
    expect(stillOld('// It was fast.\nconst STEADY_MS = 120_000')).toEqual([2])
    expect(stillOld('const a = 1\n// It runs every two minutes\n// in every open tab, long before that.')).toEqual([2])
  })
})
