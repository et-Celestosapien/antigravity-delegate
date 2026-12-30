# Systematic review, from protocol to PRISMA 2020 report

For Claude, working with a clinician who need not know any programming. You run every command and explain in plain words. `research` and `systematic` below mean `node "<skill directory>/scripts/research.mjs"` and `node "<skill directory>/scripts/systematic.mjs"`, run from the user's project folder as in SKILL.md. SKILL.md's rules on confidentiality, the Bash tool, reading output whole and the quota table apply here too.

## Rules that do not bend
- **People decide** on every record, every risk-of-bias judgement and every certainty rating. You and Gemini only suggest and draft. Never fill in a person's decision, reason or judgement cell, never suggest what to type in a sheet, and never use initials for yourself.
- **Two independent reviewers** are the standard, each with their own sheet, neither seeing the other's answers. One reviewer is possible; tell the user the report will say so.
- **The user registers the protocol** (PROSPERO) and **runs the subscription databases** (Embase, CENTRAL, Scopus, Web of Science). You cannot.
- **No meta-analysis** is done: nothing is pooled, converted or calculated.
- **Never enter patient identifiers**, in the question, a query, a sheet or a reason.
- Call it a systematic review only if `report` does.

## Where are we?
```
systematic status <topic>
```
Run it at the start of every session and after every step a person finishes. It changes nothing and calls no model. For each step it lists what is done, who is waited for (`Claude`, `the user`, a reviewer's initials, `the reviewers`) and the next command; `optional` items hold nothing up. `report.refusedBecause` is what `report` would say now. Do what waits for you, then stop, tell the user in plain words what waits for them and how to do it, and send the quota table (`research finish <topic>` prints it; without a `summary.md` its complaint about that file is expected).

## 1. Question and protocol
Ask the user, a few questions at a time:
- population, intervention or exposure, comparator, outcomes (main ones first, with time points), study designs;
- inclusion and exclusion criteria, years and languages, and why the review is needed;
- who the two reviewers are (initials), and whether they will see AI suggestions while screening (better not);
- for non-randomised studies, the confounders that matter.

Write `question.json` as in SKILL.md, with `outcomes` as a list and, for non-randomised studies, `confounders` as a list:
```
research start <topic> --question <question.json> --systematic
```
Then draft `protocol.md` with the user. Cover what PROSPERO asks for, in your own words: title, review question, eligibility criteria, information sources and search strategy, selection and data collection process, outcomes, risk-of-bias tool, synthesis plan, certainty assessment, timeline, team, funding and competing interests. Leave unknown items to the user; invent nothing. The user checks the form's current fields and registers at https://www.crd.york.ac.uk/prospero/ before screening starts, if they can.
```
systematic protocol <topic> --file <protocol.md>
```
It stores a copy with date and hash. AI suggestions, sheets, `collect`, `bias`, `grade` and `confirm` are refused until then. A second `protocol` is refused; every change is an amendment, given as a new file:
```
systematic amend <topic> --file <new protocol.md> --reason "<why>"
```
Every version and a `.diff` are kept, and the report lists them (item 24c). After screening began an amendment is still allowed and is marked so: say this to the user before amending. An older review that already has decisions but no protocol: store it now; decisions are kept and the report says it came late.

**Changed criteria after records were decided.** `status` cannot see this: decided records stay decided. Ask the user which passes it touches, then give each reviewer a **full** sheet, without `--new` (`systematic sheet <topic> --pass 1 --reviewer <initials>`). It holds their earlier answers; they change what the new criteria change and leave the rest, save, and you `collect` and `agree` again. A changed verdict replaces the earlier stored answer (the earlier sheet files stay in the folder) and reopens that record's agreement. An emptied cell keeps the old answer.

## 2. Search
At least two databases are needed. **Europe PMC and PubMed count as one**, both hold MEDLINE; CENTRAL under any of its names (Cochrane Library) is one; a trial register is not a database. So the user must run at least one of Embase, CENTRAL, Scopus or Web of Science (or another database) and give you the export.

What you can search:
```
research search <topic> --query '<Europe PMC query>' [--max 500]
systematic search <topic> --source pubmed --query '<PubMed query>' [--max 10000]
systematic search <topic> --source trials --query '<ClinicalTrials.gov terms>'
research websearch <topic>
research cited <topic> --paper <id> --match '<words>'
```
If a reply says it was cut off, raise `--max` or narrow the query.

For each database the user runs, **write its own strategy** in its own syntax (Emtree and `:ti,ab` for Embase, MeSH and `:ti,ab,kw` for CENTRAL, `TITLE-ABS-KEY` for Scopus, `TS=` for Web of Science). Say every time: this strategy is a draft that a medical librarian, or the user, must check before use. Ask the user to export **all** results with abstracts as **RIS** (PubMed format also works; not CSV or Excel), and to tell you the day they searched.
```
systematic import <topic> --file <export> --database "<name>" --query "<strategy exactly as run>" --date <yyyy-mm-dd>
```
Check the `records` count against the number the user saw, and report anything under `skipped`.

## 3. Duplicates
After **all** searches and imports:
```
systematic dedupe <topic>
```
Certain duplicates are merged. Uncertain pairs are listed, also in `duplicates.md`: show each pair to the user and let them say. A conference abstract and the later full paper are two reports. A merge keeps what either copy has: a supplied PDF or full text is used over an abstract (`--keep-both` undoes it), and a "not retrieved" mark stays while no copy has a full text or full-text verdicts that still count. Pass on what the reply says: `setAsideUnderMark` (these reviewers' verdicts on a copy are kept but do not count while the record is marked; if the paper was read, run `undoMark` and they judge it again), `markRemoved` (run its `next` if it has one), `otherTexts` (the copies hold different texts: ask the user which is right, and attach that one with `fetch --file`), `extractionSetAside` (a form made from the earlier text, renamed: copy any hand corrections over) and `judgedOnAnotherText` (see section 6).
```
systematic dedupe <topic> --merge <idA>,<idB>
systematic dedupe <topic> --keep-both <idA>,<idB>
systematic dedupe <topic> --keep-both <group>
```
Add `--reviewer <initials>` with the initials of the person who answered, never yours; without it the report says by whom was not recorded.

## 4. Screening, pass 1: title and abstract
**Suggestions** (optional help, never decisions). Tell the user before they rely on them: in two tests against published reviews Gemini and Claude together left out 3 of 30 eligible trials, always both the same ones. So nobody may skip a record because both say exclude, and AI never stands in for the second reviewer.
1. `research suggest <topic>`: Gemini's view; run it in the background.
2. Your own, written before you have seen Gemini's (`research list` hides Gemini's until yours is saved). Read `research list <topic>` and `research list <topic> --paper <id>`, then:
```
systematic suggest <topic> --pass 1 --by claude --decisions <file.json>
[{ "id": "MED-1", "verdict": "include", "reason": "randomised comparison" }]
```
`verdict` is include, exclude or maybe. At pass 1 never exclude because an outcome is not in the abstract: the paper may still report it, so write maybe. Tell the reviewers the same.

**The people.** One sheet per reviewer:
```
systematic sheet <topic> --pass 1 --reviewer <initials>
```
Add `--semicolon` for Excel in a country that writes a decimal comma. `--with-ai` adds both AI views once both are complete; use it only if the protocol says so. Tell each reviewer: open your own file only; type `include`, `exclude` or `maybe` in `decision` and, if wished, a `reason`; change no other column; delete no column; save as CSV. An empty cell means undecided. Never open or summarise one reviewer's sheet for the other.
```
systematic collect <topic> --pass 1 --reviewer <initials> --file <filled.csv>
```
A refusal names the row; the reviewer fixes it. When both are in:
```
systematic agree <topic> --pass 1
```
With one reviewer's answers alone, `agree` settles every record on that one person (`settledOnOnePerson` says how many). Do that **only if the user has said, in their own words, that one reviewer is all there will be**. Record it first:
```
systematic one-reviewer <topic>
systematic one-reviewer <topic> --undo
```
Never run it on your own judgement, to get past a waiting step. It covers screening, bias and certainty; until it is recorded `status` waits for the second person at each, whatever was done since. The report says what rests on one person and whether the choice was recorded.
It settles equal answers, gives Cohen's kappa and writes a sheet of the disagreements. The reviewers settle those together, filling `decision`, `reason` and `by` (both initials); then:
```
systematic agree <topic> --pass 1 --file <filled disagreements.csv>
```
A reviewer who wants their answers back out: `systematic withdraw <topic> --pass 1 --reviewer <initials>` shows what would go; add `--yes` only when they confirm. Then `collect` their new sheet **before** `agree`, or the other reviewer's answers would be settled alone.

## 5. Full texts
```
research fetch <topic>
```
Only open-access text can be downloaded. For records from PubMed or an export, `fetch` first asks Europe PMC, by PubMed ID, PMC ID or DOI, which are open; until then `research list` does not flag them `open access`, so promise no number of downloads before `fetch`. Records under `failed` because Europe PMC did not answer are not known to be closed: run `fetch` again before asking for PDFs. Give the user the links for the rest and ask for PDFs:
```
research fetch <topic> --paper <id> --file <paper.pdf>
```
Their text goes to Google when a worker reads it: say so before the first. Check a PDF as SKILL.md step 5 says. A paper with no text at all counts as not retrieved.

A paywalled paper usually still has an abstract, and then it counts as read and assessed. When the user says the full text cannot be got, mark it:
```
research fetch <topic> --paper <id> --not-retrieved
```
It goes in the "not retrieved" box and nobody judges it at pass 2. A record whose full-text verdicts would count once it is marked is refused and nothing changes; that includes verdicts given on the title and abstract and set aside when a file or full text replaced them. The reply says how to take those answers back if the full text was not in fact read. A record that an earlier version left both marked and judged is named by `status` and `report`: undo the mark. To undo the mark: `research fetch <topic> --paper <id>` (the earlier text comes back, else it is fetched), or attach the PDF with `--file`. A record whose duplicate has the full text cannot be marked. Only the user decides this.

## 6. Screening, pass 2: full text
Fetch and mark first: `status` asks reviewers only about records that have been fetched, and a sheet written earlier may lack later ones (`--new` adds them). As pass 1, with `--pass 2`: `research suggest <topic> --pass 2`, your suggestions from `research/<topic>/papers/<id>.txt` (`systematic suggest <topic> --pass 2 ...`), then `sheet`, `collect` and `agree`. A full-text verdict counts only for the text it was given on. When a record's text changes (a PDF added or replaced, copies merged or taken apart, a fetch), its verdicts are kept but no longer count, the record is open again, and the replies and `status` name it as judged on another text: those reviewers judge again with `sheet --new`. They count again if the earlier text is shown again. Line endings alone do not change a text. An old sheet collected after a reviewer judged again changes nothing for them (`newerStands`). A settlement typed by a person on the earlier text is named (`settlementSetAside`, and in `status`) until the record is agreed again, and `agree` then says it no longer applies (`earlierSettlements`): tell the person named. Leave the `text version` column of a sheet as it is. Only `include` or `exclude`; every exclusion needs a `reason`, and these reasons are published, so ask reviewers to use the same short wording for the same ground. In `trial` they give reports of one study the same name (registration number or trial name). Tell them to read the whole paper at the link or in `papers/`, not the abstract column.

## 7. Extraction
```
research extract <topic>
research verify <topic>
```
Then read the passages as SKILL.md step 7 says, correct `extract/<id>.json` with exact quotes, and `verify`. These values are checked by script against the paper, not by a person: say so.

## 8. Risk of bias
Before the first draft tell the user: once one outcome is assessed, `report` wants confirmed risk of bias for **every** named outcome, and then GRADE for each. And the name "systematic review" needs risk of bias confirmed for every included study on at least one named outcome that at least one study reports: "not reported" for all of them is no appraisal.

RoB 2 for randomised trials, ROBINS-I for other studies. Questions in our words and links to the official tools: `references/rob2.md`, `references/robins-i.md`. Once for each outcome and tool:
```
systematic bias <topic> --tool rob2 --outcome "<outcome>" --reviewer <initials>
systematic bias <topic> --tool robins-i --outcome "<outcome>" --confounders "<a>; <b>" --reviewer <initials>
```
Gemini drafts; a study of the wrong design for the tool is skipped and named. The command writes the reviewer's sheet; for the second reviewer run it again with their initials. Each fills `judgement` (`accept` takes the computed one) and `reason` (required when they differ from it, and in the other cases the command names), including the `design` row. Explain the columns and the quotes; do not argue them toward an answer.
```
systematic confirm <topic> --file <filled.csv> --reviewer <initials>
```
If reviewers differ, they discuss, and one or both change their sheet and confirm again. Two assessors are the standard: `status` waits for the second, unless the user's choice is recorded (`systematic one-reviewer`, section 4; only on the user's own words). The report counts the judgements that rest on one person, for bias and for certainty.
- New papers or a changed extraction reopen a judgement: run `bias` again.
- `--redo <trial>` drafts one trial anew; it is refused while people's answers are on it.
- `systematic withdraw <topic> --tool rob2|robins-i|grade --outcome "<outcome>" --reviewer <initials> [--yes]` removes one person's judgements.
- `systematic drop <topic> --outcome "<outcome>" [--tool ...] [--trial <trial>] [--yes]` removes drafts nobody has judged. Without `--yes` both only show what would go.

## 9. Certainty (GRADE)
When every trial's risk of bias is confirmed:
```
systematic grade <topic> --outcome "<outcome>" --reviewer <initials>
systematic confirm <topic> --file <filled.csv> --reviewer <initials>
```
Reviewers judge each factor (levels down or up) and then `overall`. Factors in our words: `references/grade.md`.

## 10. Report
```
systematic report <topic>
```
It refuses while anything waits for a person and names it, one line for each command to run. It writes `prisma.svg` (flow diagram), `prisma.csv`, `checklist.md`, `searches.md`, `data.csv` and `ai-use.md`; counts come only from recorded decisions. Earlier files become `previous-<name>`. `called` says whether it may be called a systematic review: it needs a stored protocol, at least two databases, and, when any study is included, risk of bias confirmed for every included study on at least one named outcome that a study reports. Otherwise it is an evidence review and names what is missing.

Tell the user:
- `data.csv`: **every number column (events, total, mean, sd, effect, interval) is empty on purpose.** The user fills them in from the finding and quote beside each row, checked against the paper, then analyses in RevMan or R. Empty means "not filled in", not "not reported".
- `checklist.md`: items marked "to be written by the authors" are theirs. You may draft prose with them, from the recorded files only.
- `ai-use.md`: belongs in the methods section.

PRISMA 2020: https://www.prisma-statement.org.

## 11. Summary (optional)
After `report`. Run `research tables <topic>`, write `research/<topic>/summary.md` with the headings, the citation rules and the check of SKILL.md steps 8 and 9 (`finish`, `audit`, `finish`), **except its title and Limits, which are for the quick review**:
- Title: `# Systematic review: <topic>` only when `report` says `called: "Systematic review"`, else `# Evidence review: <topic>`. `finish` refuses the first otherwise and names what is missing.
- Limits: who screened, assessed and graded, copied in substance from `ai-use.md` (how many reviewers, what rests on one person, what AI suggested or drafted). Never write that screening was by AI readers: people decided. Add the databases searched, a late protocol and cut-off searches if the report names them, records not retrieved, papers read as abstract only, extracted values no person checked, and that no meta-analysis was done.
- End with "Draft: verify before clinical use."

## When a search is run again, or new records arrive
Earlier decisions are kept. Import, `dedupe`, then `status`: the new records are undecided. Suggest for them, give each reviewer `sheet ... --new`, `collect`, `agree`, `fetch`, pass 2, `extract`; then judgements that these papers change are open again. Run `report` again.

## Quota and ending a turn
As in SKILL.md: the user sees no command output. Every message that ends your turn starts or ends with the "Antigravity quota left" table (from `research start`, later from `research finish <topic>`): before the work and after it. Gemini quota under 10% starts no new worker: say when it resets and that the same command will continue.
