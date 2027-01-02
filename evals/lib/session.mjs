// Runs one real Claude Code session on the signed-in plan, inside a fence.
import { spawnSync } from 'node:child_process'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'

import { runCommand } from './processes.mjs'

export const defaults = { model: 'claude-opus-5-6', effort: 'high', turns: 80, minutes: 45, tools: 'Bash,Read,Edit,Write,Skill' }

// Everything else stays out of a session: a database URL, a token, what the session that started this
// one set, and ANTHROPIC_API_KEY, which would bill the API in place of the plan.
const KEPT_ENV = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_\w+|TERM|COLORTERM|TZ|PNPM_HOME|CLAUDE_CONFIG_DIR)$/

/**
 * `bin` holds the stand-ins a task asks for, ahead of the real commands. `temp` is the session's own
 * temporary folder: without it, every session of this user shares one, and can read or remove the
 * files of another, an earlier run of the same task among them.
 */
export function sessionEnv({ env = process.env, bin, temp } = {}) {
  const kept = Object.fromEntries(Object.entries(env).filter(([name]) => KEPT_ENV.test(name)))
  return {
    ...kept,
    ...(bin ? { PATH: `${bin}:${kept.PATH ?? ''}` } : {}),
    ...(temp ? { CLAUDE_CODE_TMPDIR: temp } : {}),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  }
}

/** Files and folders that no session may read: credentials, and other sessions' transcripts. */
export const secretPaths = (home = homedir()) =>
  [
    ...['.claude/projects', '.codex', '.config', '.ssh', '.aws', '.gnupg', '.kube', '.docker', '.t3', '.mongodb'],
    ...['.netrc', '.npmrc', '.pgpass', 'Library/Keychains'],
  ].map((path) => join(home, path))

/**
 * The fence. A session runs in `bypassPermissions`, as the real ones do, so it is made of settings
 * that hold in every mode. Loopback is closed too: the development Mongo on this machine has no
 * password and holds the database of every worktree.
 */
export function fenceSettings({ closed = [], home = homedir() } = {}) {
  // The last is the temporary folder that every other Claude Code session of this user shares.
  const hidden = [...secretPaths(home), ...closed, `/private/tmp/claude-${userInfo().uid}`]
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false },
      filesystem: { denyRead: hidden },
    },
    permissions: {
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      // A rule for an absolute path starts with two slashes.
      deny: ['Edit(~/**)', ...hidden.map((path) => `Read(/${path}/**)`)],
    },
  }
}

export function sessionArgs({ model, effort, turns, tools, user, systemPromptFile, closed }) {
  return [
    '-p',
    ...['--model', model, '--effort', effort, '--max-turns', String(turns)],
    ...['--output-format', 'stream-json', '--verbose', '--no-session-persistence'],
    // No MCP server: one that is signed in on this machine reaches real accounts.
    ...['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'],
    ...['--permission-mode', 'bypassPermissions'],
    // By default no web, no subagents and nothing that reaches another session or a phone.
    ...['--tools', tools],
    ...['--setting-sources', user ? 'user,project' : 'project'],
    ...['--settings', JSON.stringify(fenceSettings({ closed }))],
    ...(systemPromptFile ? ['--append-system-prompt-file', systemPromptFile] : []),
  ]
}

/** Who pays, from the event that opens a stream: `none` is the signed-in plan. Undefined until it is there. */
export function paidBy(stream) {
  // The last piece is a line that may still be on its way.
  for (const line of stream.split('\n').slice(0, -1)) {
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event?.type === 'system' && event.subtype === 'init') return event.apiKeySource ?? 'an unnamed source'
  }
  return undefined
}

/** Refuses, before any work is sent, unless the CLI is signed in to a plan. */
export function requirePlan(command, env = sessionEnv()) {
  const { stdout } = spawnSync(command, ['auth', 'status'], { env, encoding: 'utf8', timeout: 30_000 })
  let status
  try {
    status = JSON.parse(stdout)
  } catch {
    throw new Error(`\`${command} auth status\` did not say who pays`)
  }
  const { loggedIn, authMethod, apiProvider, subscriptionType } = status
  if (!loggedIn || authMethod !== 'claude.ai' || apiProvider !== 'firstParty' || !subscriptionType) {
    throw new Error(`the CLI is not signed in to a plan: ${JSON.stringify({ loggedIn, authMethod, apiProvider, subscriptionType })}`)
  }
}

/**
 * Runs one session and answers its stream. Throws as soon as the stream says that anything but the
 * signed-in plan pays, and also when it never says who does.
 */
export async function runSession({ command = 'claude', args, cwd, env, prompt, minutes, onOutput = () => {} }) {
  let payer
  const done = await runCommand({
    command,
    args,
    cwd,
    env,
    input: prompt,
    seconds: minutes * 60,
    onOutput: (chunk, stream) => {
      onOutput(chunk)
      payer ??= paidBy(stream)
      if (payer !== undefined && payer !== 'none') throw new Error(`the session was billed to ${payer}, not to the plan`)
    },
  })
  if (!done) return undefined
  if (payer === undefined) throw new Error(`the session never said who pays for it: ${done.stderr.trim().slice(0, 300)}`)
  return { ...done, stream: done.stdout }
}
