# RoB 2: randomised trials

Version: RoB 2 of 22 August 2019, for individually randomised parallel-group trials, effect of assignment to intervention.
Pages read on 2026-12-25: https://www.riskofbias.info/welcome/rob-2-0-tool/current-version-of-rob-2 and the full guidance linked there (https://drive.google.com/open?id=19R9savfPdCHC8XLz2iiMvL_71lPJERWK), Tables 1, 3-6 and 9-14 and Figures 1, 2, 4, 5 and 7.
RoB 2 is licensed CC BY-NC-ND 4.0: the wording below is ours, not the tool's. Use the official documents for the full explanation of each question.

The AI drafts the design with its quote (randomised, not randomised, cluster, crossover, other); a person accepts or corrects it in the sheet's design row (a correction needs a reason). Only the confirmed design decides the tool and GRADE's start level.

Cluster and crossover trials have their own versions (same site). `systematic bias` flags them and drafts no answers: judge them with that version and enter the result with a reason.

A failed quote on any question that applies leaves its domain open. A judgement one person made alone opens again once a second reviewer judges with the same tool and outcome.

Answers: yes, probably yes, probably no, no, no information. Below Y = yes or probably yes, N = no or probably no, NI = no information.

| No. | What it asks | Asked when |
|---|---|---|
| 1.1 | Did chance play a part in producing the allocation list? | always |
| 1.2 | Could recruiters not foresee the next allocation before a person was entered? | always |
| 1.3 | Do differences between the groups at the start cast doubt on the randomising? | always |
| 2.1 | Could people in the trial tell which treatment they had been given? | always |
| 2.2 | Could the staff treating them tell who had which treatment? | always |
| 2.3 | Did being in a trial lead to treatment that the protocol did not intend? | 2.1 or 2.2 Y or NI |
| 2.4 | Would such departures probably change the outcome? | 2.3 Y |
| 2.5 | Did the groups have such departures to a similar degree? | 2.4 Y or NI |
| 2.6 | Does the analysis answer what assigning the treatment does? | always |
| 2.7 | Could results shift much because randomised people were analysed outside their assigned group? | 2.6 N or NI |
| 3.1 | Is the outcome known for everyone randomised, or very nearly? | always |
| 3.2 | Has it been shown that the gaps in outcome data did not distort the result? (no "no information") | 3.1 N or NI |
| 3.3 | Might whether a value is missing be linked to what that value would have been? | 3.2 N |
| 3.4 | Is such a link probable here, not only possible? | 3.3 Y or NI |
| 4.1 | Was the outcome measured by an unsuitable method? | always |
| 4.2 | Might the groups have been measured or checked for the outcome differently? | always |
| 4.3 | Were those who assessed the outcome aware of the treatment given? | 4.1 and 4.2 both N or NI |
| 4.4 | Is this an outcome that such awareness could sway? | 4.3 Y or NI |
| 4.5 | Did awareness probably sway what was recorded? | 4.4 Y or NI |
| 5.1 | Does the analysis follow a plan settled before anyone saw results by group? | always |
| 5.2 | Does this look chosen, because of what it showed, among different ways of measuring? | always |
| 5.3 | Does this look chosen, because of what it showed, among different ways of analysing? | always |

## Suggested domain judgements

The script applies these; a person may differ and then gives a reason.

- D1 randomisation: 1.2 N: high. 1.2 NI: high if 1.3 Y, else some concerns. 1.2 Y: some concerns if 1.1 N or 1.3 Y, else low. (Table 4 has no row for 1.1 N, 1.2 Y, 1.3 N or NI; Figure 1 gives some concerns.)
- D2 deviations: part 1: low if 2.1 and 2.2 are N, or 2.3 is N; some concerns if 2.3 is NI, 2.4 is N or 2.5 is Y; high if 2.3 Y, 2.4 Y or NI and 2.5 N or NI. Part 2: low if 2.6 Y; else some concerns if 2.7 N, high if Y or NI. The domain is the worse part.
- D3 missing data: low if 3.1 Y, or 3.2 Y, or 3.3 N; then some concerns if 3.4 N, high if Y or NI.
- D4 measurement: high if 4.1 or 4.2 is Y. Otherwise, with 4.2 N: low if 4.3 or 4.4 is N; with 4.2 NI: some concerns in those cases. When 4.4 is Y or NI: 4.5 N some concerns, Y or NI high.
- D5 selection: high if 5.2 or 5.3 is Y; some concerns if either is NI; with both N: low if 5.1 Y, else some concerns.

Overall (Table 1): high if any domain is high; low only if all are low; otherwise some concerns. The guidance lets several "some concerns" be judged high: the person does that, with a reason.
