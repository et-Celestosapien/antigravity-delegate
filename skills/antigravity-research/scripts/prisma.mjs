// PRISMA 2020: the counts, the flow diagram and the report files, all from what is recorded. Nothing is typed in or computed from a result.
import { readFileSync } from 'node:fs';
import { findDuplicates, goesOn, trialKey } from './duplicates.mjs';
import { biasState, bodies, draftId, gradeJudged, openSummary, outcomesOf, trialsOf } from './judgements.mjs';
import { agree, atPass, distinct } from './sheets.mjs';
import { live, toCsv, verified } from './tables.mjs';

function fail(message) { throw new Error(message); }
export const REPORT_FILES = ['prisma.svg', 'prisma.csv', 'checklist.md', 'searches.md', 'data.csv', 'ai-use.md'];

const some = (list) => `${list.slice(0, 20).join('; ')}${list.length > 20 ? `; and ${list.length - 20} more` : ''}`;
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// ---- nothing is counted while anything waits for a person

// The records a verdict is wanted for: a report nobody could get needs none at pass 2.
export const wantedAt = (review, pass) => atPass(review, pass).filter((r) => pass === 1 || (!r.retracted && r.text !== 'none'));

// Only an earlier version could leave a record so; agree skips it, so this is the way out.
export const markedOverVerdicts = (t) => `marked as not retrieved and yet judged at full text: undo the mark (research fetch ${t} --paper <id>); if nobody read the full text, then systematic withdraw ${t} --pass 2 --reviewer <initials> --yes for each and mark it again`;
export const markedAndJudged = (review) => Object.values(review.records).filter((r) => !r.duplicateOf && r.notRetrieved && (r.human?.[2] || r.agreed?.[2]?.verdict)).map((r) => r.id);

// Everything that waits for a person, in the order report meets it. The report refuses on the first; status lists all.
export function* waiting(review) {
  const t = review.topic;
  const { certain, uncertain, large = [] } = findDuplicates(Object.values(review.records), review);
  if (certain.length || uncertain.length || large.length) {
    yield { step: 'duplicates', text: `duplicates are open, run systematic dedupe ${t} and answer them: ${some([...certain.map(([a, b]) => `${a}, ${b}`), ...uncertain.map(([a, b]) => `${a}, ${b}`), ...large.map((g) => g.group)])}` };
  }
  if (!live(review).length) yield { step: 'search', text: 'no records yet: search first' };
  // Agreement is worked out afresh on a copy: what is stored must be what agree would settle today.
  for (const pass of [1, 2]) {
    const step = `screening pass ${pass}`;
    let wanted = wantedAt(review, pass);
    const both = pass === 2 ? markedAndJudged(review) : [];
    if (both.length) yield { step, text: `${markedOverVerdicts(t)}: ${some(both)}` };
    // Nothing is asked of reviewers about a text nobody has fetched.
    const toFetch = pass === 2 ? wanted.filter((r) => !r.text && !r.human?.[2]) : [];
    if (toFetch.length) {
      yield { step: 'full texts', text: `never fetched, run research fetch ${t}: ${some(toFetch.map((r) => r.id))}` };
      wanted = wanted.filter((r) => !toFetch.includes(r));
    }
    const bad = atPass(review, pass).filter((r) => pass === 2 && !r.retracted && r.text === 'none' && r.status === 'included').map((r) => r.id);
    if (bad.length) yield { step, text: `included at pass 2 with no text at all: attach it (research fetch ${t} --paper <id> --file <pdf>) or exclude it: ${some(bad)}` };
    if (!wanted.length) continue;
    const judged = (r) => Object.keys(r.human?.[pass] ?? {}).length;
    const unjudged = wanted.filter((r) => !judged(r)).map((r) => r.id);
    const past = pass === 2 ? wanted.filter((r) => r.stale).map((r) => r.id) : [];
    if (past.length) yield { step, text: `judged on another text, those reviewers judge again (systematic sheet ${t} --pass 2 --reviewer <initials> --new, collect, then agree): ${some(past)}` };
    if (unjudged.length) { yield { step, text: `undecided at pass ${pass} (systematic sheet ${t} --pass ${pass} --reviewer <initials> --new, collect, then agree): ${some(unjudged)}` }; continue; }
    const copy = structuredClone(review);
    const { reply } = agree(copy, pass);
    const open = wanted.filter((r) => !copy.records[r.id].agreed?.[pass]?.verdict).map((r) => r.id);
    if (open.length) { yield { step, text: `open at pass ${pass}: judged by fewer reviewers (systematic sheet ${t} --pass ${pass} --reviewer <initials> --new, then collect) or in disagreement (systematic agree ${t} --pass ${pass}, then --file): ${some(open)}` }; continue; }
    const stale = wanted.filter((r) => r.agreed?.[pass]?.verdict !== copy.records[r.id].agreed[pass].verdict).map((r) => r.id);
    if (stale.length) {
      const one = new Set(wanted.flatMap((r) => Object.keys(r.human[pass]))).size < 2;
      yield { step, text: `${one && !review.oneReviewer ? `only one reviewer has judged pass ${pass}: the second judges too (systematic sheet ${t} --pass ${pass} --reviewer <initials>, then collect); only if one reviewer is all there will be, record it (systematic one-reviewer ${t}) and run systematic agree` : `the agreement of pass ${pass} is not up to date, run systematic agree`} ${t} --pass ${pass}: ${some(stale)}` };
      continue;
    }
    if (pass === 2) {
      // Reasons at full text are published, so they too are those of today.
      const excluded = wanted.filter((r) => r.agreed[2].verdict === 'exclude');
      const reworded = excluded.filter((r) => r.agreed[2].reason !== copy.records[r.id].agreed[2].reason).map((r) => r.id);
      if (reworded.length) yield { step, text: `the agreement of pass 2 is not up to date, a reason changed: run systematic agree ${t} --pass 2: ${some(reworded)}` };
      // agree keeps an agreement of two while a further reviewer has judged only some records.
      const typed = (r) => distinct(r.agreed[2].by.split(' + ').map((w) => r.human?.[2]?.[w]?.reason)).join('; ');
      const held = excluded.filter((r) => !r.agreed[2].settled && typed(r) !== r.agreed[2].reason).map((r) => r.id);
      if (held.length) yield { step, text: `a reason changed since it was agreed, and agree keeps the old one until every reviewer has judged it (systematic sheet ${t} --pass 2 --reviewer <initials> --new, collect, then agree): ${some(held)}` };
      const split = (reply.differentTrialNames?.ids ?? []).filter((id) => review.records[id].status === 'included');
      if (split.length) yield { step, text: `the reviewers name different trials, settle them (systematic agree ${t} --pass 2, then --file): ${some(split)}` };
      const unfetched = wanted.filter((r) => !r.text && r.agreed[2].verdict === 'include').map((r) => r.id);
      if (unfetched.length) yield { step: 'full texts', text: `included but never fetched, run research fetch ${t}: ${some(unfetched)}` };
    }
  }
}

function settled(review) {
  for (const { text } of waiting(review)) fail(text);
}

// ---- the counts

// Trial registers and nothing else: a "Register of Controlled Trials" such as CENTRAL is a bibliographic database.
const REGISTER = /clinicaltrials\.gov|\bct\.gov\b|trials? ?regist|regist\w* of (\w+ )*trials|ictrp|isrctn|\beu[- ]?ctr\b|euctr|eudract|\bctri\b|anzctr|chictr|\bdrks\b|\birct\b|\bjrct\b|\bumin\b/i;
const OTHER = /web[- ]?search|^websites?$|\binternet\b|google|(citation|reference)s?([- ]?lists?)?[- ]?(search|chas|check|track|screen)|^reference lists?$|snowball|(hand|manual)[- ]?search|gr[ae]y lit|contact|(check|search|screen)\w* (of )?(the )?(reference|bibliograph)/i;
export const kindOf = (name) => (/cochrane|\bcentral\b/i.test(name) ? 'database' : OTHER.test(name) ? 'other' : REGISTER.test(name) ? 'register' : 'database');
// One database under its several names and platforms; Europe PMC and PubMed hold MEDLINE.
export function databaseKey(name) {
  const bare = name.toLowerCase().replace(/\(.*?\)|\[.*?\]|<.*?>|\b(19|20)\d\d\b.*|\bvia\b.*|\b(ovid|ebsco(host)?|elsevier|wiley|proquest|com|core collection)\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (/europe ?pmc|pubmed|medline/.test(bare)) return 'medline';
  if (/^central\b|^cochrane( central( register.*)?| library)?$|register of controlled trials/.test(bare)) return 'central';
  return bare.replace('web of knowledge', 'web of science') || name.toLowerCase();
}

// Where one record ends up: exactly one box.
function box(r) {
  if (!goesOn(r)) return ['excludedPass1'];
  if (r.notRetrieved || r.text === 'none') return ['notRetrieved'];
  if (r.retracted) return ['excludedPass2', 'retracted'];
  const second = r.agreed[2];
  return second.verdict === 'exclude' ? ['excludedPass2', second.reason || 'no reason given'] : ['included'];
}

const column = () => ({ identified: {}, duplicates: 0, unconfirmed: 0, screened: 0, excludedPass1: 0, sought: 0, notRetrieved: 0, assessed: 0, excludedPass2: {}, reports: 0 });
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const plain = (s) => String(s).replace(/\s+/g, ' ').replace(/[.;\s]+$/, '').trim();

// Identified: each (source, that source's own id) of a kept record once, so a search run again adds nothing. A record with a database or
// register among its sources is counted on that side; the others, and every web or citation hit, under other methods.
export function counts(review) {
  settled(review);
  const out = { ...column(), studies: 0, abstractOnly: 0, main: column(), other: column() };
  const names = new Map();
  const name = (source) => names.get(source.toLowerCase()) ?? names.set(source.toLowerCase(), source).get(source.toLowerCase());
  const records = live(review);
  const sideOf = new Map(records.map((r) => [r.id, r.sources?.some((s) => kindOf(s.name) !== 'other') ? 'main' : 'other']));
  const seen = new Set();
  const bump = (col, key, id) => { col[key][id] = (col[key][id] ?? 0) + 1; };
  for (const r of Object.values(review.records)) {
    const own = (r.own ?? r).sources;
    if (!own?.length) fail(`no source recorded for ${r.id}: search or import it again`);
    for (const { name: source, id } of own) {
      // Two records that are not one paper may carry one accession number.
      const key = `${source.toLowerCase()}\n${id}\n${r.duplicateOf ?? r.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const col = kindOf(source) === 'other' ? 'other' : 'main';
      bump(out[col], 'identified', name(source));
      bump(out, 'identified', name(source));
    }
  }
  // A web search hit that no database confirmed never became a record: identified and removed before screening.
  // The list only grows, so a hit that is a record by now, or is listed twice, is taken once.
  const keys = (x) => [x.doi && `doi ${x.doi.toLowerCase()}`, x.pmid && `pmid ${x.pmid}`, trialKey(x.title) && `title ${trialKey(x.title)}`].filter(Boolean);
  const holders = new Map(Object.values(review.records).flatMap((r) => keys(r).map((k) => [k, review.records[r.duplicateOf ?? r.id]])));
  const hit = new Set();
  for (const u of review.unmatched ?? []) {
    const mine = keys(u);
    const held = mine.map((k) => holders.get(k)).find(Boolean);
    const twice = mine.some((k) => hit.has(k)) || (held && hit.has(held.id));
    for (const k of [...mine, ...(held ? [held.id] : [])]) hit.add(k);
    // A record a web or citation search itself holds is counted there already.
    if (twice || held?.sources.some((x) => kindOf(x.name) === 'other')) continue;
    const source = name('web search');
    for (const col of [out.other, out]) { bump(col, 'identified', source); if (!held) col.unconfirmed++; }
  }
  const reasons = new Map();
  const included = [];
  for (const r of records) {
    const [where, why] = box(r);
    if (where === 'included') included.push(r.id);
    const key = why && plain(why).toLowerCase();
    const label = key && (reasons.get(key) ?? reasons.set(key, plain(why)).get(key));
    for (const col of [out[sideOf.get(r.id)], out]) {
      col.screened++;
      if (where === 'excludedPass1') { col.excludedPass1++; continue; }
      col.sought++;
      if (where === 'notRetrieved') { col.notRetrieved++; continue; }
      col.assessed++;
      if (label) bump(col, 'excludedPass2', label); else col.reports++;
    }
    if (where !== 'notRetrieved' && where !== 'excludedPass1' && r.text === 'abstract') out.abstractOnly++;
  }
  for (const col of [out.main, out.other, out]) col.duplicates = sum(col.identified) - col.unconfirmed - col.screened;
  const trials = trialsOf(review);
  out.studies = trials.length;
  const grouped = trials.flatMap((t) => t.records.map((r) => r.id));
  const odd = [...grouped.filter((id) => !included.includes(id)), ...included.filter((id) => !grouped.includes(id))];
  if (odd.length) fail(`the status of these does not follow the agreed verdicts, run systematic agree again: ${some(odd)}`);
  for (const [label, col] of [['databases and registers', out.main], ['other methods', out.other], ['total', out]]) {
    const holds = col.duplicates >= 0 && col.screened - col.excludedPass1 === col.sought && col.sought - col.notRetrieved === col.assessed && col.assessed - sum(col.excludedPass2) === col.reports;
    if (!holds) fail(`the counts of ${label} do not add up: ${JSON.stringify(col)}`);
  }
  return out;
}

// ---- what the review may be called

function standingOf(review) {
  const databases = new Set(review.searches.map((s) => s.source).filter((s) => s && kindOf(s) === 'database').map(databaseKey));
  // With no study included there is nothing to assess.
  // "Not reported" for every study is no appraisal.
  const rated = !trialsOf(review).length || outcomesOf(review).some((o) => {
    const states = biasState(review, o);
    return states.every((t) => !t.why) && states.some((t) => t.items.overall.judgement !== 'not reported');
  });
  const missing = [!review.protocol && 'no protocol is recorded', databases.size < 2 && `${plural(databases.size, 'database')} ${databases.size === 1 ? 'was' : 'were'} searched, not at least two`,
    !rated && 'risk of bias is not confirmed for every included study on at least one named outcome that a study reports'].filter(Boolean);
  const single = [1, 2].flatMap((pass) => {
    const judged = atPass(review, pass).map((r) => Object.keys(r.human?.[pass] ?? {})).filter((who) => who.length);
    const alone = judged.filter((who) => who.length === 1);
    return alone.length ? [`Pass ${pass} (${pass === 1 ? 'title and abstract' : 'full text'}): ${alone.length} of ${plural(judged.length, 'record')} ${alone.length === 1 ? 'was' : 'were'} judged by one person only (${[...new Set(alone.flat())].sort().join(', ')}).`] : [];
  }).join(' ');
  // Risk of bias and certainty: what one person alone confirmed.
  const outcomes = outcomesOf(review);
  const rests = [['Risk of bias', outcomes.flatMap((o) => biasState(review, o))], ['Certainty', outcomes.flatMap((o) => bodies(review, o).bodies.filter((b) => b.trials.length).map((b) => gradeJudged(review, o, b)))]]
    .map(([what, list]) => {
      const done = list.filter((s) => s.why === '');
      const alone = done.filter((s) => s.by.length === 1);
      return alone.length ? `${what}: ${alone.length} of ${plural(done.length, 'judgement')} ${alone.length === 1 ? 'rests' : 'rest'} on one person only (${[...new Set(alone.flatMap((s) => s.by))].sort().join(', ')}).` : '';
    });
  const alone = [single, ...rests].filter(Boolean);
  if (alone.length) alone.push(review.oneReviewer ? `The user recorded on ${review.oneReviewer} that one person is all there will be.` : 'No choice to work with one person was recorded.');
  return { name: missing.length ? 'Evidence review' : 'Systematic review', missing, single: alone.join(' '), screening: single, bias: rests[0], certainty: rests[1] };
}
// A protocol stored after anyone, person or model, had begun to screen is said to be late wherever the review is described.
const lateNote = (review) => (review.protocol?.versions?.[0].afterScreening ? 'The protocol was stored after screening had begun.' : review.protocol?.versions?.[0].afterSuggestions ? 'The protocol was stored after AI suggestions for screening had been made.' : '');
const notCalled = (standing) => (standing.missing.length ? `This is called an evidence review because ${standing.missing.join(' and ')}.` : '');

// Searches whose last run took fewer records than it found.
const cutOff = (review) => [...new Map(review.searches.filter((s) => s.cut !== undefined).map((s) => [`${s.source}\n${s.query}`, s])).values()].filter((s) => s.cut);
const cutNote = (review) => {
  const cut = cutOff(review);
  return cut.length ? `Not the whole result: ${cut.map((s) => `the ${s.source} search of ${s.date} found ${s.hits} and only ${s.taken} were taken`).join('; ')}.` : '';
};

// ---- the diagram

// Estimated width in pixels at 12px Arial, erring wide, so that no text leaves its box.
const wide = (s) => [...s].reduce((n, c) => n + (/[il.,:;'|!()[\] ]/.test(c) ? 4.5 : /[mwMW@%]/.test(c) ? 11.5 : /\p{Lu}/u.test(c) ? 9 : c.codePointAt(0) > 0x2e7f ? 12.5 : 7), 0);
function wrap(text, width) {
  const lines = [''];
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const last = lines.at(-1);
    if (wide(last ? `${last} ${word}` : word) <= width) { lines[lines.length - 1] = last ? `${last} ${word}` : word; continue; }
    let rest = word;
    if (last) lines.push('');
    for (const c of rest) {
      if (wide(lines.at(-1) + c) > width) lines.push('');
      lines[lines.length - 1] += c;
    }
  }
  return lines;
}
// XML allows no other control characters, also not escaped.
const xml = (s) => s.replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

const WIDTH = 280; const GAP = 24; const LINE = 16; const PAD = 10;
const n = (v) => `(n = ${v})`;
function columnBoxes(c) {
  const of = (kind) => Object.entries(c.identified).filter(([s]) => kindOf(s) === kind);
  const group = (label, kind) => (of(kind).length ? [`${label} ${n(sum(Object.fromEntries(of(kind))))}`, ...of(kind).map(([s, v]) => `- ${s} ${n(v)}`)] : []);
  return [
    [['Records identified from:', ...group('Databases', 'database'), ...group('Registers', 'register'), ...group('Other methods', 'other')],
      ['Records removed before screening:', `Duplicates ${n(c.duplicates)}`, ...(c.unconfirmed ? [`Not confirmed in a database ${n(c.unconfirmed)}`] : [])]],
    [[`Records screened ${n(c.screened)}`], [`Records excluded ${n(c.excludedPass1)}`]],
    [[`Reports sought for retrieval ${n(c.sought)}`], [`Reports not retrieved ${n(c.notRetrieved)}`]],
    [[`Reports assessed for eligibility ${n(c.assessed)}`], [`Reports excluded ${n(sum(c.excludedPass2))}`, ...Object.entries(c.excludedPass2).map(([why, v]) => `- ${why} ${n(v)}`)]],
  ];
}

export function flowSvg(total, title, notes) {
  const columns = [['Identification of studies via databases and registers', total.main]];
  if (sum(total.other.identified)) columns.push(['Identification of studies via other methods', total.other]);
  const boxes = columns.map(([, c]) => columnBoxes(c).map((row) => row.map((lines) => lines.flatMap((l) => wrap(l, WIDTH - 2 * PAD)))));
  const span = 2 * WIDTH + GAP;
  const width = columns.length * (span + GAP) + GAP;
  const out = [];
  const text = (x, y, lines) => lines.forEach((l, i) => out.push(`<text x="${x}" y="${y + i * LINE}">${xml(l)}</text>`));
  const rect = (x, y, w, h) => out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#222"/>`);
  const arrow = (d) => out.push(`<path d="${d}" fill="none" stroke="#222" marker-end="url(#a)"/>`);
  let y = GAP;
  const heading = wrap(title, width - 2 * GAP);
  text(GAP, y + 4, heading);
  y += heading.length * LINE + GAP;
  columns.forEach(([label], i) => text(GAP + i * (span + GAP), y, wrap(label, span)));
  y += 2 * LINE;
  for (let row = 0; row < 4; row++) {
    const h = Math.max(...boxes.flatMap((b) => b[row].map((lines) => lines.length))) * LINE + 2 * PAD;
    boxes.forEach((b, i) => {
      const x = GAP + i * (span + GAP);
      b[row].forEach((lines, k) => { rect(x + k * (WIDTH + GAP), y, WIDTH, h); text(x + k * (WIDTH + GAP) + PAD, y + PAD + 11, lines); });
      arrow(`M${x + WIDTH} ${y + 20}H${x + WIDTH + GAP}`);
      arrow(`M${x + WIDTH / 2} ${y + h}V${y + h + GAP}`);
    });
    y += h + GAP;
  }
  const last = [`Studies included ${n(total.studies)}`, `Reports of included studies ${n(total.reports)}`, ...(total.abstractOnly ? [`Reports read as abstract only, among all assessed ${n(total.abstractOnly)}`] : [])].flatMap((l) => wrap(l, WIDTH - 2 * PAD));
  const h = last.length * LINE + 2 * PAD;
  // Every further column runs into the one box of included studies.
  if (columns.length > 1) out.push(`<path d="M${GAP + span + GAP + WIDTH / 2} ${y}V${y + h / 2}H${GAP + WIDTH}" fill="none" stroke="#222" marker-end="url(#a)"/>`);
  rect(GAP, y, WIDTH, h);
  text(GAP + PAD, y + PAD + 11, last);
  y += h + GAP;
  for (const note of notes.filter(Boolean)) {
    const lines = wrap(note, width - 2 * GAP);
    text(GAP, y + 4, lines);
    y += lines.length * LINE + PAD;
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y + GAP}" viewBox="0 0 ${width} ${y + GAP}" font-family="Arial, Helvetica, sans-serif" font-size="12" role="img">
<title>${xml(title)}</title>
<defs><marker id="a" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8z" fill="#222"/></marker></defs>
<rect width="100%" height="100%" fill="#fff"/>
${out.join('\n')}
</svg>
`;
}

function flowCsv(total) {
  const row = (stage, detail, of) => [stage, detail, of(total.main), of(total.other), of(total)];
  const sources = Object.keys(total.identified);
  return toCsv([['stage', 'source or reason', 'databases and registers', 'other methods', 'total'],
    ...sources.map((s) => row('identified', s, (c) => c.identified[s] ?? 0)),
    row('identified', 'all', (c) => sum(c.identified)),
    ...['duplicates', 'unconfirmed', 'screened', 'excludedPass1', 'sought', 'notRetrieved', 'assessed'].map((k) => row(k, '', (c) => c[k])),
    ...Object.keys(total.excludedPass2).map((why) => row('excludedPass2', why, (c) => c.excludedPass2[why] ?? 0)),
    row('reports', '', (c) => c.reports),
    ['studies', '', '', '', total.studies]]);
}

// ---- the written files

const md = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/[\\`*_[\]<>|#]/g, '\\$&').trim();

function searchesMd(review, standing) {
  const blocks = review.searches.map((s, i) => {
    const fence = '~'.repeat(Math.max(3, ...(s.query.match(/~+/g) ?? []).map((f) => f.length + 1)));
    const facts = [s.source && `Counted as: ${{ database: 'database', register: 'register', other: 'other methods' }[kindOf(s.source)]}`, `Date: ${s.date}`, `Hits: ${s.hits}`, `Taken: ${s.taken}`, s.cut && '**Cut off: not all hits were taken**', s.skipped && `Parts of the export not read: ${s.skipped}`,
      s.merged?.length && `Already held when added: ${s.merged.length}`, s.file && `Imported file, SHA-256 ${s.file}`].filter(Boolean);
    return [`## ${i + 1}. ${md(s.source ?? 'source not recorded')}`, '', ...facts.map((f) => `- ${f}`), ...(s.warnings ?? []).map((w) => `- Warning from the database: ${md(w)}`), '', `${fence}text`, s.query, fence].join('\n');
  });
  return `# Searches, as run\n\n${[cutNote(review), notCalled(standing), 'Citation searches take only titles that hold the named words. Hits are what the source reported; records identified in the flow diagram count each entry of a source once.'].filter(Boolean).join('\n\n')}\n\n${blocks.join('\n\n')}\n`;
}

// Where each checklist item is answered. Only what a file here really shows; everything else is the authors' to write.
function answered(assessed, extracted, versions) {
  return {
    ...(versions.length ? { '24b': `${versions.at(-1).file}; checklist.md, list below`, '24c': 'checklist.md, list below' } : {}),
    6: 'searches.md', 7: 'searches.md', 8: 'ai-use.md (add whether the reviewers worked independently)', ...(extracted ? { 9: 'ai-use.md (add contact with investigators and independence)' } : {}),
    ...(assessed ? { 11: 'ai-use.md (add the independence of the assessors)' } : {}),
    '16a': 'prisma.svg, prisma.csv', '16b': 'checklist.md, list below',
  };
}
function checklistMd(review, standing, assessed, extracted) {
  const items = readFileSync(new URL('../references/prisma-checklist.md', import.meta.url), 'utf8').split(/\r?\n/).filter((l) => /^\| \d/.test(l)).map((l) => l.split('|').map((c) => c.trim()).slice(1, 4));
  const versions = review.protocol?.versions ?? [];
  const where = answered(assessed, extracted, versions);
  const one = { 8: standing.screening, 11: standing.bias, 15: standing.certainty };
  const note = (item) => (item === '1' && standing.missing.length ? ` (not met: ${standing.missing.join(' and ')})` : one[item] ? ` (${one[item]})` : '');
  const excluded = live(review).filter((r) => goesOn(r) && box(r)[0] !== 'included');
  return ['# PRISMA 2020 checklist', '', 'Items: Page MJ et al. BMJ 2021;372:n71, CC BY 4.0, wording shortened (https://doi.org/10.1136/bmj.n71).', '',
    ...[notCalled(standing), lateNote(review), standing.single, cutNote(review), assessed ? '' : 'Risk of bias and certainty were not assessed.'].filter(Boolean).flatMap((s) => [s, '']),
    '"Answered by" names the file that holds the material; the authors still check it and put it in the report. Edit a copy of this file: the next report run replaces it.', '',
    '| Item | Section | What to report | Answered by |', '|---|---|---|---|',
    ...items.map(([item, section, what]) => `| ${item} | ${section} | ${what} | ${where[item] ?? 'to be written by the authors'}${note(item)} |`), '',
    '## Item 16b: reports sought and not included', '',
    ...(excluded.length ? excluded.map((r) => { const [where, why] = box(r); return `- ${md(r.id)}: ${md(r.title)} (${md(r.year) || 'no year'}): ${where === 'notRetrieved' ? 'not retrieved' : md(why)}`; }) : ['None.']), '',
    ...(versions.length ? ['## Items 24b and 24c: protocol and amendments', '',
      ...versions.map((v, i) => `- ${v.file}, ${v.date}, ${i ? `amendment${v.afterScreening ? ', made after screening began' : v.afterSuggestions ? ', made after AI suggestions for screening' : ''}: ${md(v.reason)} (changes: ${v.file.replace(/\.md$/, '.diff')})` : `first version${v.afterScreening ? ', stored after screening began' : v.afterSuggestions ? ', stored after AI suggestions for screening' : ''}`}; SHA-256 ${v.sha256}`), ''] : [])].join('\n');
}

// ---- data for RevMan or R
// The number columns are always empty, which means "not filled in", never "not reported": which arm, subgroup, time point or
// direction a number belongs to cannot be read safely from a sentence. A person fills them in from the finding and quote beside them.

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function dataCsv(papers) {
  const head = ['study', 'study_reports', 'record', 'year', 'text', 'design', 'arm', 'arm_n', 'kind', 'outcome', 'timepoint', 'comparison', 'population', 'events', 'total', 'mean', 'sd', 'effect_measure', 'effect', 'ci_percent', 'ci_low', 'ci_high', 'finding', 'quote'];
  const sorted = [...papers].sort((a, b) => (a.record.id < b.record.id ? -1 : 1));
  // One study under one name, as in the flow diagram, however its reports type it.
  const studyKey = (r) => trialKey(r.group) || trialKey(r.id);
  const studies = new Map();
  for (const { record: r } of sorted) (studies.get(studyKey(r)) ?? studies.set(studyKey(r), { label: r.group || r.id, reports: 0 }).get(studyKey(r))).reports++;
  const rows = sorted.flatMap(({ record: r, form, text }) => {
    if (!form) return [];
    const { label } = verified(text);
    const good = (f) => (f.ok && !/^not reported\.?$/i.test(f.value.trim()) ? f.value : '');
    const found = [...form.results.map((x) => ({ kind: 'result', ...x })), ...form.harms.map((h) => ({ kind: 'harm', outcome: h.event, timepoint: '', comparison: '', population: '', finding: h.finding }))];
    const study = studies.get(studyKey(r));
    return found.filter((x) => good(x.finding)).flatMap((x) => {
      const named = form.arms.filter((a) => a.name.trim() && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(a.name)}(?![\\p{L}\\p{N}])`, 'iu').test(x.comparison));
      // The arms compared, where at least two are recognised; else every arm of the paper.
      const arms = named.length > 1 ? named : form.arms.length ? form.arms : [null];
      return arms.map((a) => [study.label, study.reports, r.id, r.year, r.text, good(form.design), a ? label(a.name) : '', a ? good(a.n) : '', x.kind, label(x.outcome), label(x.timepoint), label(x.comparison), label(x.population),
        ...Array(9).fill(''), x.finding.value, x.finding.quote]);
    });
  });
  return toCsv([head, ...rows]);
}

// ---- who did what

const tally = (list) => [...list.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map())].map(([k, v]) => `${k}: ${v}`).join(', ');
const models = (list) => tally(list.map((x) => x.model || 'model not recorded'));

function aiUseMd(review, papers, standing, assessed, summary) {
  const records = live(review);
  const all = Object.values(review.records);
  const lines = ['# Use of AI, and what people decided', '', ...[notCalled(standing), lateNote(review), standing.single].filter(Boolean).flatMap((s) => [s, '']), 'An AI suggestion is never counted as a decision. Only what a person typed into a sheet counts.', '', '## What a model suggested, extracted or drafted', ''];
  const suggestions = [['Gemini', 1, (r) => r.suggestion], ['Gemini', 2, (r) => r.fullSuggestion], ['Claude', 1, (r) => r.claude?.[1]], ['Claude', 2, (r) => r.claude?.[2]]]
    .map(([ai, pass, of]) => ({ ai, pass, of, given: records.filter(of) })).filter((s) => s.given.length);
  for (const { ai, pass, of, given } of suggestions) lines.push(`- Screening suggestions, pass ${pass}, ${ai}: ${given.length} records (${ai === 'Claude' ? 'exact Claude model not recorded' : models(given.map(of))})`);
  const forms = papers.filter((p) => p.form);
  if (forms.length) lines.push(`- Data extraction: ${forms.length} paper(s) (${models(forms.map((p) => p.form))})`);
  const missing = papers.filter((p) => !p.form);
  if (missing.length) lines.push(`- Included but without a current extraction, so not in data.csv: ${missing.map((p) => p.record.id).join(', ')}`);
  const bias = Object.values(review.judgements?.bias ?? {});
  const grade = Object.values(review.judgements?.grade ?? {});
  const designs = Object.values(review.judgements?.design ?? {});
  if (bias.length) lines.push(`- Risk-of-bias drafts: ${bias.length} (${models(bias)})`);
  if (designs.length) lines.push(`- Study designs read by a model: ${designs.length}`);
  if (grade.length) lines.push(`- GRADE reason drafts: ${grade.length} (${models(grade)})`);
  const web = review.searches.filter((s) => s.source === 'web search');
  if (web.length) lines.push(`- Web searches run by a model: ${web.length} (${models(web)})`);
  if (summary) lines.push('- summary.md in the review folder was written by Claude; this report does not check it');

  lines.push('', '## What people decided (initials)', '');
  for (const pass of [1, 2]) {
    const who = tally(records.flatMap((r) => Object.keys(r.human?.[pass] ?? {}).sort()));
    if (who) lines.push(`- Records judged at pass ${pass}: ${who}`);
    const agreed = records.filter((r) => r.agreed?.[pass]?.verdict);
    const hand = agreed.filter((r) => r.agreed[pass].settled);
    if (hand.length) lines.push(`- Disagreements settled by hand at pass ${pass}: ${tally(hand.map((r) => r.agreed[pass].by))}`);
    const one = agreed.filter((r) => !r.agreed[pass].by.includes(' + ') && !r.agreed[pass].settled);
    if (one.length) lines.push(`- Settled on one person's judgement alone at pass ${pass}: ${one.length}`);
  }
  // Only confirmations of the draft as it is now.
  const confirmed = [...bias, ...grade, ...designs].flatMap((entry) => Object.entries(entry.confirmed ?? {}).filter(([, c]) => c.draft === draftId(entry)).map(([who, c]) => ({ who, entry, c })));
  const rows = confirmed.flatMap(({ who, entry, c }) => (c.items
    ? Object.entries(c.items).map(([item, v]) => ({ who, what: `${entry.factors ? `GRADE ${entry.design}` : entry.trial}, ${entry.outcome}, ${item}`, said: v.judgement, ai: entry.factors ? entry.factors[item]?.levels : entry.computed[item] }))
    : [{ who, what: `${entry.trial}, design`, said: c.judgement, ai: entry.kind }]));
  if (rows.length) lines.push(`- Judgement rows confirmed (design, risk of bias, GRADE): ${tally(rows.map((x) => x.who))}`);
  const held = review.answers?.length;
  const named = (review.answers ?? []).filter((a) => a.by);
  if (named.length) lines.push(`- Duplicate questions answered by a person: ${tally(named.map((a) => a.by))}`);
  if (held > named.length) lines.push(`- Duplicate questions answered in the session, by whom was not recorded: ${held - named.length}`);

  lines.push('', '## Where people overruled the AI', '');
  const before = lines.length;
  const side = (v) => (v === 'exclude' ? 'out' : v === 'include' || v === 'maybe' ? 'on' : '');
  for (const { ai, pass, of, given } of suggestions) {
    const against = given.filter((r) => side(of(r).verdict) && r.agreed?.[pass]?.verdict && side(of(r).verdict) !== side(r.agreed[pass].verdict));
    if (against.length) lines.push(`- Pass ${pass}, against ${ai}: ${against.length} (${tally(against.map((r) => r.agreed[pass].by))}): ${some(against.map((r) => r.id))}`);
  }
  const against = rows.filter((x) => x.ai && x.said !== x.ai);
  for (const x of against) lines.push(`- ${md(x.what)}: ${x.who} "${x.said}", AI draft or its rule "${x.ai}"`);
  if (lines.length === before) lines.push('None recorded.');
  lines.push('', 'Whether a reviewer saw AI suggestions while screening is not recorded.');

  lines.push('', '## What no person has checked', '',
    `- Extracted values: ${forms.length} paper(s). A script compared each value with its quote and the quote with the paper; no confirmation by a person is recorded.`,
    '- In data.csv no number columns are filled in by a script or a model: events, total, mean, sd, effect and interval are left for a person, beside the finding and its quote. An empty cell means "not filled in", not "not reported".',
    ...(bias.length ? ['- The answers to the single signalling questions and the quotes behind them: people confirm domain judgements, not each answer.'] : []),
    ...(assessed ? [] : ['- Risk of bias and certainty: not assessed.']),
    `- Duplicates merged by the script's rules without a question: up to ${all.filter((r) => r.duplicateOf).length} record(s) were merged in all.`,
    `- Registry entries and papers grouped as one study by their registration number: ${records.filter((r) => r.linked).length} record(s).`,
    ...suggestions.map(({ ai, pass, given }) => `- The ${plural(given.length, 'suggestion')} of ${ai} at pass ${pass} are not themselves checked: people's own verdicts decide.`), '');
  return lines.join('\n');
}

// What keeps this review from being called systematic, by the report's own rules; '' when nothing does.
export function notSystematic(review) {
  try { return buildReport(review, []).missing.join(' and '); } catch (error) { return error.message.replace(/\s*\n\s*/g, ' '); }
}

// Every report file as text, or a refusal that names what is still open.
export function buildReport(review, papers, { summary } = {}) {
  const total = counts(review);
  const assessed = Object.keys(review.judgements?.bias ?? {}).length + Object.keys(review.judgements?.grade ?? {}).length > 0;
  if (assessed) {
    const open = openSummary(review);
    if (open.length) throw Object.assign(new Error(['judgements wait for a person:', ...open].join('\n')), { keepLines: true });
  }
  const standing = standingOf(review);
  const graded = assessed ? [...new Set(Object.values(review.judgements.bias ?? {}).map((e) => e.outcome))].flatMap((outcome) => bodies(review, outcome).bodies.filter((b) => b.trials.length)) : [];
  const notes = [notCalled(standing), lateNote(review), standing.single, cutNote(review), assessed && graded.length ? '' : 'Risk of bias and certainty were not assessed.'];
  return {
    name: standing.name, missing: standing.missing, counts: total,
    files: {
      'prisma.svg': flowSvg(total, `PRISMA 2020 flow diagram. ${standing.name}: ${review.topic}`, notes),
      'prisma.csv': flowCsv(total), 'checklist.md': checklistMd(review, standing, assessed, papers.some((p) => p.form)), 'searches.md': searchesMd(review, standing),
      'data.csv': dataCsv(papers), 'ai-use.md': aiUseMd(review, papers, standing, assessed, summary),
    },
  };
}
