# Antigravity Delegate Lite by et-Celestosapien (Unofficial)

Lets Claude plan, test and review while the **Antigravity CLI (`agy`)** writes the code. Claude writes a precise task description, a Gemini model edits files in a separate git worktree, then Claude reads the diff, runs the tests and commits to a branch for you.

This plugin is one skill made of written instructions. It contains no scripts, hooks or servers.

> Unofficial. Not affiliated with or endorsed by Google or Anthropic. "Antigravity" is Google's product name.

## You need
- Claude Code
- git, and a repository with at least one commit
- the Antigravity CLI, `agy`, installed and signed in with your own Google account

It has been tried with agy 1.6.4 on Windows 11 only.

## Examples
- "Delegate CSV import and export for orders to Antigravity, with tests."
- "Have agy write the settings page from this plan, then review it."
- "Hand the refactor of the billing folder to Gemini and keep the public API unchanged."

## What it does
1. Claude checks that the task is big enough and clear enough to hand over.
2. It creates a git worktree on a new branch, so your own files are not touched.
3. The worker edits files there. It is told not to run commands or commit.
4. Claude reads the whole diff, runs the tests and fixes problems, with at most two follow-ups to the worker.
5. Claude commits to the branch `agy/<task>`. Merging and pushing wait for you.
6. You see your Antigravity quota before the work starts, and a before-and-after table when it ends.

## Your data
The task description and any file the worker reads in the worktree go to Google through your own `agy` sign-in. Do not use it on code you may not share with Google. The author receives nothing. See [PRIVACY.md](PRIVACY.md).

## Problems
| Problem | Fix |
|---|---|
| `agy` is not found | install the Antigravity CLI and open a new terminal |
| The worker returns nothing | run `agy` once in a terminal and sign in |
| Tests fail on missing packages | a new worktree has no installed dependencies; ask Claude to install them there |

Questions and bugs: [open an issue](https://github.com/et-Celestosapien/antigravity-delegate/issues).

## License
MIT, see [LICENSE](LICENSE).
