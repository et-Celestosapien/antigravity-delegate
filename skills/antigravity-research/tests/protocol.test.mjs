import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../scripts/sheets.mjs';
import { toCsv } from '../scripts/tables.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const paper = (n, title) => ['TY  - JOUR', `TI  - ${title}`, 'AU  - Smith, J.', 'PY  - 2022', `PM  - ${n}`, `AB  - Abstract ${n}.`, 'ER  - ', ''].join('\n');
const PAPERS = paper(1, 'Zinc for colds in adults') + paper(2, 'Statins after stroke');

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'protocol-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const env = {
    ...process.env, AGY_CMD: JSON.stringify([process.execPath, here('fake-agy.mjs')]), AGY_DELEGATE_HOME: join(root, 'home'),
    AGY_MODELS_SOURCE: here('../../antigravity-delegate/tests/catalog.json'), FAKE_LOG: join(root, 'agy.log'), FAKE_REPLIES: join(root, 'replies.json'),
    // fetch asks which imported records are open: every one of these is unknown to "Europe PMC".
    EPMC_BASE: 'data:application/json,{"hitCount":0}#', PUBMED_BASE: 'http://127.0.0.1:9', CTGOV_BASE: 'http://127.0.0.1:9',
  };
  const script = (name) => (...args) => new Promise((done) => execFile(process.execPath, [here(`../scripts/${name}.mjs`), ...args], { cwd: root, encoding: 'utf8', env }, (error, out, err) => {
    let json; try { json = JSON.parse(out); } catch { /* text or an error */ }
    done({ code: error?.code ?? 0, out, err, json });
  }));
  const file = (name, content) => { writeFileSync(join(root, name), content); return name; };
  const dir = join(root, 'research', 'a');
  const research = script('research'); const systematic = script('systematic');
  const raw = () => readFileSync(join(dir, 'review.json'), 'utf8');
  const state = () => JSON.parse(raw());
  file('replies.json', '{}');
  const ok = async (running) => { const r = await running; assert.equal(r.code, 0, r.err); return r; };
  const start = async () => ok(research('start', 'a', '--anywhere', '--systematic', '--question', file('q.json', '{}')));
  const load = (database = 'PubMed', ris = PAPERS) => ok(systematic('import', 'a', '--file', file(`${database}.ris`, ris), '--database', database, '--query', 'q', '--date', '2026-12-20'));
  const protocol = (text = 'Question: zinc.\nDatabases: two.\n') => ok(systematic('protocol', 'a', '--file', file('p.md', text)));
  const status = async () => (await ok(systematic('status', 'a'))).json;
  // One person's sheet, filled and read in.
  const judge = async (pass, who, decision, reason = '') => {
    const made = (await ok(systematic('sheet', 'a', '--pass', String(pass), '--reviewer', who, '--new'))).json;
    const rows = parseCsv(readFileSync(join(root, made.sheet)));
    for (const row of rows.slice(1)) { row[rows[0].indexOf('decision')] = decision; row[rows[0].indexOf('reason')] = reason; }
    return ok(systematic('collect', 'a', '--pass', String(pass), '--reviewer', who, '--file', file(`${who}${pass}-filled.csv`, toCsv(rows))));
  };
  return { root, dir, research, systematic, file, raw, state, ok, start, load, protocol, status, judge };
}
const step = (status, name) => status.steps.find((s) => s.step === name);
const runs = (status, name) => step(status, name).waiting.map((w) => w.run).join('\n');

test('protocol: stored with date and hash, never twice; amend keeps every version with reason and diff', async (t) => {
  const s = sandbox(t);
  await s.start();
  for (const [args, pattern] of [[[], /--file/], [['--file', s.file('p.docx', 'x')], /\.md or \.txt/], [['--file', s.file('empty.md', ' \n')], /empty/]]) {
    const r = await s.systematic('protocol', 'a', ...args);
    assert.equal(r.code, 1);
    assert.match(r.err, pattern);
  }
  assert.match((await s.systematic('amend', 'a', '--file', s.file('p.md', 'x'), '--reason', 'y')).err, /no protocol.*systematic protocol a/);
  await s.protocol('Question: zinc.\nAdults only.\nDatabases: two.\n');
  const [first] = s.state().protocol.versions;
  assert.equal(first.sha256, createHash('sha256').update('Question: zinc.\nAdults only.\nDatabases: two.\n').digest('hex'));
  assert.match(first.date, /^\d{4}-\d\d-\d\d$/);
  assert.ok(!first.afterScreening);
  assert.match((await s.systematic('protocol', 'a', '--file', 'p.md')).err, /already stored.*systematic amend a/);
  assert.match((await s.systematic('amend', 'a', '--file', 'p.md', '--reason', 'r')).err, /same as/);
  s.file('p2.md', 'Question: zinc.\nAll ages.\nDatabases: two.\n');
  assert.match((await s.systematic('amend', 'a', '--file', 'p2.md')).err, /--reason/);
  await s.ok(s.systematic('amend', 'a', '--file', 'p2.md', '--reason', 'children too'));
  await s.load();
  await s.judge(1, 'AB', 'exclude');
  s.file('p3.md', 'Question: zinc.\nAll ages.\nDatabases: three.\n');
  const late = await s.ok(s.systematic('amend', 'a', '--file', 'p3.md', '--reason', 'Embase added'));
  assert.equal(late.json.afterScreening, true);
  const versions = s.state().protocol.versions;
  assert.deepEqual(versions.map((v) => [v.file, v.reason, !!v.afterScreening]), [['protocol-1.md', undefined, false], ['protocol-2.md', 'children too', false], ['protocol-3.md', 'Embase added', true]]);
  assert.equal(readFileSync(join(s.dir, 'protocol-1.md'), 'utf8'), 'Question: zinc.\nAdults only.\nDatabases: two.\n');
  assert.equal(readFileSync(join(s.dir, 'protocol-2.diff'), 'utf8'), '- line 2: Adults only.\n+ line 2: All ages.\n');
  // A stored copy edited in place is not silently built on.
  writeFileSync(join(s.dir, 'protocol-3.md'), 'edited');
  assert.match((await s.systematic('amend', 'a', '--file', 'p2.md', '--reason', 'r')).err, /protocol-3\.md was changed/);
});

test('no protocol: suggestions, sheets and collect are refused; decisions already there are kept and the report says late', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.load();
  const ids = Object.keys(s.state().records);
  const decisions = s.file('c.json', JSON.stringify([{ id: ids[0], verdict: 'include', reason: 'x' }]));
  const attempts = () => [s.research('suggest', 'a'), s.systematic('suggest', 'a', '--pass', '1', '--by', 'claude', '--decisions', decisions),
    s.systematic('sheet', 'a', '--pass', '1', '--reviewer', 'AB'), s.systematic('collect', 'a', '--pass', '1', '--reviewer', 'AB', '--file', s.file('x.csv', 'id'))];
  const before = s.raw();
  for (const r of await Promise.all(attempts())) {
    assert.equal(r.code, 1);
    assert.match(r.err, /systematic protocol a --file/);
  }
  assert.equal(s.raw(), before);
  assert.match((await s.research('screen', 'a', '--decisions', decisions)).err, /only people decide.*systematic sheet a/);
  // As an older review holds it: people judged before this version knew of protocols.
  const review = s.state();
  review.records[ids[0]].human = { 1: { AB: { verdict: 'exclude', reason: '' } } };
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
  assert.match((await s.systematic('sheet', 'a', '--pass', '1', '--reviewer', 'AB')).err, /after screening had begun|already begun/);
  const stored = await s.protocol();
  assert.equal(stored.json.afterScreening, true);
  assert.equal(s.state().records[ids[0]].human[1].AB.verdict, 'exclude');
  await s.judge(1, 'AB', 'exclude');
  await s.ok(s.systematic('agree', 'a', '--pass', '1'));
  s.file('p2.md', 'changed');
  await s.ok(s.systematic('amend', 'a', '--file', 'p2.md', '--reason', 'a | reason'));
  await s.ok(s.systematic('report', 'a'));
  const read = (name) => readFileSync(join(s.dir, name), 'utf8');
  for (const name of ['checklist.md', 'ai-use.md']) assert.match(read(name), /protocol was stored after screening had begun/i, name);
  assert.match(read('prisma.svg').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), /after screening had begun/);
  assert.match(read('checklist.md'), /\| 24c \|.*list below/);
  assert.match(read('checklist.md'), /protocol-2\.md.*after screening began.*a \\\| reason/);
});

test('status: every stage, without a model and without a change, and it agrees with report', async (t) => {
  const s = sandbox(t);
  await s.start();
  const same = async () => {
    const before = s.raw();
    const now = await s.status();
    assert.equal(s.raw(), before);
    assert.ok(!existsSync(join(s.root, 'agy.log')), 'a model was called');
    const report = await s.systematic('report', 'a');
    assert.equal(now.report.ready, report.code === 0, report.err);
    if (report.code) assert.ok(report.err.includes(now.report.refusedBecause), report.err);
    return now;
  };
  let now = await same();
  assert.equal(now.step, 'protocol');
  assert.match(runs(now, 'protocol'), /systematic protocol a --file/);
  await s.protocol();
  now = await same();
  assert.equal(now.step, 'search');
  assert.match(runs(now, 'search'), /systematic import a/);
  await s.load();
  // Another database holds one of them again: a certain duplicate, not yet merged.
  await s.load('Embase', paper(1, 'Zinc for colds in adults').replace('PM  - 1', 'ID  - e1'));
  now = await same();
  assert.equal(now.step, 'duplicates');
  assert.match(runs(now, 'duplicates'), /systematic dedupe a/);
  await s.ok(s.systematic('dedupe', 'a'));
  now = await same();
  assert.equal(now.step, 'screening pass 1');
  assert.match(runs(now, 'screening pass 1'), /systematic sheet a --pass 1 --reviewer <initials>/);
  assert.ok(step(now, 'screening pass 1').waiting.some((w) => w.optional && /research suggest a/.test(w.run)));
  await s.judge(1, 'AB', 'include');
  now = await same();
  assert.ok(step(now, 'screening pass 1').waiting.some((w) => !w.optional && /second reviewer/.test(w.who)));
  await s.judge(1, 'CD', 'exclude');
  now = await same();
  assert.match(runs(now, 'screening pass 1'), /systematic agree a --pass 1/);
  const made = (await s.ok(s.systematic('agree', 'a', '--pass', '1'))).json;
  const rows = parseCsv(readFileSync(join(s.root, made.sheet)));
  for (const row of rows.slice(1)) { row[rows[0].indexOf('decision')] = 'include'; row[rows[0].indexOf('by')] = 'AB CD'; }
  await s.ok(s.systematic('agree', 'a', '--pass', '1', '--file', s.file('settled.csv', toCsv(rows))));
  now = await same();
  assert.equal(now.step, 'full texts');
  assert.match(runs(now, 'full texts'), /research fetch a/);
  await s.ok(s.research('fetch', 'a'));
  // No model may be called from here on either; fetch calls none.
  now = await same();
  assert.equal(now.step, 'screening pass 2');
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  now = await same();
  assert.equal(now.step, 'extraction');
  assert.match(runs(now, 'extraction'), /research extract a/);
  assert.match(runs(now, 'risk of bias'), /systematic bias a --tool rob2\|robins-i --outcome "<outcome>"/);
  assert.equal(now.report.ready, true);
  // A search run after screening: the new record is undecided and each reviewer is named.
  await s.load('CENTRAL', paper(3, 'Aspirin in pregnancy'));
  now = await same();
  assert.equal(now.step, 'screening pass 1');
  const who = step(now, 'screening pass 1').waiting.filter((w) => !w.optional).map((w) => w.who);
  assert.deepEqual(who, ['AB', 'CD']);
  assert.match(runs(now, 'screening pass 1'), /--reviewer AB --new/);
  assert.equal(now.report.ready, false);
});

test('status: drafts waiting for Claude or for a person', async (t) => {
  const s = sandbox(t);
  await s.start();
  const review = s.state();
  review.protocol = { versions: [{ file: 'protocol-1.md', date: '2026-12-01' }] };
  review.question = { outcomes: ['cure'] };
  const agreed = { verdict: 'include', reason: '', by: 'AB + CD' };
  const human = { AB: { verdict: 'include', reason: '' }, CD: { verdict: 'include', reason: '' } };
  review.records = { R1: { id: 'R1', title: 'Zinc', authors: 'A', year: '2020', journal: '', abstract: '', trialIds: [], pubTypes: [], group: '', text: 'abstract', status: 'included', sources: [{ name: 'PubMed', id: '1' }], human: { 1: human, 2: human }, agreed: { 1: agreed, 2: agreed } } };
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
  let now = await s.status();
  assert.match(runs(now, 'risk of bias'), /systematic bias a --tool rob2\|robins-i --outcome "cure" --reviewer <initials>/);
  assert.equal(step(now, 'risk of bias').waiting[0].who, 'Claude');
  assert.equal(now.report.ready, true);
  // A draft nobody has confirmed stops the report, and a person is named.
  review.judgements = { bias: { 'cure|r1': { tool: 'rob2', outcome: 'cure', trial: 'R1', basis: {}, flags: [], results: [], answers: {}, computed: {} } } };
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
  now = await s.status();
  assert.equal(now.report.ready, false);
  assert.match(now.report.refusedBecause, /judgements wait for a person/);
  assert.ok(step(now, 'risk of bias').waiting.length);
});

const human = (verdict, who = ['AB', 'CD']) => Object.fromEntries(who.map((w) => [w, { verdict, reason: verdict === 'exclude' ? 'no' : '' }]));
// Two databases, a protocol, one record people excluded: the report calls this a systematic review.
function screened(s, databases = ['PubMed', 'Embase']) {
  const review = s.state();
  review.protocol = { versions: [{ file: 'protocol-1.md', date: '2026-12-01' }] };
  review.searches = databases.map((source) => ({ source, query: 'q', date: '2026-12-01', hits: 1, taken: 1, cut: false }));
  review.records = { R1: { id: 'R1', title: 'Zinc', authors: 'A', year: '2020', journal: '', abstract: '', trialIds: [], pubTypes: [], foundBy: [], group: '', status: 'excluded', sources: [{ name: 'PubMed', id: '1' }], human: { 1: human('exclude') }, agreed: { 1: { verdict: 'exclude', reason: 'no', by: 'AB + CD' } } } };
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
}

test('finish: the title says systematic exactly when the report would, else it names what is missing', async (t) => {
  const s = sandbox(t);
  await s.start();
  writeFileSync(join(s.dir, 'summary.md'), '# Systematic review: a\n\nDraft: verify before clinical use.\n');
  const titled = async () => { const r = await s.research('finish', 'a'); return (r.out + r.err).split('\n').filter((l) => l.startsWith('line 1:')).join(); };
  screened(s);
  assert.equal(await titled(), '');
  screened(s, ['CENTRAL', 'Cochrane Library', 'Cochrane Central Register of Controlled Trials', 'Cochrane (CENTRAL)']);
  assert.match(await titled(), /cannot be called systematic.*1 database was searched/);
  screened(s, ['Web of Science', 'Web of Knowledge']);
  assert.match(await titled(), /1 database/);
  screened(s, ['PubMed Central', 'CENTRAL']);
  assert.equal(await titled(), '');
  const review = s.state();
  delete review.records.R1.agreed;
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
  assert.match(await titled(), /cannot be called systematic.*open at pass 1|not up to date/);
});

test('one reviewer: status waits for the second, also after a withdrawn sheet; agree says what one person settled', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.protocol();
  await s.load();
  await s.load('Embase', paper(1, 'Zinc for colds in adults').replace('PM  - 1', 'ID  - e1'));
  await s.ok(s.systematic('dedupe', 'a'));
  const real = (now) => step(now, 'screening pass 1').waiting.filter((w) => !w.optional);
  const alone = async () => {
    const now = await s.status();
    assert.equal(now.step, 'screening pass 1');
    assert.deepEqual(real(now).map((w) => w.who), ['a second reviewer']);
    assert.ok(step(now, 'screening pass 1').waiting.some((w) => w.optional && w.who === 'the user' && /only if one reviewer is all there will be/.test(w.what) && /agree a --pass 1/.test(w.run)));
    assert.match(now.report.refusedBecause, /only if one reviewer is all there will be/);
  };
  await s.judge(1, 'AB', 'exclude');
  await alone();
  await s.judge(1, 'CD', 'exclude');
  assert.equal((await s.ok(s.systematic('agree', 'a', '--pass', '1'))).json.settledOnOnePerson, 0);
  await s.ok(s.systematic('withdraw', 'a', '--pass', '1', '--reviewer', 'AB', '--yes'));
  await alone();
  // Settling is not the choice: only the recorded command ends the wait.
  assert.equal((await s.ok(s.systematic('agree', 'a', '--pass', '1'))).json.settledOnOnePerson, 2);
  assert.deepEqual(real(await s.status()).map((w) => w.who), ['a second reviewer']);
  await s.ok(s.systematic('report', 'a'));
  const said = () => readFileSync(join(s.dir, 'ai-use.md'), 'utf8');
  assert.match(said(), /No choice to work with one person was recorded/);
  assert.deepEqual(real(await s.status()).map((w) => w.who), ['a second reviewer']);
  const made = (await s.ok(s.systematic('one-reviewer', 'a'))).json;
  assert.match(s.state().oneReviewer, /^\d{4}-\d\d-\d\d$/);
  assert.equal(made.oneReviewer, s.state().oneReviewer);
  let now = await s.status();
  assert.deepEqual(step(now, 'screening pass 1').waiting.filter((w) => /reviewer|the user/.test(w.who)), []);
  await s.ok(s.systematic('report', 'a'));
  assert.match(said(), /recorded on \d{4}-\d\d-\d\d that one person is all there will be/);
  await s.ok(s.systematic('one-reviewer', 'a', '--undo'));
  assert.equal(s.state().oneReviewer, undefined);
  assert.deepEqual(real(await s.status()).map((w) => w.who), ['a second reviewer']);
});

test('withdraw leaves one reviewer: the reply sends for the second, not to agree', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.protocol();
  await s.load();
  for (const who of ['AB', 'CD']) await s.judge(1, who, 'exclude');
  const r = (await s.ok(s.systematic('withdraw', 'a', '--pass', '1', '--reviewer', 'CD'))).json;
  assert.match(r.oneReviewer, /only AB is left.*collected before agree.*Only if the user says.*systematic one-reviewer a/);
});

// MED-1 and an imported copy of it (another title, so that --merge says they are one), both through pass 1.
async function twins(t) {
  const s = sandbox(t);
  await s.start();
  await s.protocol();
  await s.load();
  await s.load('Embase', paper(3, 'Aspirin in pregnancy'));
  for (const who of ['AB', 'CD']) await s.judge(1, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '1'));
  const merge = async () => (await s.ok(s.systematic('dedupe', 'a', '--merge', 'MED-1,MED-3'))).json;
  const part = () => s.ok(s.systematic('dedupe', 'a', '--keep-both', 'MED-1,MED-3'));
  const attach = (id, name, content) => s.ok(s.research('fetch', 'a', '--paper', id, '--file', s.file(name, content)));
  const mark = (id, ...more) => s.research('fetch', 'a', '--paper', id, ...more);
  const rec = (id) => s.state().records[id];
  const text = (id) => readFileSync(join(s.dir, 'papers', `${rec(id).textFrom ?? id}.txt`), 'utf8');
  return { ...s, merge, part, attach, mark, rec, text };
}

test('merge: a "not retrieved" mark on the copy that is not kept survives, and the undo gives it back', async (t) => {
  const s = await twins(t);
  await s.ok(s.mark('MED-3', '--not-retrieved'));
  await s.merge();
  assert.deepEqual([s.rec('MED-1').text, s.rec('MED-1').notRetrieved], ['none', true]);
  await s.ok(s.research('fetch', 'a'));
  assert.equal(s.rec('MED-1').text, 'none');
  await s.part();
  assert.deepEqual([s.rec('MED-1').notRetrieved, s.rec('MED-3').notRetrieved], [undefined, true]);
  // Undone on the merged record, it is undone on the copy that carries it.
  await s.merge();
  await s.ok(s.mark('MED-1'));
  assert.deepEqual([s.rec('MED-1').text, s.rec('MED-1').notRetrieved, s.rec('MED-3').notRetrieved], ['abstract', undefined, undefined]);
});

test('merge: the copy\'s supplied PDF becomes the text, verdicts on the abstract are named, and the undo restores both', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  const attached = (await s.attach('MED-3', 'copy.txt', 'Aspirin in pregnancy, whole text')).json;
  assert.deepEqual(attached.judgedOnAnotherText, [{ id: 'MED-3', reviewers: ['AB', 'CD'] }]);
  const done = await s.merge();
  assert.deepEqual([s.rec('MED-1').text, s.text('MED-1')], ['pdf', 'Aspirin in pregnancy, whole text']);
  // P1: the verdicts were given on the abstract, so they are not full-text assessment.
  assert.deepEqual(done.judgedOnAnotherText, [{ id: 'MED-1', reviewers: ['AB', 'CD'] }]);
  assert.match(done.judgeAgain, /sheet a --pass 2 .*--new.*collect.*agree/);
  assert.equal(s.rec('MED-1').status, 'candidate');
  assert.match((await s.systematic('report', 'a')).err, /pass 2/);
  assert.match(JSON.stringify((await s.status()).steps), /judged on another text/);
  await s.part();
  assert.deepEqual([s.rec('MED-1').text, s.rec('MED-1').textFrom, s.text('MED-1'), s.rec('MED-3').text], ['abstract', undefined, 'Zinc for colds in adults\nAbstract 1.', 'pdf']);
  assert.deepEqual([Object.keys(s.rec('MED-1').human[2]), s.rec('MED-1').status], [['AB', 'CD'], 'included']);
});

test('keep-both: verdicts given after the merge on the copy\'s PDF go back to the copy (K1)', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  await s.attach('MED-3', 'copy.txt', 'Aspirin in pregnancy, whole text');
  await s.merge();
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  const done = (await s.part()).json;
  assert.deepEqual(done.judgedOnAnotherText, [{ id: 'MED-1', reviewers: ['AB', 'CD'] }]);
  assert.deepEqual([s.rec('MED-1').human?.[2], s.rec('MED-1').status], [undefined, 'candidate']);
  assert.deepEqual([Object.keys(s.rec('MED-3').human[2]), s.rec('MED-3').agreed[2].verdict, s.rec('MED-3').status], [['AB', 'CD'], 'include', 'included']);
  assert.match((await s.systematic('report', 'a')).err, /pass 2.*MED-1/);
});

test('a sheet written before the text changed is not taken as judged', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  const made = (await s.ok(s.systematic('sheet', 'a', '--pass', '2', '--reviewer', 'AB'))).json;
  const rows = parseCsv(readFileSync(join(s.root, made.sheet)));
  for (const row of rows.slice(1)) row[rows[0].indexOf('decision')] = 'include';
  const sheet = s.file('old.csv', toCsv(rows));
  await s.attach('MED-1', 'late.txt', 'Zinc for colds in adults, whole text');
  const r = (await s.ok(s.systematic('collect', 'a', '--pass', '2', '--reviewer', 'AB', '--file', sheet))).json;
  assert.deepEqual(r.judgedOnAnotherText, [{ id: 'MED-1', reviewers: ['AB'] }]);
  assert.deepEqual([s.rec('MED-1').human?.[2], Object.keys(s.rec('MED-2').human[2])], [undefined, ['AB']]);
  // Withdrawn, the kept answer goes too.
  await s.ok(s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'AB', '--yes'));
  assert.ok(!s.raw().includes('"stale"'));
});

test('a form set aside by a new text is kept, hand corrections and all', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  mkdirSync(join(s.dir, 'extract'), { recursive: true });
  writeFileSync(join(s.dir, 'extract', 'MED-1.json'), 'corrected by hand');
  await s.attach('MED-3', 'copy.txt', 'Aspirin in pregnancy, whole text');
  const done = await s.merge();
  assert.equal(readFileSync(join(s.root, done.extractionSetAside[0]), 'utf8'), 'corrected by hand');
});

test('merge: two different supplied texts are both kept and named; a text attached afterwards stays', async (t) => {
  const s = await twins(t);
  await s.attach('MED-1', 'one.txt', 'First file');
  await s.attach('MED-3', 'two.txt', 'Second file');
  const done = await s.merge();
  assert.equal(s.text('MED-1'), 'First file');
  assert.deepEqual(done.otherTexts, [{ id: 'MED-1', used: 'research/a/papers/MED-1.txt', alsoKept: ['research/a/papers/MED-3.txt'] }]);
  await s.attach('MED-1', 'three.txt', 'Third file');
  await s.ok(s.systematic('dedupe', 'a'));
  assert.equal(s.text('MED-1'), 'Third file');
  await s.part();
  assert.deepEqual([s.text('MED-1'), s.text('MED-3')], ['Third file', 'Second file']);
});

test('merge: a text beats a mark, a marked record with the copy\'s text loses it and cannot be marked again', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  await s.ok(s.mark('MED-1', '--not-retrieved'));
  await s.attach('MED-3', 'copy.txt', 'Aspirin in pregnancy, whole text');
  const done = await s.merge();
  assert.deepEqual([s.rec('MED-1').text, s.rec('MED-1').notRetrieved], ['pdf', undefined]);
  assert.equal(done.markRemoved[0].id, 'MED-1');
  const refused = await s.mark('MED-1', '--not-retrieved');
  assert.match(refused.err, /duplicate MED-3 has the full text/);
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  const report = (await s.ok(s.systematic('report', 'a'))).json;
  assert.deepEqual([report.counts.notRetrieved, report.counts.studies], [0, 2]);
  await s.part();
  assert.equal(s.rec('MED-1').notRetrieved, true);
});

test('merge onto a marked record: agreed verdicts given on the copy are kept and named, with the way out', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  await s.ok(s.mark('MED-1', '--not-retrieved'));
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  const done = await s.merge();
  assert.equal(s.rec('MED-1').notRetrieved, true);
  assert.deepEqual(done.setAsideUnderMark, [{ id: 'MED-1', reviewers: ['AB', 'CD'], undoMark: 'research fetch a --paper MED-1' }]);
  assert.equal((await s.ok(s.systematic('dedupe', 'a'))).json.setAsideUnderMark, undefined);
  const [script, ...args] = done.setAsideUnderMark[0].undoMark.split(' ');
  await s.ok(s[script](...args));
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  const { counts } = (await s.ok(s.systematic('report', 'a'))).json;
  assert.deepEqual([counts.notRetrieved, counts.studies], [0, 2]);
});

test('undoing a mark brings back the supplied text; a mark set before any fetch still asks which text is open', async (t) => {
  const s = await twins(t);
  await s.ok(s.mark('MED-1', '--not-retrieved'));
  await s.ok(s.mark('MED-1'));
  assert.ok(s.rec('MED-1').open);
  await s.attach('MED-3', 'mine.txt', 'Mine');
  await s.ok(s.mark('MED-3', '--not-retrieved'));
  await s.ok(s.mark('MED-3', '--not-retrieved'));
  await s.ok(s.mark('MED-3'));
  assert.deepEqual([s.rec('MED-3').text, s.text('MED-3'), s.rec('MED-3').unmarked], ['pdf', 'Mine', undefined]);
});

test('reasons that differ only in case or a full stop are one', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.protocol();
  await s.load();
  await s.judge(1, 'AB', 'exclude', 'Wrong design');
  await s.judge(1, 'CD', 'exclude', 'wrong design.');
  await s.ok(s.systematic('agree', 'a', '--pass', '1'));
  assert.equal(s.state().records['MED-1'].agreed[1].reason, 'Wrong design');
});

test('a report nobody can get: marked by hand, needs no verdict, counted as not retrieved, and the way back', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.protocol();
  await s.load();
  await s.load('Embase', paper(3, 'Aspirin in pregnancy'));
  const mark = (id, ...more) => s.research('fetch', 'a', '--paper', id, ...more);
  for (const who of ['AB', 'CD']) await s.judge(1, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '1'));
  // Nothing fetched: full texts come first, no reviewer is asked to judge.
  let now = await s.status();
  assert.equal(now.step, 'full texts');
  assert.deepEqual(step(now, 'screening pass 2').waiting.filter((w) => !w.optional), []);
  assert.match(now.report.refusedBecause, /never fetched/);
  await s.ok(s.research('fetch', 'a'));
  const [one, two, three] = Object.keys(s.state().records);
  assert.match(runs(await s.status(), 'full texts'), /--not-retrieved/);
  assert.equal((await s.ok(mark(one, '--not-retrieved'))).json.notRetrieved, one);
  await s.ok(s.research('fetch', 'a'));
  assert.equal(s.state().records[one].text, 'none');
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  assert.equal(s.state().records[one].human[2], undefined);
  assert.equal((await s.ok(s.systematic('agree', 'a', '--pass', '2'))).json.open.undecided, 0);
  const report = (await s.ok(s.systematic('report', 'a'))).json;
  assert.deepEqual([report.counts.notRetrieved, report.counts.assessed], [1, 2]);
  // Judged reports are not marked away.
  const refused = await mark(two, '--not-retrieved');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /AB and CD.*full text.*systematic withdraw a --pass 2/);
  assert.equal(s.state().records[two].human[2].AB.verdict, 'include');
  // Back again, with the file or by fetching.
  await s.ok(mark(one, '--file', s.file('one.txt', 'Zinc for colds in adults\ntext')));
  assert.deepEqual([s.state().records[one].text, s.state().records[one].notRetrieved], ['pdf', undefined]);
  await s.ok(s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'AB', '--yes'));
  await s.ok(s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'CD', '--yes'));
  await s.ok(mark(three, '--not-retrieved'));
  await s.ok(mark(three));
  assert.deepEqual([s.state().records[three].text, s.state().records[three].notRetrieved], ['abstract', undefined]);
});

test('no protocol: bias, grade and confirm wait for it too', async (t) => {
  const s = sandbox(t);
  await s.start();
  for (const args of [['bias', 'a', '--tool', 'rob2', '--outcome', 'x'], ['grade', 'a', '--outcome', 'x'], ['confirm', 'a', '--reviewer', 'AB', '--file', s.file('x.csv', 'id')]]) {
    assert.match((await s.systematic(...args)).err, /systematic protocol a --file/, args[0]);
  }
});

test('amend: AI suggestions alone are not called screening; a reviewer\'s sheet is', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.protocol();
  await s.load();
  const [id] = Object.keys(s.state().records);
  await s.ok(s.systematic('suggest', 'a', '--pass', '1', '--by', 'claude', '--decisions', s.file('c.json', JSON.stringify([{ id, verdict: 'include', reason: 'x' }]))));
  const amend = async (text) => (await s.ok(s.systematic('amend', 'a', '--file', s.file(`${text}.md`, text), '--reason', 'r'))).json;
  const early = await amend('two');
  assert.deepEqual([early.afterScreening, early.afterSuggestions], [undefined, true]);
  assert.match(early.note, /AI suggestions/);
  assert.doesNotMatch(early.note, /screening had already begun/);
  await s.ok(s.systematic('sheet', 'a', '--pass', '1', '--reviewer', 'AB'));
  assert.equal((await amend('three')).afterScreening, true);
});

test('verdicts from before texts were recorded count, until a merge changes the text', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(JSON.parse(s.raw(), (k, v) => (k === 'on' ? undefined : v))));
  assert.equal((await s.ok(s.systematic('report', 'a'))).json.counts.reports, 3);
  // The copy was never judged, so only the merge can move the kept record's text away from what was judged.
  const state = s.state(); delete state.records['MED-3'].human[2]; delete state.records['MED-3'].agreed[2];
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(state));
  await s.attach('MED-3', 'copy.txt', 'Aspirin in pregnancy, whole text');
  const done = await s.merge();
  assert.deepEqual([s.rec('MED-1').human?.[2], s.rec('MED-1').status], [undefined, 'candidate']);
  assert.deepEqual(done.judgedOnAnotherText, [{ id: 'MED-1', reviewers: ['AB', 'CD'] }]);
});

test('report: reasons that differ only in case or a full stop are one (P2)', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  await s.judge(2, 'AB', 'exclude', 'Wrong design.');
  await s.judge(2, 'CD', 'exclude', 'wrong design');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  await s.ok(s.systematic('report', 'a'));
});

// Two reviewers have judged MED-1 and MED-3 at full text, on title and abstract.
async function judged(t) {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  return s;
}

test('not retrieved: refused when set-aside verdicts would come back with the mark (I1)', async (t) => {
  const s = await judged(t);
  await s.attach('MED-1', 'x.txt', 'Zinc for colds in adults, whole text');
  const refused = await s.mark('MED-1', '--not-retrieved');
  assert.match(refused.err, /AB and CD.*would count again.*systematic withdraw a --pass 2/);
  assert.deepEqual([s.rec('MED-1').notRetrieved, s.rec('MED-1').text], [undefined, 'pdf']);
  // Verdicts given on the file do not come back with the mark: it is taken, and nobody is asked about a marked record.
  await s.attach('MED-3', 'y.txt', 'Aspirin in pregnancy, whole text');
  await s.ok(s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'AB', '--yes'));
  await s.ok(s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'CD', '--yes'));
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'include');
  await s.attach('MED-3', 'z.txt', 'Aspirin in pregnancy, corrected text');
  await s.ok(s.mark('MED-3', '--not-retrieved'));
  assert.deepEqual([s.rec('MED-3').notRetrieved, s.rec('MED-3').human?.[2], s.rec('MED-3').stale], [true, undefined, undefined]);
});

test('not retrieved: a record the earlier code left marked and judged is told the way out (I1)', async (t) => {
  const s = await judged(t);
  const review = s.state();
  Object.assign(review.records['MED-1'], { text: 'none', imageTables: 0, notRetrieved: true, unmarked: { text: 'abstract', imageTables: 0 } });
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
  const way = /marked as not retrieved and yet judged at full text.*research fetch a --paper <id>.*MED-1/;
  assert.match((await s.systematic('report', 'a')).err, way);
  assert.match(JSON.stringify((await s.status()).steps), way);
  assert.match((await s.mark('MED-1', '--not-retrieved')).err, /research fetch a --paper <id>/);
  await s.ok(s.mark('MED-1'));
  assert.equal(s.rec('MED-1').notRetrieved, undefined);
  assert.doesNotMatch(JSON.stringify((await s.status()).steps), way);
});

test('collect: an old sheet read after judging again asks nobody twice (I2)', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  const made = (await s.ok(s.systematic('sheet', 'a', '--pass', '2', '--reviewer', 'AB'))).json;
  const rows = parseCsv(readFileSync(join(s.root, made.sheet)));
  for (const row of rows.slice(1)) row[rows[0].indexOf('decision')] = 'include';
  await s.attach('MED-1', 'x.txt', 'Zinc for colds in adults, whole text');
  await s.judge(2, 'AB', 'include');
  const late = (await s.ok(s.systematic('collect', 'a', '--pass', '2', '--reviewer', 'AB', '--file', s.file('late.csv', toCsv(rows))))).json;
  assert.equal(late.judgedOnAnotherText, undefined);
  assert.deepEqual(late.newerStands.ids, ['MED-1']);
  assert.match(late.newerStands.why, /AB's newer verdict stands.*not used/);
});

test('text version: verdicts stored without one do not count on a new text (M1)', async (t) => {
  for (const change of ['file', 'import']) {
    const s = await judged(t);
    const review = s.state();
    for (const r of Object.values(review.records)) for (const e of [...Object.values(r.human?.[2] ?? {}), r.agreed?.[2]]) if (e) delete e.on;
    // A never fetched record's text is its title and abstract.
    if (change === 'import') delete review.records['MED-1'].text;
    writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
    if (change === 'file') await s.attach('MED-1', 'x.txt', 'Zinc for colds in adults, whole text');
    else await s.load('CENTRAL', paper(1, 'Zinc for colds in adults').replace('Abstract 1.', 'Abstract 1, now much longer than it was.'));
    assert.deepEqual([s.rec('MED-1').human?.[2], s.rec('MED-1').stale], [undefined, ['AB', 'CD']], change);
  }
});

test('text version: line endings alone make no other text (M2)', async (t) => {
  const s = await judged(t);
  const file = join(s.dir, 'papers', 'MED-1.txt');
  const lf = readFileSync(file, 'utf8');
  writeFileSync(file, lf.replaceAll('\n', '\r\n'));
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  assert.equal(s.rec('MED-1').stale, undefined);
  // A hash stored for the file as it was, CRLF here, stays valid.
  const review = s.state();
  const raw = createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex').slice(0, 16);
  for (const e of [...Object.values(review.records['MED-1'].human[2]), review.records['MED-1'].agreed[2]]) e.on = `MED-1 ${raw}`;
  writeFileSync(join(s.dir, 'review.json'), JSON.stringify(review));
  await s.ok(s.systematic('agree', 'a', '--pass', '2'));
  assert.equal(s.rec('MED-1').stale, undefined);
  writeFileSync(file, lf);
});

test('a third person\'s settlement set aside by a new text is named until the record is agreed again (M3)', async (t) => {
  const s = await twins(t);
  await s.ok(s.research('fetch', 'a'));
  await s.judge(2, 'AB', 'include');
  await s.judge(2, 'CD', 'exclude', 'wrong dose');
  const agree = async (...more) => (await s.ok(s.systematic('agree', 'a', '--pass', '2', ...more))).json;
  const rows = parseCsv(readFileSync(join(s.root, (await agree()).sheet)));
  for (const row of rows.slice(1)) for (const [k, v] of [['decision', 'include'], ['by', 'EF']]) row[rows[0].indexOf(k)] = v;
  await agree('--file', s.file('settled.csv', toCsv(rows)));
  const attached = (await s.attach('MED-1', 'x.txt', 'Zinc for colds in adults, whole text')).json;
  assert.equal(attached.judgedOnAnotherText[0].settlementSetAside, 'EF');
  const said = async () => JSON.stringify((await s.status()).steps);
  assert.match(await said(), /settlement by EF.*MED-1.*no longer applies/);
  for (const who of ['AB', 'CD']) await s.judge(2, who, 'exclude', 'wrong dose');
  assert.match(await said(), /settlement by EF.*MED-1/);
  const done = await agree();
  assert.deepEqual(done.earlierSettlements.records, [{ id: 'MED-1', by: 'EF', now: 'exclude' }]);
  assert.match(done.earlierSettlements.why, /no longer applies/);
  assert.doesNotMatch(await said(), /settlement by EF/);
  assert.equal((await agree()).earlierSettlements, undefined);
});
