#!/usr/bin/env node
// `pnpm dev`, as a lane-aware launcher.
//
// It exists so a lane's dev server sends mail to that lane's Mailpit: it resolves
// this worktree's Mailpit SMTP port and puts it in the child's environment before
// spawning Vite. `scripts/lib/dev-launch.mjs` carries the reasoning and the
// rejected alternative; the short version is that a `process.env` write inside
// `vite.config.ts` does not reach the mailer, and an ancestor process does.
//
// Deliberately thin. Everything decidable lives in the helpers, which are tested;
// this file only spawns and forwards the exit status.
import { devEnv, viteArgs, viteEntry } from './lib/dev-launch.mjs'
import { runFromRepoRoot } from './lib/repo-root.mjs'
import { runChild } from './lib/run-child.mjs'

// Before the spawn, per the repo convention: a child launched from the caller's
// directory resolves every relative path against the wrong checkout, and Vite
// resolves its whole config that way.
const root = runFromRepoRoot()

// A signal has to reach Vite, not just this wrapper, or Ctrl-C leaves a server
// bound to the lane's port and the next start refuses over it. `runChild` passes
// it on, and leaves with Vite's own exit status.
runChild({ command: process.execPath, args: [viteEntry(root), ...viteArgs()], cwd: root, env: devEnv(), name: 'dev' })
