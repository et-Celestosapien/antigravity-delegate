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

## The test of the systematic workflow against a published review (chosen 29 December 2026)

Written and committed before any screening. Results are not yet in.

**Review:** Inauen, LaBroome, Maldari et al. "Efficacy of Bacille Calmette–Guérin Against COVID-19 Hospitalisation: A Meta-Analysis and Systematic Review of Randomised Control Trials". Vaccines 2025;13(3):267. DOI 10.3390/vaccines13030267, PMC11945481, CC BY 4.0. It asks whether BCG vaccination reduces COVID-19 infection and hospitalisation, includes 11 placebo-controlled randomised trials and rates each with RoB 2 in a table.

**How it was chosen.** 150 PMC articles from one NCBI search (systematic review, randomised trials, RoB 2, a field-tagged strategy, CC BY, 2020 to 2025), taken in the order of relevance the search returned them. The first was to be used that prints its complete PubMed strategy with a search date, gives 300 to 800 records in PubMed up to that date (200 to 1,200 if no candidate does), finds at least 10 included trials, names them by PubMed ID and gives RoB 2 per domain for at least three with open full text. Seven were checked:

| Position | Article | Outcome |
|---|---|---|
| 1 | PMC12616575 | its PubMed search returned 1,560 records |
| 2 | PMC11345588 | 825 records: only for the wider range |
| 3 | PMC12272608 | 3 included trials |
| 4 | PMC12630997 | 6 included trials |
| 5 | PMC12157968 | 115 records |
| 6 | PMC12392162 | 2,153 records |
| 7 | PMC11945481 | **used** |

Two articles further down the list (PMC12612958, PMC12718656) had been tried earlier and rejected, also before any screening: their strategies found 4 of 11 and 9 of 20 of their own trials. No abstract was read to choose.

**Search.** The MEDLINE strategy as printed, in PubMed, limited to records entered by 15 March 2024, the review's search date: **468 records**. PubMed does not recognise one term in it (`BCGbacile`, apparently a typing error in the review); it was left as printed. **10 of the 11 included trials are found**; Upton 2022 is not. Screening can only be judged on those 10.

**Pass mark, fixed in advance:** the AI suggestions (kept by Gemini or by Claude; "maybe" counts as kept) keep at least 95% of the included trials that the search found. With 10 trials this means all 10.

**Also reported, without a pass mark:**
- each AI alone;
- the share of records each would exclude;
- RoB 2 agreement with the review, per domain, on the three found trials with open full text in PMC that have the lowest PubMed IDs: Ramos-Martinez 2021 (34831403), Moorlag 2022 (35247264) and Ten Doesschate 2022 (35489606).

**Limits of this test.** The review rates all three of those trials low risk in every domain, so the RoB 2 comparison can show false alarms but not missed problems. One review on one question says little about other questions.

### Result of pass 1 (30 December 2026): failed

The two AI screeners together kept **9 of the 10** trials (90%). The pass mark was all 10. The mark stays as it was set.

| | Trials kept | Records kept (include or maybe) | Records it would leave out |
|---|---|---|---|
| Gemini alone | 9 of 10 | 61 of 468 | 407 (87%) |
| Claude alone (Sonnet, without Gemini's answers) | 9 of 10 | 28 of 468 | 440 (94%) |
| Kept by either | **9 of 10** | 65 of 468 | 403 (86%) |

**The trial both left out** is Ramos-Martinez 2021 (34831403), both times because it "did not test for COVID-19 infection". The abstract reports only antibodies and cytokines. The full text reports infections (9 with placebo, 14 with BCG) and two hospital admissions. The mistake is in the rule the screeners followed: an outcome missing from an abstract was read as an outcome not measured. Two AI readers did not protect against it, because both made the same mistake; two people following the same rule could too.

**What this means.** AI suggestions must not be used to leave out records unseen. In this tool they cannot: people decide every record.

**Changed afterwards:** at title and abstract, an outcome the abstract does not mention now makes a record "unsure", never "exclude". Whether that is enough is not shown yet: repeating this review would test the rule on the case it was written for, so it needs a different published review.

## A second published review, for the changed screening rule (chosen 30 December 2026)

Written and committed before any screening. Results are not yet in.

**Review:** Taylor, Kerrison, Herrmann and Stoffel. "Effectiveness of behavioural economics-based interventions to improve colorectal cancer screening participation: A rapid systematic review of randomised controlled trials". Preventive Medicine Reports 2022;26:101747. DOI 10.1016/j.pmedr.2022.101747, PMC8914541, CC BY 4.0. It includes 30 randomised trials.

**How it was chosen.** The same list of 150 articles, in the same order, going on from position 8, with the same conditions, except that RoB 2 per domain was not needed this time. Ten were checked:

| Position | Article | Outcome |
|---|---|---|
| 8 | PMC12734792 | 3 included trials |
| 9 | PMC11654421 | its PubMed strategy finds 7 of its 11 trials |
| 10 | PMC12477414 | no PubMed strategy printed, only a description of the terms |
| 11 | PMC8220855 | the strategy is in a supplement, not printed in the article |
| 12 | PMC11619856 | 1,228 records |
| 13 | PMC10052563 | 5 records |
| 14 | PMC12094062 | 119 records |
| 15 | PMC11646476 | 66 records |
| 16 | PMC12445534 | 163 records |
| 17 | PMC8914541 | **used** |

No abstract or full text of an included trial was read to choose.

**Search.** The last and widest of the three PubMed strings the review prints (it built its search by adding terms), in PubMed, limited to records entered by 31 May 2021, the month of the review's search: **560 records**. **20 of the 30 included trials are found**, matched by PubMed ID. Screening can only be judged on those 20.

**Pass mark, fixed in advance:** the AI suggestions (kept by Gemini or by Claude; "maybe" or "unsure" counts as kept) keep at least 95% of the included trials that the search found. With 20 trials this means at least 19.

**Also reported, without a pass mark:**
- each AI alone;
- the share of records each would exclude.

**Limits of this test.** The review is a rapid one on a screening-participation question, not a drug or treatment effect. Its strings carry no field tags, so PubMed's own term mapping, which may have changed since 2021, decides what they match; the search finds only two thirds of the review's trials.

### Result of the second test (30 December 2026): failed

With the changed rule the two AI screeners together kept **18 of the 20** trials (90%). The pass mark was 19.

| | Trials kept | Records kept (include or maybe) |
|---|---|---|
| Gemini alone | 18 of 20 | 35 of 556 |
| Claude alone (Sonnet, without Gemini's answers) | 18 of 20 | 26 of 560 |
| Kept by either | **18 of 20** | 37 of 560 |

Gemini gave no answer for 4 records in this run; none is an included trial.

**The two trials both left out:** Slater 2018 (29891726), because the effect of the incentive could not be separated from mail and patient navigation, and Coronado 2020 (32739569), because its abstract names no behavioural economics. Both are readings of the review's own exclusion rules on which its authors decided otherwise. No abstract was silent on an outcome here, so the changed rule was neither confirmed nor refuted. The screening instructions were not changed again: a rule fitted to each miss would only fit the past.

**A flaw of this run:** the Claude screener reported that a memory plugin had shown it the number of the published review. It said it did not open or use it; that cannot be checked.

**Both tests together:** 27 of 30 trials kept, 3 missed, each by both AIs at once. A second AI added no trial that the first had missed. Claude and Gemini are not two independent reviewers, and their suggestions must not decide what people do not look at.

## Later steps, tried for real (30 December 2026)

The steps after screening were run once on a published review (PMC11945481, BCG vaccination against COVID-19). **This tested the tool, not a review: the published review's decisions were typed into the sheets by script, and no person judged anything.** One outcome was assessed, COVID-19 infection.

**PRISMA numbers: right**, checked by an own count. 468 records in, 458 excluded, 10 sought, 2 not retrieved, 8 included. One of the published trials was not among the 468, a miss of the search.

**RoB 2 drafts:** equal to the review in **25 of 40** domains. In every difference the tool was stricter, often because the protocol and supplements are not in the text it reads. A person must check each draft.

**Two serious defects found, both fixed since:**
- Open full text was never downloaded for records found through PubMed or imports, so they were read as abstracts.
- A report with no risk of bias at all could be called a systematic review.

**Not tried:** ROBINS-I, GRADE, and the outcome hospitalisation.
