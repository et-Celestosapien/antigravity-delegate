// The CSV sheets people screen in: written out, read back, agreed. Only what a person typed becomes a human or agreed verdict.
import { goesOn, repool, settle, side } from './duplicates.mjs';
import { linkOf } from './research.mjs';
import { live, toCsv } from './tables.mjs';

function fail(message) { throw new Error(message); }

// Bytes 0x80 to 0x9F of Windows-1252; spelled out because some Node releases decode them as control characters.
const C1 = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8dŽ\x8f\x90‘’“”•–—˜™š›œ\x9džŸ';

// Exports and saved sheets come as UTF-8, UTF-16 or, from older Windows programs, Windows-1252.
export function decoded(bytes) {
  const as = (encoding, options) => ({ encoding, text: new TextDecoder(encoding, options).decode(bytes) });
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return as('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return as('utf-16be');
  try { return as('utf-8', { fatal: true }); } catch {
    return { encoding: 'windows-1252', text: Buffer.from(bytes).toString('latin1').replace(/[\x80-\x9f]/g, (c) => C1[c.charCodeAt(0) - 0x80]) };
  }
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
const sheet = (rows, semicolon) => toCsv(rows.map((r) => r.map((v) => (String(v ?? '').startsWith("'") && FORMULA.test(v) ? `'${v}` : v))), semicolon ? ';' : ',');

export function initials(value) {
  const who = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]+$/.test(who)) fail('--reviewer must be the initials of a person, letters and digits only');
  if (/^(AI|AGY|LLM|BOT|ANTIGRAVITY|CLAUDE|ANTHROPIC|OPUS|SONNET|HAIKU|FABLE|GEMINI|GOOGLE|BARD|GEMMA|CHATGPT|OPENAI|GPT\d*|CODEX|COPILOT|LLAMA|META|MISTRAL|GROK|DEEPSEEK|QWEN|PERPLEXITY|COHERE)$/.test(who)) fail(`${who} is the name of an AI: only people are reviewers. An AI's view goes in with suggest`);
  return who;
}

export const atPass = (review, pass) => live(review).filter((r) => pass === 1 || goesOn(r));
const entries = (r, pass) => Object.entries(r.human?.[pass] ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
export const GEMINI = { 1: 'suggestion', 2: 'fullSuggestion' };
// What the `sheet` column says, so that a sheet is read only as what it was written for.
const sheetName = (review, pass, of) => `${review.topic} pass ${pass} ${of}`;
// Two ways of typing one trial name are one name.
const trialKey = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const otherTrial = (a, b) => !!trialKey(a) && !!trialKey(b) && trialKey(a) !== trialKey(b);
const trialsOf = (judged) => [...new Map(judged.filter(([, e]) => trialKey(e.trial)).map(([, e]) => [trialKey(e.trial), e.trial])).values()];
const differ = (judged) => new Set(judged.map(([, e]) => side(e.verdict))).size > 1 || trialsOf(judged).length > 1;

// One reviewer's sheet: their own earlier answers, nobody else's. `withAi` lists the AIs whose columns to add.
export function screeningSheet(review, pass, { reviewer, withAi = [], onlyNew, semicolon }) {
  const who = initials(reviewer);
  const records = atPass(review, pass).filter((r) => !onlyNew || !r.human?.[pass]?.[who]);
  if (!records.length) return null;
  const ai = (r) => withAi.flatMap((name) => { const s = name === 'claude' ? r.claude?.[pass] : r[GEMINI[pass]]; return [s?.verdict, s?.reason]; });
  const trial = (e) => (pass === 2 ? [e] : []);
  return sheet([['id', 'title', 'year', 'abstract', 'link', 'decision', 'reason', ...trial('trial'), ...withAi.flatMap((name) => [name, `${name} reason`]), 'sheet'],
    ...records.map((r) => { const e = r.human?.[pass]?.[who]; return [r.id, r.title, r.year, r.abstract, linkOf(r), e?.verdict, e?.reason, ...trial(e?.trial), ...ai(r), sheetName(review, pass, who)]; })], semicolon);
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

// Every row must name this very sheet.
function checkSheet(line, expected, problems) {
  if (line.sheet.toLowerCase() !== expected.toLowerCase()) problems.push(`row ${line.row}: the "sheet" column says "${line.sheet}", not "${expected}": it is read only with the review, pass and reviewer it was written for`);
}

export function readSheet(review, pass, reviewer, rows) {
  const who = initials(reviewer);
  if ((rows[0] ?? []).some((h) => h.trim().toLowerCase() === 'by')) fail('this is a sheet of disagreements: give it to agree, not to collect');
  const problems = []; const seen = new Map(); const decisions = [];
  for (const line of table(rows, ['id', 'decision', 'reason', 'sheet'], problems)) {
    checkSheet(line, sheetName(review, pass, who), problems);
    const kept = recordOf(review, pass, line, seen, problems);
    if (!kept) continue;
    // An emptied cell never erases: the reason stays with its verdict, the trial until another is typed.
    const before = review.records[line.id].human?.[pass]?.[who];
    let { reason } = line; let trial = pass === 2 ? line.trial ?? '' : ''; let held = false;
    if (before && !reason && before.reason && before.verdict === line.decision.toLowerCase()) { reason = before.reason; held = true; }
    if (before?.trial && !trial && line.decision) { trial = before.trial; held ||= 'trial' in line; }
    const verdict = verdictOf({ ...line, reason }, pass, problems);
    if (verdict !== null) decisions.push({ row: line.row, id: line.id, kept: kept.id, verdict, reason, trial, held });
  }
  return { decisions, problems };
}

// Writes on the record itself (a kept one keeps its own values apart), then pools. An entry written on the kept record
// stands over its duplicates'; a newer one anywhere is stood over by none: `entryOf` names the entries it replaces.
function writer(review) {
  const dups = new Map();
  for (const r of Object.values(review.records)) if (r.duplicateOf) (dups.get(r.duplicateOf) ?? dups.set(r.duplicateOf, []).get(r.duplicateOf)).push(r);
  return (id, entryOf, change) => {
    const record = review.records[id];
    const kept = record.duplicateOf ?? id;
    const copies = dups.get(kept) ?? [];
    for (const m of [review.records[kept], ...copies]) {
      const entry = m.id === id ? null : entryOf(m.own ?? m);
      if (entry?.merged) entry.merged = entry.merged.filter((x) => x !== id);
    }
    change(record.own ?? record, id === kept && copies.length ? { merged: copies.map((d) => d.id) } : {});
    if (copies.length) repool(review, kept, copies);
    if (!copies.length || id !== kept) settle(record);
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
const agreedOf = (pass) => (own) => own.agreed?.[pass];

export function collect(review, pass, reviewer, rows) {
  const who = initials(reviewer);
  const { decisions, problems } = readSheet(review, pass, who, rows);
  const write = writer(review);
  const at = new Date().toISOString();
  const tally = { added: 0, changed: 0, unchanged: 0, empty: 0 };
  const keptFromBefore = []; const reopened = []; const toKept = [];
  for (const { row, id, kept, verdict, reason, trial, held } of decisions) {
    const record = review.records[kept];
    const mine = review.records[id];
    const pooled = record.human?.[pass]?.[who];
    const before = mine.human?.[pass]?.[who];
    if (!verdict) { if (before) keptFromBefore.push(id); else tally.empty++; continue; }
    if (id !== kept) {
      // The row was written before the merge: taken only where it cannot contradict anything.
      const other = decisions.find((d) => d.kept === kept && d.id !== id && d.verdict && side(d.verdict) !== side(verdict));
      const holds = pooled ?? (record.agreed?.[pass]?.verdict ? record.agreed[pass] : null);
      if (other || (holds ? side(holds.verdict) !== side(verdict) : record.conflict?.includes(`pass ${pass} ${who}`))) {
        problems.push(`row ${row}: ${id} is now a duplicate of ${kept}, which has another answer from ${who}: decide ${kept} only, and empty the row of ${id}`);
        continue;
      }
    }
    if (held) keptFromBefore.push(id);
    if (before?.verdict === verdict && before.reason === reason && trialKey(before.trial) === trialKey(trial)) { tally.unchanged++; continue; }
    if (id !== kept) toKept.push(`${id} -> ${kept}`);
    tally[before ? 'changed' : 'added']++;
    const agreed = record.agreed?.[pass];
    const undone = agreed?.verdict && ((id === kept && before ? before.verdict !== verdict : side(agreed.verdict) !== side(verdict)) || otherTrial(agreed.trial, trial));
    write(id, (own) => own.human?.[pass]?.[who], (own, stamp) => {
      ((own.human ??= {})[pass] ??= {})[who] = { verdict, reason, ...(trial ? { trial } : {}), at, ...stamp };
    });
    if (undone) { write(kept, agreedOf(pass), (own, stamp) => reopen(own, pass, stamp)); reopened.push(kept); }
  }
  if (problems.length) fail(`nothing saved: ${problems.length} problem(s): ${problems.slice(0, 20).join('; ')}`);
  return { reviewer: who, pass, ...tally, keptFromBefore, reopened, ...(toKept.length ? { appliedToKept: toKept } : {}) };
}

// Removes one reviewer's answers of one pass, and what was agreed with them.
export function withdraw(review, pass, reviewer) {
  const who = initials(reviewer);
  const groups = new Map();
  for (const r of Object.values(review.records)) (groups.get(r.duplicateOf ?? r.id) ?? groups.set(r.duplicateOf ?? r.id, []).get(r.duplicateOf ?? r.id)).push(r);
  const before = live(review).filter((r) => r.agreed?.[pass]?.verdict).map((r) => [r.id, r.agreed[pass].verdict]);
  let answers = 0;
  for (const [kept, members] of groups) {
    const owns = members.map((m) => m.own ?? m);
    const theirs = (own) => !!own.human?.[pass]?.[who];
    const named = (own) => !!own.agreed?.[pass]?.by?.split(' + ').includes(who);
    if (!owns.some((own) => theirs(own) || named(own))) continue;
    for (const own of owns) {
      const agreed = own.agreed?.[pass];
      if (agreed?.verdict && (theirs(own) || named(own) || agreed.merged)) reopen(own, pass, {});
      if (!theirs(own)) continue;
      delete own.human[pass][who];
      answers++;
      if (!Object.keys(own.human[pass]).length) delete own.human[pass];
      if (!Object.keys(own.human).length) delete own.human;
    }
    const copies = members.filter((m) => m.id !== kept);
    if (copies.length) repool(review, kept, copies);
    for (const m of copies.length ? copies : members) settle(m);
  }
  return { reviewer: who, pass, answers, reopened: before.filter(([id, verdict]) => review.records[id].agreed?.[pass]?.verdict !== verdict).map(([id]) => id) };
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
  for (const line of table(rows, ['id', 'decision', 'reason', 'by', 'sheet'], problems)) {
    checkSheet(line, sheetName(review, pass, 'disagreements'), problems);
    const kept = recordOf(review, pass, line, seen, problems);
    if (!kept) continue;
    const no = (what) => problems.push(`row ${line.row}: ${line.id}: ${what}`);
    if (!line.decision) {
      if (line.reason || line.by || line.trial) no('has a reason, trial or "by" but no decision: fill in the decision, or empty the row');
      continue;
    }
    // A row is about the record it was written for, also one that was merged since.
    const record = review.records[line.id];
    const agreed = record.agreed?.[pass]?.verdict ? record.agreed[pass] : null;
    const reason = line.reason || (agreed?.verdict === line.decision.toLowerCase() ? agreed.reason : '');
    const verdict = verdictOf({ ...line, reason }, pass, problems);
    if (!verdict) continue;
    const names = line.by.split(/[\s,;+&/]+/).filter((n) => n && n.toUpperCase() !== 'AND');
    let by;
    try { by = (names.length ? names : ['']).map(initials).join(' + '); } catch { no(`"by" must hold the initials of the person or people who decided, not "${line.by}"`); continue; }
    const judged = entries(record, pass);
    const answered = Object.fromEntries(judged);
    const columns = Object.keys(line).flatMap((k) => k.match(/^(\S+) decision$/)?.[1].toUpperCase() ?? []);
    if ([...columns, ...Object.keys(answered)].some((w) => (line[`${w.toLowerCase()} decision`] ?? '').toLowerCase() !== (answered[w]?.verdict ?? ''))) {
      no('the answers have changed since this sheet was written: run agree for a new sheet');
      continue;
    }
    const open = judged.length >= count && differ(judged);
    const same = kept.agreed?.[pass]?.verdict && side(kept.agreed[pass].verdict) === side(verdict);
    if (line.id !== kept.id && kept.agreed?.[pass]?.verdict && !same) { no(`is now a duplicate of ${kept.id}, which is agreed otherwise: empty this row and run agree`); continue; }
    if (!open) { if (!same) no(`${kept.id} is not a disagreement (any more): run agree for a new sheet`); continue; }
    const trials = pass === 2 ? trialsOf(judged) : [];
    const trial = (pass === 2 && line.trial) || agreed?.trial || (trials.length === 1 ? trials[0] : '');
    if (trials.length > 1 && !trial) { no('the reviewers name different trials: say which in the trial column'); continue; }
    if (agreed?.verdict === verdict && agreed.reason === reason && agreed.by === by && trialKey(agreed.trial) === trialKey(trial)) continue;
    write(line.id, agreedOf(pass), (own, stamp) => { (own.agreed ??= {})[pass] = { verdict, reason, by, ...(trial ? { trial } : {}), settled: true, at, ...stamp }; });
    taken++;
  }
  if (problems.length) fail(`nothing saved: ${problems.length} problem(s): ${problems.slice(0, 20).join('; ')}`);
  return taken;
}

const reviewersOf = (records, pass) => [...new Set(records.flatMap((r) => Object.keys(r.human?.[pass] ?? {})))].sort();

// Settles what all reviewers answered alike; returns the reply and the sheet of what they did not.
export function agree(review, pass, { semicolon } = {}) {
  const records = atPass(review, pass);
  const reviewers = reviewersOf(records, pass);
  if (!reviewers.length) fail(`nobody has judged pass ${pass} yet: systematic sheet, then systematic collect`);
  const write = writer(review);
  const fewer = []; const open = [];
  for (const { id } of records) {
    const record = review.records[id];
    const judged = entries(record, pass);
    const agreed = record.agreed?.[pass]?.verdict ? record.agreed[pass] : null;
    const trials = pass === 2 ? trialsOf(judged) : [];
    const fewerThanAll = judged.length < reviewers.length;
    // Settled stays settled, also when a further reviewer has judged only some records, unless an answer contradicts it.
    if (agreed && (agreed.settled || (fewerThanAll && !differ(judged) && judged.every(([, e]) => side(e.verdict) === side(agreed.verdict))))) {
      if (!agreed.trial && trials.length === 1) write(id, agreedOf(pass), (own, stamp) => { (own.agreed ??= {})[pass] = { ...agreed, trial: trials[0], ...stamp }; });
      continue;
    }
    if (fewerThanAll || differ(judged)) {
      (fewerThanAll ? fewer : open).push(id);
      if (agreed) write(id, agreedOf(pass), (own, stamp) => reopen(own, pass, stamp));
      continue;
    }
    const next = {
      verdict: judged.some(([, e]) => e.verdict === 'maybe') ? 'maybe' : judged[0][1].verdict,
      reason: [...new Set(judged.map(([, e]) => e.reason).filter(Boolean))].join('; '), by: judged.map(([who]) => who).join(' + '),
      ...(trials.length ? { trial: trials[0] } : {}),
    };
    if (['verdict', 'reason', 'by', 'trial'].some((k) => agreed?.[k] !== next[k])) write(id, agreedOf(pass), (own, stamp) => { (own.agreed ??= {})[pass] = { ...next, ...stamp }; });
  }
  const now = atPass(review, pass);
  const tally = Object.fromEntries(['include', 'maybe', 'exclude'].map((v) => [v, now.filter((r) => r.agreed?.[pass]?.verdict === v).length]));
  const some = (ids) => ({ count: ids.length, ids: ids.slice(0, 20) });
  const trial = (e) => (pass === 2 ? [e] : []);
  const disagreements = open.length ? sheet([['id', 'title', 'year', 'link', ...reviewers.flatMap((w) => [`${w} decision`, `${w} reason`, ...trial(`${w} trial`)]), 'decision', 'reason', ...trial('trial'), 'by', 'sheet'],
    ...open.map((id) => review.records[id]).map((r) => [r.id, r.title, r.year, linkOf(r), ...reviewers.flatMap((w) => { const e = r.human[pass][w]; return [e.verdict, e.reason, ...trial(e.trial)]; }), '', '', ...trial(''), '', sheetName(review, pass, 'disagreements')])], semicolon) : null;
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
