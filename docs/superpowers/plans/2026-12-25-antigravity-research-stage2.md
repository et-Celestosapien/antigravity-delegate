# antigravity-research, stage 2 (full systematic review) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take a clinical question from protocol to a PRISMA 2020 report, with AI suggestions beside, and never in place of, the decisions of human reviewers.

**Architecture:** A review started with `--systematic` uses the stage 1 folder, `review.json` and commands, plus a second script, `systematic.mjs`, for what stage 1 lacks: protocol, more sources, duplicates, screening sheets, bias and certainty drafts, PRISMA. Human decisions enter only by importing a CSV sheet that a person filled in. Every step that waits for a person ends the command and says what is waiting.

**Tech Stack:** Node 22+ standard library, `node --test`, agy 1.6.4, Europe PMC REST, NCBI E-utilities, ClinicalTrials.gov API v2.

**Spec:** `docs/superpowers/specs/2026-12-25-antigravity-research-design.md`, section "Stage 2". Starts only after stage 1's final review is clean and its real runs pass.

## Global Constraints

- Everything in stage 1's Global Constraints, except the limit of 30 papers, which does not apply to a systematic review.
- An AI decision is never recorded as a human one. AI suggestions sit in their own columns; an empty human cell stays empty and counts as undecided.
- Antigravity and Claude screen without seeing each other's suggestions.
- Uncertain duplicates are listed, never merged by the script.
- PRISMA numbers are counted from recorded decisions, never typed in.
- "Systematic review" may be used only when the protocol exists, at least two databases were searched and people screened every record. One human reviewer: the report says so.
- NCBI allows 3 requests a second without a key. Send no name, email or key.
- RoB 2 and ROBINS-I are licensed CC BY-NC-ND: describe each question in our own words with its official number and link to the official tool; copy no official wording. The PRISMA 2020 checklist is CC BY 4.0: name the source.
- Tests use no network: `PUBMED_BASE` and `CTGOV_BASE` point at a local server like `EPMC_BASE`.

## Review Focus

1. A sheet saved by Excel in a European locale (semicolons, UTF-16 or Windows-1252, dates in the ID column) must import correctly or be refused, never half-read (Task 3).
2. Rows sorted, filtered or deleted in the sheet must not move a decision to another record (Task 3).
3. A conference abstract and its later full paper share title words but are different reports: list as uncertain, do not merge (Task 2).
4. Re-running a search after screening must keep all human decisions and show the new records as undecided (Tasks 1 and 3).
5. An export of 5,000 RIS records with odd line endings and repeated tags must import in seconds without losing records (Task 1).

## Files

All under `skills/antigravity-research/`.

| File | Job |
|---|---|
| `scripts/sources.mjs` | PubMed and ClinicalTrials.gov requests; RIS and PubMed-format parsing |
| `scripts/duplicates.mjs` | certain and uncertain duplicates |
| `scripts/sheets.mjs` | CSV parsing, screening and judgement sheets out and in |
| `scripts/prisma.mjs` | counts, flow diagram (SVG), checklist |
| `scripts/judgements.mjs` | RoB 2, ROBINS-I and GRADE drafts by worker |
| `scripts/systematic.mjs` | the commands |
| `references/systematic.md` | the workflow Claude follows; SKILL.md only points to it |
| `references/rob2.md`, `robins-i.md`, `grade.md`, `prisma-checklist.md` | what each question asks, in our words, with official numbers and links |

---

### Task 1: More sources

**Files:** create `scripts/sources.mjs`, `scripts/systematic.mjs`, `tests/sources.test.mjs`, fixtures from real replies; modify `scripts/research.mjs` (`start --systematic`, no 30 limit).

**Interfaces:**
- Consumes: `load`, `save`, `add` from `research.mjs` (export `add`).
- Produces: `searchPubmed(query, max) -> { hits, records }`, `searchTrials(query, max) -> { hits, records }`, `parseExport(text) -> { records, skipped: [{ line, why }] }` (format detected: `TY  -` is RIS, `PMID-` is PubMed). Records have stage 1's shape plus `source` and `sources: [{ name, id }]`. Ids: `MED-<pmid>` when there is a PubMed ID, so Europe PMC and PubMed records meet; `CT-<nct>` for registry entries; `IMP-<first 12 hex digits of sha256 of doi, or title|year|first author>` otherwise.
- Commands: `systematic search <topic> --source pubmed|trials --query <q> [--max 10000]`, `systematic import <topic> --file <export> --database "<name>" --query <q> --date <yyyy-mm-dd>`.

- [ ] Tests first: PubMed `esearch` + `efetch` (`rettype=medline`) paged by 200 with `WebEnv`; continuation lines joined; `LID`/`AID` with `[doi]`; `SI` registration numbers; `PT Retracted Publication` sets `retracted`. ClinicalTrials.gov paged by `nextPageToken`; `hasResults`, status, enrolment and `referencesModule` PubMed IDs kept. RIS with CRLF, lone CR, BOM, repeated `AU`/`KW`, `T1` or `TI`, `DO` with a URL prefix, a record without `ER`. 5,000 records under 5 seconds. A search repeated after screening keeps `status`, `suggestion` and `human`. `import` without `--query` and `--date` is refused: PRISMA needs them.
- [ ] Implement, run `node --test "skills/antigravity-research/tests/*.test.mjs"`: all pass. Commit `feat: PubMed, ClinicalTrials.gov and database exports`.

### Task 2: Duplicates

**Files:** create `scripts/duplicates.mjs`, `tests/duplicates.test.mjs`; modify `systematic.mjs`.

**Interfaces:**
- Produces: `findDuplicates(records) -> { certain: [[keepId, dropId, why]], uncertain: [[idA, idB, why]] }`. Command `systematic dedupe <topic> [--merge <idA>,<idB>] [--keep-both <idA>,<idB>]`. A dropped record stays in `review.json` with `duplicateOf` and passes its `sources`, abstract and identifiers to the kept one.

- [ ] Tests first: same DOI in different case or with URL prefix: certain. Same PubMed ID: certain. Same normalised title, year within 1 and first author's surname, neither with a conflicting DOI or PubMed ID: certain. Same title but conflicting DOI, different year by more than 1, or missing author: uncertain. Conference abstract against full paper: uncertain. "preserved" against "reduced" titles: no pair. Registry entry against its paper: never a duplicate, but the same `group`. Running twice changes nothing. An answered pair is not asked again. 10,000 records under 10 seconds (index by key, no all-pairs loop).
- [ ] Implement, test, commit `feat: duplicates merged when certain, listed when not`.

### Task 3: Two-pass screening with people

**Files:** create `scripts/sheets.mjs`, `tests/sheets.test.mjs`; modify `systematic.mjs`, `research.mjs` (`list` hides Gemini's suggestion until Claude's is saved, in systematic reviews), `workers.mjs` (`suggestRecords` also reads full text for pass 2).

**Interfaces:**
- Produces: `parseCsv(buffer) -> rows` (separator and encoding detected), `screeningSheet(review, pass) -> csv`, `readSheet(review, pass, reviewer, rows) -> { decisions, problems }`.
- Commands: `systematic suggest <topic> --pass 1|2 --by claude --decisions <file>` (Gemini's come from `research suggest`), `systematic sheet <topic> --pass 1|2 --reviewer <initials> [--with-ai]`, `systematic collect <topic> --pass 1|2 --reviewer <initials> --file <csv>`, `systematic agree <topic> --pass 1|2 [--file <csv>]`.
- Record: `human: { 1: { AB: { verdict, reason, at } }, 2: {...} }`, `agreed: { 1: { verdict, reason, by } }`.

- [ ] Tests first. The sheet has id, title, year, abstract, link, `decision`, `reason`, and AI columns only with `--with-ai`; default is without, so that people are not steered. `collect` accepts include, exclude, maybe in any case; an empty cell is undecided; unknown ids, repeated ids, unknown words and an exclusion without a reason at pass 2 are problems, and then nothing is saved. Matching is by id only. Semicolon, tab, UTF-16 and Windows-1252 files give the same result as the original; an id column changed by Excel is refused with the row number. Formula characters are escaped on the way out and unescaped on the way in. `agree` settles equal decisions, prints Cohen's kappa for two reviewers, and writes a sheet of disagreements whose `decision` column a person fills in. With one reviewer it says so and settles by that reviewer. No path from an AI suggestion to `human` or `agreed` (a test searches the saved file after every AI command). Pass 2 lists only records agreed as include or maybe at pass 1.
- [ ] Implement, test, commit `feat: screening sheets for human reviewers, AI suggestions kept apart`.

### Task 4: Risk of bias and certainty

**Files:** create `scripts/judgements.mjs`, `references/rob2.md`, `robins-i.md`, `grade.md`, `tests/judgements.test.mjs`; modify `systematic.mjs`.

**Interfaces:**
- Consumes: `ask`, `lanes`, `quoteFault`, `parseCsv`.
- Produces: commands `systematic bias <topic> --tool rob2|robins-i --outcome "<outcome>"`, `systematic grade <topic> --outcome "<outcome>"`, `systematic confirm <topic> --file <csv> --reviewer <initials>`. RoB 2: 22 signalling questions (1.1-1.3, 2.1-2.7, 3.1-3.4, 4.1-4.5, 5.1-5.3), five domains and overall, effect of assignment. ROBINS-I: seven domains and overall.

- [ ] Tests first: each draft answer carries a quote that `quoteFault` accepts, otherwise it shows "quote not found"; answers limited to the tool's own set (yes, probably yes, probably no, no, no information); an abstract-only paper gets "no information" and is flagged as needing the full text; domain judgement follows the tool's published algorithm, computed by script from the answers; every sheet row says "AI draft" until `confirm` brings a person's judgement; `prisma` and `report` refuse unconfirmed judgements. GRADE: five reasons to rate down and three to rate up, start level by design, no level without a confirmed risk of bias.
- [ ] The implementer checks the algorithms against the official guidance online and notes the page used in each reference file. Implement, test, commit `feat: risk of bias and certainty drafts that a person confirms`.

### Task 5: PRISMA and report

**Files:** create `scripts/prisma.mjs`, `references/prisma-checklist.md`, `tests/prisma.test.mjs`; modify `systematic.mjs`.

**Interfaces:**
- Produces: `counts(review) -> { identified: { <source>: n }, duplicates, screened, excludedPass1, sought, notRetrieved, assessed, excludedPass2: { <reason>: n }, reports, studies }`. Command `systematic report <topic>`: `prisma.svg`, `prisma.csv`, `checklist.md`, `searches.md` (every query as run, source, date, hits), `data.csv` (one row per study, arm, outcome and timepoint, for RevMan or R), `ai-use.md`.

- [ ] Tests first: identified − duplicates = screened; screened − excluded = sought; sought − not retrieved = assessed; assessed − excluded = included; any mismatch or undecided record stops the command and names the records. Registry entries counted as registers, web search and citation chasing in the "other methods" column. Studies counted by `group`, reports by record. SVG text escaped, long reasons wrapped. `data.csv` holds verified values only, and mean/SD, events/total and effect/interval in separate columns, empty when not reported.
- [ ] `ai-use.md` states which model screened, extracted and drafted, what people decided, and what no person checked. Implement, test, commit `feat: PRISMA 2020 report counted from recorded decisions`.

### Task 6: Protocol and workflow

**Files:** create `references/systematic.md`; modify `SKILL.md`, `systematic.mjs`, `README.md`, `PRIVACY.md`, `.claude-plugin/plugin.json` (0.7.0, hosts `eutils.ncbi.nlm.nih.gov`, `clinicaltrials.gov`), hook test if its text changes.

- [ ] `systematic protocol <topic> --file <protocol.md>` stores the protocol and its hash; `systematic amend <topic> --file <protocol.md> --reason "<why>"` logs date, reason and a diff; screening before a protocol is refused. `systematic status <topic>` prints the step reached and exactly what waits for whom.
- [ ] `references/systematic.md`: protocol (PROSPERO fields; the user registers it), strategies per database for the user to run in Embase, CENTRAL, Scopus and Web of Science, import, dedupe, screening, full texts, extraction, bias, certainty, report. Quota tables as in SKILL.md at every message that ends a session. SKILL.md: replace "this version makes a quick evidence review only" with the choice between the two and a pointer; stay under 200 lines.
- [ ] Tests for the commands, `claude plugin validate --strict .`, commit `feat: systematic review workflow`.

### Task 7: Real test against a published review

- [ ] Before any run, write into `docs/research-evaluation.md`: a published, open-access systematic review with a listed search strategy, 10 to 40 included studies and at most 3,000 records from PubMed; its included studies with PubMed IDs; the pass mark (AI suggestions keep at least 95% of the included studies that the search retrieved).
- [ ] Run its PubMed strategy limited to its search date, dedupe, both AI screeners at pass 1. Report: records, included studies retrieved, kept by Gemini, by Claude, by either, and the share of records each would exclude. No human decisions are made up: PRISMA is tested on a copy marked as a test, using the published review's own decisions.
- [ ] Draft RoB 2 for three trials the review rated and compare domain by domain. Report agreement, not a pass mark.
- [ ] Write the results in, failures included. Commit.
