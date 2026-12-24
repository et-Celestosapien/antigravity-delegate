# Is it worth delegating?

Read this when the quick test in SKILL.md leaves you unsure. If the answer is obvious, skip it.

| Factor | Points |
|---|---|
| Size of the change | under 15 lines: do it directly. 15-39: 0. 40-149: +1. 150+, or 4+ mostly mechanical files: +2 |
| Packet length against code produced | a quarter or less: +1. Over 60%: -2 |
| Can be checked by tests or exact criteria | yes +1, no -1 |
| Can run while you do something else | +1 |
| A mistake moves real money, lets someone in, or destroys data | -1, or 0 if you write the acceptance tests for that risk |

3 or more: delegate. 1-2: delegate only if you have other work to do meanwhile. 0 or less: do it directly. An open design decision always means settle it first. These weights are judgement, not measurement.

| Task | Decision |
|---|---|
| Rename a variable, 8 lines | directly |
| CRUD views, forms and tests, 6 files, 220 lines (2+1+1+1) | delegate, mechanical |
| Race condition in payment retries, 20 lines, hard to test (0-2-1-1) | directly |
| "Make the dashboard better" | ask what better means |
| Three separate features, about 100 lines each | three packets, see `orchestration.md` |

## How models are chosen
`agy-run` picks the model from the role, using `~/.agy-delegate/models.json`. That file refreshes itself when a delegation starts and the last check is more than a day old. Availability comes from `agy models`; prices and Artificial Analysis coding scores come from OpenRouter's public list.
- **hard**: highest coding score. **coding**: highest score at 60% or less of that model's price. **mechanical**: cheapest. **fallback**: cheapest scored Claude model, used when Gemini quota is under 10%.
- A replacement must score at least 2 points higher, or the current model must be gone. Models with no score are listed by `preflight` but never picked. A model that passes first time in under 60% of 5+ logged tasks is dropped.
- Scores are for the model family, not for each effort level, and they are general benchmarks. The track record in `preflight` comes from this user's own work: trust it more once it has 5 tasks.
- Override with `--model <id>` when the user asks for a specific one.
