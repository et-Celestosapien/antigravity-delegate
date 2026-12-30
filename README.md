# antigravity-delegate

A [Claude Code](https://claude.com/claude-code) plugin that lets Claude plan and review while the **Antigravity CLI (`agy`)** writes the code. You state the goal once. Claude writes a precise packet, a Gemini model implements it in its own git worktree, the tests run, and Claude reads the diff before committing.

> Unofficial. Not affiliated with or endorsed by Google or Anthropic. "Antigravity" is Google's product name. The automated tests run on Windows, macOS and Linux with a stand-in for `agy`. Runs with the real `agy` (1.6.4) have been done on Windows 11 only.

## Install
```text
/plugin marketplace add et-Celestosapien/antigravity-delegate
/plugin install antigravity-delegate@antigravity-delegate
```
Needs Claude Code, Node 22+, git, and `agy` signed in (run `agy` once).

## Use it in every project automatically
Ask Claude to "turn on automatic delegation", or run:
```text
node <plugin folder>/skills/antigravity-delegate/scripts/agy-run.mjs auto on
```
From the next session, Claude considers delegating any sizeable, checkable coding task in any project, without being asked. Small edits, open design questions and unexplained bugs stay with Claude, and questions about what published studies show go to `antigravity-research`. `auto off` stops it, and `auto off --project <path>` excludes one project. It is off until you turn it on, because **code in a delegated worktree can be sent to Google**.

## Examples
Ask for the work as you normally would. With automatic use on, you do not need to mention Antigravity.
- "Add CSV import and export for orders, with tests." One worker writes it, Claude reviews it.
- "Build the settings page, the audit log and the email templates from this plan." Up to three workers run at once, each in its own worktree.
- "Delegate the refactor of `billing/` to Antigravity and keep the public API unchanged."
- "Digest the PDFs in `sources/` and give me a table of every dose with its page number."
- "What does the evidence say about preoperative chemoradiotherapy versus perioperative chemotherapy in oesophageal cancer?"
- "Turn off automatic delegation for this project."

## What happens
1. **Decide.** Claude delegates only work that is big enough and can be checked.
2. **Start.** `agy-run start` creates a worktree and runs one worker with permission for exactly the commands listed. Nothing is added to your agy config.
3. **Check.** The launcher flags files changed outside the allowed list and re-runs the tests itself. It does not trust the worker's report or agy's exit code.
4. **Fix.** Up to two follow-ups to the same worker, then Claude takes over.
5. **Review.** Claude reads the whole diff and commits to a branch `agy/<id>`. Merging and pushing wait for you.
6. **Quota.** You see your Antigravity quota before the work starts, and a before-and-after table when it ends.

## What to expect
In two test sessions with ordinary requests (a CSV module and a command line tool, 236 and 419 lines with tests), Claude delegated both unasked. The worker's code passed its tests first time, and Claude still found and fixed a real mistake in each while reviewing. For the CSV module, Claude wrote 23% less output than when it did the same task alone, at about the same cost, and took 160 seconds instead of 90. So the gain on small features is modest; expect more from larger work and from running pieces in parallel, which has not been measured.

## Models update themselves
When a delegation starts and the last check is over a day old, the launcher asks `agy models` what is available and reads prices and coding scores (Artificial Analysis indexes) from [OpenRouter's public model list](https://openrouter.ai/api/v1/models). No key is needed, nothing about you or your code is sent, and an idle machine makes no requests. It then picks a model for hard, normal and mechanical work. A new model must score clearly higher to take over, unscored models are never picked, and your own track record can rule a model out. Rules: [`routing.md`](skills/antigravity-delegate/references/routing.md).

## What it runs, sends and stores
| | |
|---|---|
| Runs | `agy`, `git` and the check commands Claude lists, on your machine as you. One Claude Code hook at session start, which only prints a short instruction and only if you turned automatic use on |
| Sends to Google, through your own `agy` sign-in | the packet, and whatever the worker reads in its worktree (or in the PDFs you ask it to digest). For an evidence review: the question, web search terms, the abstracts, the text of each paper read and the sentences of the summary |
| Sends to Europe PMC (`www.ebi.ac.uk`) | for an evidence review: search terms and the identifiers of papers looked up or downloaded |
| Sends to PubMed (`eutils.ncbi.nlm.nih.gov`) and ClinicalTrials.gov | for a systematic review, when those are searched: the search words and record identifiers only |
| Fetches | OpenRouter's public model list, at most once a day. The request contains nothing about you |
| Stores in `~/.agy-delegate/` | model data, settings, and a log of outcomes (project and task names, model, sizes, timings) with no code or prompts |
| Stores in your project | `research/<topic>/`: an evidence review's question, records, tables, summary and paper text; for a systematic review also the protocol, the reviewers' sheets and initials, and the report files |

There is no telemetry, and the author receives nothing. See [PRIVACY.md](PRIVACY.md).

## Safety
- Workers write only inside their worktree and run only listed commands. Tests still run worker-written code as you, so keep production secrets out of worktrees.
- `--dangerously-skip-permissions` and Auto mode are not used. Details: [`permissions.md`](skills/antigravity-delegate/references/permissions.md).

## Script-free edition
[`directory/antigravity-delegate-lite`](directory/antigravity-delegate-lite) is a smaller plugin with written instructions only, made for Anthropic's plugin directory. It has no launcher, model updates or automatic use. Install one or the other, not both.

## Second skill: `antigravity-digest`
Gemini reads large PDFs (guidelines, manuals, papers) into page-cited digests, scripts check the numbers against the source, and Claude writes the summary or slides. It has a clinical-guideline mode. Everything the worker reads goes to Google, so keep patient identifiers out. It needs `pdftotext` (part of Git for Windows; `brew install poppler`; `apt install poppler-utils`). See its [`SKILL.md`](skills/antigravity-digest/SKILL.md).

## Third skill: `antigravity-research`
Ask a clinical or scientific question in plain words and get a **quick evidence review**: a referenced summary and an evidence table. Claude searches Europe PMC, one Gemini worker searches the web, and only papers a database confirms are kept. Gemini and Claude both screen the abstracts. You approve the paper list once. Open-access papers are fetched, up to three Gemini workers extract results with a quote for each, a script checks every number against the paper, and Claude reads the main results before writing. Gemini then checks each cited sentence of the summary against its paper, and Claude judges what it flags. The quick review covers at most 30 papers, is not a systematic review, and is a draft to verify before clinical use. Search terms go to Europe PMC and Google, and abstracts, paper text and summary sentences go to Google, so keep patient identifiers out. See its [`SKILL.md`](skills/antigravity-research/SKILL.md).

### Systematic review (new in 0.7)
Ask for a systematic review and Claude walks you from protocol to a PRISMA 2020 report: protocol with date, hash and amendments; searches of Europe PMC, PubMed and ClinicalTrials.gov, and RIS or PubMed-format exports you make from Embase, CENTRAL, Scopus or Web of Science; duplicates; screening by people in CSV sheets (two independent reviewers are the standard), with AI suggestions kept apart; full texts; extraction; RoB 2, ROBINS-I and GRADE drafts that count only once a person confirms them; then a flow diagram, checklist, search log, data table and a record of AI use. `systematic status` says who is waited for. You register the protocol and run the subscription databases yourself. No meta-analysis is done, and the number columns of the data table are left empty for you. See [`systematic.md`](skills/antigravity-research/references/systematic.md).

Limits: in two tests against published systematic reviews the AI screeners kept 27 of 30 included trials and failed the 95% mark both times ([results](docs/research-evaluation.md)), so people must judge every record. It has not been tested with real Embase, CENTRAL, Scopus or Web of Science exports, or with real Excel (the tests use made-up files).

## Troubleshooting
| Problem | Fix |
|---|---|
| `agy printed nothing (signed out?)` | run `agy` once in a terminal and sign in |
| `agy is not installed or not on PATH` | install the Antigravity CLI and open a new terminal |
| Worker tests fail on missing packages | ask Claude to link the dependency folder (`--link .venv` or `--link node_modules`) |
| Claude never delegates by itself | run `agy-run auto on`, start a new session, and check that `node` is on PATH |
| A leftover `<repo>-agy-<id>` folder | from the repo, `agy-run finish <id> --outcome rejected` deletes it and its branch |

Questions and bugs: [open an issue](https://github.com/et-Celestosapien/antigravity-delegate/issues). Security problems: [report privately](https://github.com/et-Celestosapien/antigravity-delegate/security/advisories/new).

## Upgrading from 0.4
The PowerShell scripts and the 180-rule allowlist are gone. Rules you installed earlier stay in `~/.gemini/config/config.json`; the launcher does not need them, so you can delete them there. Your ledger is kept and still counts.

## Develop
```text
node --test "skills/*/tests/*.test.mjs"
claude plugin validate . --profile directory --strict
```

## License
MIT, see [LICENSE](LICENSE).
