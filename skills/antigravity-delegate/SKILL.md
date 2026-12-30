---
name: antigravity-delegate
description: Hands coding work to the Antigravity CLI (agy, Gemini models) while Claude plans, specifies, reviews and commits. Runs each piece in its own git worktree, tests it, and picks the model from daily benchmark data. Use for implementing features, views, models, CRUD, CSS, test suites, refactors, migrations or any plan with well-specified coding tasks of roughly 40+ lines or several files, and whenever the user mentions agy, Antigravity, Gemini, delegating, handing off, saving Claude usage, or running tasks in parallel. Also use to turn automatic delegation on or off. Not for small edits, open design questions, debugging an unknown cause, code review or research.
---

# Claude plans and reviews, agy writes the code

The point is to spend less of the user's time and Claude usage without lowering quality. You own the decisions: what to build, how to specify it, whether the result is good. `agy-run` owns the mechanics: worktree, permissions, model, tests, bookkeeping.

`agy-run` below means `node "<this skill's directory>/scripts/agy-run.mjs"`, run from inside the user's repository. It needs Node 22+, git, and `agy` signed in.

## 1. Decide
Delegate when the change is roughly 40+ lines or several files, **and** you can say how to check it. The user installed this to move the typing off Claude, so "I could write it just as well" is not a reason to keep it. A clear request is most of a packet already: you rarely need to add more than a few lines, and the worker writes the tests too. Do it yourself when the change is small or when the cause of a bug is still unknown. Settle design questions with the user first: a worker cannot ask, so it guesses. If it is a close call, see `references/routing.md`.

Everything in the worktree can be sent to Google. If the repo looks confidential (client code under NDA, patient data) and the user has not already agreed, ask once.

A worker needs a git repository with at least one commit. In a new folder, offer to set that up, or work directly.

## 2. Preflight
Run `agy-run preflight` once per session. It prints the model for each role, remaining quota, how many workers to run at once, and recent model changes. Mention model changes only if a role changed.

## 3. Write the packet
The packet decides the result, because the worker knows nothing but the packet and the repo. Write it to a temporary file outside the repo:

```
# Goal: <one line>
Read first: <files that show the pattern to follow>
Project rules: <the lines from CLAUDE.md or AGENTS.md that apply: style, invariants, "never" list>
Behaviour: <exact names, signatures, fields, URLs; edge cases; what happens on errors>
Tests: <cases to write, or the existing test file that must pass unedited>
Out of scope: <nearby things it might be tempted to change>
```

When a mistake would move real money, let someone in, or destroy data, also write a few acceptance tests for exactly that risk yourself, commit them on a branch, start from it with `--base`, and leave them out of `--allow`. Still delegate the code and the remaining tests. Code that merely handles a price, a date or a user record needs none of this.

The launcher adds the allowed files, allowed commands and the no-commit rule. Do not repeat them.

## 4. Start
```
agy-run start <id> --packet <file> --allow src/orders/ --allow tests/test_orders.py \
  --check "python -m pytest -q tests/test_orders.py" --role coding
```
- `--allow`: a file, a folder ending in `/`, or a glob. Keep it narrow; anything else the worker touches is flagged.
- `--check`: how you will judge it. The worker may run it, and the launcher runs it again afterwards.
- `--can-run`: other commands the worker may use, such as a linter.
- `--role`: `mechanical` (boilerplate, CSS, docs), `coding` (default), `hard` (cross-cutting, subtle invariants, or `coding` already failed).
- `--link .venv` or `--link node_modules` shares installed dependencies; `--copy .env` brings a development env file. Without them, tests in a fresh worktree usually cannot run.
- The worker starts from the last commit. If it needs the user's uncommitted work, say so and ask before committing it.

Run it in the background. As soon as it is running, **end your turn with this message**; you are notified when the worker ends. The user cannot see command output, wants the quota as it was before the work, and gets text written between two commands only as a one-line summary:

> Antigravity is now writing <what>, because <why it is worth handing over>. Quota before this task:
>
> <the quota table from preflight, every row, even when nothing is low>

They do not need to approve each packet. If you have other work to do first, do it, and put this message at the top of the next one that ends your turn. For two or more packets read `references/orchestration.md`.

## 5. Act on the verdict
| `verdict` | Meaning | Next |
|---|---|---|
| `review` | in scope, checks pass | review it (step 6) |
| `fix` | a check failed; output included | `resume` with the specific cause |
| `needs` | blocked on a file or command | decide if it belongs to the task, then `resume` (`references/permissions.md`) |
| `out_of_scope` | touched other files; checks not run | read those edits; `resume` asking to undo them, or `--allow` the file if it does belong |
| `no_change` | wrote nothing this round | read `summary` and `denied`; usually unclear instructions |
| `failed` | timeout, sign-in or agy error | read `error`; if signed out, ask the user to run `agy` once |

`agy-run resume <id> --message "<what is wrong and what right looks like>"` continues the same worker. After two rounds, finish the work yourself in the worktree: a third rarely helps and costs more than fixing it.

## 6. Review
Passing checks show that the tests pass, not that the code is right. In the worktree:
1. Read the whole diff (`git diff`, plus new files). Look for weakened or trivial tests, misread requirements, swallowed errors, invented APIs, and unrelated edits. Go line by line through anything touching money, auth or user data.
2. Read `assumptions` and correct the wrong ones.
3. Run the wider test suite if the change can affect other code.
4. Fix small problems yourself. Then stage the files by name and commit using the repo's convention.

## 7. Finish
```
agy-run finish <id> --outcome accepted     # or taken-over (you rewrote much of it), rejected
```
This logs the outcome, removes the worktree, and keeps the branch `agy/<id>` unless rejected. `rejected` deletes the work, so use it only when nothing is worth keeping.

It also returns `quota`, a before-and-after table for this task. **End your reply with that table**, copied as it is. For several tasks, make one table: Before from `preflight`, After from the last `finish`. The quota is the whole account's, so other agy use in between is included.

Tell the user what was built, what you checked, what you changed in review, and the branch name. Merge into their branch or push only when they ask.

## Automatic delegation
`agy-run auto on` makes every new session, in every project, consider this skill for coding work without being asked. `auto off` stops it; `auto off --project <path>` excludes one project. It works through this plugin's session hook, so the plugin must be installed. Change it only when the user asks.
