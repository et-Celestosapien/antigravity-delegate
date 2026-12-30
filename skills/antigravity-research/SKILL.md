---
name: antigravity-research
description: Quick evidence review, or a full systematic review (PRISMA 2020) screened by people, for any clinical, medical or scientific question whose answer rests on published studies, in the forms people type ("do X help patients with Y", "is A better than B", "which dose is better", "what does the evidence say about ...", "is there any data on ...", "find trials comparing ...", "summarise the literature on ..."), or a request for a systematic review or an evidence review. Load it before answering, even when the answer seems known, because numbers from memory have no source. Searches Europe PMC and the web, extracts results with Gemini through the Antigravity CLI, checks every number against the paper and writes a referenced summary with an evidence table. Not for coding, for reading or summarising PDFs the user already has (antigravity-digest), for a definition or a quick fact the user wants from general knowledge, or for a question about one patient.
---

# antigravity-research: Gemini searches and extracts, scripts check, Claude judges

## Quick or systematic: the user chooses
- **Quick evidence review** (this file): hours, two AI readers screen, one approval. The default for an everyday question. Never call it systematic.
- **Systematic review** (PRISMA 2020): a registered protocol, at least one subscription database the user searches, people decide on every record, bias and certainty. Weeks of the user's time. Follow `references/systematic.md`, not the steps below.

Ask which one when the user says "systematic review", "meta-analysis", "PRISMA", "PROSPERO" or says it is for publication; no meta-analysis is done either way. To resume, `systematic status <topic>` (scripts/systematic.mjs) says where a systematic review stands.

The user does not know these commands: run them yourself. `research` below means `node "<this skill's directory>/scripts/research.mjs"`, run from the user's project folder; everything is saved in `research/<topic>/` there. Never `cd` away from it. Read command output whole, never through `head`, `tail`, `cut` or `grep`, and every page of `list` (`--page`). Needs Node 22+, `agy` signed in, and `pdftotext` for supplied PDFs.

On Windows run these commands with the Bash tool and single-quote `--query`: Windows PowerShell 5.1 strips the double quotes inside a query.

## Before you start
- **Not clinical advice.** A question about one patient is not for this skill. A general question behind it can be reviewed.
- **Confidentiality.** Search terms go to Europe PMC and Google; the question, every record's abstract, the paper text and the summary's sentences go to Google. Remove patient identifiers (name, date of birth, record number, an unusual combination of details) before anything is written to the question file or a query. Never send the user's name or email.

## When the user sees the quota
The user cannot see command output, and what you write between two commands reaches them only as a one-line summary. Only a message that ends your turn arrives whole, so the table goes there. Copy it whole, its `Before` heading unchanged:
1. **Approval message** (step 4): at the top, the table `start` printed (a resumed review: the one `finish` prints). It shows the quota as it was before the work.
2. **Every other message that ends your turn while the review is unfinished**, such as while a command runs in the background: the same table.
3. **End of the last reply:** the before-and-after table the last `finish` prints. It closes the reply, with nothing after it.

The figures are Antigravity's own pools and show what is **left**: 100% is untouched, and its `claude` rows are not the user's Claude plan.

If the review stops early (low quota, a failure, the user cancels), run `finish` anyway: it prints the table even when `summary.md` is missing. End with that table.

## 1. Question
Write `question.json` (in `research/<topic>/`, or a temporary folder named by full path; `decisions.json` too): `question`, `population`, `intervention`, `comparison`, `outcomes`, `include`, `exclude`. Name the main outcomes; you check them at the end. Choose a short topic name (lower case, digits, hyphens).
```
research start <topic> --question <question.json>
```
Keep the quota table it prints for the approval message. "quota unavailable": say that there instead. If the review already exists, do not `start`: resume it (see "If it stops midway"). If the question or a rule changes, start a new topic: suggestions and decisions belong to the old one.

## 2. Search
```
research search <topic> --query '<Europe PMC query>' [--max 100]
```
A good query joins one bracket per concept with `AND`, synonyms inside it with `OR` (both spellings, abbreviations), and uses `TITLE:`, `ABSTRACT:` and `PUB_TYPE:`. Example, preoperative chemoradiotherapy against perioperative chemotherapy in oesophageal cancer:
```
(TITLE:esophageal OR TITLE:oesophageal OR TITLE:"esophagogastric junction" OR TITLE:"oesophagogastric junction") AND (ABSTRACT:chemoradiotherapy OR ABSTRACT:chemoradiation) AND (ABSTRACT:"perioperative chemotherapy" OR ABSTRACT:FLOT) AND PUB_TYPE:"Randomized Controlled Trial"
```
Then name a key trial you know should be there (here ESOPEC) and look for it in `research list`. If it is missing, or there are few hits, widen: drop `PUB_TYPE`, replace `TITLE:`/`ABSTRACT:` with plain terms, add synonyms, or remove the least essential concept. If the reply says `cut off`, raise `--max` (up to 500) or narrow; a cut-off query you replace with a narrower one stays listed as open, which blocks nothing. Run more than one query when one cannot cover the question (another for systematic reviews, one per comparator).

Then, in this order:
1. `research websearch <topic>`: one Gemini worker looks for what was missed; a few minutes. Only papers a database confirms are added. If some lookups failed, run it again.
2. For the key papers, follow their reference lists and citations. `--match` keeps titles containing any of the words:
   ```
   research cited <topic> --paper <id> --match 'chemoradio perioperative FLOT'
   ```
3. Chase every useful name in `also_seen` (trials the web search saw but did not list; `screen` repeats those still missing) with its own `search`, such as `--query 'TITLE:"TOPGEAR" OR ABSTRACT:"TOPGEAR"'`.

A paper no database confirms is not cited. Tell the user about important ones.

## 3. Screen
Two readers screen: Gemini first, then you. When the searches are done, run this in the background (25 records a worker; rerunning continues, and reads only records added since):
```
research suggest <topic>
```
Then read `research list <topic>` whole. Each line shows Gemini's `in`, `?` or `out` with its reason and trial, suggested `in` first, plus flags and possible same trials.
- Decide every `in` and `?` paper yourself: read its abstract (`research list <topic> --paper <id>`).
- Look through the `out` list for mistakes, such as a relevant trial, its secondary report, or one left out only because its abstract does not mention the outcome (the paper may); read the abstract of any in doubt. Gemini can be wrong.

Look at each flag:
- `asked for: ...` (a title note): the identifier led to a paper with a slightly different title. Make sure it is the paper meant, not a protocol, erratum or secondary report.
- `preprint`: not peer reviewed; say so wherever you use it.
- `image tables: N` (appears after `fetch`): those tables are not in the text. A result that may be in them is missing, not absent from the study.
- Same trial: give all its reports one `group` (registration number or trial name), so patients are not counted twice. `same trial` only sees registration numbers printed in a title or abstract, so also match by trial name and authors. Prefer the main report; keep later follow-up in the same group.

At most 30 included; a reason names the rule broken. When more than 30 qualify, keep each trial's main report and the reports on the outcomes asked about, write "over the limit of 30: " and what the paper covers as the reason for the rest, and give their number under Limits. Write decisions only for the `in` and `?` papers and for the `out` papers you overrule, then let `--rest` exclude the other `out` papers with Gemini's reasons:
```
research screen <topic> --decisions <decisions.json> --rest
[{ "id": "MED-1", "include": true, "reason": "randomised comparison", "group": "ESOPEC" },
 { "id": "MED-2", "include": false, "reason": "single arm" }]
```
The main report of a randomised trial that Gemini did not suggest out needs a reason no other excluded paper has: say what rules out that trial. Secondary reports, protocols and reviews may share one, such as "secondary analysis, main report included"; never reword a reason only to make it different. Deal with what the reply lists as `open`: `toDecide`, and `trialsNotCovered` (relevant trials with no included paper: search for the main report, or tell the user why there is none).

## 4. Approval (once)
Before `fetch`, send one message with the quota table, the question and rules, the included papers (title, year, why), the relevant-looking trials left out on a reading of a rule rather than a clear breach (title and reason, so that the user can overrule), how many records were found and excluded (`totals` in the last `screen` reply; do not count yourself) and the main reasons, and **how many will be downloaded** (included papers flagged `open access`; the rest are abstract only). Say that their text goes to Google. Wait for a yes, and apply changes to the papers with `screen`. This is the only approval needed; if the user later adds papers, say how many more will be downloaded.

## 5. Fetch
```
research fetch <topic>
```
`abstract` and `none` come with a link: give these to the user, who may supply a PDF. `none` has no text and cannot be extracted. A download that fails: run `fetch` again; if it keeps failing, ask for the PDF or exclude the paper with that reason.

A supplied PDF (paywalled paper):
```
research fetch <topic> --paper <id> --file <paper.pdf|paper.txt>
```
This puts its text into the review. A `note` that the title is not near the start means it may be another paper: check, and attach the right file. A PDF text layer can lose symbols (µ, ≥) and table columns, so check its doses and tables against the PDF with the skill `antigravity-delegate:antigravity-digest`, and give the page in that paper's entry under References. A number the text layer garbled cannot be verified: leave it out and point the user to the page. Never edit the files in `papers/`; the checks compare against them.

## 6. Extract
```
research extract <topic>
```
Up to three Gemini workers, one paper each. Each line reports how many facts passed the check and which failed. `extract` and `audit` (step 9) can take over 10 minutes for 25 papers: run them in the background with the longest timeout; rerunning continues where it stopped.
- A failed worker: run `extract` again; finished papers are not redone. To redo one, delete `extract/<id>.json`. A form `made with an older form` is redone by `extract` by itself, and edits made in it by hand are lost.
- Gemini quota under 10%: nothing new starts (`websearch` too). Stop, tell the user when it resets, and that the same command will continue.

## 7. Read
A quote can be copied correctly and still be read wrongly, and the script cannot tell. So before writing, open `papers/<id>.txt` and read the passage for:
- every result on a main outcome of the question, and every result with `"main": true` (the trial's own primary outcome), in `extract/<id>.json`;
- every fact with `"corrected": true` (it failed the first time, and the worker supplied a new one);
- every main outcome given as "Not reported", or missing from the form: look for it in the paper;
- every failed fact that matters.

Check the arm, the direction (which group did better), the timepoint, the population (each result's `population`: randomised, treated, resected, matched, subgroup), negation ("not significant"), units, and "less than" or "at least" written in words. If a form is wrong or incomplete, edit `extract/<id>.json` (value and an exact quote; outcome, timepoint, comparison and population are plain text), then:
```
research verify <topic>
```

## 8. Write
```
research tables <topic>
```
writes `studies.md`, `evidence.csv`, `excluded.csv`, `references.md` and `search-log.md` (`finish` rewrites them). Then write `research/<topic>/summary.md` from `studies.md`, which holds each trial's design, completion, arms, all results (primary ones labelled) with their populations, harms and limitations, verified values only:
```
# Quick evidence review: <topic>
## Question
## Short answer
## What the studies show
## Disagreements
## Limits
Draft: verify before clinical use.
## References
```
- What the studies show: per trial group, design, patients, results with intervals and p-values, harms. Mark preprint and abstract-only evidence.
- Disagreements: side by side, each with its source. Do not pool or average.
- Limits: quick review, not systematic; Europe PMC and one web search only; screening by two AI readers (Claude and Gemini), not by people; in two tests against published reviews such readers left out 3 of 30 eligible trials, so relevant trials may be missing; papers read as abstract only, not extracted, or with missing tables. Every included paper is used in the text or named here with the reason.
- References: copy the entries of `references.md` unchanged, with their numbers; you may add to the end of one (a page).

What a trial did and did not show:
- "No difference" only when the trial was completed and powered for that question. Otherwise "did not show a difference", with the reason (stopped early, target not reached, non-inferiority not established, a secondary outcome).
- For each randomised trial give its harms and any early stopping.
- The Short answer covers every main outcome of the question, harms included, and names the trials that did not show a benefit beside those that did. An outcome no paper reports is named as such.
- Every effect size names its outcome and, when the paper gives it, the follow-up in the same sentence. Call a trial small only with its number of patients.
- A subgroup result carries its interaction test and the number of studies or patients behind it. Before you write that a treatment harms or fails a subgroup, compare it with the counts per arm in the paper; if they disagree or are missing, say so or leave it out.
- A result that is not of all randomised patients says whose it is (resected, matched, subgroup).
- A pooled result carries the population it pooled (histology, site): never "across histologies" from an analysis of one.
- No superlative such as "the only" or "the largest" unless a paper says so.

The check:
- **Every sentence that states a result or a conclusion needs a citation mark**, in the Short answer too, using the numbers in `references.md`. Only cited sentences are audited.
- A cited sentence may hold only numbers from the cited paper's verified facts, and its year. Give one study's numbers per sentence: with two marks, the check cannot tell which study a number belongs to. This review's counts (searches, records found, excluded, included) and numbers that are only in the question go in a sentence without a mark.
- A heading states no result: no citation mark, and no number but a label, a year of a paper, or one an uncited sentence could hold.
- A timepoint or dose that `finish` does not accept is usually missing from the quote: check it in the paper, extend the quote in the form to include it, then `verify`.
- Write numbers as the papers print them: no calculated differences, conversions or rounding. Never spell a result in words to get past the check.
- Square brackets are for citation marks only, such as [1], [2, 3] or [1-3].
- Keep search dates out; they are in `search-log.md`.

## 9. Check
```
research finish <topic>
research audit <topic>
research finish <topic>
```
1. `finish` rewrites the files of step 8, then checks the numbers, the headings and the reference entries. Fix the summary (or the form, then `verify`) and rerun until it is clean. It does not show that a sentence says what the paper says.
2. `audit`: for each cited paper one Gemini worker judges the sentences that cite it and names up to 2 omissions. It prints what is not plainly supported, by summary line. Each worker sees one paper only, so check sentences that compare or count studies ("the one trial that ...", "all trials ...") against `studies.md` yourself.
3. Judge each finding and omission against the passage in `papers/<id>.txt`: Gemini can be wrong, and `Quote not found` means it may have made the passage up. Correct the summary where the paper bears it out.
4. `finish` again, until it is clean. Its other lines are not failures, and each needs a look: an `audit finding still open`; a sentence `not cited, so not audited` outside Question and Limits (cite it if it states a result or conclusion); sentences not yet audited (run `audit` again: only changed sentences are judged); included papers never cited (use them or name them under Limits).

Every audit finding still listed is either corrected or explained in the last reply. The last reply gives the short answer, the file locations, what could not be verified or read, that it is a draft to verify before clinical use, and then the quota table from the last `finish`, last.

## If it stops midway
Run the same command again: state is saved and finished papers are kept. In a new session, run `research finish <topic>` first and send its quota table (it works without `summary.md`, and its problems can wait), then `research list <topic>`, and continue from where it stopped.
