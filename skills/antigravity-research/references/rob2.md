# RoB 2: randomised trials

Version: RoB 2 of 22 August 2019, for individually randomised parallel-group trials, effect of assignment to intervention.
Pages read on 2026-12-25: https://www.riskofbias.info/welcome/rob-2-0-tool/current-version-of-rob-2 and the full guidance linked there (https://drive.google.com/open?id=19R9savfPdCHC8XLz2iiMvL_71lPJERWK), Tables 1, 3-6 and 9-14 and Figures 1, 2, 4, 5 and 7.
RoB 2 is licensed CC BY-NC-ND 4.0: the wording below is ours, not the tool's. Use the official documents for the full explanation of each question.

Cluster and crossover trials have their own versions (same site). `systematic bias` flags them and drafts no answers: judge them with that version and enter the result with a reason.

Answers: yes, probably yes, probably no, no, no information. Below Y = yes or probably yes, N = no or probably no, NI = no information.

| No. | What it asks | Asked when |
|---|---|---|
| 1.1 | Was a random element used to generate the allocation sequence? | always |
| 1.2 | Was the sequence hidden until participants were assigned? | always |
| 1.3 | Do baseline differences point to a problem with randomisation? | always |
| 2.1 | Did participants know their group during the trial? | always |
| 2.2 | Did carers and those delivering the interventions know it? | always |
| 2.3 | Were there departures from the intended intervention caused by the trial context? | 2.1 or 2.2 Y or NI |
| 2.4 | Were those departures likely to have affected the outcome? | 2.3 Y |
| 2.5 | Were they balanced between groups? | 2.4 Y or NI |
| 2.6 | Was the analysis suited to the effect of assignment? | always |
| 2.7 | Could analysing people outside their randomised group have mattered substantially? | 2.6 N or NI |
| 3.1 | Outcome data for all or nearly all randomised? | always |
| 3.2 | Evidence that missing data did not bias the result? (no "no information") | 3.1 N or NI |
| 3.3 | Could missingness depend on the true value? | 3.2 N |
| 3.4 | Is it likely that it did? | 3.3 Y or NI |
| 4.1 | Was the measurement method inappropriate? | always |
| 4.2 | Could measurement or ascertainment differ between groups? | always |
| 4.3 | Did outcome assessors know the intervention? | 4.1 and 4.2 both N or NI |
| 4.4 | Could that knowledge have influenced the assessment? | 4.3 Y or NI |
| 4.5 | Is it likely that it did? | 4.4 Y or NI |
| 5.1 | Analysed as planned before unblinded data were available? | always |
| 5.2 | Result likely picked from several outcome measurements? | always |
| 5.3 | Result likely picked from several analyses? | always |

## Suggested domain judgements

The script applies these; a person may differ and then gives a reason.

- D1 randomisation: 1.2 N: high. 1.2 NI: high if 1.3 Y, else some concerns. 1.2 Y: some concerns if 1.1 N or 1.3 Y, else low. (Table 4 has no row for 1.1 N, 1.2 Y, 1.3 N or NI; Figure 1 gives some concerns.)
- D2 deviations: part 1: low if 2.1 and 2.2 are N, or 2.3 is N; some concerns if 2.3 is NI, 2.4 is N or 2.5 is Y; high if 2.3 Y, 2.4 Y or NI and 2.5 N or NI. Part 2: low if 2.6 Y; else some concerns if 2.7 N, high if Y or NI. The domain is the worse part.
- D3 missing data: low if 3.1 Y, or 3.2 Y, or 3.3 N; then some concerns if 3.4 N, high if Y or NI.
- D4 measurement: high if 4.1 or 4.2 is Y. Otherwise, with 4.2 N: low if 4.3 or 4.4 is N; with 4.2 NI: some concerns in those cases. When 4.4 is Y or NI: 4.5 N some concerns, Y or NI high.
- D5 selection: high if 5.2 or 5.3 is Y; some concerns if either is NI; with both N: low if 5.1 Y, else some concerns.

Overall (Table 1): high if any domain is high; low only if all are low; otherwise some concerns. The guidance lets several "some concerns" be judged high: the person does that, with a reason.
