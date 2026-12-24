# How worker permissions work

Read this when a run is refused something, or before widening what a worker may do. Tested on agy 1.6.4, Windows 11, 2026-12-24, unless a line says otherwise.

## What `agy-run` sets up for each run
- `--mode accept-edits`: files can be written only inside the worktree, and reading outside it is refused.
- `--settings` with one `command(regex:^...$)` rule per `--check` and `--can-run`. It lasts for that run and never changes the user's agy config.
- A temporary hook (`gate.mjs`) that refuses every other command **with a reason**. Without it agy ends the whole run at the first unlisted command, exits 0 and writes nothing.

The rule grants permission; the hook only makes a refusal survivable. A hook "allow" without a rule is ignored in headless mode. Rules the user added to their own agy config earlier do not get past the hook.

## Writing a `--can-run` pattern
An exact string is safest. `regex:` patterns are matched against the whole command, so list the characters you accept: `regex:python -m pytest( [\w./:-]+)*` allows any test path. Avoid `.*`: it also matches `&& anything-else`.

## Answering a "need"
| Need | Answer |
|---|---|
| Read a doc or sibling module | Quote it in the `resume` message, or `--add-dir <folder>` if it is large |
| Edit one more file that belongs to the task | `resume --allow <file>` |
| A check-style command | `resume --can-run "<command>"` |
| Install, delete, push, network | Do it yourself, under the user's normal permission rules |

An added folder becomes readable and writable in full. Never add the home directory, a drive root, `~/.ssh`, `~/.gemini`, `~/.claude`, credentials, or the main checkout. Ask the user when you are unsure it belongs to the task.

## Limits to be honest about
- Letting a worker run tests runs code it wrote, as the user, with whatever is in the worktree. Copy only development `.env` files.
- A `--link`ed folder is the real one: a worker's test run could change it.
- `--mode auto` runs commands without rules, but in our test a command wrote a file outside the worktree (within Temp). It is not a boundary, so the launcher does not use it. `--dangerously-skip-permissions` is not used either.
- The native `/swarm` needs an open shell, so the launcher does not support it. On a toy task it was about 8 times slower than one worker (agy 1.5.8, 2026-11-13).
- The launcher has not been run on macOS or Linux.
