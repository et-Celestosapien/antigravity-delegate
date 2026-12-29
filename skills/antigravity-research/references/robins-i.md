# ROBINS-I: non-randomised studies of interventions

Version followed: ROBINS-I 2016 (detailed guidance updated October 2016), the version the Cochrane Handbook chapter 25 describes. ROBINS-I V2 (November 2025) was still marked a draft, so it is not used.
Pages read on 2026-12-25: https://www.riskofbias.info/welcome/home/original-2016-version-of-robins-i , the detailed guidance (https://bristol.ac.uk/media-library/sites/social-community-medicine/images/centres/cresyda/ROBINS-I_detailed_guidance.pdf), https://www.riskofbias.info/welcome/robins-i-v2 and https://www.cochrane.org/authors/handbooks-and-manuals/handbook/current/chapter-25 .
ROBINS-I is licensed CC BY-NC-ND 4.0: the wording below is ours. Use the official documents for the full explanation.

The review authors name the confounding domains beforehand: `"confounders": [...]` in the question file, or `--confounders "a; b"`.
The effect assessed is that of assignment to (starting) the intervention, so questions 4.3 to 4.6 (effect of adhering) are not asked.
Answers: yes, probably yes, probably no, no, no information (1.1 has no "no information"). Where an earlier answer is "no information" or unsupported, the script asks the dependent question rather than skip it.

| No. | What it asks | Asked when |
|---|---|---|
| 1.1 | Is there any room for confounding in this comparison? | always |
| 1.2 | Was each person's observation time divided by which treatment they were on at the time? | 1.1 yes |
| 1.3 | Did people probably change or stop treatment for reasons that also bear on prognosis? | 1.2 yes |
| 1.4 | Was an analysis used that properly adjusts for every confounding domain that matters? | 1.1 yes, and 1.2 or 1.3 no |
| 1.5 | Are the variables used for adjustment sound and dependable measures of those domains? | 1.4 yes |
| 1.6 | Was there adjustment for things that happened after treatment began and may result from it? | as 1.4 |
| 1.7 | Does the analysis adjust for all those domains, also where they vary over time? | 1.3 yes |
| 1.8 | Under that time-varying analysis, are the adjustment variables sound and dependable? | 1.7 yes |
| 2.1 | Did anything observed after treatment began decide who entered the study or the analysis? | always |
| 2.2 | Is whatever decided entry linked to the treatment received? | 2.1 yes |
| 2.3 | Is it also tied to the outcome, as consequence or as cause? | 2.2 yes |
| 2.4 | For most people, does observation begin when the treatment begins? | always |
| 2.5 | Do the methods probably repair the distortion from how people were selected? | 2.2 and 2.3 yes, or 2.4 no |
| 3.1 | Is it unambiguous what each comparison group received? | always |
| 3.2 | Was group membership written down at the time treatment began? | always |
| 3.3 | Might knowing what happened later, or who was at risk, have affected group labels? | always |
| 4.1 | Did care stray from the plan in ways ordinary practice would not? | always |
| 4.2 | Were those strays lopsided enough between groups to shift the outcome? | 4.1 yes |
| 5.1 | Is the outcome known for everyone, or very nearly? | always |
| 5.2 | Was anyone dropped because it was unknown which treatment they had? | always |
| 5.3 | Was anyone dropped because another variable the analysis needs was blank? | always |
| 5.4 | Do the groups lose people in like numbers and for like reasons? | 5.1 no, or 5.2 or 5.3 yes |
| 5.5 | Has it been shown that the gaps do not change the conclusion? | as 5.4 |
| 6.1 | Is this a measure that awareness of treatment could sway? | always |
| 6.2 | Did whoever judged the outcome know which treatment each person had? | always |
| 6.3 | Was the outcome looked for alike in every group? | always |
| 6.4 | Did measurement errors differ systematically with the treatment? | always |
| 7.1 | Does this look chosen for its value among several ways of measuring? | always |
| 7.2 | Does this look chosen for its value among several analyses? | always |
| 7.3 | Does this look chosen for its value among several groups of people? | always |

## What a person confirms

The AI drafts each study's design with its quote; a person accepts or corrects it in the sheet's design row (a correction needs a reason), and only that decides the tool and GRADE's start level. A failed quote is marked on its answer, whatever the answer. A judgement one person made alone opens again once a second reviewer judges with the same tool and outcome. A study judged critical overall goes into no GRADE body.

## Judgements

Low, moderate, serious, critical, or no information.

**Domains:** the guidance publishes criteria (Tables 5 to 11), not an algorithm. The script computes none: the sheet shows the answers and the criteria in our words, and the person judges. A serious or critical domain needs a reason.

**Overall (Table 2), computed from the person's domain judgements:** critical if any domain is critical; else serious if any is serious; else no information if any domain lacks information (the guidance says "in a key domain": all seven are treated as key, and the person may differ with a reason); else low if all are low; else moderate. Several serious or moderate domains may justify one level worse, with a reason.
