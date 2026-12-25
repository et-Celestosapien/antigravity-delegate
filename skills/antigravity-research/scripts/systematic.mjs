#!/usr/bin/env node
// What a systematic review needs beyond research.mjs, on the same folder and review.json.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { dedupe } from './duplicates.mjs';
import { add, load, today, update } from './research.mjs';
import { parseExport, searchPubmed, searchTrials } from './sources.mjs';

const HELP = `systematic search <topic> --source pubmed|trials --query <q> [--max 10000]
systematic import <topic> --file <export> --database "<name>" --query <q> --date <yyyy-mm-dd>   RIS or PubMed format
systematic dedupe <topic> [--merge <idA>,<idB>[,...]] [--keep-both <idA>,<idB>[,...] | <group>]   merges certain duplicates, lists the rest;
                                                     --merge says that all those named are one paper, --keep-both that all are different`;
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

// Database exports come as UTF-8, UTF-16 or, from older Windows programs, Windows-1252.
function decoded(bytes) {
  const as = (encoding, options) => ({ encoding, text: new TextDecoder(encoding, options).decode(bytes) });
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be');
  try { return as('utf-8', { fatal: true }); } catch { return as('windows-1252'); }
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
      ...(groups.length ? { largeGroups: groups.slice(0, 20).map((g) => ({ ...g, ids: g.ids.slice(0, 50) })), lookAtLargeGroups: howTo } : {}),
      ...(certain.length > 30 || pairs.length > 20 || groups.length > 20 || large.some((g) => g.size > 50) ? { note: `not all are shown here: read ${fullList}` } : {}),
    };
  });
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const one = { type: 'string' };
    const { positionals: [command, topic], values } = parseArgs({ allowPositionals: true, options: { source: one, query: one, max: one, file: one, database: one, date: one, merge: one, 'keep-both': one } });
    const commands = { search: () => search(topic, values), import: () => importExport(topic, values), dedupe: () => duplicates(topic, values) };
    console.log(Object.hasOwn(commands, command ?? '') ? JSON.stringify(await commands[command](), null, 2) : HELP);
  } catch (error) {
    console.error(`systematic: ${error.message.replace(/\s*\n\s*/g, ' ')}`);
    process.exitCode = 1;
  }
}
