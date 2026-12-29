# GRADE: certainty of the evidence for one outcome

Pages read on 2026-12-25: Cochrane Handbook version 6.5, chapter 14, section 14.2 (https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-14) and the GRADE Handbook, updated October 2013, section 5 (https://gdt.gradepro.org/app/handbook/handbook.html). The GRADE Handbook says newer text replaces parts of it (https://book.gradepro.org); that book was not read.
The wording below is ours.

**Start:** randomised trials high, other studies low, by the design a person confirmed for each study. With ROBINS-I the Handbook also allows every design to start high, then usually two levels down for non-randomised studies; this script does not do that. Randomised and non-randomised studies are rated as separate bodies of evidence.

A study judged at critical risk of bias goes into no body of evidence and is named as left out; if only such studies remain there is no level.

A number in a drafted reason must be in a quote it refers to or in the results of a study it quotes; otherwise the row says "number not found", cannot be accepted, and the person writes the reason.

**Down** (0, 1 = serious, 2 = very serious):
- `risk_of_bias`: limitations in the studies, from the confirmed RoB 2 or ROBINS-I judgements.
- `inconsistency`: unexplained differences between the results.
- `indirectness`: population, intervention, comparator or outcome differ from the question.
- `imprecision`: few participants or events, or wide intervals.
- `publication_bias`: studies or results likely missing.

**Up**, for non-randomised bodies only (the GRADE Handbook calls rating up randomised trials theoretically possible but knows no convincing example, so it is not offered):
- `large_effect` (0, 1, 2): 1 for a large effect (about RR over 2 or under 0.5), 2 for a very large one (about over 5 or under 0.2). 2 is refused when risk of bias or imprecision is rated down.
- `dose_response` (0, 1): a clear gradient.
- `confounding` (0, 1): plausible confounding would weaken the effect seen, or would produce an effect where none was seen.

Rating up a body that is also rated down is rare: the script asks for a reason in the overall row.

**Level:** high, moderate, low, very low. The script counts it from the rows a person confirmed; a different level cannot be typed. No level exists until the risk of bias of every included trial is confirmed for that outcome. A trial leaves an outcome only when a person types "not reported" in its overall risk-of-bias row. No pooled estimate is computed.
