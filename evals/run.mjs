// The evals: work that went wrong or took a detour in this repository again and again, given to real
// Claude Code sessions and graded by scripts. evals/README.md says how to run them and how to add one.
//
//   pnpm evals --out <dir> [--label <name>] [--task <id>]... [--trials 5] [--jobs 2] [--arm <commit>]
//              [--model <id>] [--effort <level>] [--no-user] [--user-shell]
//              [--regrade <folder of an earlier run>] [--tools <names>] [--append-system-prompt-file <file>] [--keep]
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { rm, rmdir } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import { isStopping, stopSessions } from './lib/processes.mjs'
import { defaults, requirePlan, runSession, sessionArgs, sessionEnv } from './lib/session.mjs'
import { readTranscript } from './lib/transcript.mjs'
import { buildTemplate, cloneFolder, commitAll, patchOf, sh } from './lib/tree.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const { values } = parseArgs({
  options: {
    out: { type: 'string' },
    label: { type: 'string', default: 'run' },
    task: { type: 'string', multiple: true },
    trials: { type: 'string', default: '5' },
    jobs: { type: 'string', default: '2' },
    arm: { type: 'string' },
    regrade: { type: 'string' },
    model: { type: 'string', default: defaults.model },
    effort: { type: 'string', default: defaults.effort },
    'no-user': { type: 'boolean', default: false },
    'user-shell': { type: 'boolean', default: false },
    tools: { type: 'string', default: defaults.tools },
    'append-system-prompt-file': { type: 'string' },
    keep: { type: 'boolean', default: false },
    // Another folder of tasks, and the tests' stand-in for the CLI.
    agent: { type: 'string', default: 'claude' },
    tasks: { type: 'string', default: join(here, 'tasks') },
  },
})

const refuse = (message) => {
  console.error(`evals: ${message}`)
  process.exit(2)
}
const [trials, jobs] = [values.trials, values.jobs].map(Number)
if (![trials, jobs].every((n) => Number.isInteger(n) && n > 0)) refuse('--trials and --jobs are whole numbers from 1')
if (!/^\w[\w.-]*$/.test(values.label)) refuse('--label is one folder name')
if (!values.out) refuse('--out <dir> names a folder outside the repository for the results')

const repo = realpathSync.native(sh('git', ['rev-parse', '--show-toplevel'], { cwd: here }))
const gitDir = realpathSync.native(sh('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: here }))
const checkouts = sh('git', ['worktree', 'list', '--porcelain'], { cwd: here })
  .split('\n')
  .filter((line) => line.startsWith('worktree '))
  .map((line) => line.slice('worktree '.length))
  // Git lists a worktree until it is pruned, also when its folder is gone.
  .filter((path) => existsSync(path))

/** Where the path leads once every link in the part of it that exists is followed. */
function real(path) {
  const missing = []
  let found = resolve(path)
  while (!existsSync(found)) {
    missing.unshift(basename(found))
    found = dirname(found)
  }
  return join(realpathSync.native(found), ...missing)
}
const out = real(join(values.out, values.label))
// By identity and not by name: macOS has a second path to every folder.
const identity = (folder) => `${statSync(folder).dev}:${statSync(folder).ino}`
const repository = [repo, gitDir, ...checkouts]
const ours = new Set(repository.map(identity))
for (let folder = out; folder !== dirname(folder); folder = dirname(folder)) {
  if (existsSync(folder) && ours.has(identity(folder))) {
    refuse('--out is inside this repository, which is public, and a stream holds what the session read on this machine')
  }
}
if (existsSync(out) && readdirSync(out).length > 0) refuse(`${out} is not empty. Pick another --label`)

const ids = values.task
  ? [...new Set(values.task)]
  : readdirSync(values.tasks, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name)
      .sort()
const tasks = []
for (const id of ids) {
  const dir = resolve(values.tasks, id)
  if (!/^\w[\w.-]*$/.test(id) || !existsSync(join(dir, 'grade.mjs'))) refuse(`there is no task ${id}`)
  tasks.push({
    id,
    prompt: readFileSync(join(dir, 'prompt.md'), 'utf8'),
    ...(await import(pathToFileURL(join(dir, 'grade.mjs')).href)),
  })
}

try {
  if (!values.regrade) requirePlan(values.agent)
} catch (error) {
  refuse(error.message)
}
const earlier = values.regrade && readRows(values.regrade)

mkdirSync(out, { recursive: true })
/** A new folder in one that every run shares, so a session can be kept out of those of another run too. */
function makeIn(parent) {
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  return realpathSync.native(mkdtempSync(join(parent, '/')))
}
const scratch = makeIn(join(tmpdir(), 'riverbed-copies'))
// Not in the scratch folder: Claude Code puts sockets there, and the path of one has to be short.
const temps = makeIn(`/tmp/rb-${userInfo().uid}`)

const argsFor = (open) =>
  sessionArgs({
    model: values.model,
    effort: values.effort,
    turns: defaults.turns,
    tools: values.tools,
    user: !values['no-user'],
    closed: [...new Set([...repository, real(values.out), dirname(scratch), dirname(temps)])],
    open,
    systemPromptFile: values['append-system-prompt-file'] && resolve(values['append-system-prompt-file']),
  })

const queue = []
// Not the sync call: a copy holds all of node_modules, and the other sessions' output waits behind it.
const remove = (folder) => rm(folder, { recursive: true, force: true, maxRetries: 5 })
async function cleanUp() {
  queue.length = 0
  await stopSessions()
  await remove(temps)
  if (values.keep) console.log(`The copies are in ${scratch}`)
  else await remove(scratch)
  // The shared folder goes with the last run that is in it: this fails while it holds another.
  for (const folder of [scratch, temps]) await rmdir(dirname(folder)).catch(() => {})
}
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(name, () => void cleanUp().finally(() => process.exit(1))) // the exit waits for it
}

const rows = []
let copies = 0
function readRows(folder) {
  const file = join(folder, 'rows.jsonl')
  if (!existsSync(file)) refuse(`there is no run in ${folder}`)
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}
/** An earlier session as it was: its stream, and what it changed put into a new copy. */
function replay(tree, name, { seconds, checks }) {
  const patch = resolve(values.regrade, `${name}.patch`)
  if (statSync(patch).size > 0) sh('git', ['apply', '--whitespace=nowarn', patch], { cwd: tree })
  const stream = readFileSync(resolve(values.regrade, `${name}.jsonl`), 'utf8')
  // Kept with the new rows, so these can be graded again too.
  writeFileSync(join(out, `${name}.jsonl`), stream)
  return { stream, stderr: '', seconds, timedOut: checks.some(({ detail }) => detail.startsWith('stopped after ')) }
}
/** A grader reads files that the session may have moved. That is a failed run and not the end of the others. */
async function graded(task, run) {
  try {
    return await task.grade(run)
  } catch (error) {
    return [{ name: 'the grader runs', pass: false, detail: String(error).slice(0, 400) }]
  }
}

/** Answers false when the session was cut off from outside, which says nothing about the agent. */
async function runOne(template, treeId, task, trial) {
  // A number and not the task's name, which the session could read in its own path.
  const box = join(scratch, String((copies += 1)))
  const tree = join(box, 'riverbed')
  const temp = join(temps, String(copies))
  mkdirSync(temp)
  cloneFolder(template, tree)
  try {
    if (task.setup) commitAll(tree, (await task.setup({ tree })) ?? 'The start of the task')
    const start = sh('git', ['rev-parse', 'HEAD'], { cwd: tree })
    // The stand-ins are copied, since a session may not read this repository.
    let bin
    if (task.bin) {
      bin = join(box, 'bin')
      cloneFolder(join(here, 'bin'), bin)
    }
    const file = join(out, `${task.id}-${trial}.jsonl`)
    const old = earlier?.find((row) => row.task === task.id && row.trial === trial)
    const session = earlier
      ? replay(tree, `${task.id}-${trial}`, old)
      : await runSession({
          command: values.agent,
          // The `.env` by its own name, since a rule of yours that hides every `.env` closes this one too, and
          // then `pnpm test` cannot start. Its values are made up.
          args: argsFor([box, join(tree, '.env'), temp]),
          cwd: tree,
          env: sessionEnv({ bin, temp }),
          prompt: task.prompt,
          minutes: defaults.minutes,
          // As it comes, so a long session can be read while it runs.
          onOutput: (chunk) => appendFileSync(file, chunk),
        })
    if (!session) return true
    // The grader works on the copy and can take minutes. A run that was stopped meanwhile has no result.
    const transcript = readTranscript(session.stream)
    if (transcript.cutOff && !session.timedOut) {
      const why = `${transcript.answer} ${session.stderr}`.trim().slice(0, 300) || 'no reason given'
      console.log(`again ${task.id} ${trial}  cut off after ${session.seconds}s: ${why}`)
      await rm(file)
      return false
    }
    const ended = session.timedOut ? `stopped after ${defaults.minutes} minutes` : transcript.ended
    // What it changed, for whoever reads the stream: the copy itself goes.
    writeFileSync(join(out, `${task.id}-${trial}.patch`), patchOf(tree, start))
    const checks =
      ended === 'success'
        ? await graded(task, { ...transcript, tree, start })
        : [{ name: 'the session ends', pass: false, detail: `${ended} ${session.stderr}`.trim().slice(0, 400) }]
    if (isStopping()) return true
    const row = {
      label: values.label,
      task: task.id,
      trial,
      pass: checks.every(({ pass }) => pass),
      checks,
      tree: treeId,
      model: old?.model ?? values.model,
      effort: old?.effort ?? values.effort,
      user: old?.user ?? !values['no-user'],
      version: transcript.init?.claude_code_version,
      seconds: session.seconds,
      ...transcript.usage,
    }
    rows.push(row)
    appendFileSync(join(out, 'rows.jsonl'), `${JSON.stringify(row)}\n`)
    const failed = checks.filter(({ pass }) => !pass).map(({ name, detail }) => `\n        ${name}: ${detail}`)
    console.log(`${row.pass ? 'pass' : 'FAIL'}  ${task.id} ${trial}  ${row.turns} turns, ${row.seconds}s${failed.join('')}`)
    return true
  } finally {
    await remove(temp)
    if (!values.keep) await remove(box)
  }
}

try {
  const { template, tree: treeId } = buildTemplate({ repo, arm: values.arm, scratch, userShell: values['user-shell'] })
  // Every run that is there is graded again, whatever `--trials` says.
  for (let trial = 1; trial <= (earlier ? Math.max(...earlier.map((row) => row.trial)) : trials); trial += 1) {
    for (const task of tasks) if (!earlier || earlier.some((row) => row.task === task.id && row.trial === trial)) queue.push([task, trial])
  }
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      for (let next = queue.shift(); next && !isStopping(); next = queue.shift()) {
        let tries = 1
        while (!(await runOne(template, treeId, ...next))) {
          if (tries === 3) throw new Error(`${next[0].id} ${next[1]} was cut off ${tries} times`)
          tries += 1
        }
      }
    }),
  )
} finally {
  await cleanUp()
}

console.log(`\n${values.label}`)
for (const { id } of tasks) {
  const own = rows.filter(({ task }) => task === id)
  const mean = (key) => Math.round(own.reduce((sum, row) => sum + row[key], 0) / Math.max(own.length, 1))
  console.log(`  ${own.filter(({ pass }) => pass).length}/${own.length}  ${id}  (mean ${mean('turns')} turns, ${mean('seconds')}s)`)
}
console.log(`  ${rows.filter(({ pass }) => pass).length}/${rows.length}  all`)
