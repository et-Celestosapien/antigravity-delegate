# antigravity-research: design (approved 2026-12-25)

**Why.** The reading skill (`antigravity-digest`) only handles PDFs the owner already has. The owner, who works on clinical questions, wants to ask one and get structured, sourced evidence, with Antigravity doing the heavy searching and reading and Claude doing the judging.

**Decided by the owner.** Quick evidence review first, then a full systematic review. Antigravity searches the web, summarises in a fixed structure, and open-access papers are fetched. Quota is shown as a table before and after.

**Goals.** Every number in the output traces to a sentence or table row in a named paper. Triggers from a plain question; no need to name the skill. Works on Windows, macOS and Linux.
**Non-goals.** Clinical advice about a patient. Getting round paywalls. Pooling results statistically (stage 2 exports data ready for RevMan or R). Adding this to the Lite edition, which cannot contain scripts.
**Must never happen.** Patient information in a search or packet. A paper cited that no database confirms. An unverified number shown as fact. "Systematic review" used for a stage 1 result. An AI decision recorded as a human one.

## Approaches
1. Antigravity does everything: simplest, but answers rest on search summaries. In testing, 1 of 4 quotes and two p-values were not in the abstract.
2. **Split the work, with scripts checking facts** (picked): each part does what it tested well at.
3. Claude does everything: reliable, but spends the Claude quota this plugin exists to save.

## What testing showed (one question, agy 1.6.4)
- Web search found 4 real papers, but missed trials named in its own queries. It cannot open pages or download.
- Extraction from one full paper: 40 of 40 quotes verbatim, 65 s, about 64,000 tokens. One paper is not proof; the tests below repeat it.
- Answer without an account: Europe PMC (search, full text, reference and citation lists, retraction labels), PubMed, ClinicalTrials.gov, Crossref. OpenAlex wants a registered email, so it is not used.

## Stage 1: quick evidence review (version 0.6.0)
Up to 30 papers. Everything goes in `research/<topic>/` in the current project.

1. **Question.** Claude writes the population, intervention, comparison, outcomes and include/exclude rules, and refuses patient identifiers. Shows the **quota table (before)**.
2. **Search.** A script queries Europe PMC and saves the exact query, date and hit count. One Antigravity worker searches the web for what was missed. Claude also follows the references and citations of the key papers.
3. **Confirm.** Each paper is matched to a database record by DOI, PubMed ID or title. No match: dropped and listed. Retracted: excluded and listed. Preprints are labelled. Reports of the same trial are grouped by registration number, so patients are not counted twice.
4. **Choose.** Claude picks papers against the rules and gives a reason for each exclusion. The owner sees the question, the list and how many papers will be downloaded, and approves once.
5. **Fetch.** Open-access full text comes from Europe PMC as structured text, which keeps tables and symbols. Paywalled papers are marked "abstract only" with a link. A PDF the owner supplies goes through `antigravity-digest`.
6. **Extract.** Up to three workers, one paper each, no shell commands. Fixed form: design, patients, arms, dose and schedule, outcomes with effect size, interval and p-value, side effects, follow-up, funding, limitations. Each result carries a verbatim quote or table row. "Not reported" is a valid answer. "Abstract only" papers are extracted from, and checked against, the abstract, and stay labelled in every table.
7. **Verify.** A script checks that each quote is in the paper and each number is in its quote. One retry naming the failures, then Claude reads that passage. What still fails is shown as "unverified", never as a value.
8. **Write.** Claude reads the source passage for every main-outcome result, because a verbatim quote can still be misread. It then compares studies and shows disagreements side by side. Ends with the **quota table (after)**.

**Outputs:** `summary.md` (with references, limits and "draft: verify before clinical use"), `evidence.csv`, `excluded.csv`, `papers/` (kept out of git), `search-log.md`.

**If it stops midway** (quota, network), finished papers are kept and the same command continues. No new paper starts when Gemini quota is low.

## Stage 2: full systematic review (version 0.7.0)
Builds on the stage 1 folder and steps. Starts only after stage 1 passes its tests.

- **Protocol first.** Claude drafts it with the search strategy; the owner registers it (PROSPERO). Later changes are logged with a reason.
- **More sources.** Adds PubMed and ClinicalTrials.gov. Embase, Cochrane CENTRAL, Scopus and Web of Science need a subscription, so the owner exports from them and the script imports the file (RIS or PubMed format). No limit of 30.
- **Duplicates** removed by DOI, PubMed ID, then title, year and first author. Uncertain pairs are listed, not merged.
- **Screening.** Two passes: title/abstract, then full text. Antigravity and Claude each give a suggestion without seeing the other's. Two human reviewers record their own decisions in a spreadsheet; disagreements are settled by them. AI suggestions sit in separate columns and never fill a human one.
- **Risk of bias.** Draft answers with quotes using RoB 2 (randomised) or ROBINS-I (non-randomised). A human confirms each judgement.
- **Certainty.** Draft GRADE table, confirmed by a human.
- **Report.** PRISMA 2020 flow diagram counted from the recorded decisions, PRISMA checklist, full search strategies, analysis-ready data file, and a statement of how AI was used.

It stops at each human step and says exactly what is waiting.

## Parts (Node 22+, standard library only)
New `skills/antigravity-research/`: `SKILL.md`; `scripts/` for search and confirm, fetch, extract, verify and tables; the extraction form; tests. Quota and model choice are reused from `agy-run.mjs`. Stage 2 adds import, duplicates, screening and PRISMA scripts plus reference pages for the bias tools.
Also changed: the automatic-use hook gains one line sending literature questions here; `antigravity-digest` points here for finding papers and has its outdated agy notes re-checked; README and version.

Spreadsheet files open correctly in Excel (accents, symbols), and text from papers cannot run as a formula. Text inside papers is treated as data, never as instructions.

## Tests
- Scripts: saved database replies, so tests need no network. Cases include a paper with no match, a retraction, two reports of one trial, an altered number, a quote with odd spacing or symbols, a paper with no full text, and an interrupted run.
- **Stage 1, real run:** the oesophageal radiotherapy question, plus one outside oncology. Pass: every citation confirmed, no unverified number shown as fact, both quota tables shown, and all trials on a list written beforehand are found or explained. Repeat extraction on at least 10 papers and report the error rate.
- **Stage 2, real run:** repeat a published systematic review and compare. Pass: AI suggestions keep at least 95% of the studies it included, and the PRISMA numbers add up. Report the result even if it fails.

## Calls made here, open to change
- Two human reviewers for stage 2, as publication normally expects. With one, the report says so.
- Screening happens in a spreadsheet, not a new app.
- Work stays on the `research-skill` branch. Nothing reaches `main` while the directory appeal is open.
