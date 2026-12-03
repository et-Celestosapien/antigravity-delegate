# antigravity-delegate

A [Claude Code](https://claude.com/claude-code) skill that lets Claude act as architect and reviewer while the **Antigravity CLI (`agy`)** does the typing: Claude writes a precise packet, `agy` implements it headless in an isolated git worktree, and Claude reviews the diff, runs the tests and commits.

> Unofficial. Not affiliated with or endorsed by Google or Anthropic. "Antigravity" is Google's product name. Verified on **agy 1.5.8, Windows + PowerShell, 2026-11-13** (some older items on 1.4.6) on a single account; macOS/Linux use the same flags but are untested. Behaviour may change with newer `agy` releases.

## What it does
- **Checks quota first.** `agy -p "/usage"` is instant and costs no model call; the skill shows your weekly / five-hour limits as a table at the start and a start-to-end report when it finishes, and picks a model (default `gemini-4-hydrogen-medium` for mechanical work, `gemini-4-hydrogen-high` for coding, Neon for hard packets, Claude models as fallback).
- **Always passes `--model`.** Without it `agy` silently uses the scarcest default model.
- **One git worktree per packet**, up to three in parallel with disjoint file lists.
- **Packet template** with explicit allowed/forbidden files, tests first, acceptance commands, project rules copied in.
- **Review gate.** The exit code means nothing; Claude checks stderr, the diff against the allowed-file list, re-runs the tests and reads every line before committing. It never merges or pushes without you.

## New in 0.4: routing, Hydrogen and orchestration
- **Route step.** Before delegating, Claude scores the task (diff size, packet-to-diff ratio, ambiguity, checkability, fit for the background, sensitivity) and prints one line: KEEP, DELEGATE or SPLIT, with a rough Claude-direct vs delegate token estimate. The aim is less Claude usage and less of your time. Details and eight worked scenarios: [`routing.md`](skills/antigravity-delegate/references/routing.md).
- **Gemini 4 Hydrogen.** `gemini-4-hydrogen-medium` for mechanical work (Flash 3.8 was retired from agy), `gemini-4-hydrogen-high` for substantive coding. Benchmark B1 ([`benchmarks.md`](skills/antigravity-delegate/references/benchmarks.md)): seven runs, all first-pass, Hydrogen about 4x faster on the logic and refactor packets (single runs) and closer to the spec on the refactor. One run per cell on small packets; the claim that it matches Sonnet 5.5 at coding is not measured.
- **Gemini 4 Neon (2026-11-18).** Published-data update, no agy runs: Neon-high is the first choice for hard packets (AA Intelligence Index 60 vs 54 for Hydrogen-xhigh at about the same cost and time per task), Argon was later retired, and Carbon (now listed in agy) is dominated by Neon-high. Benchmarks, prices, conflicts between sources and the dated price changes are in [`models.md`](skills/antigravity-delegate/references/models.md); most figures are second-hand (Google's own tables are images).
- **Self-updating model list.** `scripts/refresh-models.ps1` compares `agy models` with the ids the skill routes to; when a model is retired or added (or a launch fails with "not recognized as a known model") it pulls price, context and effort levels from [models.dev](https://models.dev) and the skill rewrites its own defaults. Only ids, numbers and dates are copied; permission rules are never touched.
- **Outcome ledger.** `scripts/ledger.ps1` keeps `~/.agy-delegate/ledger.jsonl` (no code, no prompts) so later Route steps use real first-pass rates, minutes and quota.
- **Permission tiers.** 0 (default, allowlist), 1 (exact per-run commands through `--settings`, verified), 2 (the account's open shell inside an isolated clone with no remote, only after your yes per project).
- **Orchestration.** A task plan with an overlap check, waves capped by Gemini five-hour quota (3, 2 or 1 workers), per-task review, merges into an integration branch ([`orchestration.md`](skills/antigravity-delegate/references/orchestration.md)). Dry run: four tasks in two waves, all first-pass, full suite 4/4. A native `agy` swarm is denied at tier 0 but worked at tier 2 on a toy task (4.1 minutes, one point on each Gemini limit, about 8x slower than a single worker), so it is an opt-in lane for big self-contained subtasks only.

## Second skill: `antigravity-digest` (reading, summarising, research)
For source material instead of code, e.g. a folder of guidelines and drug manuals for a presentation. Gemini (Hydrogen, since Flash was retired) does the token-heavy reading; Claude finds the pages, checks the numbers and writes the deliverable.
1. **Claude locates** the pages in the PDF text layer (`scripts/find-pages.ps1`, free).
2. **Claude slices** big files with `qpdf` into a small PDF (a 90 MB, 1,022-page compendium overflowed the worker; a 2-page slice worked).
3. **The worker reads the page images** into a fixed schema, verbatim, with page citations. Text extracts are not used for tables or doses: they lost a micro sign, a `≥` and a column order.
4. **Claude verifies**: `scripts/check-numbers.ps1` flags numbers in the digest that are not in the source and numbers dropped from it; the user glances at flowcharts and key doses.
5. **Claude writes** the slides or summary from the verified digests only.

It includes a **clinical-guideline mode** (NCCN/ASCO/ESTRO/ASTRO/NRG, drug monographs): dose rows copied as printed, evidence categories kept, conflicting sources listed side by side, flowcharts one page per packet. Document finding and downloading stay with Claude (`agy`'s web search returned bad URLs). Everything the worker reads goes to Google, so keep patient identifiers out. Tested on an NCCN Bladder guideline (141 pages), the BC Cancer drug manual (504 pages) and a Royal Surrey protocol slice. Untested: scanned PDFs, Word/PowerPoint/Excel inputs, the ASCO file, the other drug manual, flowcharts verified by eye.

## Install
```text
/plugin marketplace add et-Celestosapien/antigravity-delegate
/plugin install antigravity-delegate@antigravity-delegate
```
(Plugin layout follows other Claude Code marketplaces; these commands are untested here.) Or copy the folders under `skills/` (`antigravity-delegate`, `antigravity-digest`) into `~/.claude/skills/`.

Requirements: Claude Code, Antigravity CLI `agy` signed in (run `agy` once), git.

## Command cheat sheet (verified on agy 1.4.6)
| Command | What it does |
|---|---|
| `agy --version` | version |
| `agy models` | list model ids (listing is not the same as having credits) |
| `agy -p "/usage"` | quota: Gemini and Claude/GPT limits with reset times |
| `agy -p "<prompt>" --mode accept-edits --model <id> --print-timeout 30m --log-file x.log 2>&1` | headless worker; writes only inside the current folder |
| `-c` / `--conversation <id>` | continue the latest / a specific conversation |
| `--effort low\|medium\|high\|xhigh\|max` | reasoning effort (not with a model id that already ends in `-high`) |
| `--add-dir <folder>` | add a folder to the workspace for this run (repeatable); needed to read files outside the working folder |
| `--output-format text\|json\|stream-json` | print-mode format (json shapes untested) |

Gotchas: call `agy` directly (PowerShell `Start-Process` splits the prompt on spaces); denials go to **stderr** only, so use `2>&1`; exit code 0 does not mean success; always pass `--model` (omitting it used to burn your Argon quota); `--mode auto` was unavailable on the tested account.

## Permissions: what actually happens
With `--mode accept-edits`, file writes succeed only inside the working folder and shell commands are **denied unless the whole command line exactly matches an allow rule** in your agy config. Wildcards in rules do not work. `permissions.allow write_file(...)` rules, `--sandbox` and the "dangerously skip permissions" flag are not part of the recommended setup.

### Ready-made allow rules: [`rules/allowlist.json`](skills/antigravity-delegate/rules/allowlist.json)
About 180 exact-match rules in groups: read-only git, directory inspection, Python (venv on Windows/Unix and no venv; `pytest` variants, `ruff`, `mypy`, `black`, `flake8`, Django `manage.py`), Rust (`cargo`), Node (`npm`, `npx`, `pnpm`, `yarn`, `bun`), Go, .NET, JVM (`mvn`, `gradle`), Ruby/PHP/`make`, R. A separate **opt-in `install` group** (`npm install`, `pip install -r requirements.txt`, `cargo fetch`, ...) runs third-party install scripts, so it is never added unless you ask for it.

**Installer:** [`install-rules.ps1`](skills/antigravity-delegate/scripts/install-rules.ps1) merges them into `userSettings.globalPermissionGrants.allow` in your agy config (Windows: `%USERPROFILE%\.gemini\config\config.json`). It is a dry run by default, skips rules you already have, makes a timestamped backup before writing, and verifies the result (restoring the backup if the check fails). The skill runs the dry run on first use, tells you how many rules would be added, and applies only after you say yes in chat.
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File skills\antigravity-delegate\scripts\install-rules.ps1            # list what would change, y/N prompt in a terminal
powershell -NoProfile -ExecutionPolicy Bypass -File skills\antigravity-delegate\scripts\install-rules.ps1 -Apply     # no prompt
powershell -NoProfile -ExecutionPolicy Bypass -File skills\antigravity-delegate\scripts\install-rules.ps1 -Groups install -Apply
```
**The rules are global**: they apply to every `agy` session and the desktop app. Matching is exact (no wildcards), so `pytest tests/x.py` is still denied while `pytest -q` is allowed.

Verified working: venv `pytest`, `cargo check`, `npm test`, `npm run lint`, and `git diff --name-only` (installed by the script, then run by agy). Denied despite a matching rule: bare `node --test` (use `npm test`). The installer was tested on a copy of a real config (idempotent, kept all existing rules and other settings); the newer rules (Go, .NET, JVM, ruff/mypy, extra variants, R/pnpm/yarn) use the same format but have not each been run through `agy`.

### Extra folders and commands, approved by Claude
`agy -p` cannot ask for permission mid-run, so approval happens between runs. If a worker needs something outside its worktree it stops and lists it; Claude decides if it is relevant and either copies the file in, relaunches with `--add-dir <folder>` (verified: lets a write into that folder succeed for that run only), or proposes one more exact command rule to you. Home directory, credentials, `.ssh` and the main checkout's `.git` are never granted.

For venv projects, give each worktree the interpreter with a junction so the relative rule path resolves: `cmd /c mklink /J .venv <main-checkout>\.venv`. When cleaning up, remove it with `cmd /c rmdir .venv` **before** deleting the worktree; never recursively delete a junction.

## Safety notes
- Allowing `pytest`/`cargo`/`npm` runs worker-written code as you, with whatever is in the worktree (e.g. a copied `.env`). That lifts the write confinement; it is acceptable only because every diff is reviewed before it is committed. Use dev databases only and keep production secrets out of worktrees.
- Reads outside the working folder are denied in headless mode (verified on a PDF) unless you add the folder with `--add-dir` for that run. A folder you add is readable in full, so keep secrets out of it.
- The skill changes your agy config only through the installer, only after you agree, and always with a backup.
- `--dangerously-skip-permissions` (approve every tool call) is not part of the setup. A worktree does not contain a shell: it shares `.git` with your real repo, can read env files and use the network, and none of that shows up in the diff. It is untested here. If you want a fully autonomous run anyway, ask for it per packet and the skill will warn you first.

## Known unknowns
The installer on macOS/Linux (needs PowerShell 7), `--sandbox` combined with skip-permissions, whether `--input-format stream-json` could carry live approvals, `--mode plan`, the JSON output shape, per-packet quota cost beyond one small measurement (about 1% of the five-hour Gemini limit for a two-file packet), and why bare `node --test` is denied.

## License
MIT, see [LICENSE](LICENSE).
