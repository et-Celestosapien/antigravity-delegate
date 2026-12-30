// The CSV sheets people screen in: written out, read back, agreed. Only what a person typed becomes a human or agreed verdict.
import { goesOn, judgedOnAnother, otherTrial, repool, sameText, settle, settledBefore, side, standing, textVersion, trialKey, trialState } from './duplicates.mjs';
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
export function table(rows, needed, problems) {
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
export const sheet = (rows, semicolon) => toCsv(rows.map((r) => r.map((v) => (String(v ?? '').startsWith("'") && FORMULA.test(v) ? `'${v}` : v))), semicolon ? ';' : ',');

export function initials(value) {
  const who = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]+$/.test(who)) fail('--reviewer must be the initials of a person, letters and digits only');
  if (/^(AI|AGY|LLM|BOT|ANTIGRAVITY|CLAUDE|ANTHROPIC|OPUS|SONNET|HAIKU|FABLE|GEMINI|GOOGLE|BARD|GEMMA|CHATGPT|OPENAI|GPT\d*|CODEX|COPILOT|LLAMA|META|MISTRAL|GROK|DEEPSEEK|QWEN|PERPLEXITY|COHERE)\d*$|^O\d+$/.test(who)) fail(`${who} is the name of an AI: only people are reviewers. An AI's view goes in with suggest`);
  return who;
}

// A report marked as not retrieved is judged by nobody at full text.
export const atPass = (review, pass) => live(review).filter((r) => pass === 1 || (goesOn(r) && !r.notRetrieved));
const entries = (r, pass) => Object.entries(r.human?.[pass] ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
export const GEMINI = { 1: 'suggestion', 2: 'fullSuggestion' };
// What the `sheet` column says, so that a sheet is read only as what it was written for.
const sheetName = (review, pass, of) => `${review.topic} pass ${pass} ${of}`;
const differ = (judged) => new Set(judged.map(([, e]) => side(e.verdict))).size > 1;
// Also those whose only verdict here is on another text: they are still awaited.
export const reviewersOf = (records, pass) => [...new Set(records.flatMap((r) => [...Object.keys(r.human?.[pass] ?? {}), ...(pass === 2 ? r.stale ?? [] : [])]))].sort();
// The answer a record itself holds; a kept record shows its duplicates' too.
const ownEntry = (record, pass, who) => (record.own ?? record).human?.[pass]?.[who];

function copiesOf(review) {
  const dups = new Map();
  for (const r of Object.values(review.records)) if (r.duplicateOf) (dups.get(r.duplicateOf) ?? dups.set(r.duplicateOf, []).get(r.duplicateOf)).push(r);
  return dups;
}
// The records whose entries count for a row: a kept one with its duplicates, any other alone.
function membersOf(review) {
  const dups = copiesOf(review);
  return (id) => {
    const record = review.records[id];
    const copies = dups.get(id);
    return copies ? [{ id, ...record.own }, ...copies] : [record];
  };
}

// One reviewer's sheet: their own earlier answers, nobody else's. `withAi` lists the AIs whose columns to add.
export function screeningSheet(review, pass, { reviewer, withAi = [], onlyNew, semicolon }) {
  const who = initials(reviewer);
  const records = atPass(review, pass).filter((r) => !onlyNew || !r.human?.[pass]?.[who]);
  if (!records.length) return null;
  const ai = (r) => withAi.flatMap((name) => { const s = name === 'claude' ? r.claude?.[pass] : r[GEMINI[pass]]; return [s?.verdict, s?.reason]; });
  const trial = (e) => (pass === 2 ? [e] : []);
  const version = (r) => (pass === 2 ? [textVersion(review, r)] : []);
  return sheet([['id', 'title', 'year', 'abstract', 'link', 'decision', 'reason', ...trial('trial'), ...withAi.flatMap((name) => [name, `${name} reason`]), ...trial('text version'), 'sheet'],
    ...records.map((r) => { const e = r.human?.[pass]?.[who]; return [r.id, r.title, r.year, r.abstract, linkOf(r), e?.verdict, e?.reason, ...trial(ownEntry(r, pass, who)?.trial), ...ai(r), ...version(r), sheetName(review, pass, who)]; })], semicolon);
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
  if (pass === 2 && decision && kept.notRetrieved) { problems.push(`row ${row}: ${kept.id} is marked as not retrieved: empty this row, or attach its file (research fetch --paper ${kept.id} --file)`); return null; }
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
    const named = pass === 2 ? ownEntry(review.records[line.id], pass, who)?.trial : '';
    if (named && !trial && line.decision) { trial = named; held ||= 'trial' in line; }
    const verdict = verdictOf({ ...line, reason }, pass, problems);
    const on = pass === 2 ? line['text version'] ?? '' : '';
    if (verdict && pass === 2 && !/^\S+ [0-9a-f]{16}$/.test(on)) problems.push(`row ${line.row}: ${line.id}: the "text version" column is missing or changed: write a new sheet`);
    if (verdict !== null) decisions.push({ row: line.row, id: line.id, kept: kept.id, verdict, reason, trial, held, on });
  }
  return { decisions, problems };
}

// Writes on the record itself (a kept one keeps its own values apart), then pools. An entry written on the kept record
// stands over its duplicates'; a newer one anywhere is stood over by none: `entryOf` names the entries it replaces.
function writer(review) {
  const dups = copiesOf(review);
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
// Takes back what was agreed, a pass or the trial; on a merged record an empty entry also covers what a duplicate had agreed.
function reopen(own, key, stamp) {
  if (stamp.merged) (own.agreed ??= {})[key] = stamp;
  else if (own.agreed) {
    delete own.agreed[key];
    if (!Object.keys(own.agreed).length) delete own.agreed;
  }
}
const agreedOf = (key) => (own) => own.agreed?.[key];
// The verdicts people settled by hand among these records that nothing newer has taken back; a merge can hide one.
const handOf = (members, pass) => standing(members, (m) => m.agreed?.[pass]).filter((v) => v.settled);

// What one person settled as the only reviewer of a pass opens when another has judged in it, until that one has judged it too.
function openAlone(review, pass, write) {
  const records = atPass(review, pass);
  if (reviewersOf(records, pass).length < 2) return [];
  const alone = records.filter((r) => {
    const agreed = r.agreed?.[pass];
    return agreed?.verdict && !agreed.settled && !agreed.by.includes(' + ') && entries(r, pass).length < 2;
  }).map((r) => r.id);
  for (const id of alone) write(id, agreedOf(pass), (own, stamp) => reopen(own, pass, stamp));
  return alone;
}

export function collect(review, pass, reviewer, rows) {
  const who = initials(reviewer);
  const { decisions, problems } = readSheet(review, pass, who, rows);
  const write = writer(review);
  const members = membersOf(review);
  const at = new Date().toISOString();
  const tally = { added: 0, changed: 0, unchanged: 0, empty: 0 };
  const keptFromBefore = []; const reopened = []; const toKept = []; const elsewhere = []; const outdated = [];
  for (const { row, id, kept, verdict, reason, trial, held, on } of decisions) {
    const record = review.records[kept];
    const mine = review.records[id];
    const pooled = record.human?.[pass]?.[who];
    const before = mine.human?.[pass]?.[who];
    if (!verdict) { if (before) keptFromBefore.push(id); else tally.empty++; continue; }
    // Written on a text that is no longer the record's: kept, and nothing else follows from it.
    if (on && !sameText(on, review, record)) {
      const list = ((mine.own ?? mine).other ??= []);
      if (!list.some((x) => x.slot === who && x.e.on === on && x.e.verdict === verdict && x.e.reason === reason)) list.push({ slot: who, e: { verdict, reason, ...(trial ? { trial } : {}), at, on } });
      (record.human?.[pass]?.[who] ? outdated : elsewhere).push({ id: kept, reviewers: [who] });
      continue;
    }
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
    const named = pass === 2 ? ownEntry(mine, pass, who)?.trial : '';
    const renamed = trialKey(named) !== trialKey(trial);
    if (before?.verdict === verdict && before.reason === reason && !renamed) { tally.unchanged++; continue; }
    if (id !== kept) toKept.push(`${id} -> ${kept}`);
    tally[before ? 'changed' : 'added']++;
    const agreed = record.agreed?.[pass]?.verdict ? record.agreed[pass] : handOf(members(kept), pass)[0];
    const undone = agreed && (id === kept && before ? before.verdict !== verdict : side(agreed.verdict) !== side(verdict));
    // A settled trial name is taken back by a new name that says otherwise, and by nothing else.
    const unnamed = renamed && members(kept).some((m) => otherTrial(m.agreed?.trial?.name, trial));
    write(id, (own) => own.human?.[pass]?.[who], (own, stamp) => {
      ((own.human ??= {})[pass] ??= {})[who] = { verdict, reason, ...(trial ? { trial } : {}), at, ...(on ? { on } : {}), ...stamp };
    });
    if (undone) { write(kept, agreedOf(pass), (own, stamp) => reopen(own, pass, stamp)); reopened.push(kept); }
    if (unnamed) write(kept, agreedOf('trial'), (own, stamp) => reopen(own, 'trial', stamp));
  }
  const alone = openAlone(review, pass, write);
  if (problems.length) fail(`nothing saved: ${problems.length} problem(s): ${problems.slice(0, 20).join('; ')}`);
  return {
    reviewer: who, pass, ...tally, ...judgedOnAnother(review, elsewhere),
    ...(outdated.length ? { newerStands: { ids: outdated.map((x) => x.id), why: `${who}'s newer verdict stands for these; the row of this sheet, written on another text, is kept and was not used` } } : {}), keptFromBefore, reopened, ...(toKept.length ? { appliedToKept: toKept } : {}),
    ...(alone.length ? { openedForSecondReviewer: { count: alone.length, ids: alone.slice(0, 20), why: 'one person had settled them alone: each is open until the second reviewer has judged it' } } : {}),
  };
}

// Removes one reviewer's answers of one pass, and what was agreed with them.
export function withdraw(review, pass, reviewer) {
  const who = initials(reviewer);
  const groups = new Map();
  for (const r of Object.values(review.records)) (groups.get(r.duplicateOf ?? r.id) ?? groups.set(r.duplicateOf ?? r.id, []).get(r.duplicateOf ?? r.id)).push(r);
  const state = (r) => [r.agreed?.[pass]?.verdict ?? '', pass === 2 ? r.group : ''];
  const before = live(review).map((r) => [r.id, ...state(r)]);
  let answers = 0;
  for (const [kept, members] of groups) {
    const owns = members.map((m) => m.own ?? m);
    const theirs = (own) => !!own.human?.[pass]?.[who];
    const keys = pass === 2 ? [pass, 'trial'] : [pass];
    const named = (own, key) => !!own.agreed?.[key]?.by?.split(' + ').includes(who);
    // Theirs on another text goes too, or it would come back with that text.
    const past = (x) => pass === 2 && (x.slot === who || !!x.e.by?.split(' + ').includes(who));
    if (!owns.some((own) => theirs(own) || keys.some((key) => named(own, key)) || own.other?.some(past))) continue;
    for (const own of owns) {
      for (const key of keys) {
        const agreed = own.agreed?.[key];
        if (agreed?.by && (theirs(own) || named(own, key) || agreed.merged)) reopen(own, key, {});
      }
      if (own.other?.some(past)) {
        if (!theirs(own) && own.other.some((x) => x.slot === who)) answers++;
        own.other = own.other.filter((x) => !past(x));
        if (!own.other.length) delete own.other;
      }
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
  const left = reviewersOf(atPass(review, pass), pass);
  return {
    reviewer: who, pass, answers, left,
    reopened: before.filter(([id, verdict, group]) => state(review.records[id]).some((v, i) => [verdict, group][i] && v !== [verdict, group][i])).map(([id]) => id),
  };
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

// The decisions a person wrote into a sheet of disagreements: a verdict, a trial name or both, each settled on its own.
export function settleRows(review, pass, rows) {
  const problems = []; const seen = new Map();
  const write = writer(review);
  const members = membersOf(review);
  const at = new Date().toISOString();
  const count = reviewersOf(atPass(review, pass), pass).length;
  let taken = 0;
  for (const line of table(rows, ['id', 'decision', 'reason', 'by', 'sheet'], problems)) {
    checkSheet(line, sheetName(review, pass, 'disagreements'), problems);
    const kept = recordOf(review, pass, line, seen, problems);
    if (!kept) continue;
    const no = (what) => problems.push(`row ${line.row}: ${line.id}: ${what}`);
    // A row is about the record it was written for, also one that was merged since.
    const record = review.records[line.id];
    const state = pass === 2 ? trialState(members(line.id)) : { said: {}, names: [], split: false, name: '' };
    const disputed = state.split || state.names.length > 1;
    const trial = pass === 2 ? line.trial ?? '' : '';
    if (!line.decision && (line.reason || ((line.by || trial) && !(trial && disputed)))) {
      no('has a reason, trial or "by" but no decision: fill in the decision, or empty the row');
      continue;
    }
    if (!line.decision && !trial) continue;
    const names = line.by.split(/[\s,;+&/]+/).filter((n) => n && n.toUpperCase() !== 'AND');
    let by;
    try { by = (names.length ? names : ['']).map(initials).join(' + '); } catch { no(`"by" must hold the initials of the person or people who decided, not "${line.by}"`); continue; }
    const judged = entries(record, pass);
    const answered = Object.fromEntries(judged);
    const columns = Object.keys(line).flatMap((k) => k.match(/^(\S+) (?:decision|trial)$/)?.[1].toUpperCase() ?? []);
    const stale = [...new Set([...columns, ...Object.keys(answered)])].some((w) => (line[`${w.toLowerCase()} decision`] ?? '').toLowerCase() !== (answered[w]?.verdict ?? '')
      || trialKey(line[`${w.toLowerCase()} trial`]) !== trialKey(state.said[w]));
    if (stale) { no('the answers have changed since this sheet was written: run agree for a new sheet'); continue; }
    const on = pass === 2 ? { on: textVersion(review, kept) } : {};
    if (pass === 2 && !sameText(String(line['text version'] ?? '').includes(' ') ? line['text version'] : '- -', review, kept)) { no('the text has changed since this sheet was written: run agree for a new sheet'); continue; }
    let took = false;
    if (line.decision) {
      const agreed = record.agreed?.[pass]?.verdict ? record.agreed[pass] : null;
      const reason = line.reason || (agreed?.verdict === line.decision.toLowerCase() ? agreed.reason : '');
      const verdict = verdictOf({ ...line, reason }, pass, problems);
      if (!verdict) continue;
      // Also open: a settlement that a merge hides, which only a person may replace.
      const open = judged.length >= count && (differ(judged) || (!kept.agreed?.[pass]?.verdict && handOf(members(line.id), pass).length > 0));
      const same = kept.agreed?.[pass]?.verdict && side(kept.agreed[pass].verdict) === side(verdict);
      if (line.id !== kept.id && kept.agreed?.[pass]?.verdict && !same) { no(`is now a duplicate of ${kept.id}, which is agreed otherwise: empty this row and run agree`); continue; }
      if (!open) {
        if (same && line.reason && line.reason !== kept.agreed[pass].reason) { no('the verdict is already agreed, so a reason typed here would be lost: empty decision and reason, and settle only the trial'); continue; }
        if (!same && !(trial && disputed)) { no(`${kept.id} is not a disagreement (any more): run agree for a new sheet`); continue; }
        if (!same) { no('the verdict here is not a disagreement: leave the decision empty and settle the trial'); continue; }
        if (state.split && !trial) { no('the reviewers name different trials: say which in the trial column'); continue; }
      } else if (agreed?.verdict !== verdict || agreed.reason !== reason || agreed.by !== by) {
        write(line.id, agreedOf(pass), (own, stamp) => { (own.agreed ??= {})[pass] = { verdict, reason, by, settled: true, at, ...on, ...stamp }; });
        took = true;
      }
    }
    if (trial) {
      const held = record.agreed?.trial ?? record.own?.agreed?.trial;
      if (!disputed && otherTrial(trial, state.name)) no(`the trial of ${kept.id} is not a disagreement (any more): run agree for a new sheet`);
      else if ((disputed || !state.name) && !(!state.split && trialKey(held?.name) === trialKey(trial) && held?.by === by)) {
        write(line.id, agreedOf('trial'), (own, stamp) => { (own.agreed ??= {}).trial = { name: trial, by, settled: true, at, ...on, ...stamp }; });
        took = true;
      }
    }
    if (took) taken++;
  }
  if (problems.length) fail(`nothing saved: ${problems.length} problem(s): ${problems.slice(0, 20).join('; ')}`);
  return taken;
}

// Reasons that differ only in case, spacing or end punctuation are one, in the first one's words.
export const distinct = (reasons) => [...new Map(reasons.filter(Boolean).reverse().map((r) => [r.toLowerCase().replace(/\s+/g, ' ').replace(/[.;,!?\s]+$/, ''), r])).values()].reverse();

// Settles what all reviewers answered alike; returns the reply and the sheet of what they did not.
export function agree(review, pass, { semicolon } = {}) {
  const records = atPass(review, pass);
  const reviewers = reviewersOf(records, pass);
  if (!reviewers.length) fail(`nobody has judged pass ${pass} yet: systematic sheet, then systematic collect`);
  const write = writer(review);
  const members = membersOf(review);
  const fewer = []; const open = []; const renamed = []; const listed = [];
  const settled = pass === 2 ? records.map(({ id }) => ({ id, by: settledBefore(review, id) })).filter((x) => x.by) : [];
  for (const { id } of records) {
    const record = review.records[id];
    const judged = entries(record, pass);
    const agreed = record.agreed?.[pass]?.verdict ? record.agreed[pass] : null;
    const fewerThanAll = judged.length < reviewers.length;
    // Settled by hand, or agreed by two or more people, stays when a further reviewer has judged only some records.
    const hand = handOf(members(id), pass).length > 0;
    // Two answers of one reviewer that clash say nothing.
    const clash = !!record.conflict?.some((c) => c.startsWith(`pass ${pass} `) && c !== `pass ${pass} agreed`);
    const stays = agreed && (hand || (agreed.by.includes(' + ') && fewerThanAll && judged.every(([, e]) => side(e.verdict) === side(agreed.verdict))));
    if (!stays && (fewerThanAll || clash || hand || differ(judged))) {
      (fewerThanAll || (clash && !differ(judged)) ? fewer : open).push(id);
      if (agreed) write(id, agreedOf(pass), (own, stamp) => reopen(own, pass, stamp));
    } else if (!stays) {
      const on = judged.find(([, e]) => e.on)?.[1].on;
      const next = {
        ...(on ? { on } : {}), verdict: judged.some(([, e]) => e.verdict === 'maybe') ? 'maybe' : judged[0][1].verdict,
        reason: distinct(judged.map(([, e]) => e.reason)).join('; '), by: judged.map(([who]) => who).join(' + '),
      };
      if (['verdict', 'reason', 'by', 'on'].some((k) => agreed?.[k] !== next[k])) write(id, agreedOf(pass), (own, stamp) => { (own.agreed ??= {})[pass] = { ...next, ...stamp }; });
    }
    // Two trial names are settled like two verdicts, and apart from them.
    const state = pass === 2 ? trialState(members(id)) : null;
    if (state?.split) renamed.push(id);
    if (state?.split || open.at(-1) === id) listed.push({ id, said: state?.said });
  }
  const now = atPass(review, pass);
  const onOne = now.filter((r) => r.agreed?.[pass]?.verdict && !r.agreed[pass].settled && !r.agreed[pass].by.includes(' + ')).length;
  const tally = Object.fromEntries(['include', 'maybe', 'exclude'].map((v) => [v, now.filter((r) => r.agreed?.[pass]?.verdict === v).length]));
  const some = (ids) => ({ count: ids.length, ids: ids.slice(0, 20) });
  const trial = (e) => (pass === 2 ? [e] : []);
  const disagreements = listed.length ? sheet([['id', 'title', 'year', 'link', ...reviewers.flatMap((w) => [`${w} decision`, `${w} reason`, ...trial(`${w} trial`)]), 'decision', 'reason', ...trial('trial'), 'by', ...trial('text version'), 'sheet'],
    ...listed.map(({ id, said }) => { const r = review.records[id]; return [r.id, r.title, r.year, linkOf(r), ...reviewers.flatMap((w) => { const e = r.human?.[pass]?.[w]; return [e?.verdict, e?.reason, ...trial(said?.[w])]; }), '', '', ...trial(''), '', ...(pass === 2 ? [textVersion(review, r)] : []), sheetName(review, pass, 'disagreements')]; })], semicolon) : null;
  return {
    reply: {
      pass, records: records.length, reviewers: Object.fromEntries(reviewers.map((w) => [w, records.filter((r) => r.human?.[pass]?.[w]).length])),
      ...(reviewers.length === 1 ? { oneReviewer: `only ${reviewers[0]} has judged: settled by that one reviewer, and the report must say so` } : {}),
      agreed: tally, settledOnOnePerson: onOne, disagreements: some(listed.map((x) => x.id)), ...(renamed.length ? { differentTrialNames: some(renamed) } : {}), judgedByFewer: some(fewer),
      ...(pass === 2 ? judgedOnAnother(review) : {}),
      ...(settled.length ? { earlierSettlements: { records: settled.map((x) => ({ ...x, now: review.records[x.id].agreed?.[2]?.verdict ?? 'open' })), why: 'settled by hand on another text: that settlement is kept and no longer applies; tell those named' } } : {}),
      kappa: reviewers.length === 2 ? kappa(records, pass, reviewers) : `Cohen's kappa is for two reviewers, not ${reviewers.length}`,
    },
    disagreements,
  };
}
