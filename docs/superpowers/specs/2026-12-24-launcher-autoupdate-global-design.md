# Launcher, daily model refresh, automatic use: design (approved in chat 2026-12-24)

**Why.** The owner states a coding goal once; Claude plans and reviews; agy writes the code. Until 0.4.1 Claude had to follow a 4,800-word manual by hand, model defaults were edited by hand, and the skill had to be asked for by name.

**Goals.** One launcher owns the mechanics. Model choice updates itself at most once a day from a public benchmark source. Once switched on, delegation is considered in every project without being asked for.
**Non-goals.** Live approvals over ACP, Auto mode, the native swarm, a background service.
**Must never happen.** Merge or push without the owner; work accepted without Claude reading the diff; a plugin install that silently starts sending a stranger's code to Google (automatic use is opt-in).

## Approaches
1. **Launcher around `agy -p`** (picked): per-run `regex:` allow rule + deny hook + JSON output. Verified on agy 1.6.4.
2. ACP client: live approvals, but a refusal ended the turn, and it is a client to maintain.
3. Trim the docs only: Claude still does every step by hand.

## Parts (Node 22+, standard library only)
| File | Job |
|---|---|
| `scripts/agy-run.mjs` | `preflight`, `start`, `resume`, `finish`, `auto` |
| `scripts/models.mjs` | daily refresh and role choice |
| `scripts/gate.mjs` | agy PreToolUse hook: refuses unlisted commands with a reason, so the worker continues |
| `hooks/` | Claude Code SessionStart hook: the standing instruction, only when `auto` is on |

State lives in `~/.agy-delegate/`: `models.json`, `ledger.jsonl`, `config.json`, `runs/`.

## Model choice
Availability comes from `agy models`. Price, context and scores come from `https://openrouter.ai/api/v1/models` (no key; it relays Artificial Analysis indexes). Only ids and numbers are copied. Fetched when a delegation starts and the last fetch is over 24 hours old, so an idle machine makes no requests. If a source is down, the last known roles stay.
- **hard**: highest coding-agent index among listed Gemini models, `high`.
- **coding**: highest index among those costing at most 60% of the hard model's output price, `high`.
- **mechanical**: cheapest, ties by index, `medium`.
- **fallback** (Gemini quota low): cheapest scored Claude model, `high`.
- A challenger must beat the current model by 2 points, so noise does not flip roles. A model without a score is never chosen automatically. A model with 5+ ledger rows and under 60% first-pass is skipped.

## Tests
`node --test` with a fake `agy`, one real end-to-end run, and a comparison of the new skill with 0.4.1.

## Tasks
1. gate + launcher + tests. 2. models + tests. 3. session hook + tests. 4. SKILL.md, references, digest pointers, README, version 0.5.0; remove the PowerShell installer, ledger and refresh scripts and the 180-rule list. 5. Real run, comparison.
