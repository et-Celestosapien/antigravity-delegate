import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedupe, findDuplicates, textVersion } from '../scripts/duplicates.mjs';
import { parseExport } from '../scripts/sources.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const TITLE = 'Dapagliflozin in patients with preserved ejection fraction';
const rec = (id, more = {}) => ({
  id, pmid: null, pmcid: null, doi: null, title: TITLE, authors: 'Solomon SD, McMurray JJV', journal: 'The New England journal of medicine', year: '2022',
  abstract: '', pubTypes: [], openAccess: false, retracted: false, trialIds: [], foundBy: ['x'], status: 'candidate', reason: '', group: '', text: null, imageTables: 0,
  source: 'PubMed', sources: [{ name: 'PubMed', id }], ...more,
});
const pairs = (found) => found.certain.map(([keep, drop]) => `${keep}<${drop}`).sort();
const asked = (found) => found.uncertain.map(([a, b]) => [a, b].sort().join('~')).sort();
const two = (a, b) => findDuplicates([rec('A', a), rec('B', b)]);
const certain = (a, b) => { const f = two(a, b); assert.deepEqual([f.certain.length, f.uncertain.length], [1, 0], JSON.stringify([a, b, f])); };
const uncertain = (a, b) => { const f = two(a, b); assert.deepEqual([f.certain.length, f.uncertain.length], [0, 1], JSON.stringify([a, b, f])); };
const none = (a, b) => assert.deepEqual(two(a, b), { certain: [], uncertain: [] }, JSON.stringify([a, b]));

test('DOI and PubMed ID', () => {
  certain({ doi: '10.1056/NEJMoa2206286' }, { doi: 'https://doi.org/10.1056/nejmoa2206286', year: '1999', authors: '' });
  certain({ doi: '10.1000/x', title: `${TITLE}: the DELIVER trial` }, { doi: '10.1000/x', journal: 'Lancet' }); // a missing subtitle
  uncertain({ doi: '10.1000/x' }, { doi: '10.1000/x', title: 'Another abstract of the same supplement' });
  certain({ pmid: '1' }, { pmid: '1', title: 'Quite another title', year: '1990' });
});

test('title, year and first author', () => {
  certain({}, { title: `${TITLE.toUpperCase()}.`, year: '2023', authors: 'Solomon, Scott D.; McMurray, John' });
  certain({ pmid: '1' }, { journal: 'N Engl J Med' });
  certain({ journal: 'Lancet' }, { journal: 'The Lancet (London, England)' });
  certain({}, { journal: '' });
  certain({ title: 'Étude de la Sjögren chez l’adulte' }, { title: 'Etude de la <i>Sjogren</i> chez l adulte' });
  uncertain({ journal: 'Lancet' }, { journal: 'Lancet Oncology' });
  uncertain({ journal: 'European Heart Journal Supplements' }, {});
  uncertain({ pubTypes: ['Conference abstract'] }, {}); // the same journal
  uncertain({ doi: '10.1000/a' }, { doi: '10.1000/b' });
  uncertain({ pmid: '1' }, { pmid: '2' });
  uncertain({}, { year: '2020' });
  uncertain({}, { year: '' });
  uncertain({}, { authors: '' });
  uncertain({}, { authors: 'Anker SD' });
});

test('generic and unreadable titles are never certain by title, other scripts are kept', () => {
  for (const title of ['Reply', 'Editorial', 'Correction', 'Response to Letter Regarding Article', "Authors' reply", 'In reply.']) uncertain({ title }, { title });
  for (const title of ['', '?!', '2022']) none({ title }, { title });
  none({ title: 'Reply' }, { title: 'Reply', authors: 'Anker SD' });
  certain({ title: '心力衰竭患者的达格列净治疗研究' }, { title: '心力衰竭患者的达格列净治疗研究' });
  none({ title: 'Лечение сердечной недостаточности' }, { title: 'Лечение почечной недостаточности' });
  none({}, { title: TITLE.replace('preserved', 'reduced') });
});

test('a registry entry is never a duplicate; two papers of one trial are not either', () => {
  assert.deepEqual(findDuplicates([rec('CT-NCT03619213', { journal: 'ClinicalTrials.gov', trialIds: ['NCT03619213'] }), rec('B', { trialIds: ['NCT03619213'] })]), { certain: [], uncertain: [] });
  none({ title: 'Main result of the trial', trialIds: ['NCT03619213'] }, { title: 'Kidney result of the trial', trialIds: ['NCT03619213'] });
});

test('three copies make one kept record whatever their order, and no conflict is bridged', () => {
  const copies = [{ doi: '10.1000/x', authors: '' }, { doi: '10.1000/x', pmid: '5' }, { journal: 'N Engl J Med' }];
  const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const order of ORDERS) {
    const ids = order.map((i) => 'ABC'[i]); // ids[n] holds copies[n]
    const f = findDuplicates(copies.map((c, n) => rec(ids[n], c)));
    assert.deepEqual(pairs(f), [`${ids[1]}<${ids[0]}`, `${ids[1]}<${ids[2]}`].sort(), ids.join());
  }
  // One record without identifiers cannot join two PubMed records.
  const split = [rec('A', { pmid: '1' }), rec('B'), rec('C', { pmid: '2' })];
  for (const order of [split, [...split].reverse()]) {
    const f = findDuplicates(order);
    assert.deepEqual(f.certain, []);
    assert.deepEqual(asked(f), ['A~B', 'A~C', 'B~C']);
  }
  // Two copies by identifier stay together when a third conflicts.
  assert.deepEqual(pairs(findDuplicates([rec('A', { pmid: '1' }), rec('B', { pmid: '1' }), rec('C', { pmid: '2' })])), ['A<B']);
  const ends = [rec('A', { journal: 'Lancet' }), rec('B', { journal: '' }), rec('C', { journal: 'Circulation' })];
  assert.deepEqual(pairs(findDuplicates(ends)), []);
  assert.equal(findDuplicates(ends).uncertain.length, 3);
});

test('which record is kept, and decisions do not stop a merge: they open the record again', () => {
  assert.deepEqual(pairs(two({ pmid: '1' }, { status: 'included' })), ['B<A']);
  assert.deepEqual(pairs(two({ abstract: 'long' }, { pmid: '1' })), ['B<A']);
  assert.deepEqual(pairs(two({}, { abstract: 'long' })), ['B<A']);
  assert.deepEqual(pairs(two({ status: 'included' }, { human: { one: 'include' } })), ['B<A']);
  certain({ pmid: '1', agreed: { 1: { verdict: 'include' } } }, { pmid: '1', agreed: { 1: { verdict: 'exclude' } } });
});

const FACTOR = 40;
// This machine's speed swings tenfold, so a time limit is a multiple of a fixed loop timed right before and after the work.
function calibrate() {
  const began = performance.now();
  const seen = new Map();
  for (let i = 0; i < 400_000; i++) {
    const key = `study number ${i % 5000} of dapagliflozin`.toUpperCase().split(' ').join('-');
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return performance.now() - began;
}
function quick(factor, work) {
  const before = calibrate();
  const began = performance.now();
  const result = work();
  const took = performance.now() - began;
  const unit = Math.max(before, calibrate());
  assert.ok(took < factor * unit, `took ${Math.round(took)} ms, limit ${factor} x calibration ${Math.round(unit)} ms`);
  return result;
}

test('10,000 records in linear time, also with one title repeated', () => {
  const many = Array.from({ length: 10_000 }, (_, i) => rec(`R${i}`, i < 3000 ? { title: 'Abstracts of the annual meeting', authors: '' }
    : i < 4000 ? { title: 'Editorial' } : { title: `Study number ${i >> 1} of dapagliflozin` }));
  const f = quick(FACTOR, () => findDuplicates(many));
  assert.equal(f.certain.length, 3000);
  // Written into the review too, as 5,000 pairs and as one paper.
  for (const [title, merges] of [[(i) => `Study number ${i >> 1} of dapagliflozin`, 5000], [() => TITLE, 9999]]) {
    const records = Object.fromEntries(many.map((r, i) => [r.id, rec(r.id, { title: title(i) })]));
    assert.equal(quick(FACTOR, () => dedupe({ records }, {}).certain.length), merges);
  }
});

test('signs that tell two studies apart are never certain; spelling differences are', () => {
  for (const [a, b] of [
    ['HER2+ gastric cancer', 'HER2- gastric cancer'], ['HER2 (+) gastric cancer', 'HER2 (-) gastric cancer'], ['HER2- gastric cancer', 'HER2 gastric cancer'],
    ['ejection fraction <40%', 'ejection fraction >40%'], ['ejection fraction &lt;40', 'ejection fraction &gt;40'], ['patients aged ≥75 years', 'patients aged <75 years'],
    ['a dose of 5 ± 1 mg', 'a dose of 5 + 1 mg'], ['survival of 40% of patients', 'survival of 40 of patients'], ['HER2/neu in breast cancer', 'HER2 neu in breast cancer'],
    ['a change of -5 points', 'a change of 5 points'], ['risk = 2 in men', 'risk ≠ 2 in men'], ['a dose of 1.5 mg', 'a dose of 15 mg'],
  ]) {
    const f = two({ title: a }, { title: b });
    assert.deepEqual(f.certain, [], `${a} | ${b}`);
    if (a !== 'a dose of 1.5 mg') assert.equal(f.uncertain.length, 1, `${a} | ${b}`);
    assert.deepEqual(two({ title: a, doi: '10.1000/x' }, { title: b, doi: '10.1000/x' }).certain, [], `DOI: ${a} | ${b}`);
  }
  for (const [a, b] of [['TNF-α in heart failure', 'TNF-β in heart failure'], ['HER2 positive gastric cancer', 'HER2 negative gastric cancer']]) none({ title: a }, { title: b });
  for (const [a, b] of [
    ['IL-6 in heart failure', 'IL 6 in heart failure'], ['Trial of a drug.', 'Trial of a drug'], ['Drug A: a “randomised” trial?', 'Drug A - a randomised trial'],
    ['Outcomes — a trial', 'Outcomes: a trial'], ['Dose in kg/m<sup>2</sup>', 'Dose in kg/m2'], ['Humira® in HER2-positive disease', 'Humira in HER2 positive disease'],
  ]) certain({ title: a }, { title: b });
});

test('more generic titles', () => {
  for (const title of ['Editorial Comment', 'Invited commentary', "The authors' reply", 'Corrections', 'Replies', 'Letters', 'Comments']) uncertain({ title }, { title });
});

test('every two members of a group agree, whatever joined them', () => {
  const x = { doi: '10.1000/x' };
  const f = findDuplicates([rec('A', { ...x, title: 'Dapagliflozin in heart failure' }), rec('B', { ...x, title: 'Dapagliflozin in heart failure with reduced ejection fraction' }),
    rec('C', { ...x, title: 'Dapagliflozin in heart failure with preserved ejection fraction' })]);
  assert.deepEqual(f.certain, []);
  assert.deepEqual(asked(f), ['A~B', 'A~C', 'B~C']);
  // A short title joined by DOI does not carry the long one to a record it never matched.
  const chain = findDuplicates([rec('A', { ...x, title: 'Dapagliflozin in heart failure' }), rec('B', { ...x, title: 'Dapagliflozin in heart failure: a trial' }), rec('C', { title: 'Dapagliflozin in heart failure' })]);
  assert.deepEqual(pairs(chain).filter((p) => p.includes('C')), []);
  assert.ok(asked(chain).length);
});

test('a shortened title under one DOI needs the same author, year and kind', () => {
  const short = { doi: '10.1000/x', title: 'Dapagliflozin in heart failure' };
  const long = { doi: '10.1000/x', title: 'Dapagliflozin in heart failure: the whole story' };
  certain(short, long);
  for (const other of [{ authors: 'Anker SD' }, { authors: '' }, { year: '2019' }, { year: '' }, { pubTypes: ['Conference abstract'] }]) uncertain(short, { ...long, ...other });
  uncertain(short, { ...long, title: `${short.title}: study protocol for a randomised trial` });
});

test('an erratum, retraction notice, comment or protocol is never certain with its paper', () => {
  for (const pubTypes of [['Published Erratum'], ['Retraction of Publication'], ['Comment'], ['Clinical Trial Protocol']]) {
    uncertain({}, { pubTypes });
    // Under one identifier a type the other record simply lacks is no difference; another type under one DOI is.
    certain({ pmid: '1' }, { pmid: '1', pubTypes });
    certain({ pmid: '1', pubTypes: ['Journal Article'] }, { pmid: '1', pubTypes });
    certain({ doi: '10.1000/x' }, { doi: '10.1000/x', pubTypes });
    uncertain({ doi: '10.1000/x', pubTypes: ['Journal Article'] }, { doi: '10.1000/x', pubTypes });
  }
  for (const same of [{ pmid: '1' }, { doi: '10.1000/x' }]) uncertain(same, { ...same, title: `Erratum: ${TITLE}` });
  for (const prefix of ['Erratum', 'Correction to', 'Retraction', 'Retraction notice to', 'Comment on', 'Expression of concern']) uncertain({}, { title: `${prefix}: ${TITLE}` });
  certain({ doi: '10.1000/x', title: `Correction to: ${TITLE}`, pubTypes: ['Published Erratum'] }, { doi: '10.1000/x', title: `Correction to: ${TITLE}` });
  certain({ pubTypes: ['Retracted Publication'] }, {});
});

test('journals that differ by an ending are different journals', () => {
  uncertain({ journal: 'Cancer' }, { journal: 'Cancers' });
  uncertain({ journal: 'Gene' }, { journal: 'Genes (Basel)' });
  certain({ journal: 'Ann Oncol' }, { journal: 'Annals of oncology' });
});

test('a title without its subtitle and no shared DOI is asked', () => {
  const long = { title: `${TITLE}: results of the DELIVER trial` };
  uncertain({}, long);
  uncertain({ doi: '10.1000/a' }, { ...long, year: '2023' });
  for (const other of [{ authors: 'Anker SD' }, { authors: '' }, { year: '2019' }]) none({}, { ...long, ...other });
});

test('large groups that were not asked in full are named', () => {
  const ids = Array.from({ length: 25 }, (_, i) => `R${String(i).padStart(2, '0')}`);
  const abstracts = ids.map((id, i) => rec(id, { doi: '10.1000/s', title: `Abstract about subject ${i} of the meeting` }));
  const f = findDuplicates(abstracts);
  assert.deepEqual(f.large.map((g) => [g.size, g.ids]), [[25, ids]]);
  // All one paper, or every pair answered: nothing left unasked.
  assert.equal(findDuplicates(ids.map((id) => rec(id))).large, undefined);
  const keptBoth = ids.flatMap((a, i) => ids.slice(i + 1).map((b) => [a, b]));
  assert.equal(findDuplicates(abstracts, { answers: keptBoth.map((pair) => ({ same: false, ids: pair })) }).large, undefined);
});

test('the reason given is the one that joins a record to the one kept', () => {
  const f = findDuplicates([rec('A', { pmid: '1' }), rec('B', { pmid: '1' }), rec('C', { status: 'included' })]);
  assert.deepEqual(f.certain.map(([keep, drop, why]) => [keep, drop, why]), [['C', 'A', 'same title, year and first author'], ['C', 'B', 'same title, year and first author']]);
});

test('only notice wording marks a notice', () => {
  const title = 'Correction of iron deficiency in heart failure';
  certain({ title }, { title });
  none({ title }, { title: 'Iron deficiency in heart failure' });
  for (const notice of ['Correction: ', 'Correction to: ', 'Erratum to ', 'Corrigendum ', 'Retraction Note: ', 'Comment on ', '[Correction] ']) {
    uncertain({}, { title: `${notice}${TITLE}` });
  }
});

test('"&" for "and" and a Greek letter for its name are asked without any identifier', () => {
  for (const [a, b] of [
    ['Heart & kidney outcomes of a drug', 'Heart and kidney outcomes of a drug'], ['TNF-α in heart failure', 'TNF-alpha in heart failure'],
    ['β blockers in heart failure', 'Beta blockers in heart failure'], ['IFNγ in heart failure', 'IFN gamma in heart failure'],
  ]) uncertain({ title: a }, { title: b });
});

const ABSTRACT = { pubTypes: ['Conference abstract'], title: 'Dapagliflozin improves outcomes in heart failure with preserved ejection fraction', journal: 'European Heart Journal' };
const PAPER = { title: 'Dapagliflozin in heart failure with mildly reduced or preserved ejection fraction' };

test('a reworded conference abstract and its paper are asked', () => {
  uncertain(ABSTRACT, PAPER);
  uncertain(ABSTRACT, { ...PAPER, year: '2023' });
  none({ ...ABSTRACT, pubTypes: [] }, PAPER); // two full papers
  none(ABSTRACT, { ...PAPER, pubTypes: ['Conference abstract'] });
  for (const other of [{ authors: 'Anker SD' }, { authors: '' }, { year: '2019' }, { year: '' }]) none(ABSTRACT, { ...PAPER, ...other });
  none(ABSTRACT, { title: 'Empagliflozin and kidney function in patients with diabetes' });
});

test('more matching papers than are listed makes a named group', () => {
  const papers = Array.from({ length: 25 }, (_, i) => rec(`P${String(i).padStart(2, '0')}`, { ...PAPER, title: `${PAPER.title}, part ${i}`, journal: `Journal ${i}`, doi: `10.1000/${i}` }));
  const f = findDuplicates([rec('A', ABSTRACT), ...papers]);
  assert.equal(f.uncertain.filter((p) => p.includes('A')).length, 20);
  assert.equal(f.large.find((g) => g.ids.includes('A')).size, 26);
});

test('an answer about many records covers every pair inside', () => {
  const ids = Array.from({ length: 25 }, (_, i) => `R${String(i).padStart(2, '0')}`);
  const abstracts = ids.map((id, i) => rec(id, { doi: '10.1000/s', title: `Abstract about subject ${i} of the meeting` }));
  const f = findDuplicates(abstracts, { answers: [{ same: false, ids }] });
  assert.deepEqual(f, { certain: [], uncertain: [] });
  const more = findDuplicates([...abstracts, rec('S', { doi: '10.1000/s', title: 'Abstract about subject 30 of the meeting' })], { answers: [{ same: false, ids }] });
  assert.ok(more.uncertain.length && more.uncertain.every((p) => p.includes('S')));
  assert.equal(more.large.length, 1);
});

test('10,000 abstracts and papers of one author in linear time', () => {
  for (const title of [(i) => `Study number ${i} of dapagliflozin`, (i) => `w${i} x${i} y${i} z${i}`]) {
    const many = Array.from({ length: 10_000 }, (_, i) => rec(`R${i}`, { title: title(i), pubTypes: i % 2 ? ['Conference abstract'] : [] }));
    quick(FACTOR, () => findDuplicates(many));
  }
});

test('random answers: the latest decides each pair, and no answer is dropped in silence', () => {
  let seed = 20261225;
  const random = (n) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
  const key = (a, b) => [a, b].sort().join();
  const NAMES = [...'ABCDEFGH'];
  const special = { A: { doi: '10.1000/x', title: 'One shared title of a trial' }, B: { doi: '10.1000/x', title: 'One shared title of a trial' }, C: { pmid: '7' }, D: { pmid: '7' }, E: { status: 'included' }, F: { status: 'excluded', reason: 'x' }, G: { status: 'included' } };
  const evidence = ['A,B', 'C,D'];
  let refused = 0; let named = 0; let listed = 0;
  for (let round = 0; round < 400; round++) {
    const records = NAMES.map((id) => rec(id, { title: `Subject ${id} of its own`, ...special[id] }));
    const review = { topic: 'a', records: Object.fromEntries(records.map((r) => [r.id, r])) };
    const original = structuredClone(review.records);
    const latest = new Map(); // the model: pair -> what the last accepted answer that names both said
    let accepted = 0; let found;
    const root = (id) => review.records[id].duplicateOf ?? id;
    const every = (list, f) => list.forEach((a, i) => list.slice(i + 1).forEach((b) => f(a, b)));
    const answer = (option, value) => {
      const before = structuredClone(review.records); const said = review.answers?.length ?? 0;
      const group = found?.large.find((g) => g.group === value);
      try { found = dedupe(review, { [option]: value }); } catch (error) {
        assert.match(error.message, /^not merged: /);
        assert.deepEqual([review.records, review.answers?.length ?? 0], [before, said]);
        refused++;
        return error.message;
      }
      accepted++;
      // The records of a group that stand together are merged: closing it says nothing about them.
      const parts = (group?.ids ?? value.split(',')).map((p) => [p].flat());
      every(parts, (x, y) => x.forEach((a) => y.forEach((b) => latest.set(key(a, b), option === 'merge'))));
      check();
      return null;
    };
    const check = () => {
      const at = JSON.stringify([round, review.answers, found]);
      assert.ok(review.answers.length <= accepted, at);
      assert.deepEqual(Object.keys(review.records), NAMES);
      for (const id of NAMES) assert.equal(review.records[root(id)].duplicateOf, undefined, `chain ${at}`);
      const open = new Map(found.uncertain.map(([a, b, why]) => [key(a, b), why]));
      for (const g of found.large) every(g.ids, (x, y) => [x].flat().forEach((a) => [y].flat().forEach((b) => open.set(key(a, b), g.shared))));
      const connected = (linked) => {
        const part = new Map(NAMES.map((id) => [id, id]));
        every(NAMES, (a, b) => { if (linked(a, b)) { const [x, y] = [part.get(a), part.get(b)]; for (const id of NAMES) if (part.get(id) === x) part.set(id, y); } });
        return part;
      };
      // Nothing unconnected may be merged; what answers connect is merged when nothing speaks against any of it.
      const part = connected((a, b) => latest.get(key(a, b)) ?? evidence.includes(key(a, b)));
      const told = connected((a, b) => latest.get(key(a, b)));
      const opposed = (a, b) => latest.get(key(a, b)) === false;
      every(NAMES, (a, b) => {
        const one = root(a) === root(b); const said = latest.get(key(a, b));
        if (one) assert.ok(said !== false && part.get(a) === part.get(b), `${a}${b} merged ${at}`);
        if (one) assert.ok(!opposed(a, b), `${a}${b} opposite ${at}`);
        if (said && !one) assert.match(open.get(key(a, b)) ?? '', /^you said same, but /, `${a}${b} not asked ${at}`);
        const between = (f) => NAMES.some((x) => root(x) === root(a) && NAMES.some((y) => root(y) === root(b) && f(x, y)));
        if (!one && evidence.includes(key(a, b))) assert.ok(between((x, y) => open.has(key(x, y)) || latest.get(key(x, y)) === false), `${a}${b} evidence lost ${at}`);
        if (one || told.get(a) !== told.get(b)) return;
        const set = NAMES.filter((id) => part.get(id) === part.get(a));
        assert.ok(set.some((x) => set.some((y) => x !== y && opposed(x, y))), `${a}${b} came apart ${at}`);
      });
      named += found.large.length; listed += found.uncertain.length;
      const once = structuredClone(review);
      const again = dedupe(review, {});
      assert.deepEqual([review, again.uncertain, again.large, again.certain], [once, found.uncertain, found.large, []], at);
      const shuffled = Object.values(structuredClone(review.records)).map((r) => [random(1000), r]).sort((a, b) => a[0] - b[0]).map(([, r]) => r);
      assert.deepEqual(findDuplicates(shuffled, review), findDuplicates(Object.values(review.records), review), at);
    };
    for (let step = 0; step < 10; step++) {
      const ids = NAMES.map((id) => [random(1000), id]).sort((a, b) => a[0] - b[0]).map(([, id]) => id).slice(0, 2 + random(random(2) ? 5 : 1));
      const error = answer(random(5) < 3 ? 'merge' : 'keepBoth', ids.join());
      const full = error?.match(/--merge (\S+)$/)?.[1];
      if (full && random(2)) assert.equal(answer('merge', full), null, 'the command in a refusal works');
    }
    // Every question can be closed with the command shown.
    for (let left = 40; found.uncertain.length || found.large.length; left--) {
      assert.ok(left, `never closed ${JSON.stringify([review.answers, found])}`);
      answer('keepBoth', found.large[0]?.group ?? found.uncertain[0].slice(0, 2).join());
    }
    answer('keepBoth', NAMES.join());
    assert.deepEqual(review.records, original);
  }
  assert.ok(refused > 100 && named > 50 && listed > 100, `${refused} ${named} ${listed}`);
});

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'duplicates-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const script = (name) => (args) => new Promise((done) => execFile(process.execPath, [here(`../scripts/${name}.mjs`), ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, AGY_CMD: '["no-such-agy-here"]', AGY_DELEGATE_HOME: join(root, 'home') },
  }, (error, out, err) => {
    let json; try { json = JSON.parse(out); } catch { /* text or an error */ }
    done({ code: error?.code ?? 0, out, err, json });
  }));
  const research = script('research'); const systematic = script('systematic');
  const file = (name, content) => { writeFileSync(join(root, name), content); return name; };
  const path = join(root, 'research', 'a', 'review.json');
  const state = () => JSON.parse(readFileSync(path, 'utf8'));
  const edit = (change) => { const s = state(); change(s); writeFileSync(path, JSON.stringify(s)); };
  const start = async (...extra) => {
    const r = await research(['start', 'a', '--anywhere', '--question', file('q.json', '{}'), ...extra]);
    if (extra.includes('--systematic')) await systematic(['protocol', 'a', '--file', file('p.md', 'the protocol')]);
    return r;
  };
  const imported = (database, ...records) => systematic(['import', 'a', '--file', file(`${database}.ris`, records.map((l) => ['TY  - JOUR', ...l, 'ER  - ', ''].join('\n')).join('')), '--database', database, '--query', 'q', '--date', '2026-12-20']);
  const dedupe = (...extra) => systematic(['dedupe', 'a', ...extra]);
  // One person's sheets for both passes: { id, include, reason }.
  const decide = async (decisions) => {
    for (const [pass, list] of [[1, decisions], [2, decisions.filter((d) => d.include)]]) {
      const version = (id) => textVersion({ topic: 'a' }, state().records[id]); // nothing fetched
      const rows = list.map((d) => `${d.id},${d.include ? 'include' : 'exclude'},${d.reason ?? ''},${version(d.id)},a pass ${pass} AB\n`).join('');
      if (!rows) continue;
      for (const args of [['collect', 'a', '--pass', `${pass}`, '--reviewer', 'ab', '--file', file('d.csv', `id,decision,reason,text version,sheet\n${rows}`)], ['agree', 'a', '--pass', `${pass}`]]) {
        const r = await systematic(args);
        assert.equal(r.code, 0, r.err);
      }
    }
  };
  const open = async () => (await systematic(['sheet', 'a', '--pass', '1', '--reviewer', 'zz'])).json.open;
  return { root, research, systematic, file, state, edit, start, imported, dedupe, decide, open };
}

const AU = 'AU  - Solomon, Scott D.';
const PM = [`TI  - ${TITLE}.`, AU, 'PY  - 2022', 'JO  - N Engl J Med', 'PM  - 36027570'];
const EMB = [`TI  - ${TITLE}`, AU, 'PY  - 2022', 'JO  - The New England journal of medicine', 'DO  - 10.1056/NEJMoa2206286', 'AB  - The abstract.', 'AN  - 2020'];
const SCO = [`TI  - ${TITLE}`, AU, 'PY  - 2022', 'AN  - 77'];
const idOf = (lines) => parseExport(['TY  - JOUR', ...lines, 'ER  - '].join('\n')).records[0].id;
const [P, E, S] = [PM, EMB, SCO].map(idOf);

test('Embase and conference types of an export are kept', () => {
  const types = (...l) => parseExport([...l, 'TI  - T', 'ER  - '].join('\n')).records[0].pubTypes;
  assert.deepEqual(types('TY  - CONF'), ['Conference abstract']);
  assert.deepEqual(types('TY  - JOUR', 'M3  - Conference Abstract'), ['Conference abstract']);
  assert.deepEqual(types('TY  - JOUR', 'M3  - Article'), []);
});

test('dedupe: merged, undone by --keep-both, not merged again', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  const before = s.state().records;
  const r = await s.dedupe();
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([r.json.records, r.json.duplicates, r.json.newMerges, r.json.uncertainPairs], [1, 1, 1, 0]);
  assert.match(r.json.merges[0], new RegExp(`${E}.*${P}.*title, year`));
  assert.match(readFileSync(join(s.root, r.json.fullList), 'utf8'), new RegExp(E));
  let { records } = s.state();
  assert.deepEqual([records[E].duplicateOf, records[P].doi, records[P].abstract], [P, '10.1056/nejmoa2206286', 'The abstract.']);
  assert.deepEqual(records[P].sources.map((x) => x.name), ['PubMed', 'Embase']);
  const once = s.state();
  assert.equal((await s.dedupe()).json.newMerges, 0);
  assert.deepEqual(s.state(), once);
  const undone = await s.dedupe('--keep-both', `${P},${E}`);
  assert.equal(undone.code, 0, undone.err);
  assert.deepEqual(s.state().records, before);
  assert.deepEqual([(await s.dedupe()).json.duplicates, s.state().records], [0, before]);
  // The person can change their mind.
  assert.equal((await s.dedupe('--merge', `${E},${P}`)).json.duplicates, 1);
  assert.equal(s.state().records[E].duplicateOf, P);
});

test('dedupe: a duplicate is out of every list, count and table, and a later search does not bring it back', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.dedupe();
  const list = await s.research(['list', 'a']);
  assert.match(list.out, /1 records: 1 candidate/);
  assert.ok(!list.out.includes(E));
  const refused = await s.systematic(['suggest', 'a', '--pass', '1', '--by', 'claude', '--decisions', s.file('c.json', JSON.stringify([{ id: E, verdict: 'include', reason: 'r' }]))]);
  assert.match(refused.err, new RegExp(`${E} is a duplicate of ${P}`));
  await s.decide([{ id: P, include: true }]);
  assert.match((await s.research(['list', 'a'])).out, /1 records: 0 candidate, 1 included/);
  // Found again, by the same database and by another file: still a duplicate, sources passed on, decisions kept.
  await s.imported('Cochrane', [...EMB.slice(0, -1), 'AN  - 2020'], ['TI  - Unrelated study of something', AU]);
  let { records } = s.state();
  assert.equal(records[E].duplicateOf, P);
  assert.equal(records[P].status, 'included');
  assert.deepEqual(records[P].sources.map((x) => x.name), ['PubMed', 'Embase', 'Cochrane']);
  await s.imported('Europe', [...PM, 'AB  - A much longer abstract from the database.']);
  await s.dedupe('--keep-both', `${E},${P}`);
  records = s.state().records;
  assert.equal(records[E].duplicateOf, undefined);
  assert.equal(records[P].abstract, 'A much longer abstract from the database.');
  assert.equal(records[P].doi, null);
  assert.deepEqual(records[P].sources.map((x) => x.name), ['PubMed', 'Europe']);
  assert.deepEqual(records[E].sources.map((x) => x.name), ['Embase', 'Cochrane']);
  await s.dedupe('--merge', `${P},${E}`);
  const other = Object.keys(records).find((id) => id !== P && id !== E);
  await s.decide([{ id: other, include: false, reason: 'not heart failure' }]);
  assert.equal((await s.research(['fetch', 'a'])).code, 0);
  assert.equal((await s.research(['fetch', 'a', '--paper', E, '--file', s.file('p.txt', 'text')])).code, 1);
  // The abstract fetched now is not the one judged before the database changed it: judged again.
  await s.decide([{ id: P, include: true }]);
  await s.research(['tables', 'a']);
  const dir = join(s.root, 'research', 'a');
  assert.ok(!readFileSync(join(dir, 'references.md'), 'utf8').includes('[2]'));
  assert.match(readFileSync(join(dir, 'search-log.md'), 'utf8'), /Found: 3\n- Duplicates removed: 1\n- Excluded: 1\n- Included: 1/);
});

test('dedupe: three copies, then one taken out again', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('Scopus', SCO);
  assert.equal((await s.dedupe()).json.duplicates, 2);
  assert.deepEqual([E, S].map((id) => s.state().records[id].duplicateOf), [P, P]);
  const r = await s.dedupe('--keep-both', `${E},${S}`);
  assert.equal(r.code, 0, r.err);
  const { records } = s.state();
  // Only one of the two can be the PubMed record's paper, and which one is a question for the person.
  assert.deepEqual([E, S].map((id) => records[id].duplicateOf), [undefined, undefined]);
  assert.equal(r.json.uncertainPairs, 2);
  assert.equal(records[P].sources.length, 1);
  const chosen = await s.dedupe('--merge', `${P},${S}`);
  assert.deepEqual([chosen.json.duplicates, chosen.json.uncertainPairs, s.state().records[S].duplicateOf], [1, 0, P], chosen.err);
});

test('dedupe: uncertain pairs are shown in full and stay open until answered', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  const late = [`TI  - ${TITLE}`, AU, 'PY  - 2019', 'JO  - Lancet', 'DO  - 10.1000/other'];
  const L = idOf(late);
  await s.imported('Embase', late);
  const r = await s.dedupe();
  assert.equal(r.json.uncertainPairs, 1, r.err);
  assert.deepEqual(r.json.uncertain[0].records.map((x) => [x.id, x.title, x.year, x.journal, x.doi, x.pmid]),
    [[P, `${TITLE}.`, '2022', 'N Engl J Med', null, '36027570'], [L, TITLE, '2019', 'Lancet', '10.1000/other', null]].sort((a, b) => a[0].localeCompare(b[0])));
  assert.equal((await s.open()).duplicates.uncertain, 1);
  assert.equal((await s.dedupe('--keep-both', `${P},${L}`)).json.uncertainPairs, 0);
  assert.equal((await s.open()).duplicates, undefined);
  assert.equal((await s.dedupe('--merge', `${P},${L}`)).json.duplicates, 1);
});

test('dedupe: --merge opens a record decided two ways and refuses unknown ids, a registry entry, and quick reviews', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('CT', ['TI  - Registry', 'UR  - https://clinicaltrials.gov/study/NCT03619213']);
  await s.decide([{ id: P, include: true }, { id: E, include: false, reason: 'conference abstract only' }]);
  const r = await s.dedupe('--merge', `${P},${E}`);
  assert.equal(r.json.duplicates, 1, r.err);
  assert.deepEqual([r.json.openAgain[0].id, s.state().records[P].status], [P, 'candidate']);
  const before = s.state();
  for (const [pair, why] of [[`${P},none`, /unknown paper none/], [P, /different ids/], [`${P},${P}`, /different ids/], [`${P},CT-NCT03619213`, /registry/]]) {
    const bad = await s.dedupe('--merge', pair);
    assert.equal(bad.code, 1, pair);
    assert.match(bad.err, why);
  }
  assert.deepEqual(s.state(), before);
  const quick = sandbox(t);
  await quick.start();
  assert.match((await quick.dedupe()).err, /--systematic/);
});

test('dedupe: the registry entry and its paper get one group, a given group stays', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const link = 'AB  - Registered as NCT03619213.';
  await s.imported('PubMed', [...PM, link], ['TI  - Kidney outcomes in the same trial', AU, link], ['TI  - A review of two trials', 'AB  - NCT03619213 and NCT03521934.']);
  await s.imported('CT', ['TI  - Registry', 'UR  - https://clinicaltrials.gov/study/NCT03619213']);
  await s.dedupe();
  const groups = () => Object.values(s.state().records).map((r) => r.group).sort();
  assert.deepEqual(groups(), ['', 'NCT03619213', 'NCT03619213', 'NCT03619213']);
  s.edit((state) => { for (const r of Object.values(state.records)) r.group = r.id === P ? 'DELIVER' : ''; });
  await s.dedupe();
  assert.deepEqual(groups(), ['', 'DELIVER', 'DELIVER', 'DELIVER']);
});

test('dedupe: many merges are counted in the reply and listed in the file', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const many = (extra) => Array.from({ length: 40 }, (_, i) => [`TI  - Study number ${i} of the drug`, AU, 'PY  - 2020', `AN  - ${extra}${i}`, ...(extra ? [`AB  - ${extra}`] : [])]);
  await s.imported('One', ...many(''));
  await s.imported('Two', ...many('x'));
  const r = await s.dedupe();
  assert.deepEqual([r.json.newMerges, r.json.merges.length], [40, 30], r.err);
  assert.equal(readFileSync(join(s.root, r.json.fullList), 'utf8').match(/^- /gm).length, 40);
});

test('dedupe: --merge keeps an earlier answer about another pair', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('Scopus', SCO);
  await s.dedupe('--keep-both', `${E},${S}`);
  await s.dedupe('--merge', `${P},${E}`);
  const before = s.state();
  const r = await s.dedupe('--merge', `${P},${S}`);
  assert.equal(r.code, 1, r.out);
  assert.ok(r.err.includes([E, S].sort().join(' and ')), r.err);
  assert.deepEqual(s.state(), before);
  assert.equal((await s.dedupe('--merge', `${E},${S}`)).json.duplicates, 2);
});

test('dedupe: --keep-both gives back the decision a retracted copy took', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  const agreed = { verdict: 'include', reason: '', by: 'AB' };
  s.edit((state) => { for (const r of Object.values(state.records)) Object.assign(r, { agreed: { 1: agreed, 2: agreed }, status: 'included', decidedBy: 'AB' }); for (const r of Object.values(state.records)) r.abstract = ''; Object.assign(state.records[E], { retracted: true, status: 'excluded', reason: 'retracted' }); });
  const before = s.state().records;
  await s.dedupe();
  assert.deepEqual([s.state().records[P].status, s.state().records[P].reason], ['excluded', 'retracted']);
  await s.dedupe('--keep-both', `${P},${E}`);
  // The merge recorded which text each had been given on; nothing else differs.
  assert.deepEqual(JSON.parse(JSON.stringify(s.state().records, (k, v) => (k === 'on' ? undefined : v))), before);
});

test('dedupe: uncertain pairs show authors and type, large groups are named in the reply and the file', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('Embase', ...Array.from({ length: 25 }, (_, i) => [`TI  - Abstract about subject ${i} of the meeting`, AU, 'AU  - Second, A.', 'AU  - Third, B.', 'M3  - Conference Abstract', 'DO  - 10.1000/s']));
  const r = await s.dedupe();
  assert.equal(r.code, 0, r.err);
  const [first] = r.json.uncertain[0].records;
  assert.deepEqual([first.authors, first.pubTypes], ['Solomon, Scott D.; Second, A.', ['Conference abstract']]);
  assert.deepEqual([r.json.largeGroups.length, r.json.largeGroups[0].size, r.json.largeGroups[0].ids.length], [1, 25, 25]);
  const list = readFileSync(join(s.root, r.json.fullList), 'utf8');
  assert.match(list, /Solomon, Scott D\.; Second, A\. \| Conference abstract/);
  for (const id of r.json.largeGroups[0].ids) assert.ok(list.includes(id));
  assert.match(list, /25 records/);
  assert.equal((await s.open()).duplicates.largeGroups, 1);
});

const SUPPLEMENT = (i) => [`TI  - Abstract about subject ${i} of the meeting`, AU, 'DO  - 10.1000/s'];

test('dedupe: one command closes a large group, a later import opens only the new pairs', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('Embase', ...Array.from({ length: 25 }, (_, i) => SUPPLEMENT(i)));
  const r = await s.dedupe();
  const [group] = r.json.largeGroups;
  assert.match(group.group, /^G-[0-9a-f]{8}$/);
  assert.equal(group.close, `systematic dedupe a --keep-both ${group.group} --reviewer <initials>`);
  assert.ok(readFileSync(join(s.root, r.json.fullList), 'utf8').includes(group.close));
  const closed = await s.dedupe('--keep-both', group.group);
  assert.equal(closed.code, 0, closed.err);
  assert.deepEqual([closed.json.uncertainPairs, closed.json.largeGroups, closed.json.duplicates], [0, undefined, 0]);
  assert.equal((await s.open()).duplicates, undefined);
  const added = idOf(SUPPLEMENT(30));
  await s.imported('Scopus', SUPPLEMENT(30));
  const again = await s.dedupe();
  assert.ok(again.json.uncertainPairs && again.json.uncertain.every((p) => p.records.some((x) => x.id === added)), again.out);
  assert.equal(again.json.largeGroups[0].size, 26);
  const stale = await s.dedupe('--keep-both', group.group);
  assert.equal(stale.code, 1);
  assert.match(stale.err, /no open group/);
});

test('dedupe: --keep-both takes several ids, --merge takes back one pair of them', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('Scopus', SCO);
  await s.dedupe();
  const apart = await s.dedupe('--keep-both', `${P},${E},${S}`);
  assert.equal(apart.code, 0, apart.err);
  assert.deepEqual([apart.json.duplicates, apart.json.uncertainPairs], [0, 0]);
  const merged = await s.dedupe('--merge', `${P},${E}`);
  assert.deepEqual([merged.json.duplicates, merged.json.uncertainPairs], [1, 0], merged.err);
  assert.match((await s.dedupe('--merge', `${P},${S}`)).err, /answered as different/);
  for (const bad of [P, `${P},${P}`, `${P},${E},${P}`, `${P},${E},none`]) assert.equal((await s.dedupe('--keep-both', bad)).code, 1, bad);
  assert.equal((await s.dedupe('--merge', `${P},${E},${S}`)).json.duplicates, 2);
});

test('dedupe: --keep-both takes back a group the merge gave, not one a person gave', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const one = ['TI  - One title of a trial report', AU, 'PY  - 2022', 'PM  - 1', 'DO  - 10.1000/x'];
  const two = ['TI  - One title of a trial report', AU, 'PY  - 2022', 'DO  - 10.1000/x', 'AB  - Registered as NCT01234567.'];
  const [a, b] = [idOf(one), idOf(two)];
  await s.imported('PubMed', one);
  await s.imported('Embase', two);
  await s.imported('CT', ['TI  - Registry', 'UR  - https://clinicaltrials.gov/study/NCT01234567']);
  await s.dedupe();
  const group = (id) => s.state().records[id].group;
  assert.equal(group(a), 'NCT01234567');
  await s.dedupe('--keep-both', `${a},${b}`);
  assert.deepEqual([group(a), group(b), group('CT-NCT01234567')], ['', 'NCT01234567', 'NCT01234567']);
  await s.dedupe('--merge', `${a},${b}`);
  s.edit((state) => { state.records[a].group = 'NCT01234567'; delete state.records[a].linked; }); // a person's group
  await s.dedupe('--keep-both', `${a},${b}`);
  assert.equal(group(a), 'NCT01234567');
});

test('dedupe: many merges inside a closed group stay small and right, and each can be taken back', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('Embase', ...Array.from({ length: 25 }, (_, i) => SUPPLEMENT(i)));
  const [group] = (await s.dedupe()).json.largeGroups;
  await s.dedupe('--keep-both', group.group);
  const size = () => JSON.stringify(s.state().answers).length;
  const closed = size();
  const { ids } = group;
  for (let i = 0; i < 20; i++) {
    // Ten pairs of their own, then each second one of them joins the pair before it: all three have to be named.
    const r = await s.dedupe('--merge', i < 10 ? `${ids[2 * i]},${ids[2 * i + 1]}` : `${ids[2 * (i - 10)]},${ids[2 * (i - 10) + 1]},${ids[20 + ((i - 10) % 5)]}`);
    if (i < 15) assert.equal(r.code, 0, `${i}: ${r.err}`); else assert.match(r.err, /answered as different/, `${i}`);
  }
  const { records, answers } = s.state();
  assert.deepEqual(ids.slice(0, 2).map((id) => records[id].duplicateOf ?? id), [ids[0], ids[0]]);
  assert.equal(Object.values(records).filter((r) => r.duplicateOf).length, 15);
  assert.equal(answers.length, 16);
  assert.ok(size() - closed < 15 * 150, `${size() - closed} more bytes`);
  const undone = await s.dedupe('--keep-both', `${ids[0]},${ids[1]},${ids[20]}`);
  assert.deepEqual([undone.json.duplicates, undone.json.uncertainPairs], [13, 0], undone.err);
});

test('dedupe: records answered as different can be merged, all in one answer, and kept apart again', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('Scopus', SCO);
  await s.dedupe('--keep-both', `${P},${E},${S}`);
  const apart = s.state().records;
  await s.dedupe('--merge', `${P},${E}`);
  const refused = await s.dedupe('--merge', `${P},${S}`);
  assert.equal(refused.code, 1);
  const command = refused.err.match(/systematic dedupe a --merge (\S+?)(?=[\s:]|$)/)?.[1];
  assert.deepEqual(command?.split(',').sort(), [E, P, S].sort(), refused.err);
  const merged = await s.dedupe('--merge', command);
  assert.deepEqual([merged.code, merged.json.duplicates, merged.json.uncertainPairs], [0, 2, 0], merged.err);
  const undone = await s.dedupe('--keep-both', `${P},${E},${S}`);
  assert.deepEqual([undone.json.duplicates, undone.json.uncertainPairs], [0, 0], undone.err);
  assert.deepEqual(s.state().records, apart);
  // All three at once; then P and S taken apart: the earlier answer that P and E are one still stands, S stays by itself.
  assert.equal((await s.dedupe('--merge', `${S},${E},${P}`)).json.duplicates, 2);
  await s.dedupe('--keep-both', `${P},${S}`);
  assert.deepEqual([E, S].map((id) => s.state().records[id].duplicateOf), [P, undefined]);
  assert.equal((await s.dedupe('--merge', `${P},${E}`)).json.duplicates, 1);
  for (const bad of [P, `${P},${P}`, `${P},none`]) assert.equal((await s.dedupe('--merge', bad)).code, 1, bad);
});

test('an answer that now contradicts itself merges nothing until a newer one decides', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('Scopus', SCO);
  await s.dedupe('--merge', `${P},${E},${S}`);
  await s.dedupe('--keep-both', `${P},${S}`);
  // Which of the two E is was not said: both are asked.
  assert.deepEqual([E, S].map((id) => s.state().records[id].duplicateOf), [undefined, undefined]);
  assert.equal((await s.dedupe()).json.uncertainPairs, 2);
  await s.dedupe('--merge', `${E},${S}`);
  assert.equal(s.state().records[S].duplicateOf ?? s.state().records[E].duplicateOf, [E, S].find((id) => !s.state().records[id].duplicateOf));
  assert.equal((await s.dedupe()).json.duplicates, 1);
});

test('an earlier answer that links a third record is not bridged in silence', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('Scopus', SCO);
  await s.dedupe('--merge', `${E},${S}`);
  await s.dedupe('--keep-both', `${P},${S}`);
  // E with P would have to take S along (E = S was answered), and P with S was answered as different.
  const before = s.state();
  const refused = await s.dedupe('--merge', `${P},${E}`);
  if (refused.code === 0) assert.equal(s.state().records[E].duplicateOf, P, 'accepted, so it must have happened');
  else assert.deepEqual(s.state(), before);
});

test('dedupe: four merged, two of them kept apart: the others stay, the rest is asked until answered', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const lines = [0, 1, 2, 3].map(SUPPLEMENT).map((l) => l.slice(0, 2));
  await s.imported('Embase', ...lines);
  const [A, B, C, D] = lines.map(idOf).sort();
  const run = (command) => { const [name, , ...rest] = command.replace(' --reviewer <initials>', '').split(' '); assert.equal(name, 'systematic'); return s.dedupe(...rest.slice(1)); };
  assert.equal((await s.dedupe('--merge', [A, B, C, D].join())).json.duplicates, 3);
  let r = await s.dedupe('--keep-both', `${A},${B}`);
  assert.equal(s.state().records[D].duplicateOf ?? s.state().records[C].duplicateOf, s.state().records[D].duplicateOf ? C : D);
  const open = (reply) => reply.json.uncertain.map((p) => p.records.map((x) => x.id).join()).sort();
  assert.deepEqual([r.json.duplicates, open(r)], [1, [`${A},${C}`, `${A},${D}`, `${B},${C}`, `${B},${D}`]], r.err);
  for (const p of r.json.uncertain) assert.equal(p.why, `you said same, but ${A} and ${B} were answered as different`);
  const list = readFileSync(join(s.root, r.json.fullList), 'utf8');
  assert.ok(list.includes(r.json.uncertain[0].why));
  // A belongs with C and D after all; B then does not, and that is still asked.
  for (const p of r.json.uncertain) for (const command of [p.ifSame, p.ifDifferent]) assert.match(command, / --reviewer <initials>$/);
  r = await run(r.json.uncertain.find((p) => p.records[0].id === A).ifSame);
  assert.deepEqual([r.json.duplicates, open(r)], [2, [`${B},${C}`, `${B},${D}`]], r.err);
  assert.deepEqual(open(await s.dedupe()), open(r));
  // Saying it again for B would join it with A: refused, with the command that says so of all.
  const refused = await run(r.json.uncertain[0].ifSame);
  assert.equal(refused.code, 1);
  const before = s.state();
  while (r.json.uncertainPairs) r = await run(r.json.uncertain[0].ifDifferent);
  assert.deepEqual([r.json.duplicates, s.state().answers.length - before.answers.length], [2, 2]);
  s.edit((state) => { Object.assign(state, before); });
  assert.deepEqual([(r = await run(refused.err.match(/systematic dedupe a --merge \S+/)[0])).json.duplicates, r.json.uncertainPairs], [3, 0], r.err);
});

test('dedupe: many open pairs of one answer are one named group, and closing it leaves what is merged', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const lines = Array.from({ length: 12 }, (_, i) => SUPPLEMENT(i).slice(0, 2));
  await s.imported('Embase', ...lines);
  const ids = lines.map(idOf).sort();
  await s.dedupe('--merge', ids.join());
  const r = await s.dedupe('--keep-both', `${ids[0]},${ids[1]}`);
  assert.deepEqual([r.json.duplicates, r.json.uncertainPairs, r.json.largeGroups?.length], [9, 0, 1], r.err);
  const [group] = r.json.largeGroups;
  assert.deepEqual([group.size, group.ids], [12, [ids[0], ids[1], ids.slice(2)]]);
  assert.match(group.shared, /^you said same, but /);
  assert.ok(readFileSync(join(s.root, r.json.fullList), 'utf8').includes(`${ids[2]} = ${ids[3]}`));
  const closed = await s.dedupe('--keep-both', group.group);
  assert.deepEqual([closed.json.duplicates, closed.json.uncertainPairs, closed.json.largeGroups], [9, 0, undefined], closed.err);
});

test('dedupe: --reviewer records who answered', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  assert.equal((await s.dedupe('--keep-both', `${P},${E}`, '--reviewer', 'ab')).code, 0);
  assert.deepEqual(s.state().answers.map((a) => a.by), ['AB']);
  assert.equal((await s.dedupe('--merge', `${P},${E}`)).code, 0);
  assert.equal(s.state().answers.at(-1).by, undefined);
});
