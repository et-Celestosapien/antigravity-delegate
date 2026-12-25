import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findDuplicates } from '../scripts/duplicates.mjs';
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
  const copies = [rec('A', { doi: '10.1000/x', authors: '' }), rec('B', { doi: '10.1000/x', pmid: '5' }), rec('C', { journal: 'N Engl J Med' })];
  for (const order of [[0, 1, 2], [2, 1, 0], [1, 2, 0], [2, 0, 1]]) assert.deepEqual(pairs(findDuplicates(order.map((i) => copies[i]))), ['B<A', 'B<C']);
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

test('which record is kept, and opposite decisions are never merged', () => {
  assert.deepEqual(pairs(two({ pmid: '1' }, { status: 'included' })), ['B<A']);
  assert.deepEqual(pairs(two({ abstract: 'long' }, { pmid: '1' })), ['B<A']);
  assert.deepEqual(pairs(two({}, { abstract: 'long' })), ['B<A']);
  assert.deepEqual(pairs(two({ status: 'included' }, { human: { one: 'include' } })), ['B<A']);
  uncertain({ status: 'included' }, { status: 'excluded' });
  uncertain({ pmid: '1', status: 'included' }, { pmid: '1', human: { one: 'exclude' } });
});

test('10,000 records under 10 seconds, also with one title repeated', () => {
  const many = Array.from({ length: 10_000 }, (_, i) => rec(`R${i}`, i < 3000 ? { title: 'Abstracts of the annual meeting', authors: '' }
    : i < 4000 ? { title: 'Editorial' } : { title: `Study number ${i >> 1} of dapagliflozin` }));
  const began = Date.now();
  const f = findDuplicates(many);
  assert.ok(Date.now() - began < 10_000);
  assert.equal(f.certain.length, 3000);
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
  const start = (...extra) => research(['start', 'a', '--anywhere', '--question', file('q.json', '{}'), ...extra]);
  const imported = (database, ...records) => systematic(['import', 'a', '--file', file(`${database}.ris`, records.map((l) => ['TY  - JOUR', ...l, 'ER  - ', ''].join('\n')).join('')), '--database', database, '--query', 'q', '--date', '2026-12-20']);
  const dedupe = (...extra) => systematic(['dedupe', 'a', ...extra]);
  const screen = (decisions) => research(['screen', 'a', '--decisions', file('d.json', JSON.stringify(decisions))]);
  return { root, research, systematic, file, state, edit, start, imported, dedupe, screen };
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
  const refused = await s.screen([{ id: E, include: true }]);
  assert.match(refused.err, new RegExp(`${E} is a duplicate of ${P}`));
  const screened = await s.screen([{ id: P, include: true }]);
  assert.deepEqual(screened.json.totals, { records: 1, included: 1, excluded: 0 }, screened.err);
  assert.equal(screened.json.open.undecided, 0);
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
  await s.screen([{ id: other, include: false, reason: 'not heart failure' }]);
  assert.equal((await s.research(['fetch', 'a'])).code, 0);
  assert.equal((await s.research(['fetch', 'a', '--paper', E, '--file', s.file('p.txt', 'text')])).code, 1);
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
  assert.equal((await s.screen([])).json.open.duplicates.uncertain, 1);
  assert.equal((await s.dedupe('--keep-both', `${P},${L}`)).json.uncertainPairs, 0);
  assert.equal((await s.screen([])).json.open.duplicates, undefined);
  assert.equal((await s.dedupe('--merge', `${P},${L}`)).json.duplicates, 1);
});

test('dedupe: --merge refuses opposite decisions, unknown ids, a registry entry, and quick reviews', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.imported('PubMed', PM);
  await s.imported('Embase', EMB);
  await s.imported('CT', ['TI  - Registry', 'UR  - https://clinicaltrials.gov/study/NCT03619213']);
  await s.screen([{ id: P, include: true }, { id: E, include: false, reason: 'conference abstract only' }]);
  const r = await s.dedupe();
  assert.deepEqual([r.json.duplicates, r.json.uncertainPairs], [0, 1]);
  const before = s.state();
  for (const [pair, why] of [[`${P},${E}`, /opposite decisions/], [`${P},none`, /unknown paper none/], [P, /two different/], [`${P},${P}`, /two different/], [`${P},CT-NCT03619213`, /registry/]]) {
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
