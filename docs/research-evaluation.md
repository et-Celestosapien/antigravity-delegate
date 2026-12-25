# Evaluation of antigravity-research 0.6.0

The questions and expected trials below were written and committed before either review was run.

## Questions, as typed
1. "For resectable oesophageal cancer, is 41.4 Gy or 50.4 Gy the better dose for preoperative chemoradiotherapy, and how does preoperative chemoradiotherapy compare with chemotherapy given before or around surgery?"
2. "Do SGLT2 inhibitors help patients with heart failure whose ejection fraction is above 40%?"

## Expected trials
1. Neo-AEGIS, ESOPEC, NeoRes, CMISG1701, JCOG1109 (NExT), POET, and two dose trials: DOI 10.1016/j.ctro.2026.101155 and DOI 10.1016/j.ijrobp.2026.02.205.
2. EMPEROR-Preserved, DELIVER, PRESERVED-HF, SOLOIST-WHF.

## What counts as a pass
- The skill loads without being named.
- Every citation is confirmed by a database, and `finish` is clean.
- The quota table is shown at the start and at the end.
- Each expected trial is found, or its absence is explained.
- For at least 10 papers, every main result is compared by hand with its source passage. Wrong arm, direction, timepoint or number, and missed main outcomes, are counted separately.

## Results (25 December 2026, agy 1.6.4, Claude Sonnet as the main session)

Both reviews were made while the skill was still being changed, and the failures below led to most of the changes. An independent Claude agent compared the results with the papers' text; no person has checked them. "Approval" was given by the test, not by a reader.

| | 1. Oesophageal cancer | 2. SGLT2 inhibitors |
|---|---|---|
| Records, included, extracted | 269, 25, 24 (one download failed) | 263, 24, 24 |
| Expected trials found | 8 of 8 | 4 of 4 |
| Expected trials kept | 6 of 8 in the finished review; 8 of 8 when screening was repeated after a fix | 4 of 4 |
| Results compared with the paper | 56 main, about 108 others | 49 main, about 110 others |
| Wrong number, direction or timepoint | 0 | 0 |
| Wrong arm or comparison | 2 | 0 |
| Wrong population | 0 | 1 |
| Wrong "main outcome" mark | 2 | 3 |
| Missed primary outcome | 0 | 2 |
| Summary statements checked | about 55 | about 60 |
| Serious errors in the summary | 4 | 4 |
| `finish` clean | yes | yes |
| Gemini weekly quota used | 5.3 points, without the later audit | 12.2 points |

### Against the pass criteria
- **Loads without being named:** failed at first for question 2, which was answered from memory. After a new description it loaded for all 4 clinical questions tried in normal mode; it stayed closed for a definition, a coding task, a PDF summary and a question about one patient.
- **Citations confirmed, `finish` clean:** passed for both.
- **Quota at the start and the end:** partly. The table is in the approval message and at the end, but never in the first message: text written between commands reaches the user only as a short summary. The skill now puts it in messages that arrive whole.
- **Expected trials:** passed for question 2. Question 1 failed at first: JCOG1109 and POET were excluded with one blanket reason for 244 papers. Gemini now screens as a second reader, and the main report of a randomised trial needs a reason of its own.
- **Results compared with their source:** done for all 24 papers of each review.

### What went wrong in the summaries
Numbers were copied correctly; the sentences around them were the weak point.
1. Oesophageal cancer: "no difference" for Neo-AEGIS, which stopped early and was underpowered; ESOPEC called the one large trial with 41.4 Gy; a junction-only analysis cited for all histologies; pneumonitis of 25% against 5.9% with 50.4 Gy left out.
2. SGLT2 inhibitors: a race subgroup result without a caveat, contradicted by that paper's own counts; the weaker effect on hospitalisations at an ejection fraction of 60% or more left out; no harms in the short answer; a trial without benefit (DETERMINE-Preserved) missing there.

`audit` was added after the first review. With its present prompt it reports 3 of the 4 serious problems of review 1 and the first 2 of review 2. The other three need several papers or the whole summary at once, so they are rules for Claude instead. Those rules have not been tested in a new review, and neither summary was corrected for the problems above: do not use them.

### Not tested
- A complete review from question to summary with the final version.
- Supplied PDFs in a real review.
- Whether a clinician agrees with the conclusions.
