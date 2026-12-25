# ROBINS-I: non-randomised studies of interventions

Version followed: ROBINS-I 2016 (detailed guidance updated October 2016), the version the Cochrane Handbook chapter 25 describes. ROBINS-I V2 (November 2025) was still marked a draft, so it is not used.
Pages read on 2026-12-25: https://www.riskofbias.info/welcome/home/original-2016-version-of-robins-i , the detailed guidance (https://bristol.ac.uk/media-library/sites/social-community-medicine/images/centres/cresyda/ROBINS-I_detailed_guidance.pdf), https://www.riskofbias.info/welcome/robins-i-v2 and https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-25 .
ROBINS-I is licensed CC BY-NC-ND 4.0: the wording below is ours. Use the official documents for the full explanation.

The review authors name the confounding domains beforehand: `"confounders": [...]` in the question file, or `--confounders "a; b"`.
The effect assessed is that of assignment to (starting) the intervention, so questions 4.3 to 4.6 (effect of adhering) are not asked.
Answers: yes, probably yes, probably no, no, no information (1.1 has no "no information"). Where an earlier answer is "no information" or unsupported, the script asks the dependent question rather than skip it.

| No. | What it asks | Asked when |
|---|---|---|
| 1.1 | Could the effect be confounded? | always |
| 1.2 | Was follow-up split by intervention received? | 1.1 yes |
| 1.3 | Were switches or stops likely tied to prognostic factors? | 1.2 yes |
| 1.4 | Suitable method controlling all important domains? | 1.1 yes, and 1.2 or 1.3 no |
| 1.5 | Were those domains measured validly and reliably? | 1.4 yes |
| 1.6 | Control for post-intervention variables the intervention could affect? | as 1.4 |
| 1.7 | Method also handling time-varying confounding? | 1.3 yes |
| 1.8 | Were those domains measured validly and reliably? | 1.7 yes |
| 2.1 | Selection based on characteristics seen after the start? | always |
| 2.2 | Were they likely associated with the intervention? | 2.1 yes |
| 2.3 | Likely influenced by the outcome or a cause of it? | 2.2 yes |
| 2.4 | Did follow-up and intervention start together? | always |
| 2.5 | Adjustment likely to correct selection bias? | 2.2 and 2.3 yes, or 2.4 no |
| 3.1 | Intervention groups clearly defined? | always |
| 3.2 | Group information recorded at the start? | always |
| 3.3 | Classification affected by knowing outcome or risk? | always |
| 4.1 | Departures beyond usual practice? | always |
| 4.2 | Unbalanced and likely to have affected the outcome? | 4.1 yes |
| 5.1 | Outcome data for all or nearly all? | always |
| 5.2 | Excluded for missing intervention status? | always |
| 5.3 | Excluded for other missing variables? | always |
| 5.4 | Similar proportion and reasons across groups? | 5.1 no, or 5.2 or 5.3 yes |
| 5.5 | Evidence of robustness to the missing data? | as 5.4 |
| 6.1 | Could knowledge of the intervention influence the measure? | always |
| 6.2 | Did assessors know the intervention? | always |
| 6.3 | Comparable assessment methods across groups? | always |
| 6.4 | Measurement error related to intervention? | always |
| 7.1 | Estimate picked from several measurements? | always |
| 7.2 | Picked from several analyses? | always |
| 7.3 | Picked from several subgroups? | always |

## Judgements

Low, moderate, serious, critical, or no information.

**Domains:** the guidance publishes criteria (Tables 5 to 11), not an algorithm. The script computes none: the sheet shows the answers and the criteria in our words, and the person judges. A serious or critical domain needs a reason.

**Overall (Table 2), computed from the person's domain judgements:** critical if any domain is critical; else serious if any is serious; else no information if any domain lacks information (the guidance says "in a key domain": all seven are treated as key, and the person may differ with a reason); else low if all are low; else moderate. Several serious or moderate domains may justify one level worse, with a reason.
