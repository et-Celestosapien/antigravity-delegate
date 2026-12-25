#!/usr/bin/env node
// What a systematic review needs beyond research.mjs, on the same folder and review.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readQuota } from '../../antigravity-delegate/scripts/agy-run.mjs';
import { dedupe } from './duplicates.mjs';
import { add, load, stillOpen, today, update } from './research.mjs';
import { GEMINI, agree, atPass, collect, decoded, initials, parseCsv, screeningSheet, settleRows, withdraw } from './sheets.mjs';
import { parseExport, searchPubmed, searchTrials } from './sources.mjs';

const HELP = `systematic search <topic> --source pubmed|trials --query <q> [--max 10000]
systematic import <topic> --file <export> --database "<name>" --query <q> --date <yyyy-mm-dd>   RIS or PubMed format
systematic dedupe <topic> [--merge <idA>,<idB>[,...]] [--keep-both <idA>,<idB>[,...] | <group>]   merges certain duplicates, lists the rest;
                                                     --merge says that all those named are one paper, --keep-both that all are different
Screening, pass 1 on title and abstract, pass 2 on full text. Only people decide:
systematic suggest <topic> --pass 1|2 --by claude --decisions <file.json>   [{ "id", "verdict": "include"|"exclude"|"maybe", "reason" }]; Gemini's: research suggest
systematic sheet <topic> --pass 1|2 --reviewer <initials> [--with-ai] [--new] [--semicolon]   one person's CSV sheet; --new: only what they have not judged
                                                     --with-ai adds both AI views, once both are there; --semicolon: for Excel with a decimal comma
systematic withdraw <topic> --pass 1|2 --reviewer <initials> [--yes]   removes that person's answers of a pass; without --yes only says what would go
systematic collect <topic> --pass 1|2 --reviewer <initials> --file <csv>   reads their decisions
systematic agree <topic> --pass 1|2 [--file <csv>] [--semicolon]   settles equal answers, writes the disagreements; --file reads them decided`;
const SOURCES = { pubmed: ['PubMed', searchPubmed], trials: ['ClinicalTrials.gov', searchTrials] };

function fail(message) { throw new Error(message); }
const opened = (topic) => (load(topic).systematic ? topic : fail(`"${topic}" is a quick review: a systematic one is started with research start <topic> --systematic`));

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
  return { database: o.database, records: records.length, ...done, encoding, skipped, ...(skipped.length ? { note: `${skipped.length} part(s) of the file were not read: see skipped` } : {}) };
}

function duplicates(topic, o) {
  opened(topic);
  return update(topic, (review) => {
    const { certain, uncertain, large } = dedupe(review, { merge: o.merge, keepBoth: o['keep-both'] });
    const records = Object.values(review.records);
    const dups = records.filter((r) => r.duplicateOf);
    const line = (r) => `${r.id} -> ${r.duplicateOf}: ${r.duplicateWhy}: ${r.title}`;
    const shown = (id) => {
      const { title, authors, year, journal, doi, pmid, pubTypes } = review.records[id];
      const first = authors.split(authors.includes(';') ? ';' : ',').slice(0, 2).join(authors.includes(';') ? ';' : ',');
      return { id, title, authors: first, year, journal, doi, pmid, pubTypes };
    };
    const pairs = uncertain.map(([a, b, why]) => ({ why, records: [shown(a), shown(b)], ifSame: `systematic dedupe ${topic} --merge ${a},${b}`, ifDifferent: `systematic dedupe ${topic} --keep-both ${a},${b}` }));
    const groups = large.map((g) => ({ ...g, close: `systematic dedupe ${topic} --keep-both ${g.group}` }));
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
      ...(records.some((r) => r.conflict) ? { openAgain: records.filter((r) => r.conflict).map((r) => ({ id: r.id, conflict: r.conflict })), openAgainWhy: 'merged records were judged differently: where a reviewer is named, that one judges again (sheet --new, collect), then agree; where only "agreed" is named, run agree' } : {}),
      ...(groups.length ? { largeGroups: groups.slice(0, 20).map((g) => ({ ...g, ids: g.ids.slice(0, 50) })), lookAtLargeGroups: howTo } : {}),
      ...(certain.length > 30 || pairs.length > 20 || groups.length > 20 || large.some((g) => g.size > 50) ? { note: `not all are shown here: read ${fullList}` } : {}),
    };
  });
}

const passOf = (o) => (['1', '2'].includes(o.pass) ? Number(o.pass) : fail('--pass must be 1 (title and abstract) or 2 (full text)'));

// Claude's view, kept beside the people's and never in their place.
function suggest(topic, o) {
  opened(topic);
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
  const pass = passOf(o);
  const reviewer = initials(o.reviewer);
  if (!atPass(review, pass).length) fail(pass === 2 ? 'no record is agreed as include or maybe at pass 1' : 'no records yet: search first');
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
  opened(topic);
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

function withdrawCommand(topic, o) {
  opened(topic);
  const pass = passOf(o);
  const reviewer = initials(o.reviewer);
  const run = (review) => withdraw(review, pass, reviewer);
  const done = o.yes ? update(topic, run) : run(load(topic));
  return {
    reviewer: done.reviewer, pass, [o.yes ? 'removed' : 'wouldRemove']: done.answers,
    [o.yes ? 'reopened' : 'wouldReopen']: { count: done.reopened.length, ids: done.reopened.slice(0, 20) },
    ...(o.yes ? {} : { note: 'nothing changed: run again with --yes to remove' }),
    ...(done.left.length === 1 ? { oneReviewer: `only ${done.left[0]} is left: what ${done.left[0]} judged alone is settled by that one reviewer again (systematic agree), and the report must say so` } : {}),
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const one = { type: 'string' }; const flag = { type: 'boolean' };
    const { positionals: [command, topic], values } = parseArgs({ allowPositionals: true, options: { source: one, query: one, max: one, file: one, database: one, date: one, merge: one, 'keep-both': one, pass: one, by: one, decisions: one, reviewer: one, 'with-ai': flag, new: flag, semicolon: flag, yes: flag } });
    const commands = { search: () => search(topic, values), import: () => importExport(topic, values), dedupe: () => duplicates(topic, values),
      suggest: () => suggest(topic, values), sheet: () => sheetCommand(topic, values), collect: () => collectCommand(topic, values), agree: () => agreeCommand(topic, values),
      withdraw: () => withdrawCommand(topic, values) };
    console.log(Object.hasOwn(commands, command ?? '') ? JSON.stringify(await commands[command](), null, 2) : HELP);
  } catch (error) {
    console.error(`systematic: ${error.message.replace(/\s*\n\s*/g, ' ')}`);
    process.exitCode = 1;
  }
}
