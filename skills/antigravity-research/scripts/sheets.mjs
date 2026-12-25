// The CSV sheets people screen in: written out, read back, agreed. Only what a person typed becomes a human or agreed verdict.
import { goesOn, repool, settle, side } from './duplicates.mjs';
import { linkOf } from './research.mjs';
import { live, toCsv } from './tables.mjs';

function fail(message) { throw new Error(message); }

// Exports and saved sheets come as UTF-8, UTF-16 or, from older Windows programs, Windows-1252.
export function decoded(bytes) {
  const as = (encoding, options) => ({ encoding, text: new TextDecoder(encoding, options).decode(bytes) });
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be');
  try { return as('utf-8', { fatal: true }); } catch { return as('windows-1252'); }
}

// Excel saves with the locale's separator. Every row is kept, so that row numbers are the spreadsheet's.
export function parseCsv(buffer) {
  let { text } = decoded(buffer);
  let sep = text.match(/^"?sep=([,;\t|])"?(\r\n|\r|\n)/i)?.[1];
  if (sep) text = text.replace(/^[^\r\n]*(\r\n|\r|\n)/, '');
  else {
    const head = text.match(/^[^\r\n]*/)[0];
    [sep] = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length);
  }
  const cell = new RegExp(`(?:"([^"]*(?:""[^"]*)*)"|(?!")([^${sep}\\r\\n]*))(${sep === '|' ? '\\|' : sep}|\\r\\n|\\r|\\n|$)`, 'y');
  const rows = [];
  let row = [];
  while (cell.lastIndex < text.length) {
    const found = cell.exec(text);
    if (!found) fail(`row ${rows.length + 1}: a quotation mark is not closed or has text after it, so the file cannot be read: save it again as CSV`);
    row.push(found[1]?.replaceAll('""', '"') ?? found[2]);
    if (found[3] === sep) { if (cell.lastIndex === text.length) row.push(''); else continue; }
    rows.push(row);
    row = [];
  }
  return rows;
}

// The rows under the header as { row, <column>: text }. Columns go by name; blank rows are skipped.
function table(rows, needed, problems) {
  const head = (rows[0] ?? []).map((h) => h.trim().toLowerCase());
  for (const name of needed) {
    const count = head.filter((h) => h === name).length;
    if (count !== 1) fail(`the file has ${count ? 'more than one' : 'no'} column "${name}": nothing read`);
  }
  return rows.slice(1).flatMap((cells, i) => {
    if (cells.every((c) => !c.trim())) return [];
    if (cells.slice(head.length).some((c) => c.trim())) problems.push(`row ${i + 2}: more cells than the header has`);
    return [{ ...Object.fromEntries(head.map((h, n) => [h, unescaped(cells[n] ?? '').trim()])), row: i + 2 }];
  });
}

// toCsv puts an apostrophe before a formula; a text that already starts with apostrophes before one gets one more, so both come back.
const FORMULA = /^'*([\t\r]|\s*(?:[=+@＝＋－＠]|-(?!\d+(?:\.\d+)?$)))/;
const unescaped = (s) => (s.startsWith("'") && FORMULA.test(s.slice(1)) ? s.slice(1) : s);
const sheet = (rows) => toCsv(rows.map((r) => r.map((v) => (String(v ?? '').startsWith("'") && FORMULA.test(v) ? `'${v}` : v))));

export function initials(value) {
  const who = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]+$/.test(who)) fail('--reviewer must be the initials of a person, letters and digits only');
  if (/^(CLAUDE|GEMINI|AI|AGY)$/.test(who)) fail(`${who} is the name of an AI: only people are reviewers. An AI's view goes in with suggest`);
  return who;
}

export const atPass = (review, pass) => live(review).filter((r) => pass === 1 || goesOn(r));
const entries = (r, pass) => Object.entries(r.human?.[pass] ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
const GEMINI = { 1: 'suggestion', 2: 'fullSuggestion' };

// One reviewer's sheet: their own earlier answers, nobody else's.
export function screeningSheet(review, pass, { reviewer, withAi, onlyNew }) {
  const who = initials(reviewer);
  const records = atPass(review, pass).filter((r) => !onlyNew || !r.human?.[pass]?.[who]);
  if (!records.length) return null;
  const ai = (r) => (withAi ? [r.claude?.[pass], r[GEMINI[pass]]].flatMap((s) => [s?.verdict, s?.reason]) : []);
  return sheet([['id', 'title', 'year', 'abstract', 'link', 'decision', 'reason', ...(withAi ? ['claude', 'claude reason', 'gemini', 'gemini reason'] : [])],
    ...records.map((r) => [r.id, r.title, r.year, r.abstract, linkOf(r), r.human?.[pass]?.[who]?.verdict, r.human?.[pass]?.[who]?.reason, ...ai(r)])]);
}

// A decision cell as typed; null and a problem when it cannot be taken.
function verdictOf({ row, id, decision, reason }, pass, problems) {
  const verdict = decision.toLowerCase();
  const no = (what) => { problems.push(`row ${row}: ${id}: ${what}`); return null; };
  if (!verdict) return '';
  if (!['include', 'exclude', 'maybe'].includes(verdict)) return no(`"${decision}" is not include, exclude or maybe`);
  if (pass === 2 && verdict === 'maybe') return no('the full text ends in include or exclude, not maybe');
  if (pass === 2 && verdict === 'exclude' && !reason) return no('an exclusion after full text needs a reason');
  return verdict;
}

// The record a row is about, by id only. A duplicate stands for the record that was kept.
function recordOf(review, pass, { row, id, decision }, seen, problems) {
  const record = Object.hasOwn(review.records, id) ? review.records[id] : null;
  if (!record) { problems.push(`row ${row}: unknown id "${id}": the id column must stay as it was written`); return null; }
  if (seen.has(id)) { problems.push(`row ${row}: ${id} is in row ${seen.get(id)} too`); return null; }
  seen.set(id, row);
  const kept = record.duplicateOf ? review.records[record.duplicateOf] : record;
  if (pass === 2 && decision && !goesOn(kept)) { problems.push(`row ${row}: ${kept.id} is not agreed as include or maybe at pass 1, so it is not in pass 2`); return null; }
  return kept;
}

export function readSheet(review, pass, reviewer, rows) {
  initials(reviewer);
  const problems = []; const seen = new Map(); const decisions = [];
  const read = table(rows, ['id', 'decision', 'reason'], problems);
  if (read.length && 'by' in read[0]) fail('this is a sheet of disagreements: give it to agree, not to collect');
  for (const line of read) {
    const kept = recordOf(review, pass, line, seen, problems);
    const verdict = kept && verdictOf(line, pass, problems);
    if (verdict !== null) decisions.push({ row: line.row, id: line.id, kept: kept.id, verdict, reason: line.reason });
  }
  return { decisions, problems };
}

// Writes into a kept record's own values, so that pooling keeps it and undoing a merge leaves it there.
function writer(review) {
  const dups = new Map();
  for (const r of Object.values(review.records)) if (r.duplicateOf) (dups.get(r.duplicateOf) ?? dups.set(r.duplicateOf, []).get(r.duplicateOf)).push(r);
  return (id, change) => {
    const record = review.records[id];
    const copies = dups.get(id);
    change(record.own ?? record, copies ? { merged: copies.map((d) => d.id) } : {});
    if (copies) repool(review, id, copies); else settle(record);
  };
}
// Takes back what was agreed; on a merged record an empty entry also covers what a duplicate had agreed.
function reopen(own, pass, stamp) {
  if (stamp.merged) (own.agreed ??= {})[pass] = stamp;
  else if (own.agreed) {
    delete own.agreed[pass];
    if (!Object.keys(own.agreed).length) delete own.agreed;
  }
}

export function collect(review, pass, reviewer, rows) {
  const who = initials(reviewer);
  const { decisions, problems } = readSheet(review, pass, who, rows);
  const write = writer(review);
  const at = new Date().toISOString();
  const tally = { added: 0, changed: 0, unchanged: 0, empty: 0 };
  const keptFromBefore = []; const reopened = []; const toKept = [];
  for (const { row, id, kept, verdict, reason } of decisions) {
    const record = review.records[kept];
    const before = record.human?.[pass]?.[who];
    if (!verdict) { if (before && id === kept) keptFromBefore.push(id); else tally.empty++; continue; }
    if (id !== kept) {
      // The row was written before the merge: taken only where it cannot overwrite anything.
      const other = decisions.find((d) => d.kept === kept && d.id !== id && d.verdict && side(d.verdict) !== side(verdict));
      const held = before ?? (record.agreed?.[pass]?.verdict ? record.agreed[pass] : null);
      if (other || (held ? side(held.verdict) !== side(verdict) : record.conflict?.includes(`pass ${pass} ${who}`))) {
        problems.push(`row ${row}: ${id} is now a duplicate of ${kept}, which has another answer from ${who}: decide ${kept} only, and empty the row of ${id}`);
        continue;
      }
      if (before) { tally.unchanged++; continue; }
      toKept.push(`${id} -> ${kept}`);
    } else if (before?.verdict === verdict && before.reason === reason) { tally.unchanged++; continue; }
    tally[before ? 'changed' : 'added']++;
    const agreed = record.agreed?.[pass];
    const undone = agreed?.verdict && (before ? before.verdict !== verdict : side(agreed.verdict) !== side(verdict));
    write(kept, (own, stamp) => {
      ((own.human ??= {})[pass] ??= {})[who] = { verdict, reason, at, ...stamp };
      if (undone) reopen(own, pass, stamp);
    });
    if (undone) reopened.push(kept);
  }
  if (problems.length) fail(`nothing saved: ${problems.length} problem(s): ${problems.slice(0, 20).join('; ')}`);
  return { reviewer: who, pass, ...tally, keptFromBefore, reopened, ...(toKept.length ? { appliedToKept: toKept } : {}) };
}

// Cohen's kappa for "goes on" against "excluded".
function kappa(records, pass, [a, b]) {
  const both = records.map((r) => [r.human?.[pass]?.[a], r.human?.[pass]?.[b]]).filter(([x, y]) => x && y).map((two) => two.map((e) => (side(e.verdict) === 'on' ? 1 : 0)));
  const n = both.length;
  const same = both.filter(([x, y]) => x === y).length;
  const [p, q] = [0, 1].map((i) => both.filter((two) => two[i]).length / n);
  const chance = p * q + (1 - p) * (1 - q);
  return {
    on: 'goes on (include or maybe) against excluded', bothJudged: n, rawAgreement: n ? +(same / n).toFixed(3) : null,
    value: !n || chance === 1 ? 'not calculable: every answer of both is in one class' : +((same / n - chance) / (1 - chance)).toFixed(3),
  };
}

// The decisions a person wrote into a sheet of disagreements.
export function settleRows(review, pass, rows) {
  const problems = []; const seen = new Map();
  const write = writer(review);
  const at = new Date().toISOString();
  const count = reviewersOf(atPass(review, pass), pass).length;
  let taken = 0;
  for (const line of table(rows, ['id', 'decision', 'reason', 'by'], problems)) {
    const kept = recordOf(review, pass, line, seen, problems);
    const verdict = kept && verdictOf(line, pass, problems);
    if (!verdict) continue;
    const names = line.by.split(/[\s,;+&/]+/).filter(Boolean);
    let by;
    try { by = (names.length ? names : ['']).map(initials).join(' + '); } catch { problems.push(`row ${line.row}: ${line.id}: "by" must hold the initials of the person or people who decided, not "${line.by}"`); continue; }
    const agreed = kept.agreed?.[pass];
    const judged = entries(kept, pass);
    const open = judged.length >= count && new Set(judged.map(([, e]) => side(e.verdict))).size > 1;
    const same = agreed?.verdict && side(agreed.verdict) === side(verdict);
    if (line.id !== kept.id && agreed?.verdict && !same) { problems.push(`row ${line.row}: ${line.id} is now a duplicate of ${kept.id}, which is agreed otherwise: empty this row and run agree`); continue; }
    if (!open) { if (!same) problems.push(`row ${line.row}: ${kept.id} is not a disagreement (any more): run agree for a new sheet`); continue; }
    if (agreed?.verdict === verdict && agreed.reason === line.reason && agreed.by === by) continue;
    write(kept.id, (own, stamp) => { (own.agreed ??= {})[pass] = { verdict, reason: line.reason, by, settled: true, at, ...stamp }; });
    taken++;
  }
  if (problems.length) fail(`nothing saved: ${problems.length} problem(s): ${problems.slice(0, 20).join('; ')}`);
  return taken;
}

const reviewersOf = (records, pass) => [...new Set(records.flatMap((r) => Object.keys(r.human?.[pass] ?? {})))].sort();

// Settles what all reviewers answered alike; returns the reply and the sheet of what they did not.
export function agree(review, pass) {
  const records = atPass(review, pass);
  const reviewers = reviewersOf(records, pass);
  if (!reviewers.length) fail(`nobody has judged pass ${pass} yet: systematic sheet, then systematic collect`);
  const write = writer(review);
  const fewer = []; const open = [];
  for (const { id } of records) {
    const record = review.records[id];
    const judged = entries(record, pass);
    const agreed = record.agreed?.[pass]?.verdict ? record.agreed[pass] : null;
    if (agreed?.settled) continue; // people settled it, and nobody has changed an answer since
    const alike = new Set(judged.map(([, e]) => side(e.verdict))).size === 1;
    if (judged.length < reviewers.length || !alike) {
      (judged.length < reviewers.length ? fewer : open).push(id);
      if (agreed) write(id, (own, stamp) => reopen(own, pass, stamp));
      continue;
    }
    const next = {
      verdict: judged.some(([, e]) => e.verdict === 'maybe') ? 'maybe' : judged[0][1].verdict,
      reason: [...new Set(judged.map(([, e]) => e.reason).filter(Boolean))].join('; '), by: judged.map(([who]) => who).join(' + '),
    };
    if (agreed?.verdict !== next.verdict || agreed.reason !== next.reason || agreed.by !== next.by) write(id, (own, stamp) => { (own.agreed ??= {})[pass] = { ...next, ...stamp }; });
  }
  const now = atPass(review, pass);
  const tally = Object.fromEntries(['include', 'maybe', 'exclude'].map((v) => [v, now.filter((r) => r.agreed?.[pass]?.verdict === v).length]));
  const some = (ids) => ({ count: ids.length, ids: ids.slice(0, 20) });
  const disagreements = open.length ? sheet([['id', 'title', 'year', 'link', ...reviewers.flatMap((w) => [`${w} decision`, `${w} reason`]), 'decision', 'reason', 'by'],
    ...open.map((id) => review.records[id]).map((r) => [r.id, r.title, r.year, linkOf(r), ...reviewers.flatMap((w) => [r.human[pass][w].verdict, r.human[pass][w].reason]), '', '', ''])]) : null;
  return {
    reply: {
      pass, records: records.length, reviewers: Object.fromEntries(reviewers.map((w) => [w, records.filter((r) => r.human?.[pass]?.[w]).length])),
      ...(reviewers.length === 1 ? { oneReviewer: `only ${reviewers[0]} has judged: settled by that one reviewer, and the report must say so` } : {}),
      agreed: tally, disagreements: some(open), judgedByFewer: some(fewer),
      kappa: reviewers.length === 2 ? kappa(records, pass, reviewers) : `Cohen's kappa is for two reviewers, not ${reviewers.length}`,
    },
    disagreements,
  };
}
