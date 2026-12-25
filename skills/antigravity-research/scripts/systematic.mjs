#!/usr/bin/env node
// What a systematic review needs beyond research.mjs, on the same folder and review.json.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { add, load, today, update } from './research.mjs';
import { parseExport, searchPubmed, searchTrials } from './sources.mjs';

const HELP = `systematic search <topic> --source pubmed|trials --query <q> [--max 10000]
systematic import <topic> --file <export> --database "<name>" --query <q> --date <yyyy-mm-dd>   RIS or PubMed format`;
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

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const one = { type: 'string' };
    const { positionals: [command, topic], values } = parseArgs({ allowPositionals: true, options: { source: one, query: one, max: one, file: one, database: one, date: one } });
    const commands = { search: () => search(topic, values), import: () => importExport(topic, values) };
    console.log(Object.hasOwn(commands, command ?? '') ? JSON.stringify(await commands[command](), null, 2) : HELP);
  } catch (error) {
    console.error(`systematic: ${error.message.replace(/\s*\n\s*/g, ' ')}`);
    process.exitCode = 1;
  }
}
