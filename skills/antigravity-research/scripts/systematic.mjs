#!/usr/bin/env node
// What a systematic review needs beyond research.mjs, on the same folder and review.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readQuota } from '../../antigravity-delegate/scripts/agy-run.mjs';
import { dedupe, judgedOnAnother, textFile } from './duplicates.mjs';
import * as judgements from './judgements.mjs';
import { REPORT_FILES, buildReport, kindOf } from './prisma.mjs';
import { add, gather, lanes, load, peopleBegan, protocolFirst, screeningBegan, setAside, stillOpen, today, update } from './research.mjs';
import { GEMINI, agree, atPass, collect, decoded, initials, parseCsv, screeningSheet, settleRows, withdraw } from './sheets.mjs';
import { parseExport, searchPubmed, searchTrials } from './sources.mjs';
import { status } from './status.mjs';

const HELP = `systematic protocol <topic> --file <protocol.md>   stores it with date and hash; screening waits for it
systematic amend <topic> --file <protocol.md> --reason "<why>"   a new version; the earlier ones and a diff are kept
systematic one-reviewer <topic> [--undo]   records that the user says one person is all there will be; status then stops waiting for a second
systematic status <topic>   what is done, who is waited for and the next command; changes nothing
systematic search <topic> --source pubmed|trials --query <q> [--max 10000]
systematic import <topic> --file <export> --database "<name>" --query <q> --date <yyyy-mm-dd>   RIS or PubMed format
systematic dedupe <topic> [--merge <idA>,<idB>[,...]] [--keep-both <idA>,<idB>[,...] | <group>] [--reviewer <initials of who answered>]   merges certain duplicates, lists the rest;
                                                     --merge says that all those named are one paper, --keep-both that all are different
Screening, pass 1 on title and abstract, pass 2 on full text. Only people decide:
systematic suggest <topic> --pass 1|2 --by claude --decisions <file.json>   [{ "id", "verdict": "include"|"exclude"|"maybe", "reason" }]; Gemini's: research suggest
systematic sheet <topic> --pass 1|2 --reviewer <initials> [--with-ai] [--new] [--semicolon]   one person's CSV sheet; --new: only what they have not judged
                                                     --with-ai adds both AI views, once both are there; --semicolon: for Excel with a decimal comma
systematic withdraw <topic> --pass 1|2 --reviewer <initials> [--yes]   removes that person's answers of a pass; without --yes only says what would go
systematic collect <topic> --pass 1|2 --reviewer <initials> --file <csv>   reads their decisions
systematic agree <topic> --pass 1|2 [--file <csv>] [--semicolon]   settles equal answers, writes the disagreements; --file reads them decided
Risk of bias and certainty, per outcome. Drafts are the AI's; only what a person confirms counts:
systematic bias <topic> --tool rob2|robins-i --outcome "<outcome>" [--reviewer <initials>] [--confounders "a; b"] [--redo <trial>] [--semicolon]   rob2: randomised trials;
                                                     robins-i: the others, with the confounders of the question or --confounders
systematic grade <topic> --outcome "<outcome>" [--reviewer <initials>] [--semicolon]   once every trial's risk of bias is confirmed
systematic confirm <topic> --file <csv> --reviewer <initials>   reads a filled bias or grade sheet
systematic withdraw <topic> --tool rob2|robins-i|grade --outcome "<outcome>" --reviewer <initials> [--yes]   removes that person's judgements
systematic drop <topic> --outcome "<outcome>" [--tool rob2|robins-i|grade] [--trial <trial>] [--yes]   removes drafts nobody has judged
systematic report <topic>   PRISMA 2020 flow, checklist, searches, data.csv and the use of AI; earlier report files become previous-<name>, every earlier checklist is kept`;
const SOURCES = { pubmed: ['PubMed', searchPubmed], trials: ['ClinicalTrials.gov', searchTrials] };

function fail(message) { throw new Error(message); }
const opened = (topic) => (load(topic).systematic ? topic : fail(`"${topic}" is a quick review: a systematic one is started with research start <topic> --systematic`));

// The changed lines only, each with its line number in its own version.
// shortcut: a table of all line pairs, fine for a protocol of a few thousand lines
function diff(before, after) {
  const [a, b] = [before, after].map((s) => s.replace(/\r?\n$/, '').split(/\r?\n/));
  const same = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) same[i][j] = a[i] === b[j] ? same[i + 1][j + 1] + 1 : Math.max(same[i + 1][j], same[i][j + 1]);
  const out = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; } else if (j === b.length || (i < a.length && same[i + 1][j] >= same[i][j + 1])) out.push(`- line ${i + 1}: ${a[i++]}`);
    else out.push(`+ line ${j + 1}: ${b[j++]}`);
  }
  return out.map((l) => `${l}\n`).join('');
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
// The first protocol and every amendment: a numbered copy in the review folder, never written over.
function protocolCommand(topic, o, amending) {
  opened(topic);
  if (!o.file) fail('--file <protocol.md> is required');
  if (amending && !o.reason?.trim()) fail('--reason "<why it changes>" is required');
  if (!['.md', '.txt'].includes(extname(o.file).toLowerCase())) fail('--file must be a .md or .txt text file');
  const bytes = readFileSync(o.file);
  const { text } = decoded(bytes);
  if (!text.trim()) fail(`${o.file} is empty`);
  return update(topic, (review) => {
    const versions = review.protocol?.versions ?? [];
    if (!amending && versions.length) fail(`a protocol is already stored (${versions[0].date}): changes go in with systematic amend ${topic} --file <protocol.md> --reason "<why>"`);
    if (amending && !versions.length) fail(`there is no protocol to amend: systematic protocol ${topic} --file <protocol.md>`);
    const n = versions.length + 1;
    const path = (name) => join('research', topic, name);
    const version = { file: `protocol-${n}.md`, date: today(), sha256: sha256(bytes), ...(amending ? { reason: o.reason.trim() } : {}), ...(peopleBegan(review) ? { afterScreening: true } : screeningBegan(review) ? { afterSuggestions: true } : {}) };
    const written = [];
    if (amending) {
      const last = versions.at(-1);
      const held = readFileSync(path(last.file));
      if (sha256(held) !== last.sha256) fail(`${path(last.file)} was changed after it was stored: restore it, and give the new text to amend as a separate file`);
      if (last.sha256 === version.sha256) fail(`this file is the same as ${last.file}: nothing to amend`);
      written.push([`protocol-${n}.diff`, diff(decoded(held).text, text)]);
    }
    for (const [name, content] of [[version.file, bytes], ...written]) {
      if (existsSync(path(name)) && !readFileSync(path(name)).equals(Buffer.from(content))) fail(`${path(name)} is already there with other content: move it away first`);
      writeFileSync(path(name), content);
    }
    review.protocol = { versions: [...versions, version] };
    return {
      stored: path(version.file), ...version, ...(written.length ? { changes: path(written[0][0]) } : {}),
      ...(version.afterScreening ? { note: 'screening had already begun: the report says so' } : {}),
      ...(version.afterSuggestions ? { note: 'only AI suggestions for screening exist, no person or sheet has begun: the report says so' } : {}),
      ...(amending ? { remind: 'a registered protocol (PROSPERO) is updated by the user too' } : { remind: 'registering it (PROSPERO, https://www.crd.york.ac.uk/prospero/) is for the user to do' }),
    };
  });
}

// One search as PRISMA will count it, and its records. Every record that joins another is named.
const log = (topic, entry, records, foundBy) => update(topic, (review) => {
  const before = entry.file && review.searches.find((s) => s.file === entry.file);
  if (before) fail(`this file was already imported (${before.source}, searched ${before.date}): nothing added`);
  const held = new Set(Object.keys(review.records));
  const merged = [];
  for (const { id } of records) {
    if (held.has(id)) merged.push(id);
    held.add(id);
  }
  review.searches.push({ ...entry, ...(merged.length ? { merged } : {}) });
  return { added: add(review, records, foundBy), ...(merged.length ? { merged: merged.length, mergedIds: merged.slice(0, 20) } : {}) };
});

async function search(topic, o) {
  opened(topic);
  const [name, run] = Object.hasOwn(SOURCES, o.source ?? '') ? SOURCES[o.source] : fail('--source must be pubmed or trials');
  const max = Number(o.max ?? 10_000);
  if (!o.query) fail('--query is required');
  if (!Number.isInteger(max) || max < 1) fail('--max must be a positive whole number');
  const { hits, records, warnings } = await run(o.query, max);
  const cut = hits > records.length;
  const done = log(topic, { source: name, query: o.query, date: today(), hits, taken: records.length, cut, warnings }, records, `search: ${o.query}`);
  return { source: name, query: o.query, hits, taken: records.length, ...done, warnings, ...(cut ? { note: `cut off: ${hits} hits, only ${records.length} taken` } : {}) };
}

function importExport(topic, o) {
  opened(topic);
  for (const key of ['file', 'database', 'query', 'date']) if (!o[key]?.trim()) fail(`--${key} is required`);
  const day = new Date(`${o.date}T00:00:00Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(o.date) || Number.isNaN(+day) || !day.toISOString().startsWith(o.date)) fail('--date must be the day of the search, yyyy-mm-dd');
  const bytes = readFileSync(o.file);
  const { encoding, text } = decoded(bytes);
  const { records, skipped, unread } = parseExport(text);
  if (!records.length) fail(`no records in ${o.file}`);
  for (const r of records) Object.assign(r, { source: o.database, sources: [{ name: o.database, id: r.sources[0].id }] });
  const entry = { source: o.database, query: o.query, date: o.date, hits: records.length + unread, taken: records.length, cut: false, skipped: skipped.length, file: createHash('sha256').update(bytes).digest('hex') };
  const done = log(topic, entry, records, `import: ${o.database}`);
  return { database: o.database, countedAs: kindOf(o.database), records: records.length, ...done, encoding, skipped, ...(skipped.length ? { note: `${skipped.length} part(s) of the file were not read: see skipped` } : {}) };
}

const paperText = (topic, id) => { try { return readFileSync(join('research', topic, 'papers', id), 'utf8'); } catch { return ''; } };
const whole = (r) => r.text === 'full' || r.text === 'pdf';

// What a merge, or its undoing, did to the texts, said so that nothing changes silently. `before` is each record's text before.
function texts(review, before) {
  const t = review.topic;
  const records = Object.values(review.records);
  const out = { markRemoved: [], otherTexts: [], extractionSetAside: [], setAsideUnderMark: [] };
  for (const r of records) {
    if (r.duplicateOf) continue;
    const was = before.get(r.id);
    const shown = paperText(t, textFile(r));
    // A form made from the earlier text would count as finished.
    const aside = was.shown && was.shown !== shown ? setAside(join('research', t, 'extract', `${r.id}.json`)) : '';
    if (aside) out.extractionSetAside.push(aside);
    const members = [{ ...(r.own ?? r), id: r.id }, ...records.filter((c) => c.duplicateOf === r.id)];
    if (!r.notRetrieved && members.some((m) => before.get(m.id).marked)) {
      out.markRemoved.push({ id: r.id, why: `${whole(r) ? `there is a full text (research/${t}/papers/${textFile(r)})` : 'there are full-text verdicts'}: the "not retrieved" mark no longer counts`, ...(r.text ? {} : { next: `research fetch ${t}` }) });
    }
    // A marked record asks nobody to judge, so verdicts a copy brings are named here or nowhere.
    const under = r.notRetrieved ? [...new Set(members.flatMap((m) => before.get(m.id).judged))].filter((who) => !r.human?.[2]?.[who]).sort() : [];
    if (under.length) out.setAsideUnderMark.push({ id: r.id, reviewers: under, undoMark: `research fetch ${t} --paper ${r.id}` });
    if (members.length < 2 || !whole(r)) continue;
    const others = members.filter((m) => whole(m) && paperText(t, `${m.id}.txt`) !== shown).map((m) => `research/${t}/papers/${m.id}.txt`);
    if (others.length) out.otherTexts.push({ id: r.id, used: `research/${t}/papers/${textFile(r)}`, alsoKept: [...new Set(others)] });
  }
  // Who judged a record's text before and no longer counts for it: their verdict was on another text.
  const lost = records.filter((r) => !r.duplicateOf).flatMap((r) => {
    const reviewers = [...new Set([...r.stale ?? [], ...before.get(r.id).judged.filter((who) => !r.human?.[2]?.[who])])].sort();
    return reviewers.length ? [{ id: r.id, reviewers }] : [];
  });
  return { ...Object.fromEntries(Object.entries(out).filter(([, list]) => list.length)), ...judgedOnAnother(review, lost) };
}

function duplicates(topic, o) {
  opened(topic);
  return update(topic, (review) => {
    const before = new Map(Object.values(review.records).map((r) => [r.id, { shown: paperText(topic, textFile(r)), marked: !!r.notRetrieved, judged: r.duplicateOf ? [] : Object.keys(r.human?.[2] ?? {}) }]));
    const { certain, uncertain, large } = dedupe(review, { merge: o.merge, keepBoth: o['keep-both'], by: o.reviewer === undefined ? undefined : initials(o.reviewer) });
    const changed = texts(review, before);
    const records = Object.values(review.records);
    const dups = records.filter((r) => r.duplicateOf);
    const line = (r) => `${r.id} -> ${r.duplicateOf}: ${r.duplicateWhy}: ${r.title}`;
    const shown = (id) => {
      const { title, authors, year, journal, doi, pmid, pubTypes } = review.records[id];
      const first = authors.split(authors.includes(';') ? ';' : ',').slice(0, 2).join(authors.includes(';') ? ';' : ',');
      return { id, title, authors: first, year, journal, doi, pmid, pubTypes };
    };
    const pairs = uncertain.map(([a, b, why]) => ({ why, records: [shown(a), shown(b)], ifSame: `systematic dedupe ${topic} --merge ${a},${b} --reviewer <initials>`, ifDifferent: `systematic dedupe ${topic} --keep-both ${a},${b} --reviewer <initials>` }));
    const groups = large.map((g) => ({ ...g, close: `systematic dedupe ${topic} --keep-both ${g.group} --reviewer <initials>` }));
    const howTo = 'Not every pair in them was asked. --merge any that are one paper; then the close command, as then shown, answers that all the others are different papers. Ids in an inner list (joined by = in the file) are merged and stay so.';
    const fullList = join('research', topic, 'duplicates.md');
    const flat = (s) => String(s ?? '-').replace(/\s+/g, ' ');
    writeFileSync(fullList, ['# Duplicates', '', '## Merged (undo: --keep-both <id>,<id>)', '', ...dups.map((r) => `- ${flat(line(r))}`), '',
      '## Uncertain (answer: --merge or --keep-both <id>,<id>[,...])', '',
      ...pairs.flatMap((p) => [`- ${p.why}`, ...p.records.map((r) => `  ${[r.id, r.title, r.authors, r.pubTypes.join(', '), r.year, r.journal, r.doi, r.pmid].map((v) => flat(v || '-')).join(' | ')}`)]),
      ...(groups.length ? ['', '## Large groups', '', howTo, '',
        ...groups.map((g) => `- ${g.group}: ${flat(g.shared)}: ${g.size} records: ${g.ids.map((one) => [one].flat().join(' = ')).join(', ')}\n  close: ${g.close}`)] : []), ''].join('\n'));
    return {
      records: records.length - dups.length, duplicates: dups.length, newMerges: certain.length, merges: certain.slice(0, 30).map(([, drop]) => line(review.records[drop])),
      uncertainPairs: pairs.length, uncertain: pairs.slice(0, 20), fullList,
      ...changed,
      ...(records.some((r) => r.conflict) ? { openAgain: records.filter((r) => r.conflict).map((r) => ({ id: r.id, conflict: r.conflict })), openAgainWhy: 'merged records were judged differently: where a reviewer is named, that one judges again (sheet --new, collect), then agree; where only "agreed" is named, run agree' } : {}),
      ...(groups.length ? { largeGroups: groups.slice(0, 20).map((g) => ({ ...g, ids: g.ids.slice(0, 50) })), lookAtLargeGroups: howTo } : {}),
      ...(certain.length > 30 || pairs.length > 20 || groups.length > 20 || large.some((g) => g.size > 50) ? { note: `not all are shown here: read ${fullList}` } : {}),
    };
  });
}

const passOf = (o) => (['1', '2'].includes(o.pass) ? Number(o.pass) : fail('--pass must be 1 (title and abstract) or 2 (full text)'));

// Only the user can say that no second person will come; it is recorded, never read off what was done.
function oneReviewer(topic, o) {
  opened(topic);
  return update(topic, (review) => {
    if (o.undo) delete review.oneReviewer; else review.oneReviewer ??= today();
    return review.oneReviewer ? { oneReviewer: review.oneReviewer, note: 'status no longer waits for a second reviewer or assessor; the report says what rests on one person', undo: `systematic one-reviewer ${topic} --undo` }
      : { oneReviewer: null, note: 'status waits for a second reviewer and assessor again' };
  });
}

// Claude's view, kept beside the people's and never in their place.
function suggest(topic, o) {
  protocolFirst(load(opened(topic)));
  const pass = passOf(o);
  if (o.by !== 'claude') fail('--by must be claude; Gemini\'s suggestions come from research suggest');
  if (!o.decisions) fail('--decisions <file> is required');
  const given = JSON.parse(readFileSync(o.decisions, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(given)) fail('the decisions file must hold a list');
  return update(topic, (review) => {
    const problems = [];
    for (const { id, verdict, reason } of given) {
      const record = Object.hasOwn(review.records, id) ? review.records[id] : null;
      if (!record) problems.push(`unknown paper ${id}`);
      else if (record.duplicateOf) problems.push(`${id} is a duplicate of ${record.duplicateOf}: suggest for that one`);
      else if (!['include', 'exclude', 'maybe'].includes(verdict) || !String(reason ?? '').trim()) problems.push(`${id}: needs verdict include, exclude or maybe, and a reason`);
      else if (record.claude?.[pass] && record[GEMINI[pass]]) problems.push(`${id}: Claude's suggestion is saved and Gemini's exists: it can no longer be changed`);
      else (record.claude ??= {})[pass] = { verdict, reason: reason.trim() };
    }
    if (problems.length) fail(`nothing saved: ${problems.slice(0, 20).join('; ')}`);
    return { saved: given.length, pass, without: atPass(review, pass).filter((r) => !r.claude?.[pass]).length };
  });
}

// A sheet a person may have filled in is never written over: a different one gets the next number.
function keep(topic, name, content) {
  for (let n = 1; ; n++) {
    const file = join('research', topic, `${name}${n > 1 ? `-${n}` : ''}.csv`);
    if (!existsSync(file)) { writeFileSync(file, content, { flag: 'wx' }); return file; }
    if (readFileSync(file, 'utf8') === content) return file;
  }
}

function sheetCommand(topic, o) {
  const review = load(opened(topic));
  protocolFirst(review);
  const pass = passOf(o);
  const reviewer = initials(o.reviewer);
  if (!atPass(review, pass).length) fail(pass === 2 ? 'no record is agreed as include or maybe at pass 1, or all of those are marked not retrieved' : 'no records yet: search first');
  let withAi = []; let alone;
  if (o['with-ai']) {
    // Both views or none, so that neither AI is asked after the other's was shown.
    const records = atPass(review, pass);
    const claude = records.filter((r) => !r.claude?.[pass]).length;
    const gemini = records.filter((r) => !r[GEMINI[pass]] && (pass === 1 || ['full', 'pdf'].includes(r.text))).length;
    // No quota reading: agy is not installed or not signed in.
    alone = gemini > 0 && !readQuota();
    if (claude || (gemini && !alone)) fail(`--with-ai needs both views: ${claude} record(s) have no suggestion by Claude (systematic suggest), ${gemini} none by Gemini (research suggest)`);
    withAi = alone ? ['claude'] : ['claude', 'gemini'];
  }
  const csv = screeningSheet(review, pass, { reviewer, withAi, onlyNew: o.new, semicolon: o.semicolon });
  if (!csv) return { pass, reviewer, note: `${reviewer} has judged every record of pass ${pass}: no sheet written` };
  const file = keep(topic, `screening-pass${pass}-${reviewer}${o['with-ai'] ? '-with-ai' : ''}${o.new ? '-new' : ''}`, csv);
  return {
    sheet: file, pass, reviewer, records: parseCsv(Buffer.from(csv)).length - 1,
    ...(alone ? { ai: "Gemini cannot be used (agy gives no answer): only Claude's column is shown" } : {}),
    ...(o.semicolon ? {} : { excel: 'if Excel shows everything in one column (countries with a decimal comma), write the sheet again with --semicolon' }),
    next: `${reviewer} fills in decision and reason, saves as CSV; then: systematic collect ${topic} --pass ${pass} --reviewer ${reviewer} --file ${file}`, open: stillOpen(review),
  };
}

function collectCommand(topic, o) {
  protocolFirst(load(opened(topic)));
  const pass = passOf(o);
  const reviewer = initials(o.reviewer);
  if (!o.file) fail('--file <csv> is required');
  const rows = parseCsv(readFileSync(o.file));
  return update(topic, (review) => collect(review, pass, reviewer, rows));
}

function agreeCommand(topic, o) {
  opened(topic);
  const pass = passOf(o);
  const rows = o.file === undefined ? null : parseCsv(readFileSync(o.file));
  return update(topic, (review) => {
    const taken = rows ? { settledFromFile: settleRows(review, pass, rows) } : {};
    const { reply, disagreements } = agree(review, pass, { semicolon: o.semicolon });
    const file = disagreements && keep(topic, `screening-pass${pass}-disagreements`, disagreements);
    return { ...reply, ...taken, ...(file ? { sheet: file, next: `the reviewers settle each row (decision, reason, by; where trial names differ: trial, by); then: systematic agree ${topic} --pass ${pass} --file ${file}` } : {}), open: stillOpen(review) };
  });
}

// Outcomes that differ only in case or spacing are one, under one spelling.
function anyOutcome(review, o) {
  if (!judgements.outcomeKey(o.outcome ?? '')) fail('--outcome "<outcome>" is required');
  return judgements.outcomeName(review, o.outcome);
}
// Where the question names its outcomes, only those are drafted: a mistyped one would stay open.
function outcomeOf(topic, o) {
  const review = load(topic);
  const outcome = anyOutcome(review, o);
  const named = judgements.namedOutcomes(review);
  const keys = named.map(judgements.outcomeKey);
  if (new Set(keys).size < keys.length) fail(`the question names an outcome twice (only case or spacing differ): ${named.join('; ')}`);
  if (named.length && !keys.includes(judgements.outcomeKey(outcome))) fail(`"${o.outcome}" is not an outcome of the question: ${named.join('; ')}`);
  return outcome;
}
// The person's sheet of what is drafted, when a reviewer is named.
function judgementFile(topic, kind, outcome, o) {
  if (!o.reviewer) return { next: 'for a sheet to judge in, run this again with --reviewer <initials>' };
  const reviewer = initials(o.reviewer);
  const csv = judgements.judgementSheet(load(topic), kind, outcome, reviewer, o.semicolon);
  if (!csv) return {};
  const file = keep(topic, judgements.sheetFile(kind, outcome, reviewer), csv);
  return { sheet: file, next: `${reviewer} fills in judgement ("accept" takes the computed one) and reason, saves as CSV; then: systematic confirm ${topic} --reviewer ${reviewer} --file ${file}` };
}
const failures = (failed) => {
  if (!failed.length) return {};
  process.exitCode = 1;
  console.error(`systematic: ${failed.length} not drafted, ${failed[0]}`);
  return { failed };
};

const withdrawal = (topic, entry, outcome) => judgements.answeredBy(entry).map((who) => `systematic withdraw ${topic} --tool ${entry.tool} --outcome "${outcome}" --reviewer ${who} --yes`).join('; ');

async function bias(topic, o) {
  protocolFirst(load(opened(topic)));
  const tool = Object.hasOwn(judgements.TOOLS, o.tool ?? '') ? o.tool : fail('--tool must be rob2 (randomised trials) or robins-i (others)');
  const outcome = outcomeOf(topic, o);
  if (o.reviewer) initials(o.reviewer);
  if (o.confounders !== undefined) {
    const named = o.confounders.split(';').map((c) => c.trim()).filter(Boolean);
    if (!named.length) fail('--confounders names none');
    update(topic, (review) => { (review.judgements ??= {}).confounders = named; });
  }
  const review = load(topic);
  if (tool === 'robins-i' && !judgements.confounders(review).length) fail('ROBINS-I needs the confounding domains the review authors set: add "confounders" to the question, or give --confounders "a; b"');
  const trials = judgements.biasState(review, outcome);
  if (!trials.length) fail('no study is included yet: screen, fetch and agree pass 2 first');
  const only = o.redo === undefined ? null : trials.find((t) => judgements.outcomeKey(t.label) === judgements.outcomeKey(o.redo))
    ?? fail(`--redo: no trial "${o.redo}": ${trials.map((t) => t.label).join('; ')}`);
  if (only && judgements.answeredBy(only.entry).length) fail(`${only.label} holds answers of ${judgements.answeredBy(only.entry).join(' and ')}: withdraw them first (${withdrawal(topic, only.entry, outcome)})`);
  const skipped = []; const failed = []; const queue = [];
  for (const t of only ? [only] : trials) {
    if (!t.records.some((r) => judgements.textOf(review, r))) { skipped.push(`${t.label}: no text of any of its papers (research fetch)`); continue; }
    // A design people confirmed decides the tool; one only drafted is kept until a person says otherwise.
    const design = judgements.designState(review, t);
    // Reviewers who differ on the design settle it; a withdrawal would throw their judgements away for nothing.
    if (/differ on design/.test(design.why)) { skipped.push(`${t.label}: ${design.why}: they agree on one and confirm the same design in their sheets (--reviewer <initials>), then run this again`); continue; }
    const known = design.value ?? (only && !Object.keys(design.entry?.confirmed ?? {}).length ? undefined : design.kind);
    if (t.entry && t.entry.tool !== tool && judgements.answeredBy(t.entry).length) {
      skipped.push(`${t.label}: it has a ${t.entry.tool} draft with judgements of ${judgements.answeredBy(t.entry).join(' and ')}: ${withdrawal(topic, t.entry, outcome)} first`);
      continue;
    }
    if (known && judgements.toolFor(known) !== tool) { skipped.push(`${t.label}: ${judgements.misfit(known, review, outcome, !!design.value)}`); continue; }
    const current = t.entry && JSON.stringify(t.entry.basis) === JSON.stringify(judgements.basisOf(review, t, t.entry.tool));
    if (!only && current && t.entry.tool === tool && (!known || (t.entry.variant ?? '') === (['cluster', 'crossover'].includes(known) ? known : ''))) continue;
    // Out of date, its answers no longer count and it is drafted anew; otherwise one person's design must not wipe another's work.
    if (current && judgements.answeredBy(t.entry).length) {
      skipped.push(`${t.label}: its design is now "${known}", but the draft holds judgements of ${judgements.answeredBy(t.entry).join(' and ')}: ${withdrawal(topic, t.entry, outcome)} first`);
      continue;
    }
    queue.push({ ...t, design: known });
  }
  await lanes(queue, 'bias', failed, async (trial, model) => {
    const done = await judgements.draftBias({ review, trial, tool, outcome, design: trial.design, model });
    if (done.skipped) skipped.push(`${trial.label}: ${done.skipped}`);
    update(topic, (now) => {
      const state = (now.judgements ??= {});
      if (done.claim) {
        const designs = (state.design ??= {});
        const confirmed = designs[trial.key]?.confirmed;
        designs[trial.key] = { ...done.claim, ...(confirmed ? { confirmed } : {}) };
      }
      if (!done.entry) return;
      const map = (state.bias ??= {});
      const key = judgements.biasKey(outcome, trial);
      // Judged meanwhile: left as it is.
      if (map[key] && (map[key].tool !== tool || JSON.stringify(map[key].basis) === JSON.stringify(done.entry.basis)) && judgements.answeredBy(map[key]).length) return;
      map[key] = { ...done.entry, model, ...(map[key]?.tool === tool && map[key].confirmed ? { confirmed: map[key].confirmed } : {}) };
    });
  });
  const state = judgements.biasState(load(topic), outcome);
  return {
    tool, outcome, trials: state.map((t) => ({ trial: t.label, papers: t.records.map((r) => r.id), state: t.why || `confirmed by ${t.by.join(' and ')}`, ...(t.entry?.flags.length ? { flags: t.entry.flags } : {}) })),
    ...(skipped.length ? { skipped: skipped.sort() } : {}), ...failures(failed.sort()), ...judgementFile(topic, tool, outcome, o),
  };
}

async function grade(topic, o) {
  protocolFirst(load(opened(topic)));
  const outcome = outcomeOf(topic, o);
  if (o.reviewer) initials(o.reviewer);
  const review = load(topic);
  const found = judgements.bodies(review, outcome);
  if (found.waiting.length) fail(`no certainty without a confirmed risk of bias for every trial of "${outcome}": ${found.waiting.map((t) => `${t.label}: ${t.why}`).join('; ')}`);
  if (!found.bodies.length) fail(`no included study reports "${outcome}": nothing to grade`);
  const failed = [];
  const queue = found.bodies.filter((b) => {
    const { why } = judgements.gradeJudged(review, outcome, b);
    return b.trials.length && (why === 'not drafted' || why.startsWith('open again, the risk'));
  }).map((b) => ({ ...b, records: b.trials.flatMap((t) => t.records) }));
  await lanes(queue, 'grade', failed, async (body, model) => {
    const factors = await judgements.draftGrade({ review, design: body.design, outcome, trials: body.trials, model });
    update(topic, (now) => {
      const map = (now.judgements.grade ??= {});
      const key = judgements.gradeKey(outcome, body.design);
      const trials = Object.fromEntries(body.trials.map((t) => [t.label, t.bias.overall]));
      map[key] = { outcome, design: body.design, basis: body.basis, trials, leftOut: body.leftOut, factors, model, ...(map[key]?.confirmed ? { confirmed: map[key].confirmed } : {}) };
    });
  });
  return {
    outcome, bodies: gradeLines(load(topic), outcome),
    note: 'randomised trials start high, other studies low (ROBINS-I guidance also allows a high start with two levels down; this script does not use it). No estimate is pooled here.',
    ...failures(failed), ...judgementFile(topic, 'grade', outcome, o),
  };
}
const gradeLines = (review, outcome) => judgements.bodies(review, outcome).bodies.map((b) => {
  const body = { design: b.design, trials: b.trials.map((t) => t.label), ...(b.leftOut.length ? { leftOut: b.leftOut, leftOutWhy: 'critical risk of bias' } : {}) };
  if (!b.trials.length) return { ...body, certainty: 'none: every study that reports the outcome is at critical risk of bias' };
  const done = judgements.gradeJudged(review, outcome, b);
  return { ...body, ...(done.why ? { state: done.why } : { certainty: done.items.overall.judgement, confirmedBy: done.by }) };
});

function confirmCommand(topic, o) {
  protocolFirst(load(opened(topic)));
  const reviewer = initials(o.reviewer);
  if (!o.file) fail('--file <csv> is required');
  const rows = parseCsv(readFileSync(o.file));
  const done = update(topic, (review) => judgements.confirm(review, reviewer, rows));
  const review = load(topic);
  const state = done.tool === 'grade' ? { bodies: gradeLines(review, done.outcome) }
    : { trials: judgements.biasState(review, done.outcome).map((t) => ({ trial: t.label, ...(t.why ? { state: t.why } : { overall: t.items.overall.judgement, confirmedBy: t.by }) })) };
  const open = judgements.openJudgements(review);
  return { ...done, ...state, openJudgements: { count: open.length, first: open.slice(0, 20) } };
}

function reportCommand(topic) {
  opened(topic);
  const dir = join('research', topic);
  // An earlier report is set aside first, so that after a refusal none is left that looks current.
  const stuck = [];
  for (const name of REPORT_FILES) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    // The checklist is the one people write in: each earlier one is kept.
    let aside = join(dir, `previous-${name}`);
    for (let n = 2; name === 'checklist.md' && existsSync(aside); n++) aside = join(dir, `previous-${n}-${name}`);
    try { renameSync(file, aside); } catch (error) { stuck.push(`${file} (${error.code})`); }
  }
  if (stuck.length) fail(`cannot be set aside, close and run report again: ${stuck.join(', ')}`);
  const review = load(topic);
  const { files, name, missing, counts } = buildReport(review, gather(topic, review), { summary: existsSync(join(dir, 'summary.md')) });
  for (const [file, content] of Object.entries(files)) writeFileSync(join(dir, file), content);
  return { called: name, ...(missing.length ? { notSystematicBecause: missing } : {}), written: Object.keys(files).map((f) => join(dir, f)), counts };
}

const checkTool = (tool) => tool === 'grade' || Object.hasOwn(judgements.TOOLS, tool) || fail('--tool must be rob2, robins-i or grade');

function drop(topic, o) {
  opened(topic);
  if (o.tool !== undefined) checkTool(o.tool);
  const outcome = anyOutcome(load(topic), o);
  const run = (review) => judgements.dropDrafts(review, outcome, o);
  const done = o.yes ? update(topic, run) : run(load(topic));
  return { outcome, [o.yes ? 'removed' : 'wouldRemove']: done, ...(o.yes ? {} : { note: 'nothing changed: run again with --yes to remove' }) };
}

function withdrawCommand(topic, o) {
  opened(topic);
  if (o.tool !== undefined) {
    checkTool(o.tool);
    const outcome = anyOutcome(load(topic), o);
    const reviewer = initials(o.reviewer);
    const run = (review) => judgements.withdrawJudgements(review, o.tool, outcome, reviewer);
    const done = o.yes ? update(topic, run) : run(load(topic));
    return { reviewer, tool: o.tool, outcome, [o.yes ? 'removed' : 'wouldRemove']: done.removed, ...(o.yes ? {} : { note: 'nothing changed: run again with --yes to remove' }) };
  }
  const pass = passOf(o);
  const reviewer = initials(o.reviewer);
  const run = (review) => withdraw(review, pass, reviewer);
  const done = o.yes ? update(topic, run) : run(load(topic));
  return {
    reviewer: done.reviewer, pass, [o.yes ? 'removed' : 'wouldRemove']: done.answers,
    [o.yes ? 'reopened' : 'wouldReopen']: { count: done.reopened.length, ids: done.reopened.slice(0, 20) },
    ...(o.yes ? {} : { note: 'nothing changed: run again with --yes to remove' }),
    ...(done.left.length === 1 ? { oneReviewer: `only ${done.left[0]} is left: a second reviewer judges and is collected before agree. Only if the user says one reviewer is all there will be: systematic one-reviewer ${topic}, then systematic agree; the report says so` } : {}),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const one = { type: 'string' }; const flag = { type: 'boolean' };
    const { positionals: [command, topic], values } = parseArgs({ allowPositionals: true, options: { source: one, query: one, max: one, file: one, database: one, date: one, merge: one, 'keep-both': one, pass: one, by: one, decisions: one, reviewer: one, 'with-ai': flag, new: flag, semicolon: flag, yes: flag, undo: flag, tool: one, outcome: one, confounders: one, redo: one, trial: one, reason: one } });
    const commands = { protocol: () => protocolCommand(topic, values), amend: () => protocolCommand(topic, values, true), status: () => status(opened(topic)), 'one-reviewer': () => oneReviewer(topic, values), search: () => search(topic, values), import: () => importExport(topic, values), dedupe: () => duplicates(topic, values),
      suggest: () => suggest(topic, values), sheet: () => sheetCommand(topic, values), collect: () => collectCommand(topic, values), agree: () => agreeCommand(topic, values),
      withdraw: () => withdrawCommand(topic, values), bias: () => bias(topic, values), grade: () => grade(topic, values), confirm: () => confirmCommand(topic, values), drop: () => drop(topic, values), report: () => reportCommand(topic) };
    console.log(Object.hasOwn(commands, command ?? '') ? JSON.stringify(await commands[command](), null, 2) : HELP);
  } catch (error) {
    console.error(`systematic: ${error.keepLines ? error.message : error.message.replace(/\s*\n\s*/g, ' ')}`);
    process.exitCode = 1;
  }
}
