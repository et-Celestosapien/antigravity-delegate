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
  for (const name of ['prisma.svg', 'checklist.md', 'ai-use.md']) assert.match(out.files[name], /Only one person \(AB\)/, name);
  assert.match(out.files['prisma.svg'], /were not assessed/);
  assert.doesNotMatch(out.files['prisma.svg'], /systematic review/i);
  assert.match(out.files['checklist.md'], /\| 1 \| Title \|.*not met: no protocol/);
  assert.equal(out.files['checklist.md'].match(/^\| \d+[a-f]? \|/gm).length, 42);
  assert.match(out.files['checklist.md'], /\| 3 \| Rationale \|.*to be written by the authors/);
  r.protocol = { registered: false };
  r.searches.push({ ...r.searches[0], source: 'Embase' });
  assert.equal(buildReport(r, []).name, 'Systematic review');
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

test('data.csv: verified values, and numbers in their columns only where the finding says which is which', () => {
  const fact = (value, ok = true) => ({ value, quote: `q ${value}`, ok });
  const form = {
    design: fact('randomised'), arms: [{ name: 'zinc', n: fact('100') }, { name: 'placebo', n: fact('99', false) }],
    results: [
      { outcome: 'cure', timepoint: '', comparison: 'zinc vs placebo', population: '', finding: fact('zinc 12/100, placebo 20/99; RR 0.61 (95% CI 0.31-1.18)') },
      { outcome: 'days', timepoint: '', comparison: 'zinc vs placebo', population: '', finding: fact('zinc mean 4.1 (SD 1.2) vs placebo mean 5.0 (SD 1.4)') },
      { outcome: 'order', timepoint: '', comparison: 'zinc vs placebo', population: '', finding: fact('12/100 with zinc and 20/99 with placebo') },
      { outcome: 'unchecked', timepoint: '', comparison: '', population: '', finding: fact('zinc 1/2', false) },
    ],
    harms: [{ event: '=cmd', finding: fact('nausea was "more common"') }],
  };
  const csv = dataCsv([{ record: { id: 'R1', group: '<A&B>', year: '2020', text: 'full' }, form, text: '' }]);
  const [head, ...rows] = parseCsv(Buffer.from(csv));
  const get = (outcome, arm) => Object.fromEntries(head.map((h, i) => [h, rows.find((r) => r[8] === outcome && r[5] === arm)?.[i]]));
  assert.deepEqual(['events', 'total', 'effect_measure', 'effect', 'ci_low', 'ci_high', 'arm_n'].map((k) => get('cure', 'zinc')[k]), ['12', '100', 'RR', '0.61', '0.31', '1.18', '100']);
  assert.deepEqual([get('cure', 'placebo').events, get('cure', 'placebo').arm_n], ['20', '']);
  assert.deepEqual([get('days', 'placebo').mean, get('days', 'placebo').sd, get('days', 'placebo').events], ['5.0', '1.4', '']);
  assert.deepEqual([get('order', 'zinc').events, get('order', 'zinc').finding], ['', '12/100 with zinc and 20/99 with placebo']);
  assert.ok(!rows.some((r) => r[8] === 'unchecked'));
  assert.match(csv, /"'=cmd"/);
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
  // A drafted and unconfirmed judgement stops the report.
  r.judgements = { bias: { 'cure|r1': { tool: 'rob2', outcome: 'cure', trial: 'R1', basis: {}, flags: [], results: [], answers: {}, computed: {} } } };
  save();
  done = await run();
  assert.equal(done.code, 1);
  assert.match(done.err, /judgements wait for a person.*"cure".*systematic bias/);
  for (const name of ['prisma.svg', 'ai-use.md']) assert.deepEqual([existsSync(join(dir, name)), existsSync(join(dir, `previous-${name}`))], [false, true]);
});
