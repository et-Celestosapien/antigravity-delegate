# Several packets for one goal

Read this when a goal splits into two or more pieces of work.

## Plan first
List each task with its files and what it depends on. Two tasks overlap if they share a file, or one lists a folder that contains the other's file. Lockfiles, migrations, index files and shared config count as shared. Overlapping tasks run one after the other, or become one task: worktrees keep them apart while they run, but you would pay for it at the merge.

## Integration branch
```
git branch agy/<goal>
```
Start every packet with `--base agy/<goal>`, so later waves see earlier merges. The user's checkout stays on their own branch: do the merges in a separate worktree (`git worktree add ../<repo>-agy-<goal> agy/<goal>`).

## Waves
1. A wave is every task whose dependencies are merged. Run at most the "Workers at once" number from `preflight`; run `preflight` again before each wave.
2. Start them in the background in one message. Tell each worker that failing tests outside its own files belong to other tasks.
3. Review each result as it arrives (SKILL.md, "Review"). Commit, `finish --outcome accepted`, then `git merge --no-ff agy/<id>` into the integration branch.
4. After the wave, run the full test suite on the integration branch. Fix or re-plan before starting tasks that depend on a failure.

When everything is merged and green, report to the user. Merging `agy/<goal>` into their branch is their decision.
