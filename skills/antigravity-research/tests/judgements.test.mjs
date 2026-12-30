import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS, allowedAnswers, applies, certainty, domainJudgement, openJudgements, overall } from '../scripts/judgements.mjs';
import { parseCsv } from '../scripts/sheets.mjs';
import { toCsv } from '../scripts/tables.mjs';

// ---- the rules, against rows typed from the guidance (references/rob2.md names the pages), not from the script

// A row: one pattern per question ("*" any, "Y|NI" either) and the judgement. Y is yes or probably yes, N is no or probably no.
const table = (...rows) => rows.map((r) => r.split(' '));
const look = (rows, values) => {
  const hits = new Set(rows.filter((r) => values.every((v, i) => r[i] === '*' || r[i].split('|').includes(v))).map((r) => r.at(-1)));
  assert.equal(hits.size, 1, `the table says ${[...hits]} for ${values}`);
  return [...hits][0].replace('_', ' ');
};
// Table 4; the last row is from Figure 1, which Table 4 leaves out (not random, concealed, no imbalance).
const D1 = table('Y|NI Y N|NI low', 'Y Y Y some_concerns', 'N|NI Y Y some_concerns', '* NI N|NI some_concerns', '* NI Y high', '* N * high', 'N Y N|NI some_concerns');
// Table 6, part 1 (2.1 to 2.5) and part 2 (2.6, 2.7).
const D2A = table('N N * * * low', 'Y|NI * N * * low', 'N Y|NI N * * low', 'Y|NI * NI * * some_concerns', 'N Y|NI NI * * some_concerns',
  'Y|NI * Y N * some_concerns', 'N Y|NI Y N * some_concerns', 'Y|NI * Y Y|NI Y some_concerns', 'N Y|NI Y Y|NI Y some_concerns', 'Y|NI * Y Y|NI N|NI high', 'N Y|NI Y Y|NI N|NI high');
const D2B = table('Y * low', 'N|NI N some_concerns', 'N|NI Y|NI high');
// Table 10.
const D3 = table('Y * * * low', 'N|NI Y * * low', 'N|NI N N * low', 'N|NI N Y|NI N some_concerns', 'N|NI N Y|NI Y|NI high');
// Table 12.
const D4 = table('N|NI N N * * low', 'N|NI N Y|NI N * low', 'N|NI N Y|NI Y|NI N some_concerns', 'N|NI N Y|NI Y|NI Y|NI high',
  'N|NI NI N * * some_concerns', 'N|NI NI Y|NI N * some_concerns', 'N|NI NI Y|NI Y|NI N some_concerns', 'N|NI NI Y|NI Y|NI Y|NI high',
  'Y * * * * high', 'N|NI Y * * * high');
// Table 14.
const D5 = table('Y N N low', 'N|NI N N some_concerns', '* N NI some_concerns', '* NI N some_concerns', '* NI NI some_concerns', '* Y * high', '* N|NI Y high');

const worse = (a, b) => ['low', 'some concerns', 'high'][Math.max(...[a, b].map((j) => ['low', 'some concerns', 'high'].indexOf(j)))];
const EXPECTED = {
  D1: [['1.1', '1.2', '1.3'], (v) => look(D1, v)],
  D2: [['2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.7'], (v) => worse(look(D2A, v.slice(0, 5)), look(D2B, v.slice(5)))],
  D3: [['3.1', '3.2', '3.3', '3.4'], (v) => look(D3, v)],
  D4: [['4.1', '4.2', '4.3', '4.4', '4.5'], (v) => look(D4, v)],
  D5: [['5.1', '5.2', '5.3'], (v) => look(D5, v)],
};
const VALUES = { yes: 'Y', 'probably yes': 'Y', 'probably no': 'N', no: 'N', 'no information': 'NI' };
const paths = (ids) => ids.reduce((all, q) => all.flatMap((p) => [...new Set(allowedAnswers('rob2', q).map((x) => VALUES[x]))].map((v) => [...p, v])), [[]]);

test('rob2: every path of every domain follows the published table, with and without the skipped questions', () => {
  for (const [domain, [ids, expected]] of Object.entries(EXPECTED)) {
    for (const path of paths(ids)) {
      const a = Object.fromEntries(ids.map((q, i) => [q, path[i]]));
      assert.equal(domainJudgement(domain, a), expected(path), `${domain} ${path}`);
      const asked = Object.fromEntries(ids.map((q) => [q, applies('rob2', a, q) ? a[q] : null]));
      assert.equal(domainJudgement(domain, asked), expected(path), `${domain} ${path} without skipped`);
      // A missing answer leaves the domain open, or gives what every value of it would give.
      for (const q of ids) {
        const got = domainJudgement(domain, { ...a, [q]: null });
        if (got) for (const v of paths([q]).flat()) assert.equal(domainJudgement(domain, { ...a, [q]: v }), got, `${domain} ${path} without ${q}`);
      }
    }
  }
});

test('the skip rules of both tools', () => {
  const asked = (tool, answers) => Object.keys(TOOLS[tool].questions).filter((q) => applies(tool, answers, q));
  const all = (tool, v) => Object.fromEntries(Object.keys(TOOLS[tool].questions).map((q) => [q, v]));
  assert.equal(Object.keys(TOOLS.rob2.questions).length, 22);
  assert.deepEqual(asked('rob2', all('rob2', 'N')), ['1.1', '1.2', '1.3', '2.1', '2.2', '2.6', '2.7', '3.1', '3.2', '3.3', '4.1', '4.2', '4.3', '5.1', '5.2', '5.3']);
  assert.deepEqual(asked('rob2', all('rob2', 'Y')), ['1.1', '1.2', '1.3', '2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '3.1', '4.1', '4.2', '5.1', '5.2', '5.3']);
  assert.ok(applies('rob2', { ...all('rob2', 'N'), 3.3: 'NI' }, '3.4'));
  assert.ok(!applies('rob2', { ...all('rob2', 'N'), '4.3': 'Y', 4.4: 'N' }, '4.5'));
  const n = asked('robins-i', all('robins-i', 'N'));
  assert.deepEqual(n.filter((q) => /^[12]\./.test(q)), ['1.1', '2.1', '2.4', '2.5']);
  const y = asked('robins-i', all('robins-i', 'Y'));
  assert.deepEqual(y.filter((q) => /^[12]\./.test(q)), ['1.1', '1.2', '1.3', '1.7', '1.8', '2.1', '2.2', '2.3', '2.4', '2.5']);
  assert.deepEqual(asked('robins-i', { ...all('robins-i', 'Y'), 1.2: 'N' }).filter((q) => q.startsWith('1.')), ['1.1', '1.2', '1.4', '1.5', '1.6']);
  assert.deepEqual([n.includes('4.2'), y.includes('4.2'), n.includes('5.4'), y.includes('5.4')], [false, true, true, true]);
});

test('overall judgements and certainty levels', () => {
  const rob = (...j) => overall('rob2', Object.fromEntries(j.map((x, i) => [`D${i + 1}`, x])));
  assert.equal(rob('low', 'low', 'low', 'low', 'low'), 'low');
  assert.equal(rob('low', 'some concerns', 'low', 'low', 'low'), 'some concerns');
  assert.equal(rob('some concerns', '', 'high', 'low', 'low'), 'high');
  assert.equal(rob('some concerns', '', 'low', 'low', 'low'), '');
  const robins = (...j) => overall('robins-i', Object.fromEntries([...j, ...Array(7 - j.length).fill('low')].map((x, i) => [`D${i + 1}`, x])));
  assert.equal(robins(), 'low');
  assert.equal(robins('moderate'), 'moderate');
  assert.equal(robins('moderate', 'serious', 'no information'), 'serious');
  assert.equal(robins('serious', 'critical'), 'critical');
  assert.equal(robins('moderate', 'no information'), 'no information');
  assert.equal(robins('serious', ''), '');
  assert.equal(certainty('randomised', {}), 'high');
  assert.equal(certainty('randomised', { risk_of_bias: 1, imprecision: 1 }), 'low');
  assert.equal(certainty('randomised', { risk_of_bias: 2, imprecision: 2 }), 'very low');
  assert.equal(certainty('randomised', { large_effect: 2 }), 'high');
  assert.equal(certainty('non-randomised', {}), 'low');
  assert.equal(certainty('non-randomised', { large_effect: 2 }), 'high');
  assert.equal(certainty('non-randomised', { dose_response: 1 }), 'moderate');
  assert.equal(certainty('non-randomised', { inconsistency: 1 }), 'very low');
});

// ---- the commands

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const [A, B, C] = ['MED-101', 'MED-102', 'MED-103'];
const textOfPaper = (id) => `Paper ${id}.\nPatients were allocated by a central computer system of ${id}.\nOverall survival was 24 months in the ${id} surgery arm.\n`;
const quote = (id) => `allocated by a central computer system of ${id}`;
const LOW = { 1.1: 'yes', 1.2: 'probably yes', 1.3: 'no', 2.1: 'no', 2.2: 'no', 2.6: 'yes', 3.1: 'yes', 4.1: 'no', 4.2: 'no', 4.3: 'probably no', 5.1: 'yes', 5.2: 'no', 5.3: 'no' };
// What the fake worker replies for one trial: every question answered from the paper `id`.
function drafted(id, { kind = 'randomised', answers = LOW, tool = 'rob2', results, change = {} } = {}) {
  return {
    design: { kind, paper: id, quote: quote(id) },
    results: results ?? [{ paper: id, value: '24 months', quote: `Overall survival was 24 months in the ${id}` }],
    answers: Object.keys(TOOLS[tool].questions).map((q) => ({
      question: q, answer: answers[q] ?? 'not applicable', paper: answers[q] && answers[q] !== 'no information' ? id : '', quote: answers[q] && answers[q] !== 'no information' ? quote(id) : '', why: 'because', ...change[q],
    })),
  };
}

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'judgements-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const log = join(root, 'agy.log');
  const env = {
    ...process.env, AGY_CMD: JSON.stringify([process.execPath, here('fake-agy.mjs')]), AGY_DELEGATE_HOME: join(root, 'home'),
    AGY_MODELS_SOURCE: here('../../antigravity-delegate/tests/catalog.json'), FAKE_LOG: log, FAKE_REPLIES: join(root, 'replies.json'),
    EPMC_BASE: 'http://127.0.0.1:9', PUBMED_BASE: 'http://127.0.0.1:9', CTGOV_BASE: 'http://127.0.0.1:9',
  };
  const script = (name, more = {}) => (...args) => new Promise((done) => execFile(process.execPath, [here(`../scripts/${name}.mjs`), ...args], { cwd: root, encoding: 'utf8', env: { ...env, ...more }, maxBuffer: 1e8 }, (error, out, err) => {
    let json; try { json = JSON.parse(out); } catch { /* text or an error */ }
    done({ code: error?.code ?? 0, out, err, json });
  }));
  const systematic = script('systematic');
  const review = () => JSON.parse(readFileSync(join(root, 'research', 'a', 'review.json'), 'utf8'));
  const change = (edit) => { const now = review(); edit(now); writeFileSync(join(root, 'research', 'a', 'review.json'), JSON.stringify(now)); };
  const file = (name, content) => { writeFileSync(join(root, name), content); return name; };
  const replies = (value) => file('replies.json', JSON.stringify(value));
  const include = (id, more = {}) => {
    change((r) => { r.records[id] = { id, title: `Trial ${id}`, year: '2022', authors: 'Smith J', journal: '', abstract: 'a', pubTypes: [], trialIds: [], foundBy: [], status: 'included', group: '', text: 'full', ...more }; });
    mkdirSync(join(root, 'research', 'a', 'papers'), { recursive: true });
    writeFileSync(join(root, 'research', 'a', 'papers', `${id}.txt`), textOfPaper(id));
  };
  const start = async (question = { question: 'q', outcomes: ['Overall survival'] }, ids = [A]) => {
    replies({});
    const r = await script('research')('start', 'a', '--anywhere', '--systematic', '--question', file('q.json', JSON.stringify(question)));
    assert.equal(r.code, 0, r.err);
    assert.equal((await systematic('protocol', 'a', '--file', file('p.md', 'the protocol'))).code, 0);
    for (const id of ids) include(id);
  };
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  const bias = (tool, ...more) => systematic('bias', 'a', '--tool', tool, '--outcome', 'Overall survival', ...more);
  const grade = (...more) => systematic('grade', 'a', '--outcome', 'Overall survival', ...more);
  const rowsOf = (name) => parseCsv(readFileSync(join(root, name)));
  const cells = (name) => { const [head, ...rows] = rowsOf(name); return Object.fromEntries(rows.map((r) => [r[0], Object.fromEntries(head.map((h, i) => [h, r[i]]))])); };
  let saved = 0;
  // What a person does in Excel: types judgement (and reason) into rows, named by id; "*" is every other row.
  const filled = (name, answers) => {
    const [head, ...rows] = rowsOf(name);
    for (const row of rows) {
      const answer = answers[row[0]] ?? (row[0].endsWith('|design') && answers['*'] !== undefined ? 'accept' : answers['*']);
      if (answer === undefined) continue;
      const [judgement, reason = ''] = [answer].flat();
      row[head.indexOf('judgement')] = judgement;
      row[head.indexOf('reason')] = reason;
    }
    return file(`filled-${++saved}.csv`, toCsv([head, ...rows]));
  };
  const confirm = (who, csv) => systematic('confirm', 'a', '--reviewer', who, '--file', csv);
  const open = () => { const now = review(); const before = process.cwd(); process.chdir(root); try { return openJudgements(now); } finally { process.chdir(before); } };
  return { root, script, systematic, review, change, file, replies, include, start, calls, bias, grade, rowsOf, cells, filled, confirm, open };
}
const ok = (r) => { assert.equal(r.code, 0, r.err); return r.json; };

test('bias: one worker a trial sees all its papers; a quote counts only in the paper it names; drafts are only AI drafts', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, []);
  s.include(A, { group: 'ESO-1' });
  s.include(B, { group: 'ESO-1' });
  s.include(C);
  s.replies({ bias: {
    [A]: drafted(A, { change: { 1.3: { paper: B }, 2.1: { quote: 'these words are nowhere at all' }, 3.1: { answer: 'maybe' }, 4.1: { answer: 'no information', paper: '', quote: '' } } }),
    [C]: drafted(C),
  } });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  const calls = s.calls();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map((c) => c.papers).sort(), [[A, B], [C]]);
  assert.match(calls[0].prompt, /Outcome assessed: Overall survival/);
  const entry = s.review().judgements.bias['overallsurvival|eso1'];
  assert.equal(entry.answers['1.3'].fault, 'quote not found (quote is not in the paper)'); // the words are in MED-101, not in the paper named
  assert.match(entry.answers['2.1'].fault, /quote not found/);
  assert.match(entry.answers['3.1'].fault, /not answered within/);
  assert.equal(entry.answers['4.1'].fault, undefined);
  assert.equal(entry.answers['2.4'].answer, 'not applicable');
  assert.deepEqual(entry.computed, { D1: '', D2: '', D3: '', D4: 'low', D5: 'low' });
  assert.deepEqual(s.review().judgements.bias['overallsurvival|med103'].computed, { D1: 'low', D2: 'low', D3: 'low', D4: 'low', D5: 'low' });
  const rows = s.cells(made.sheet);
  assert.equal(Object.keys(rows).length, 14);
  assert.deepEqual([...new Set(Object.values(rows).map((r) => r.status))], ['AI draft']);
  assert.deepEqual([...new Set(Object.values(rows).map((r) => `${r.judgement}${r.reason}`))], ['']);
  assert.equal(rows['ESO-1|D1'].sheet, 'a rob2 AB outcome Overall survival');
  assert.match(rows['ESO-1|D2']['draft answers'], /quote not found/);
  assert.match(rows['ESO-1|D1'].computed, /open/);
  assert.match(rows[`${C}|overall`]['draft answers'], /24 months/);
  // Saved drafts are kept: no worker again, and a filled sheet is never written over.
  writeFileSync(join(s.root, made.sheet), 'typed by a person');
  const again = ok(await s.bias('rob2', '--reviewer', 'ab'));
  assert.equal(s.calls().length, 2);
  assert.notEqual(again.sheet, made.sheet);
  assert.equal(readFileSync(join(s.root, made.sheet), 'utf8'), 'typed by a person');
  assert.equal(s.open().filter((l) => l.startsWith('risk of bias')).length, 2);
  for (const who of ['claude', 'AI']) assert.equal((await s.bias('rob2', '--reviewer', who)).code, 1);
});

test('bias: abstract only, another trial design, the wrong tool, a failed worker and low quota', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, [A, B, C]);
  s.change((r) => { r.records[A].text = 'abstract'; });
  s.replies({ bias: { [A]: drafted(A, { results: [] }), [B]: drafted(B, { kind: 'cluster' }), [C]: drafted(C, { kind: 'not randomised' }) } });
  const none = await s.script('systematic', { FAKE_GEMINI: '0.05' })('bias', 'a', '--tool', 'rob2', '--outcome', 'Overall survival');
  assert.equal(none.code, 1);
  assert.match(none.json.failed[0], /not started: Gemini quota/);
  assert.equal(s.calls().length, 0);
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  assert.match(made.skipped[0], new RegExp(`^${C}: .*not randomised.*--tool robins-i`));
  const abstract = s.review().judgements.bias['overallsurvival|med101'];
  assert.deepEqual([...new Set(Object.values(abstract.answers).map((a) => a.answer))].sort(), ['no information', 'not applicable']);
  assert.deepEqual([...new Set(Object.values(abstract.computed))], ['']);
  assert.match(abstract.flags.join(), /full text is needed/);
  const cluster = s.review().judgements.bias['overallsurvival|med102'];
  assert.deepEqual(cluster.answers, {});
  assert.match(cluster.flags.join(), /RoB 2 version for cluster trials/);
  assert.equal(s.review().judgements.bias['overallsurvival|med103'], undefined);
  // Low on an abstract alone, and any judgement of the other design, need a reason.
  const bare = await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: 'low', [`${B}|D1`]: 'low' }));
  assert.match(bare.err, /only an abstract was read/);
  assert.match(bare.err, /cluster trial is judged outside the draft/);
  ok(await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: ['low', 'read in the registry'] })));
  // M2: a trial read from an abstract alone leaves the outcome only with a reason.
  const rest = Object.fromEntries(['D1', 'D2', 'D3', 'D4', 'D5'].map((i) => [`${A}|${i}`, ['high', 'seen elsewhere']]));
  assert.match((await s.confirm('ab', s.filled(made.sheet, { ...rest, [`${A}|overall`]: 'not reported' }))).err, /a reason is required: only an abstract/);
  // A design whose quote is not in the paper drafts nothing.
  s.change((r) => { delete r.judgements.design.med103; });
  s.replies({ bias: { [C]: { ...drafted(C), design: { kind: 'randomised', paper: C, quote: 'randomised in a way never said' } } } });
  const unsupported = await s.bias('rob2');
  assert.equal(unsupported.code, 1);
  assert.match(unsupported.json.failed[0], /design .* is not supported/);
});

test('confirm: only what a person types counts; differing needs a reason; nothing is half saved', async (t) => {
  const s = sandbox(t);
  await s.start();
  s.replies({ bias: { [A]: drafted(A) } });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  const untouched = ok(await s.confirm('ab', made.sheet));
  assert.deepEqual([untouched.taken, untouched.empty], [0, 7]);
  assert.match(s.open()[0], /AI draft, not confirmed/);
  const bad = await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: 'accept', [`${A}|D2`]: 'high' }));
  assert.equal(bad.code, 1);
  assert.match(bad.err, /nothing saved.*reason is required: the rule gives "low"/);
  assert.equal(s.review().judgements.bias['overallsurvival|med101'].confirmed, undefined);
  for (const [answers, message] of [[{ [`${A}|D1`]: ['', 'why'] }, /reason but no judgement/], [{ [`${A}|D1`]: 'fine' }, /is not accept/], [{ [`${A}|overall`]: 'accept' }, /nothing to accept/]]) {
    assert.match((await s.confirm('ab', s.filled(made.sheet, answers))).err, message);
  }
  assert.match((await s.confirm('cd', s.filled(made.sheet, { '*': 'accept' }))).err, /written for/);
  assert.match((await s.confirm('claude', made.sheet)).err, /name of an AI/);
  const partial = ok(await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: 'accept' })));
  assert.match(partial.trials[0].state, /AB has not judged every row/);
  const done = ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept' })));
  assert.deepEqual(done.trials, [{ trial: A, overall: 'low', confirmedBy: ['AB'] }]);
  assert.equal(s.cells(ok(await s.bias('rob2', '--reviewer', 'ab')).sheet)[`${A}|D1`].status, 'confirmed by AB');
  // A second reviewer sees none of it, and a difference leaves the judgement open.
  const other = ok(await s.bias('rob2', '--reviewer', 'cd'));
  assert.equal(s.cells(other.sheet)[`${A}|D1`].judgement, '');
  const differ = ok(await s.confirm('cd', s.filled(other.sheet, { '*': 'accept', [`${A}|D1`]: ['some concerns', 'imbalance'], [`${A}|overall`]: 'accept' })));
  assert.match(differ.trials[0].state, /AB and CD differ on D1, overall/);
  assert.match(s.open()[0], /differ/);
  // A change to one row that no longer fits the overall one given.
  assert.match((await s.confirm('ab', s.filled(made.sheet, { [`${A}|D3`]: ['high', 'lost'] }))).err, /overall "low" differs from "high"/);
  assert.deepEqual(ok(await s.systematic('withdraw', 'a', '--tool', 'rob2', '--outcome', 'overall survival', '--reviewer', 'cd')).wouldRemove, [A]);
  ok(await s.systematic('withdraw', 'a', '--tool', 'rob2', '--outcome', 'overall survival', '--reviewer', 'cd', '--yes'));
  assert.ok(!s.open().some((l) => l.startsWith('risk of bias')));
});

test('confirm: a new paper, a new text, a new extraction or a new draft opens the judgement again', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, []);
  s.include(A, { group: 'T1' });
  s.replies({ bias: { [A]: drafted(A) } });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  const sheet = s.filled(made.sheet, { '*': 'accept' });
  ok(await s.confirm('ab', sheet));
  const state = async () => s.open().find((l) => l.startsWith('risk of bias')) ?? '';
  assert.equal(await state(), '');
  const paper = join(s.root, 'research', 'a', 'papers', `${A}.txt`);
  writeFileSync(paper, `${textOfPaper(A)}A new full text.\n`);
  assert.match(await state(), /open again, the text of MED-101 changed: draft it again; what AB confirmed no longer counts/);
  assert.match((await s.confirm('ab', sheet)).err, /draft changed since this sheet was written/);
  writeFileSync(paper, textOfPaper(A));
  assert.equal(await state(), '');
  mkdirSync(join(s.root, 'research', 'a', 'extract'));
  writeFileSync(join(s.root, 'research', 'a', 'extract', `${A}.json`), '{}');
  assert.match(await state(), /the extraction of MED-101 changed/);
  rmSync(join(s.root, 'research', 'a', 'extract'), { recursive: true });
  s.include(B, { group: 'T1' });
  assert.match(await state(), /new paper MED-102 in the trial/);
  // Drafted again with other answers: the old confirmation does not carry over.
  s.replies({ bias: { [A]: drafted(A, { answers: { ...LOW, 1.2: 'no' } }) } });
  const next = ok(await s.bias('rob2', '--reviewer', 'ab'));
  assert.match(await state(), /draft changed since AB confirmed/);
  assert.equal(s.cells(next.sheet)['T1|D1'].judgement, '');
  assert.match((await s.confirm('ab', sheet)).err, /draft changed since this sheet was written/);
});

test('robins-i: needs the confounders, leaves the domains to the person, and computes the overall from theirs', async (t) => {
  const s = sandbox(t);
  await s.start();
  const answers = Object.fromEntries(Object.keys(TOOLS['robins-i'].questions).map((q) => [q, 'no']));
  s.replies({ bias: { [A]: drafted(A, { kind: 'not randomised', tool: 'robins-i', answers }) } });
  assert.match((await s.bias('robins-i')).err, /confounding domains/);
  const made = ok(await s.bias('robins-i', '--reviewer', 'ab', '--confounders', 'age; tumour stage'));
  assert.match(s.calls()[0].prompt, /age; tumour stage/);
  const rows = s.cells(made.sheet);
  assert.equal(Object.keys(rows).length, 9);
  assert.equal(rows[`${A}|D1`].computed, '');
  assert.match(rows[`${A}|D1`].criteria, /serious:/);
  assert.match((await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: 'accept' }))).err, /nothing to accept/);
  assert.match((await s.confirm('ab', s.filled(made.sheet, { '*': 'low', [`${A}|D1`]: 'serious', [`${A}|overall`]: 'accept' }))).err, /ROBINS-I asks for one/);
  const done = ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'low', [`${A}|D1`]: ['serious', 'stage not adjusted'], [`${A}|overall`]: 'accept' })));
  assert.equal(done.trials[0].overall, 'serious');
  // Other confounders are another assessment.
  ok(await s.bias('robins-i', '--confounders', 'age'));
  assert.equal(s.calls().length, 2);
  assert.match(s.open()[0], /draft changed since AB confirmed/);
});

const factors = (id, over = {}) => ({ factors: ['risk_of_bias', 'inconsistency', 'indirectness', 'imprecision', 'publication_bias', 'large_effect', 'dose_response', 'confounding']
  .map((factor) => ({ factor, levels: factor === 'imprecision' ? 1 : 0, reason: `${factor} of ${id}`, refs: factor === 'imprecision' ? [{ paper: id, quote: quote(id) }] : [], ...over[factor] })) });

test('grade: no level without confirmed risk of bias; the script computes it from the reasons people confirm', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, [A, B]);
  s.replies({ bias: { [A]: drafted(A), [B]: drafted(B, { results: [] }) }, grade: factors(A, { indirectness: { levels: 1, refs: [{ paper: B, quote: 'never written in that paper' }] } }) });
  assert.match((await s.grade()).err, /no certainty without a confirmed risk of bias.*not drafted/);
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  assert.match((await s.grade()).err, /not confirmed/);
  // The trial without a result leaves only when a person says so.
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept', [`${B}|overall`]: 'not reported' })));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  assert.deepEqual(graded.bodies, [{ design: 'randomised', trials: [A], state: 'AI draft, not confirmed' }]);
  const given = s.calls().at(-1);
  assert.deepEqual(JSON.parse(given.trials).map((x) => [x.trial, x.riskOfBias.overall, x.results[0].value]), [[A, 'low', '24 months']]);
  assert.match(given.prompt, /Never pool/);
  assert.doesNotMatch(given.prompt, /large_effect/);
  const rows = s.cells(graded.sheet);
  assert.deepEqual(Object.keys(rows), ['risk_of_bias', 'inconsistency', 'indirectness', 'imprecision', 'publication_bias', 'overall'].map((f) => `randomised|${f}`));
  assert.match(rows['randomised|indirectness'].computed, /quote not found/);
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept' }))).err, /indirectness: there is nothing to accept/);
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'randomised|indirectness': '1' }))).err, /reason is required/);
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'randomised|indirectness': '0', 'randomised|imprecision': '0' }))).err, /imprecision: a reason is required: it differs/);
  const all = { '*': 'accept', 'randomised|indirectness': ['0', 'the patients match'] };
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { ...all, 'randomised|overall': ['high', 'I think so'] }))).err, /your rows give "moderate".*change the rows/);
  const done = ok(await s.confirm('ab', s.filled(graded.sheet, all)));
  assert.deepEqual(done.bodies, [{ design: 'randomised', trials: [A], certainty: 'moderate', confirmedBy: ['AB'] }]);
  assert.deepEqual(s.open(), []);
  // A later change to the risk of bias opens the certainty again.
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept', [`${B}|overall`]: 'not reported', [`${A}|D1`]: ['some concerns', 'x'] })));
  assert.match(s.open()[0], /GRADE.*randomised: open again, the risk of bias or the set of trials changed \(MED-101\)/);
  const finish = await s.script('research')('finish', 'a');
  assert.match(finish.out, /open: GRADE, "Overall survival", randomised/);
});

test('grade: other studies start low and can be rated up, within the rules', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q', confounders: ['age'] });
  const answers = Object.fromEntries(Object.keys(TOOLS['robins-i'].questions).map((q) => [q, 'no']));
  s.replies({ bias: { [A]: drafted(A, { kind: 'not randomised', tool: 'robins-i', answers }) }, grade: factors(A, { large_effect: { levels: 2, refs: [{ paper: A, quote: quote(A) }] } }) });
  const made = ok(await s.bias('robins-i', '--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'moderate', [`${A}|overall`]: 'accept' })));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  assert.equal(Object.keys(s.cells(graded.sheet)).length, 9);
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept' }))).err, /very large effect/);
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'non-randomised|large_effect': ['1', 'relative risk 3'] }))).err, /rating up a body that is also rated down/);
  const done = ok(await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'non-randomised|large_effect': ['1', 'relative risk 3'], 'non-randomised|overall': ['low', 'imprecise but large'] })));
  assert.equal(done.bodies[0].certainty, 'low');
  ok(await s.systematic('withdraw', 'a', '--tool', 'grade', '--outcome', 'Overall survival', '--reviewer', 'ab', '--yes'));
  assert.match(s.open()[0], /AI draft, not confirmed/);
});

test('a renamed trial says why, a stale reason does not carry to a new value, a number must be in its quote, outcomes are the named ones', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, [A]);
  s.replies({ bias: { [A]: drafted(A, { results: [{ paper: A, value: '42 months', quote: `Overall survival was 24 months in the ${A}` }] }) } });
  assert.match((await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Overal survival')).err, /not an outcome of the question: Overall survival/);
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  assert.match(s.cells(made.sheet)[`${A}|overall`]['draft answers'], /42 months \(not in the quote: 42\)/);
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept', [`${A}|D1`]: ['some concerns', 'imbalance'] })));
  assert.match((await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: ['high', 'imbalance'] }))).err, /reason is required/);
  s.change((r) => { r.records[A].group = 'NEW-1'; });
  assert.match(s.open()[0], /NEW-1: open again, its papers were assessed as MED-101: draft it again/);
});

test('open judgements: every named outcome is listed; a quick review has neither command', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q' });
  assert.deepEqual(s.open(), ['risk of bias: not assessed for any outcome (systematic bias)']);
  s.change((r) => { r.question.outcomes = ['Overall survival', 'Harms']; });
  assert.equal(s.open().filter((l) => l.startsWith('risk of bias')).length, 2);
  s.change((r) => { delete r.systematic; });
  assert.match((await s.bias('rob2')).err, /quick review/);
  const finish = await s.script('research')('finish', 'a');
  assert.doesNotMatch(finish.out, /open:/);
});

// ---- fix round 1

test('I1: what one person judged alone opens again once a second judges with that tool and outcome', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, [A, B]);
  s.replies({ bias: { [A]: drafted(A), [B]: drafted(B) }, grade: factors(A) });
  const ab = ok(await s.bias('rob2', '--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(ab.sheet, { '*': 'accept' })));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept' })));
  assert.deepEqual(s.open(), []);
  const cd = ok(await s.bias('rob2', '--reviewer', 'cd'));
  const some = Object.fromEntries(['design', 'D1', 'D2', 'D3', 'D4', 'D5', 'overall'].map((i) => [`${A}|${i}`, 'accept']));
  ok(await s.confirm('cd', s.filled(cd.sheet, some)));
  assert.match(s.open()[0], /MED-102: only AB has/);
  assert.match((await s.grade()).err, /only AB has/);
  ok(await s.confirm('cd', s.filled(cd.sheet, { '*': 'accept' })));
  assert.deepEqual(s.open(), []);
  // The same for GRADE.
  const second = ok(await s.grade('--reviewer', 'cd'));
  ok(await s.confirm('cd', s.filled(second.sheet, { 'randomised|risk_of_bias': 'accept' })));
  assert.match(s.open()[0], /GRADE.*CD has not judged every row/);
});

test('I2 and M1: every quote given is checked, and a failed one leaves its domain open', async (t) => {
  const s = sandbox(t);
  await s.start();
  s.replies({ bias: { [A]: drafted(A, { answers: { ...LOW, 1.2: 'no', 5.1: 'no information' }, change: {
    1.1: { quote: 'these words are nowhere at all' }, 5.1: { paper: 'NOPE-9', quote: 'the invented words are nowhere here' },
  } }) } });
  ok(await s.bias('rob2'));
  const entry = s.review().judgements.bias['overallsurvival|med101'];
  assert.match(entry.answers['5.1'].fault, /quote not found/);
  assert.equal(entry.computed.D5, '');
  assert.equal(entry.computed.D1, ''); // "no" to 1.2 alone would give high
});

const NOT_RANDOM = Object.fromEntries(Object.keys(TOOLS['robins-i'].questions).map((q) => [q, 'no']));

test('I3: a study at critical risk of bias is left out of GRADE and named; alone it gives no level', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q', confounders: ['age'] }, [A, B]);
  const study = (id) => drafted(id, { kind: 'not randomised', tool: 'robins-i', answers: NOT_RANDOM });
  s.replies({ bias: { [A]: study(A), [B]: study(B) }, grade: factors(A) });
  const made = ok(await s.bias('robins-i', '--reviewer', 'ab'));
  const critical = { '*': 'low', [`${A}|D1`]: ['critical', 'no control at all'], [`${A}|overall`]: 'accept', [`${B}|overall`]: 'accept' };
  ok(await s.confirm('ab', s.filled(made.sheet, critical)));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  assert.deepEqual([graded.bodies[0].trials, graded.bodies[0].leftOut], [[B], [A]]);
  assert.deepEqual(JSON.parse(s.calls().at(-1).trials).map((x) => x.trial), [B]);
  const rows = s.cells(graded.sheet);
  assert.match(rows['non-randomised|risk_of_bias']['draft answers'], /MED-102 low[\s\S]*critical[\s\S]*MED-101/);
  assert.match(rows['non-randomised|overall']['draft answers'], /trials: MED-102; left out[^;]*MED-101/);
  // Only critical ones left: no level, and nothing to confirm.
  ok(await s.confirm('ab', s.filled(made.sheet, { ...critical, [`${B}|D1`]: ['critical', 'none either'] })));
  const none = ok(await s.grade('--reviewer', 'ab'));
  assert.match(none.bodies[0].certainty, /^none/);
  assert.equal(none.sheet, undefined);
  assert.deepEqual(s.open(), []);
});

test('I4: the design is confirmed or corrected by a person, and only that decides the tool and the start level', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q', outcomes: ['Overall survival'], confounders: ['age'] });
  s.replies({ bias: { [A]: drafted(A) }, grade: factors(A) }); // the worker calls it randomised
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  const row = s.cells(made.sheet)[`${A}|design`];
  assert.deepEqual([row.computed, row.judgement], ['randomised', '']);
  assert.match(row['draft answers'], /allocated by a central computer/);
  // Judged domain by domain but without the design: still open.
  ok(await s.confirm('ab', s.filled(made.sheet, Object.fromEntries(['D1', 'D2', 'D3', 'D4', 'D5', 'overall'].map((i) => [`${A}|${i}`, 'accept'])))));
  assert.match(s.open()[0], /design is not confirmed/);
  assert.match((await s.confirm('ab', s.filled(made.sheet, { [`${A}|design`]: 'not randomised' }))).err, /reason is required/);
  assert.match((await s.confirm('ab', s.filled(made.sheet, { [`${A}|design`]: 'observational' }))).err, /is not accept, randomised, not randomised, cluster, crossover, other/);
  const fixed = ok(await s.confirm('ab', s.filled(made.sheet, { [`${A}|design`]: ['not randomised', 'a cohort: patients chose'] })));
  assert.match(fixed.trials[0].state, /confirmed design is "not randomised".*systematic bias a --tool robins-i/);
  // The rob2 draft holds AB's answers, so it is not replaced (I5); after withdrawing them it is.
  const refused = ok(await s.bias('robins-i'));
  assert.match(refused.skipped[0], /systematic withdraw a --tool rob2/);
  assert.equal(s.calls().length, 1);
  ok(await s.systematic('withdraw', 'a', '--tool', 'rob2', '--outcome', 'Overall survival', '--reviewer', 'ab', '--yes'));
  assert.match(ok(await s.bias('rob2')).skipped[0], /--tool robins-i/);
  assert.equal(s.calls().length, 1);
  s.replies({ bias: { [A]: drafted(A, { tool: 'robins-i', answers: NOT_RANDOM }) }, grade: factors(A) }); // still calls it randomised
  const robins = ok(await s.bias('robins-i', '--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(robins.sheet, { '*': 'low', [`${A}|overall`]: 'accept', [`${A}|design`]: ['not randomised', 'a cohort: patients chose'] })));
  assert.equal(ok(await s.grade()).bodies[0].design, 'non-randomised');
});

test('I4: a design that needs no tool, and two reviewers who differ on it', async (t) => {
  const s = sandbox(t);
  await s.start();
  s.replies({ bias: { [A]: drafted(A, { kind: 'not randomised' }) } });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  assert.match(made.skipped[0], /confirm or correct.*--tool robins-i/);
  assert.deepEqual(Object.keys(s.cells(made.sheet)), [`${A}|design`]);
  ok(await s.confirm('ab', s.filled(made.sheet, { [`${A}|design`]: ['other', 'a review'] })));
  assert.match(s.open()[0], /neither tool/);
  ok(await s.confirm('ab', s.filled(made.sheet, { [`${A}|design`]: ['randomised', 'allocation by computer'] })));
  const drafted_ = ok(await s.bias('rob2', '--reviewer', 'cd'));
  assert.equal(s.calls().length, 2);
  ok(await s.confirm('cd', s.filled(drafted_.sheet, { '*': 'accept', [`${A}|design`]: 'accept' })));
  assert.match(s.open()[0], /differ on design|confirmed design/);
  // Neither is told to withdraw: they settle the design.
  for (const tool of ['robins-i', 'rob2']) {
    const skipped = ok(await s.bias(tool, '--confounders', 'age')).skipped?.join() ?? '';
    assert.match(skipped, /AB and CD differ on design.*confirm the same design/, tool);
    assert.doesNotMatch(skipped, /withdraw a/);
  }
});

test('I5: a draft with anyone\'s answers is never replaced by the other tool', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q', confounders: ['age'] });
  s.replies({ bias: { [A]: drafted(A) } });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(made.sheet, { [`${A}|D1`]: 'accept' })));
  s.replies({ bias: { [A]: drafted(A, { kind: 'not randomised', tool: 'robins-i', answers: NOT_RANDOM }) } });
  writeFileSync(join(s.root, 'research', 'a', 'papers', `${A}.txt`), `${textOfPaper(A)}New.\n`); // even when the draft is out of date
  assert.match(ok(await s.bias('robins-i')).skipped[0], /rob2 draft with judgements of AB: systematic withdraw a --tool rob2/);
  assert.equal(s.review().judgements.bias['overallsurvival|med101'].tool, 'rob2');
});

test('one reviewer\'s design correction does not draft over another\'s judgements, and can be withdrawn', async (t) => {
  const s = sandbox(t);
  await s.start();
  s.replies({ bias: { [A]: drafted(A) } });
  ok(await s.confirm('cd', s.filled(ok(await s.bias('rob2', '--reviewer', 'cd')).sheet, { [`${A}|D1`]: 'accept' })));
  const sheet = ok(await s.bias('rob2', '--reviewer', 'ab')).sheet;
  const design = async (kind) => ok(await s.confirm('ab', s.filled(sheet, { [`${A}|design`]: [kind, `the methods say ${kind}`] })));
  const before = s.review().judgements.bias['overallsurvival|med101'];
  await design('cluster');
  const calls = s.calls().length;
  assert.match(ok(await s.bias('rob2')).skipped[0], /judgements of CD.*withdraw a --tool rob2 .*--reviewer CD/);
  assert.equal(s.calls().length, calls);
  assert.deepEqual(s.review().judgements.bias['overallsurvival|med101'].confirmed.CD, before.confirmed.CD);
  await design('other');
  ok(await s.systematic('withdraw', 'a', '--tool', 'rob2', '--outcome', 'overall survival', '--reviewer', 'ab', '--yes'));
  assert.equal(s.review().judgements.design.med101.confirmed?.AB, undefined);
});

test('I6: one outcome however it is typed, with one spelling on the sheet', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q' });
  s.replies({ bias: { [A]: drafted(A), [B]: drafted(B) } });
  ok(await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Overall survival'));
  s.include(B);
  const made = ok(await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', ' overall   SURVIVAL', '--reviewer', 'ab'));
  assert.equal(made.outcome, 'Overall survival');
  assert.deepEqual([...new Set(Object.values(s.cells(made.sheet)).map((r) => r.sheet))], ['a rob2 AB outcome Overall survival']);
  assert.equal(ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept' }))).trials.filter((x) => x.overall === 'low').length, 2);
  s.change((r) => { r.question.outcomes = ['Overall Survival']; });
  assert.equal(ok(await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'overallsurvival')).outcome, 'Overall Survival');
});

test('I8: a number in a GRADE reason must be in the results or quotes it refers to', async (t) => {
  const s = sandbox(t);
  await s.start();
  s.replies({ bias: { [A]: drafted(A) }, grade: factors(A, {
    inconsistency: { reason: 'I2 was 0% and the pooled HR 0.41 across 9 trials' },
    imprecision: { reason: `In ${A} survival was 24 months` },
    indirectness: { reason: 'only 77 patients', refs: [{ paper: A, quote: quote(A) }] },
  }) });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept' })));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  const rows = s.cells(graded.sheet);
  assert.equal(rows['randomised|inconsistency'].computed, '0: number not found');
  assert.equal(rows['randomised|indirectness'].computed, '0: number not found');
  assert.equal(rows['randomised|imprecision'].computed, '1');
  const bad = await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept' }));
  assert.match(bad.err, /inconsistency: there is nothing to accept/);
  assert.match((await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'randomised|inconsistency': '0', 'randomised|indirectness': ['0', 'same patients'] }))).err, /inconsistency: a reason is required/);
  ok(await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'randomised|inconsistency': ['0', 'one trial only'], 'randomised|indirectness': ['0', 'same patients'] })));
});

test('M2, M4, M5: "not reported" after a failed result, a swapped item, and who the GRADE sheet names', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, [A, B]);
  s.replies({ bias: { [A]: drafted(A), [B]: drafted(B, { results: [{ paper: B, value: '9 months', quote: 'nowhere in this paper at all' }] }) }, grade: factors(A) });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  const rows = s.rowsOf(made.sheet);
  const item = rows[0].indexOf('item');
  const [one, five] = [rows.find((r) => r[0] === `${A}|D1`), rows.find((r) => r[0] === `${A}|D5`)];
  [one[0], five[0]] = [five[0], one[0]];
  rows[rows.indexOf(one)][item] = one[item];
  one[rows[0].indexOf('judgement')] = 'low';
  assert.match((await s.confirm('ab', s.file('swapped.csv', toCsv(rows)))).err, /item/);
  assert.match((await s.confirm('ab', s.filled(made.sheet, { '*': 'accept', [`${B}|overall`]: 'not reported' }))).err, /a reason is required/);
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept', [`${B}|overall`]: ['not reported', 'no such figure'] })));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  assert.doesNotMatch(s.cells(graded.sheet)['randomised|overall']['draft answers'], /MED-102/);
});

test('M3 and M6: signs tell outcomes apart, a doubled name is refused, and no empty confounders', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q', outcomes: ['Pain score < 3', 'Pain score > 3'], confounders: ['age'] });
  assert.equal(s.open().filter((l) => l.startsWith('risk of bias')).length, 2);
  assert.equal(s.open().filter((l) => l.startsWith('GRADE')).length, 2);
  s.change((r) => { r.question.outcomes = ['Pain', 'pain ']; });
  assert.match((await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Pain')).err, /twice/);
  s.change((r) => { r.question.outcomes = []; });
  assert.match((await s.systematic('bias', 'a', '--tool', 'robins-i', '--outcome', 'Pain', '--confounders', ' ; ')).err, /--confounders names none/);
  assert.equal(s.review().judgements?.confounders, undefined);
});

test('a draft or a mistyped outcome is removed on request, and one trial redrafted', async (t) => {
  const s = sandbox(t);
  await s.start({ question: 'q' }, [A, B]);
  s.replies({ bias: { [A]: drafted(A, { change: { 1.1: { quote: 'these words are nowhere at all' } } }), [B]: drafted(B) } });
  const made = ok(await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Overal survival', '--reviewer', 'ab'));
  s.replies({ bias: { [A]: drafted(A), [B]: drafted(B) } });
  const again = ok(await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Overal survival', '--redo', A));
  assert.equal(s.calls().length, 3);
  assert.equal(s.review().judgements.bias['overalsurvival|med101'].computed.D1, 'low');
  assert.equal(again.trials.length, 2);
  const drop = (...more) => s.systematic('drop', 'a', '--outcome', 'Overal survival', ...more);
  assert.deepEqual(ok(await drop('--trial', A)).wouldRemove, [`rob2 ${A}`]);
  const fresh = ok(await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Overal survival', '--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(fresh.sheet, { '*': 'accept' })));
  assert.match((await drop('--yes')).err, /AB.*systematic withdraw a --tool rob2 --outcome "Overal survival" --reviewer AB/);
  assert.match((await s.systematic('bias', 'a', '--tool', 'rob2', '--outcome', 'Overal survival', '--redo', A)).err, /withdraw/);
  ok(await s.systematic('withdraw', 'a', '--tool', 'rob2', '--outcome', 'Overal survival', '--reviewer', 'ab', '--yes'));
  assert.deepEqual(ok(await drop()).wouldRemove, [`rob2 ${A}`, `rob2 ${B}`]);
  assert.equal(Object.keys(s.review().judgements.bias).length, 2);
  assert.deepEqual(ok(await drop('--yes')).removed, [`rob2 ${A}`, `rob2 ${B}`]);
  assert.deepEqual(s.open(), ['risk of bias: not assessed for any outcome (systematic bias)']);
  assert.ok(made.sheet);
});

test('one assessor: status waits for a second, and the report says how much rests on one person', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, []);
  const two = { AB: { verdict: 'include', reason: '' }, CD: { verdict: 'include', reason: '' } };
  const agreed = { verdict: 'include', reason: '', by: 'AB + CD' };
  s.include(A, { sources: [{ name: 'PubMed', id: '1' }], human: { 1: two, 2: two }, agreed: { 1: agreed, 2: agreed } });
  s.replies({ bias: { [A]: drafted(A) }, grade: { factors: ['risk_of_bias', 'inconsistency', 'indirectness', 'imprecision', 'publication_bias'].map((factor) => ({ factor, levels: 0, reason: 'none seen', refs: [] })) } });
  const status = async () => ok(await s.systematic('status', 'a'));
  const waits = (now, name) => now.steps.find((x) => x.step === name).waiting;
  const second = (now, name) => {
    assert.ok(waits(now, name).some((w) => !w.optional && w.who === 'a second assessor'), JSON.stringify(waits(now, name)));
    assert.ok(waits(now, name).some((w) => w.optional && w.who === 'the user' && /only if one assessor is all there will be/.test(w.what) && /systematic one-reviewer a/.test(w.run)));
  };
  assert.match(waits(await status(), 'risk of bias')[0].run, /--tool rob2\|robins-i/);
  ok(await s.confirm('AB', s.filled(ok(await s.bias('rob2', '--reviewer', 'AB')).sheet, { '*': 'accept' })));
  second(await status(), 'risk of bias');
  ok(await s.confirm('AB', s.filled(ok(await s.grade('--reviewer', 'AB')).sheet, { '*': 'accept' })));
  let now = await status();
  second(now, 'certainty');
  ok(await s.systematic('report', 'a'));
  const read = (name) => readFileSync(join(s.root, 'research', 'a', name), 'utf8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const name of ['prisma.svg', 'checklist.md', 'ai-use.md']) {
    assert.match(read(name), /Risk of bias: 1 of 1 judgement rests on one person only \(AB\)/, name);
    assert.match(read(name), /Certainty: 1 of 1 judgement rests on one person only \(AB\)/, name);
  }
  // Neither the certainty draft nor the report files are the user's choice.
  now = await status();
  second(now, 'risk of bias');
  second(now, 'certainty');
  ok(await s.systematic('one-reviewer', 'a'));
  now = await status();
  assert.deepEqual([...waits(now, 'risk of bias'), ...waits(now, 'certainty')], []);
  ok(await s.systematic('report', 'a'));
  assert.match(read('ai-use.md'), /recorded on \d{4}-\d\d-\d\d that one person is all there will be/);
});

test('status: a ROBINS-I command names the confounders it needs', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, []);
  s.include(A);
  s.change((r) => { r.judgements = { design: { 'med101': { kind: 'not randomised', paper: A, quote: 'x', basis: {} } } }; });
  const run = async () => ok(await s.systematic('status', 'a')).steps.find((x) => x.step === 'risk of bias').waiting[0].run;
  assert.match(await run(), /--tool robins-i --outcome "Overall survival" --confounders "<a>; <b>"/);
  s.change((r) => { r.question.confounders = ['age']; });
  assert.doesNotMatch(await run(), /--confounders/);
});

test('called: "systematic" needs a confirmed risk of bias for every study on one outcome, and status says the same', async (t) => {
  const s = sandbox(t);
  await s.start(undefined, [A, B]);
  s.change((r) => {
    r.searches = ['PubMed', 'Embase'].map((source) => ({ source, query: 'q', date: '2026-12-01', hits: 2, taken: 2, cut: false }));
    for (const x of Object.values(r.records)) Object.assign(x, { sources: [{ name: 'PubMed', id: x.id }], human: Object.fromEntries([1, 2].map((p) => [p, { AB: { verdict: 'include', reason: '' }, CD: { verdict: 'include', reason: '' } }])), agreed: Object.fromEntries([1, 2].map((p) => [p, { verdict: 'include', reason: '', by: 'AB + CD' }])) });
  });
  const bare = ok(await s.systematic('report', 'a'));
  assert.equal(bare.called, 'Evidence review');
  assert.match(bare.notSystematicBecause.join(), /risk of bias is not confirmed for every included study/);
  assert.match(readFileSync(join(s.root, 'research', 'a', 'checklist.md'), 'utf8'), /\| 1 \| Title \|.*not met: risk of bias is not confirmed/);
  assert.deepEqual(ok(await s.systematic('status', 'a')).report.notSystematicBecause, bare.notSystematicBecause);

  // Refused while anything drafted is open: one line a command, the trials listed.
  s.replies({ bias: { [A]: drafted(A), [B]: drafted(B) }, grade: factors(A) });
  const made = ok(await s.bias('rob2', '--reviewer', 'ab'));
  const refused = (await s.systematic('report', 'a')).err.trim().split('\n');
  assert.equal(refused.length, 3, refused.join('\n'));
  assert.match(refused[1], /risk of bias, "Overall survival": .*MED-101, MED-102; run systematic bias a --tool rob2 --outcome "Overall survival" --reviewer <initials>/);
  assert.equal(refused[1].match(/systematic bias/g).length, 1);
  assert.doesNotMatch(refused.join(), /robins/);
  // "Not reported" for every study is no appraisal.
  const none = ['not reported', 'no such figure'];
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept', [`${A}|overall`]: none, [`${B}|overall`]: none })));
  assert.equal(ok(await s.systematic('report', 'a')).called, 'Evidence review');
  ok(await s.confirm('ab', s.filled(made.sheet, { '*': 'accept' })));
  const graded = ok(await s.grade('--reviewer', 'ab'));
  ok(await s.confirm('ab', s.filled(graded.sheet, { '*': 'accept', 'randomised|indirectness': '0' })));
  assert.equal(ok(await s.systematic('report', 'a')).called, 'Systematic review');
});
