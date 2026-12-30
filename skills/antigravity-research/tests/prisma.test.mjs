import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, counts, dataCsv, flowSvg } from '../scripts/prisma.mjs';
import { parseCsv } from '../scripts/sheets.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const TITLES = ['Zinc for colds in adults', 'Statins after stroke', 'Aspirin in pregnancy', 'Iron for fatigue', 'Melatonin and jet lag', 'Probiotics in infancy', 'Vitamin D and falls', 'Honey for cough', 'Caffeine before surgery'];
let next = 0;
// A record as review.json holds it once people agreed. `one` and `two` are the verdicts of pass 1 and 2.
function rec(id, { sources = ['PubMed'], one = 'include', two, why = '', text = 'full', by = ['AB', 'CD'], ...rest } = {}) {
  const pass = (verdict, reason) => ({ human: Object.fromEntries(by.map((w) => [w, { verdict, reason }])), agreed: { verdict, reason, by: by.join(' + ') } });
  const passes = { 1: one && pass(one, ''), 2: two && pass(two, why) };
  const of = (k) => Object.fromEntries(Object.entries(passes).filter(([, v]) => v).map(([p, v]) => [p, v[k]]));
  const status = one === 'exclude' || two === 'exclude' ? 'excluded' : two === 'include' ? 'included' : 'candidate';
  return {
    id, title: TITLES[next++ % TITLES.length] + ` ${id}`, authors: `Author${id.replace(/\W/g, '')} A`, journal: 'J', year: '2020', doi: null, pmid: null, abstract: '', pubTypes: [], trialIds: [], foundBy: [], group: '', text, status, reason: why,
    sources: sources.map((name) => ({ name, id })), source: sources[0], human: of('human'), agreed: of('agreed'), ...rest,
  };
}
const review = (records, more = {}) => ({ topic: 'a', systematic: true, question: {}, unmatched: [], searches: [{ source: 'PubMed', query: 'colds', date: '2026-12-20', hits: records.length, taken: records.length, cut: false }], records: Object.fromEntries(records.map((r) => [r.id, r])), ...more });
const mixed = () => review([
  rec('R1', { two: 'include', group: 'ALPHA', sources: ['PubMed', 'Europe PMC'] }),
  rec('R2', { two: 'include', group: 'Alpha' }),
  rec('R3', { one: 'exclude' }),
  rec('R4', { two: 'exclude', why: 'Wrong population.' }),
  rec('R5', { two: 'exclude', why: 'wrong population' }),
  rec('R6', { text: 'none' }),
  rec('R7', { two: 'include', retracted: true, status: 'excluded' }),
  rec('R8', { sources: ['ClinicalTrials.gov'], two: 'include', text: 'abstract' }),
  rec('R9', { sources: ['web search'], two: 'include' }),
  rec('R10', { sources: ['citation searching'], one: 'exclude' }),
  { ...rec('D1', { one: null, sources: ['Embase'] }), duplicateOf: 'R1' },
], { unmatched: [{ title: 'Nowhere', reason: 'no database record' }] });

test('counts: every record in one column and one box, and the sums hold', () => {
  const r = mixed();
  r.records.R1.own = { sources: [{ name: 'PubMed', id: 'R1' }, { name: 'Europe PMC', id: 'R1' }] };
  r.records.R1.sources.push({ name: 'Embase', id: 'D1' });
  const c = counts(r);
  assert.deepEqual(c.identified, { PubMed: 7, 'Europe PMC': 1, 'ClinicalTrials.gov': 1, 'web search': 2, 'citation searching': 1, Embase: 1 });
  assert.deepEqual([c.duplicates, c.unconfirmed, c.screened, c.excludedPass1, c.sought, c.notRetrieved, c.assessed, c.reports, c.studies], [2, 1, 10, 2, 8, 1, 7, 4, 3]);
  assert.deepEqual(c.excludedPass2, { 'Wrong population': 2, retracted: 1 });
  assert.deepEqual([c.main.screened, c.other.screened, c.main.duplicates, c.other.duplicates], [8, 2, 2, 0]);
  assert.equal(Object.values(c.identified).filter(Boolean).reduce((a, b) => a + b), c.screened + c.duplicates + c.unconfirmed);
});

test('counts: refuses whatever waits for a person, naming it and the command', () => {
  const refuses = (records, pattern, more) => assert.throws(() => counts(review(records, more)), pattern);
  refuses([rec('R1', { one: null })], /undecided at pass 1 .*--new.*R1/);
  refuses([rec('R1')], /undecided at pass 2.*R1/);
  // After keep-both: one person's verdict although two screen.
  const alone = rec('R2', { one: 'exclude', by: ['AB'] });
  refuses([rec('R1', { one: 'exclude' }), alone], /open at pass 1.*--new.*R2/);
  const conflict = rec('R1', { one: 'exclude' });
  conflict.human[1].CD = { verdict: 'include', reason: '' };
  refuses([conflict], /open at pass 1.*R1/);
  const stale = rec('R1', { one: 'exclude' });
  delete stale.agreed[1];
  refuses([stale], /not up to date.*agree a --pass 1.*R1/);
  const twin = { title: 'Zinc lozenges for the common cold in adults', authors: 'Lee K', year: '2020' };
  refuses([rec('R1', { one: 'exclude', ...twin }), rec('R2', { one: 'exclude', ...twin, journal: 'Other' })], /duplicates are open.*dedupe a/);
  refuses([rec('R1', { two: 'include', text: 'none' })], /no text at all.*R1/);
  refuses([rec('R1', { two: 'include', text: null })], /never fetched.*R1/);
});

test('report: the name, one reviewer, cut searches and no assessment are said', () => {
  const r = review([rec('R1', { two: 'include', by: ['AB'] })]);
  r.searches[0] = { ...r.searches[0], hits: 500, cut: true };
  const out = buildReport(r, []);
  assert.equal(out.name, 'Evidence review');
  for (const name of ['prisma.svg', 'checklist.md', 'searches.md']) assert.match(out.files[name], /found 500 and only 1 were taken|Cut off/, name);
  for (const name of ['prisma.svg', 'checklist.md', 'ai-use.md']) assert.match(out.files[name], /judged by one person only \(AB\)/, name);
  assert.match(out.files['prisma.svg'], /were not assessed/);
  assert.doesNotMatch(out.files['prisma.svg'], /systematic review/i);
  assert.match(out.files['checklist.md'], /\| 1 \| Title \|.*not met: no protocol/);
  assert.equal(out.files['checklist.md'].match(/^\| \d+[a-f]? \|/gm).length, 42);
  assert.match(out.files['checklist.md'], /\| 3 \| Rationale \|.*to be written by the authors/);
  // With no study included, no risk of bias is asked for.
  const none = review([rec('R1', { two: 'exclude', why: 'no' })], { protocol: { registered: false } });
  none.searches.push({ ...none.searches[0], source: 'Embase' });
  assert.equal(buildReport(none, []).name, 'Systematic review');
});

test('svg: escaped, and long reasons and words stay inside their boxes', () => {
  const why = `a <b> & "c" 'd' =HYPERLINK(1) ${'W'.repeat(90)} ${'long reason '.repeat(30)}`;
  const svg = flowSvg(counts(review([rec('R1', { two: 'exclude', why })])), 'T <&>', []);
  assert.doesNotMatch(svg, /<b>|& "|T <&>/);
  assert.match(svg, /a &lt;b&gt; &amp; &quot;c&quot; &apos;d&apos;/);
  const lines = [...svg.matchAll(/<text x="(\d+)" y="(\d+)">([^<]*)<\/text>/g)];
  const boxes = [...svg.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/g)].map((m) => m.slice(1).map(Number));
  assert.ok(lines.some(([, , , t]) => /^W+$/.test(t)));
  for (const [, x, y, t] of lines) {
    const box = boxes.find(([bx, by, w, h]) => +x === bx + 10 && +y > by && +y < by + h);
    // 11.5px is the widest letter of 12px Arial.
    if (box && /^W+$/.test(t)) assert.ok(t.length * 11.5 <= box[2] - 20, t);
    if (+y > 120 && box) assert.ok(+y + 3 <= box[1] + box[3], t);
  }
});

const fact = (value, ok = true) => ({ value, quote: `q ${value}`, ok });
const paperOf = (findings, { id = 'R1', group = '', arms = ['surgery', 'control'], comparison = 'surgery vs control', timepoint = '5 years' } = {}) => ({
  record: { id, group, year: '2020', text: 'full' }, text: '',
  form: { design: fact('randomised'), arms: arms.map((name) => ({ name, n: fact('100') })), harms: [], results: findings.map((f) => ({ outcome: 'o', timepoint, comparison, population: 'all', finding: typeof f === 'string' ? fact(f) : f })) },
});
const rowsOf = (...papers) => {
  const [head, ...rows] = parseCsv(Buffer.from(dataCsv(papers)));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
};

test('data.csv: no number is read from the text, however plain it looks', () => {
  for (const finding of [
    'HR 0.75 (95% CI 0.60-0.94)', 'At 10 years, HR 0.75 (95% CI 0.60-0.94)', 'Women: HR 0.75 (95% CI 0.60-0.94)', 'Control vs surgery: HR 1.43 (95% CI 1.06-1.67)',
    'At 1 year, surgery 12/100, control 20/100; at 5 years, surgery 30/100, control 40/100', 'surgery mean 4.1 (SD 1.2), control mean 5.0 (SD 1.4)',
  ]) {
    const rows = rowsOf(paperOf([finding]));
    assert.equal(rows.length, 2, finding);
    for (const r of rows) {
      for (const column of ['events', 'total', 'mean', 'sd', 'effect_measure', 'effect', 'ci_percent', 'ci_low', 'ci_high']) assert.equal(r[column], '', `${column}: ${finding}`);
      assert.deepEqual([r.finding, r.quote], [finding, `q ${finding}`]);
    }
  }
  assert.match(buildReport(review([rec('R1', { two: 'include' })]), [paperOf(['x'])]).files['ai-use.md'], /empty cell[^\n]*not filled in[^\n]*not[^\n]*not reported/i);
});

test('data.csv: one study whatever way its name is typed, each row naming study and report; unverified and formula-like', () => {
  const rows = rowsOf(paperOf(['surgery 1/2'], { id: 'R2', group: 'Alpha' }), paperOf(['=cmd', fact('unchecked', false)], { id: 'R1', group: 'ALPHA', arms: ['a'] }));
  assert.deepEqual([...new Set(rows.map((r) => `${r.study} ${r.record} ${r.study_reports}`))], ['ALPHA R1 2', 'ALPHA R2 2']);
  assert.ok(!rows.some((r) => r.finding === 'unchecked'));
  assert.match(dataCsv([paperOf(['=cmd'])]), /"'=cmd"/);
});

test('a reason changed after agree is never published', () => {
  const r = review([rec('R1', { two: 'exclude', why: 'wrong population' })]);
  for (const who of ['AB', 'CD']) r.records.R1.human[2][who].reason = 'wrong comparator';
  assert.throws(() => counts(r), /not up to date.*agree a --pass 2.*R1/);
  // A third reviewer has judged only another record: agree keeps the old agreement, so the way out is theirs.
  const three = review([rec('R1', { two: 'exclude', why: 'wrong population' }), rec('R2', { two: 'include', by: ['AB', 'CD', 'EF'] })]);
  for (const who of ['AB', 'CD']) three.records.R1.human[2][who].reason = 'wrong comparator';
  assert.throws(() => counts(three), /--pass 2 --reviewer <initials> --new.*R1/);
});

test('two reasons that differ only in case or a full stop do not block the report (P2)', () => {
  const r = review([rec('R1', { two: 'exclude', why: 'wrong design' })]);
  r.records.R1.human[2].AB.reason = 'Wrong design.';
  r.records.R1.agreed[2].reason = 'Wrong design.';
  assert.doesNotThrow(() => counts(r));
});

test('a web hit counts once, also unmatched first and confirmed later, or unmatched again', () => {
  const later = rec('R1', { two: 'include', sources: ['web search'], doi: '10.1/x' });
  const miss = { title: 'Nowhere to be found', doi: '', pmid: '', reason: 'no database record' };
  const c = counts(review([later], { unmatched: [{ title: 'Another wording', doi: '10.1/X', pmid: '', reason: '' }, miss, { ...miss, title: 'Nowhere, to be found.' }] }));
  assert.deepEqual([c.identified['web search'], c.unconfirmed, c.screened, c.duplicates], [2, 1, 1, 0]);
  const held = rec('R2', { two: 'include' });
  const d = counts(review([held], { unmatched: [{ title: held.title, doi: '', pmid: '', reason: '' }] }));
  assert.deepEqual([d.identified['web search'], d.unconfirmed, d.duplicates], [1, 0, 1]);
});

test('source kinds, and what counts as two databases', () => {
  const kind = (name) => {
    const c = counts(review([rec('R1', { two: 'include', sources: [name] })]));
    return c.other.screened ? 'other' : /Registers \(n/.test(flowSvg(c, 't', [])) ? 'register' : 'database';
  };
  for (const name of ['Cochrane Central Register of Controlled Trials', 'CENTRAL', 'Embase', 'Web of Science', 'Science Citation Index', 'Some new index']) assert.equal(kind(name), 'database', name);
  for (const name of ['ClinicalTrials.gov', 'WHO ICTRP', 'EU CTR', 'EU Clinical Trials Register', 'EudraCT', 'ISRCTN', 'ANZCTR', 'ChiCTR', 'DRKS']) assert.equal(kind(name), 'register', name);
  for (const name of ['web search', 'Google Scholar', 'citation searching', 'citation chasing', 'snowballing', 'manual search', 'hand-searching', 'reference list checking', 'checking reference lists']) assert.equal(kind(name), 'other', name);
  const called = (...sources) => {
    const r = review([rec('R1', { one: 'exclude' })], { protocol: {} });
    r.searches = sources.map((source) => ({ ...r.searches[0], source }));
    return buildReport(r, []).name;
  };
  for (const pair of [['PubMed', 'Europe PMC'], ['PubMed', 'MEDLINE (Ovid)'], ['Embase', 'Embase via Ovid'], ['Embase', 'Embase.com'], ['Web of Science', 'Web of Science Core Collection'], ['PubMed', 'ClinicalTrials.gov'], ['PubMed', 'snowballing'], ['Embase', 'Embase 1974 to 2026'], ['Embase', 'Embase <1974 to December 2026>'], ['Web of Science', 'Web of Science 1900 to present']]) assert.equal(called(...pair), 'Evidence review', pair.join());
  assert.equal(called('PubMed', 'Embase'), 'Systematic review');
  const r = review([rec('R1', { two: 'include' })]);
  r.searches[0].source = 'Some new index';
  assert.match(buildReport(r, []).files['searches.md'], /Counted as: database/);
});

test('single screening is said pass by pass', () => {
  const r = review([rec('R1', { two: 'include' }), rec('R2', { one: 'exclude' })]);
  delete r.records.R1.human[2].CD;
  r.records.R1.agreed[2].by = 'AB';
  const { files } = buildReport(r, []);
  for (const name of ['prisma.svg', 'checklist.md', 'ai-use.md']) assert.match(files[name].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /pass 2 \(full text\): 1 of 1 record was judged by one person only \(AB\)/i, name);
  assert.doesNotMatch(files['checklist.md'], /pass 1 \(title/i);
});

test('records sharing an accession number are both counted; retracted without text is not retrieved; abstract only is counted', () => {
  const two = [rec('R1', { one: 'exclude' }), rec('R2', { one: 'exclude' })];
  for (const r of two) r.sources = [{ name: 'PubMed', id: 'AN1' }];
  const c = counts(review(two));
  assert.deepEqual([c.identified.PubMed, c.screened, c.duplicates], [2, 2, 0]);
  const d = counts(review([rec('R3', { text: 'none', retracted: true }), rec('R4', { two: 'include', text: 'abstract' })]));
  assert.deepEqual([d.notRetrieved, d.assessed, d.abstractOnly], [1, 1, 1]);
});

test('a marked record is not retrieved whatever text it shows', () => {
  assert.equal(counts(review([rec('R1', { text: 'full', notRetrieved: true })])).notRetrieved, 1);
});

test('reviewers who name different trials stop it', () => {
  const r = review([rec('R1', { two: 'include' })]);
  r.records.R1.human[2].AB.trial = 'ALPHA';
  r.records.R1.human[2].CD.trial = 'BETA';
  assert.throws(() => counts(r), /different trials.*R1/);
});

test('command: writes the files, and after a refusal none looks current', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'prisma-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(root, 'research', 'a');
  mkdirSync(dir, { recursive: true });
  const r = review([rec('R1', { two: 'include' }), rec('R2', { one: 'exclude' })]);
  r.records.R2.claude = { 1: { verdict: 'include', reason: 'x' } };
  r.records.R1.suggestion = { verdict: 'include', reason: 'x', model: 'gemini-9' };
  const save = () => writeFileSync(join(dir, 'review.json'), JSON.stringify(r));
  const run = () => new Promise((done) => execFile(process.execPath, [here('../scripts/systematic.mjs'), 'report', 'a'], { cwd: root, encoding: 'utf8' }, (error, out, err) => done({ code: error?.code ?? 0, out, err })));
  save();
  let done = await run();
  assert.equal(done.code, 0, done.err);
  assert.equal(JSON.parse(done.out).counts.studies, 1);
  const ai = readFileSync(join(dir, 'ai-use.md'), 'utf8');
  assert.match(ai, /pass 1, Gemini: 1 records \(gemini-9: 1\)/);
  assert.match(ai, /Pass 1, against Claude: 1 \(AB \+ CD: 1\): R2/);
  assert.match(ai, /Records judged at pass 1: AB: 2, CD: 2/);
  assert.match(ai, /without a current extraction[^\n]*R1/);
  assert.match(readFileSync(join(dir, 'checklist.md'), 'utf8'), /\| 9 \|.*to be written by the authors/);
  // An author's edits survive any number of runs.
  writeFileSync(join(dir, 'checklist.md'), 'edited by hand');
  assert.equal((await run()).code, 0);
  assert.equal((await run()).code, 0);
  assert.equal(readFileSync(join(dir, 'previous-checklist.md'), 'utf8'), 'edited by hand');
  // A drafted and unconfirmed judgement stops the report.
  r.judgements = { bias: { 'cure|r1': { tool: 'rob2', outcome: 'cure', trial: 'R1', basis: {}, flags: [], results: [], answers: {}, computed: {} } } };
  save();
  done = await run();
  assert.equal(done.code, 1);
  assert.match(done.err, /judgements wait for a person.*"cure".*systematic bias/s);
  for (const name of ['prisma.svg', 'ai-use.md']) assert.deepEqual([existsSync(join(dir, name)), existsSync(join(dir, `previous-${name}`))], [false, true]);
});

test('duplicate answers are credited to a person only when initials were given', () => {
  const r = review([rec('R1', { two: 'include' })]);
  r.answers = [{ same: false, ids: ['a', 'b'] }, { same: true, ids: ['c', 'd'] }, { same: false, ids: ['e', 'f'], by: 'AB' }];
  const ai = buildReport(r, []).files['ai-use.md'];
  assert.match(ai, /Duplicate questions answered by a person: AB: 1\n/);
  assert.match(ai, /answered in the session, by whom was not recorded: 2\n/);
  assert.doesNotMatch(ai, /who is not recorded/);
});
