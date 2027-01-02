#!/bin/sh
# SessionStart hook: Claude Code runs what this writes to $CLAUDE_ENV_FILE before each Bash command
# (code.claude.com/docs/en/hooks, "Persist environment variables").
#
# On a Mac those commands run in zsh, with no GNU tools, and two things written for bash on Linux never
# start there. The message is easy to miss behind a `| tail`, and reads like an empty answer:
#
# - A glob that matches no file. zsh refuses the whole command, so `grep -rn x --include=*.ts src` never
#   searches. Bash passes the glob on as it stands, and so does zsh with this option. So then
#   does a command that changes files: `git checkout -- src/*.ts` with no such file in `src/` reverts
#   those in its subfolders, since git then reads the glob itself (`git restore`, `git rm` and `git clean`
#   too), and `cat old-* > out` empties `out`. Bash does the same.
# - `timeout 60 node probe.mjs`. macOS has no `timeout`, so `.claude/bin` holds one. It goes last on the
#   PATH, so a real one wins.
[ -n "$CLAUDE_ENV_FILE" ] || exit 0
bin=$(cd "$(dirname "$0")/../bin" && pwd) || exit 0
# The hook runs again on a resume, a clear and a compaction, and the file stays.
grep -q 'NO_NOMATCH' "$CLAUDE_ENV_FILE" 2>/dev/null && exit 0
# In single quotes, so the shell that reads it takes no part of the path for its own.
bin=$(printf %s "$bin" | sed "s/'/'\\\\''/g")
# A line break first, since another hook may have left the file without one.
printf '\nbuiltin setopt NO_NOMATCH 2>/dev/null || :\nexport PATH="$PATH":'\''%s'\''\n' "$bin" >>"$CLAUDE_ENV_FILE"
