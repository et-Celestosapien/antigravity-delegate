---
name: antigravity-delegate-lite
description: Hands a well-specified coding task to the Antigravity CLI (agy, Gemini models) in its own git worktree, while Claude writes the spec, runs the tests, reviews the diff and commits. Use when the user asks to delegate or hand off coding to Antigravity, agy or Gemini, or to save Claude usage by having another model write the code. Suits features, CRUD, test suites and refactors of roughly 40+ lines. Not for small edits, open design questions, unexplained bugs, code review or research.
---

# Claude specifies and reviews, agy writes

You decide what to build and whether the result is good. The worker only edits files. It never runs commands, because in headless mode one refused command ends its whole run, and because you should run the tests yourself anyway.

Needs git, a repository with at least one commit, and `agy` signed in. If `agy` is missing or signed out, tell the user and offer to do the work directly.

## 1. Decide
Delegate when the change is about 40 lines or more and you can say how to check it. Settle open design questions with the user first: a worker cannot ask, so it guesses.

Everything in the worktree can be sent to Google under the user's own account. If the repository looks confidential (client code, patient data) and the user has not already agreed, ask first. Never copy secrets or `.env` files into the worktree.

## 2. Note the quota
Run `agy usage`. It is instant and uses no quota. Keep the numbers as a table; you show it in step 5 and again at the end:

| Quota | Left now | Resets |
|---|---|---|
| Gemini, 5-hour | 94% | 17:05 UTC |

Include every row it prints. If it fails, write "quota unavailable". If Gemini is under 10%, say so and ask whether to go on.

## 3. Make a worktree
From the repository, with a short task name in place of `task`:

```bash
git worktree add -b agy/task ../myrepo-agy-task HEAD
```

It starts from the last commit. If the work depends on uncommitted changes, say so and ask before committing them.

## 4. Write the packet
The worker knows only the packet and the files. Write it to a temporary file outside the repository:

```text
# Goal: <one line>
Read first: <files that show the pattern to follow>
Project rules: <the lines from the project's own guidance that apply>
Behaviour: <exact names, signatures, fields; edge cases; what happens on errors>
Tests: <cases to write, or the existing tests that must pass unedited>
Only create or edit: <files>
Out of scope: <nearby things it might be tempted to change>

Do not run any shell command and do not commit; the reviewer does both.
End with a short summary: what you changed, assumptions you made, anything unclear.
```

## 5. Run the worker
Use the Bash tool, in the background, from inside the worktree:

```bash
cd ../myrepo-agy-task && agy -p "$(cat /path/to/packet.md)" --mode accept-edits --output-format json --print-timeout 10m
```

As soon as it is running, send the user this message (they cannot see command output, and they want the quota as it was before the work):

> Antigravity is now writing <what>, because <why it is worth handing over>. Quota before this task:
>
> <the table from step 2, every row, even when nothing is low>

Without `--model`, agy uses the user's default. `agy models` lists the others; add `--model <id>` when the user asks for one. Do not use `--dangerously-skip-permissions`.

The reply is JSON. Note `conversation_id`, and read `response` for assumptions. An exit code of 0 does not mean the work was done, so check the files.

## 6. Check
In the worktree:
1. `git status --short -uall` shows what changed. Undo anything outside the files you allowed. Also check that the user's own checkout is unchanged.
2. Read the whole diff and every new file **before running anything**. The tests are code another model wrote, and they run as the user. Look for misread requirements, weak tests, swallowed errors and invented APIs. Go line by line through anything touching money, sign-in or user data.
3. Run the tests. If dependencies are missing in the new worktree, install them the way the project does.

Fix small problems yourself. For a larger one, continue the same worker, from the worktree:

```bash
agy -p "Your work needs changes: <what is wrong, and what right looks like>. Do not run any shell command." --conversation <conversation_id> --mode accept-edits --output-format json --print-timeout 10m
```

After two rounds, finish it yourself.

## 7. Finish
Stage the files by name and commit on `agy/task`, following the project's commit style. Then, from the user's own checkout:

```bash
git worktree remove ../myrepo-agy-task
```

This keeps the branch. If git refuses because files are left over, look at them before forcing it.

Tell the user what was built, what you checked, what you fixed in review, and the branch name. Merge or push only when they ask.

Then run `agy usage` again and end your reply with this table, one row per quota. It covers the whole account, so other agy use in between is included:

| Quota | Before | After | Used | Resets |
|---|---|---|---|---|

## Several tasks at once
Use one worktree and one packet each, at most three at a time, and only for tasks that do not edit the same files. Review each one separately.
