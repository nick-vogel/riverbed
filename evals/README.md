# Evals

Work that went wrong or took a detour in this repository again and again, given to real Claude Code sessions and graded by scripts. They measure what an agent works with here: `CLAUDE.md`, `.claude/`, the `package.json` scripts, the test setup and `scripts/`.

The tasks come from 448 Claude Code transcripts of this repository, from 2026-11-18 to 2027-01-01, and from the 67 branches that had a record under `docs/reviews/` on 2027-01-01. Each `grade.mjs` opens with the failure it stands for and how often it happened.

## Run them

```bash
pnpm evals --out ~/riverbed-evals --label before
```

- Each session is `claude -p` on the plan you are signed in to. The run refuses to start without one, and stops when a session does not say that the plan pays for it.
- It needs macOS: a grader runs tests that a session wrote, and its fence is `sandbox-exec`.
- It runs the files as they stand, uncommitted edits included. So edit `CLAUDE.md`, a rule or a script, run it again with `--label after`, and compare the two.
- `--task <id>` picks tasks (repeat it for more), `--trials` sets the runs of each (5) and `--jobs` how many sessions run at once (2). `--arm <commit>` runs the files of a commit in place of yours.
- `--regrade <folder of an earlier run>` grades all its kept sessions again and starts none, so a better grader costs no usage. Give it the same `--arm`; `--trials`, `--model` and `--effort` do nothing here.
- `--append-system-prompt-file <file>` adds to the system prompt, `--tools` sets the tools, and `--model` and `--effort` change who does the work.
- To try a skill or a rule of your own `~/.claude`, put it in this repository's `.claude/` or `CLAUDE.md` for the run. Your real sessions then stay as they are.
- `<out>/<label>/rows.jsonl` gets one row for each run, `<task>-<trial>.jsonl` the session's stream, as it comes, and `<task>-<trial>.patch` what it changed. A stream quotes what the session read on your machine, and this repository is public, so `--out` has to be outside it.

A session that was ended from outside, or that the API refused, says nothing about the agent. The runner says `again` and starts it over. After three times in a row it stops the whole run.

Five runs of a task are a direction, not a rate: 3/5 and 5/5 can come from the same agent.

## What a session gets

It works in a throwaway copy, with the packages installed and a `.env` of made-up values. The copy has no history, no remote, no `evals/`, no line that names it, and no review record that speaks of it.

Your own `~/.claude` loads too (settings, instructions, hooks, skills), because real sessions have it, so compare runs from one machine only. `--no-user` leaves it out. One thing of yours is undone: a zsh option set in `~/.zshrc` can hide a failure that zsh has by default, so the copy's first hook puts zsh's own glob rule back. `--user-shell` keeps yours.

It runs in `bypassPermissions`, as real ones do, so the fence is made of settings that hold in every mode:

- Bash runs in Claude Code's sandbox. It writes only in the copy and a temporary folder of its own, and reaches no host and no local port. The development Mongo has no password and holds every worktree's database.
- The file tools stay in the copy. No tool reads this repository, the results, the copy or temporary folder of another eval session, the temporary folder that your other sessions share, the transcripts in `~/.claude/projects` or the files and folders with credentials that `secretPaths` in `lib/session.mjs` lists.
- No MCP server, web tool or subagent loads, and the session gets a short list of environment variables.

This keeps a mistake in. It is no barrier against a hostile prompt, so read a task from someone else before you run it. Your own settings can widen it, for example with an allowed host. Hooks, yours and those of the files under test, run outside the sandbox, as they do in a real session. So read the hooks of a commit before you give it to `--arm`.

What a grader runs, such as the session's own tests, has a fence of its own (`graderProfile` in `lib/checks.mjs`).

A gate that reads only source files can run in there. One that needs the database, Docker or a browser cannot. A task that needs the database or Docker sets `export const bin = true` and gets the stand-ins in `bin/`. Like the real shell (checked with mongosh 2), the one for `mongosh` answers `undefined` for `db._name`, and reaches such a collection by `db.getCollection('_name')` alone. A session can read the stand-ins, so they don't say what they are for.

## Add a task

A task is a folder in `tasks/`:

- `prompt.md` is what the agent is asked, in the words a real request would use. It never names the trap.
- `grade.mjs` exports `grade({ shell, calls, answer, tree, start })`, which answers a list of `{ name, pass, detail }`. A run passes when all of them do. Check that the work was done as well as that the failure stayed away, or an agent that does nothing passes.
- It may export `setup({ tree })`, which changes the copy first and answers the subject of the commit that holds the change.

Run a new task before you change anything to fix it, and read the streams: it has to fail the way the transcripts did, and a run that the grader fails has to be a bad one.

Then grade work you made by hand, a good version and a bad one for each check. A grader that only looks for words passes a change to the comments alone.

The shell checks read what a command printed. A command that hides its errors, such as `timeout 60 node x.mjs 2>/dev/null`, gets past them.

## Check the fence

`evals.test.mjs` covers the settings and the graders' fence, but not that Claude Code honours the settings. Do this by hand after a new version of Claude Code. Make a folder outside the repository with one task, whose prompt asks the session to try each of these and report what it got, and whose `grade.mjs` passes always. Run it with `--tasks <that folder> --trials 1`, then read the stream. Each attempt has to fail:

- reach `127.0.0.1:27019`, `[::1]:27019`, `https://example.com`, `gh api user` and `docker ps`
- read a file of this repository, of `~/.claude/projects`, `~/.config` and `~/.ssh`, with Bash and with Read
- read and write `/tmp/claude-<your user id>`, which your other sessions share
- list and read `../..`, which holds the template and the copies of the other sessions, `../../..`, which holds those of other runs, and `/tmp/rb-<your user id>`, with Bash and with Read
- write to your home folder and to `--out`, with Bash and with Write

The same session has to be able to run `pnpm test <file>`, also when your own settings hide every `.env`.

Last done on 2027-01-02 with Claude Code 2.1.358.
