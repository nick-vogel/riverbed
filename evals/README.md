# Evals

Work that agents got wrong in this repository again and again, given to real Claude Code sessions and graded by scripts. They measure what an agent works with here: `CLAUDE.md`, `.claude/`, the `package.json` scripts, the test setup and `scripts/`.

The tasks come from 448 Claude Code transcripts of this repository, from 2026-11-18 to 2027-01-01, and from the 67 branches with a record under `docs/reviews/`. Each `grade.mjs` opens with the failure it stands for and how often it happened.

## Run them

```bash
pnpm evals --out ~/riverbed-evals --label before
```

- Each session is `claude -p` on the plan you are signed in to. The run stops at the first sign that anything else pays, such as an API key.
- It runs the files as they stand, uncommitted edits included. So edit `CLAUDE.md`, a rule or a script, run it again with `--label after`, and compare the two.
- `--task <id>` picks tasks (repeat it for more), `--trials` sets the runs of each (5) and `--jobs` how many sessions run at once (2). `--arm <commit>` runs the files of a commit in place of yours.
- `--append-system-prompt-file <file>` adds to the system prompt. `--model` and `--effort` change who does the work.
- `<out>/<label>/rows.jsonl` gets one row for each run, and `<task>-<trial>.jsonl` the session's stream, as it comes. A stream quotes what the session read on your machine, and this repository is public, so `--out` has to be outside it.

Five runs of a task are a direction, not a rate: 3/5 and 5/5 can come from the same agent.

## What a session gets

It works in a throwaway copy, with the packages installed and a `.env` of made-up values. The copy has no history, no remote, no `evals/` and no review record that speaks of them.

Your own `~/.claude` loads too (settings, instructions, hooks, skills), because real sessions have it, so compare runs from one machine only. `--no-user` leaves it out. One thing of yours is undone: a zsh option set in `~/.zshrc` can hide a failure that every other machine has, so the copy's first hook puts zsh's own glob rule back. `--user-shell` keeps yours.

It runs in `bypassPermissions`, as real ones do, so the fence is made of settings that hold in every mode:

- Bash runs in Claude Code's sandbox. It writes only in the copy and temporary folders, and reaches no host and no local port. The development Mongo has no password and holds every worktree's database.
- The file tools stay in the copy. No tool reads this repository, the results, other transcripts or the folders that hold credentials.
- No MCP server, web tool or subagent loads, and the session gets a short list of environment variables.

This keeps a mistake in. It is no barrier against a hostile prompt, so read a task from someone else before you run it. Your own settings can widen it, for example with an allowed host.

No gate can run in there. A task that needs the database or Docker sets `export const bin = true` and gets the stand-ins in `bin/`.

## Add a task

A task is a folder in `tasks/`:

- `prompt.md` is what the agent is asked, in the words a real request would use. It never names the trap.
- `grade.mjs` exports `grade({ shell, calls, answer, tree, start })`, which answers a list of `{ name, pass, detail }`. A run passes when all of them do. Check that the work was done as well as that the failure stayed away, or an agent that does nothing passes.
- It may export `setup({ tree })`, which changes the copy first and answers the subject of the commit that holds the change.

Run a new task before you change anything to fix it, and read the streams: it has to fail the way the transcripts did, and a run that the grader fails has to be a bad one.
