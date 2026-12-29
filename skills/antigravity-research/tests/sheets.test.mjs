import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dedupe, textVersion } from '../scripts/duplicates.mjs';
import { agree, collect, decoded, parseCsv, settleRows } from '../scripts/sheets.mjs';
import { toCsv } from '../scripts/tables.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const paper = (n, title = `Trial number ${n} of the drug`, ...more) => [`TI  - ${title}`, 'AU  - Smith, J.', 'PY  - 2022', `PM  - ${n}`, `AB  - Abstract ${n}, randomised.`, ...more];
const [A, B, C, D] = ['MED-101', 'MED-102', 'MED-103', 'MED-104'];
const FOUR = [101, 102, 103, 104].map((n) => paper(n));

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'sheets-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const log = join(root, 'agy.log');
  const env = {
    ...process.env, AGY_CMD: JSON.stringify([process.execPath, here('fake-agy.mjs')]), AGY_DELEGATE_HOME: join(root, 'home'),
    AGY_MODELS_SOURCE: here('../../antigravity-delegate/tests/catalog.json'), FAKE_LOG: log, FAKE_REPLIES: join(root, 'replies.json'),
    // fetch asks which imported records are open: every one of these is unknown to "Europe PMC".
    EPMC_BASE: 'data:application/json,{"hitCount":0}#', PUBMED_BASE: 'http://127.0.0.1:9', CTGOV_BASE: 'http://127.0.0.1:9',
  };
  const script = (name) => (...args) => new Promise((done) => execFile(process.execPath, [here(`../scripts/${name}.mjs`), ...args], { cwd: root, encoding: 'utf8', env, maxBuffer: 1e8 }, (error, out, err) => {
    let json; try { json = JSON.parse(out); } catch { /* text or an error */ }
    done({ code: error?.code ?? 0, out, err, json });
  }));
  const research = script('research'); const systematic = script('systematic');
  const file = (name, content) => { writeFileSync(join(root, name), content); return name; };
  const path = join(root, 'research', 'a', 'review.json');
  const state = () => JSON.parse(readFileSync(path, 'utf8'));
  const raw = () => readFileSync(path, 'utf8');
  const records = () => state().records;
  file('replies.json', '{}');
  const start = async (papers = FOUR) => {
    await research('start', 'a', '--anywhere', '--systematic', '--question', file('q.json', '{}'));
    await systematic('protocol', 'a', '--file', file('p.md', 'the protocol'));
    if (papers.length) await imported('PubMed', papers);
  };
  let exports = 0;
  async function imported(database, papers) {
    const ris = papers.map((l) => ['TY  - JOUR', ...l, 'ER  - ', ''].join('\n')).join('');
    const r = await systematic('import', 'a', '--file', file(`e${++exports}.ris`, ris), '--database', database, '--query', 'q', '--date', '2026-12-20');
    assert.equal(r.code, 0, r.err);
  }
  const sheet = (pass, who, ...more) => systematic('sheet', 'a', '--pass', String(pass), '--reviewer', who, ...more);
  const rowsOf = (name) => parseCsv(readFileSync(join(root, name)));
  // What a person does in Excel: types into the named columns of the written sheet, then saves.
  const filled = (name, answers, save = toCsv) => {
    const rows = rowsOf(name);
    const at = (column) => rows[0].indexOf(column);
    for (const row of rows.slice(1)) {
      const answer = answers[row[at('id')]];
      if (!answer) continue;
      const cells = Array.isArray(answer) ? { decision: answer[0], reason: answer[1] ?? '' } : typeof answer === 'string' ? { decision: answer } : answer;
      for (const [column, value] of Object.entries(cells)) row[at(column)] = value;
    }
    return file(`filled-${++exports}.csv`, save(rows));
  };
  const collect = (pass, who, csv) => systematic('collect', 'a', '--pass', String(pass), '--reviewer', who, '--file', csv);
  // Sheet, fill, collect.
  const judge = async (pass, who, answers) => {
    const made = await sheet(pass, who);
    assert.equal(made.code, 0, made.err);
    const r = await collect(pass, who, filled(made.json.sheet, answers));
    assert.equal(r.code, 0, r.err);
    return r.json;
  };
  const agree = async (pass, csv) => {
    const r = await systematic('agree', 'a', '--pass', String(pass), ...(csv ? ['--file', csv] : []));
    assert.equal(r.code, 0, r.err);
    return r.json;
  };
  return { root, research, systematic, file, state, raw, records, start, imported, sheet, rowsOf, filled, collect, judge, agree };
}
const csv = (rows, sep = ',') => rows.map((r) => r.map((c) => `"${c.replaceAll('"', '""')}"`).join(sep)).join('\r\n') + '\r\n';

test('sheet: the columns, AI only on request, nobody else\'s answers, people only', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'cd', { [A]: ['exclude', 'secret reason of CD'] });
  const made = await s.sheet(1, 'ab');
  assert.equal(made.code, 0, made.err);
  assert.equal(made.json.records, 4);
  const rows = s.rowsOf(made.json.sheet);
  assert.deepEqual(rows[0], ['id', 'title', 'year', 'abstract', 'link', 'decision', 'reason', 'sheet']);
  assert.deepEqual(rows[1], [A, 'Trial number 101 of the drug', '2022', 'Abstract 101, randomised.', 'https://europepmc.org/article/MED/101', '', '', 'a pass 1 AB']);
  const text = readFileSync(join(s.root, made.json.sheet), 'utf8');
  assert.ok(text.startsWith('\uFEFF') && !text.includes('secret'));
  assert.match(made.json.sheet, /research.a.screening-pass1-AB\.csv$/);
  for (const who of ['claude', 'Gemini', 'AI', 'agy', 'A B', '../x', '']) assert.equal((await s.sheet(1, who)).code, 1, who);
  const refused = await s.research('screen', 'a', '--decisions', s.file('d.json', `[{"id":"${A}","include":true}]`));
  assert.match(refused.err, /only people decide.*systematic sheet.*collect.*agree.*suggest.*--by claude/);
  await s.research('start', 'q', '--anywhere', '--question', 'q.json');
  assert.match((await s.systematic('sheet', 'q', '--pass', '1', '--reviewer', 'ab')).err, /--systematic/);
  assert.match((await s.research('suggest', 'q', '--pass', '2')).err, /systematic review only/);
});

test('sheet: a filled one is never written over', async (t) => {
  const s = sandbox(t);
  await s.start();
  const first = (await s.sheet(1, 'ab')).json.sheet;
  assert.equal((await s.sheet(1, 'ab')).json.sheet, first); // nothing changed: the same file
  const mine = `${readFileSync(join(s.root, first), 'utf8')}typed by a person`;
  writeFileSync(join(s.root, first), mine);
  const second = (await s.sheet(1, 'ab')).json.sheet;
  assert.match(second, /AB-2\.csv$/);
  assert.equal(readFileSync(join(s.root, first), 'utf8'), mine);
});

test('collect: what Excel makes of a sheet reads like the original', async (t) => {
  const s = sandbox(t);
  await s.start();
  const made = (await s.sheet(1, 'ab')).json.sheet;
  const answers = { [A]: 'Include', [B]: ['EXCLUDE', 'café; "quoted",\nsecond line'], [C]: 'maybe' };
  const original = readFileSync(join(s.root, 'research', 'a', 'review.json'));
  const saves = {
    comma: (rows) => toCsv(rows),
    semicolon: (rows) => csv(rows, ';'),
    'sep line': (rows) => `sep=;\r\n${csv(rows, ';')}`,
    tab: (rows) => Buffer.from(`\uFEFF${csv(rows, '\t')}`, 'utf16le'),
    'windows-1252': (rows) => Buffer.from(csv(rows, ';'), 'latin1'),
    // Columns moved and added, headers in another case, rows sorted and one deleted, blank rows at the end.
    rearranged: ([head, ...rows]) => csv([[...head].reverse().map((h) => h.toUpperCase()).concat('notes'),
      ...rows.filter((r) => r[0] !== D).reverse().map((r) => [...r].reverse().concat('my note')), ['', '', '', '', '', '', '', ''], ['', '', '', '', '', '', '', '']]),
    'old Mac line ends': (rows) => csv(rows).replaceAll('\r\n', '\r'),
  };
  for (const [name, save] of Object.entries(saves)) {
    writeFileSync(join(s.root, 'research', 'a', 'review.json'), original);
    const r = await s.collect(1, 'AB', s.filled(made, answers, save));
    assert.equal(r.code, 0, `${name}: ${r.err}`);
    assert.deepEqual([r.json.added, r.json.changed], [3, 0], name);
    const records = s.records();
    assert.deepEqual([A, B, C, D].map((id) => records[id].human?.[1].AB.verdict), ['include', 'exclude', 'maybe', undefined], name);
    assert.equal(records[B].human[1].AB.reason.replaceAll('\r', '\n'), 'café; "quoted",\nsecond line', name);
    assert.deepEqual(Object.values(records).map((x) => [x.status, x.agreed]), Array(4).fill(['candidate', undefined]), name);
  }
});

test('collect: any problem saves nothing and names the row', async (t) => {
  const s = sandbox(t);
  await s.start();
  const made = (await s.sheet(1, 'ab')).json.sheet;
  const before = s.raw();
  const bad = async (content, why) => {
    const r = await s.collect(1, 'ab', s.file('bad.csv', content));
    assert.equal(r.code, 1, r.out);
    assert.match(r.err, why);
    assert.equal(s.raw(), before);
  };
  const head = 'id,decision,reason,sheet\n';
  const AB = 'a pass 1 AB';
  await bad(`${head}${A},include,,${AB}\n12/05/2025,include,,${AB}\n`, /nothing saved.*row 3: unknown id "12\/05\/2025"/);
  await bad(`${head}${A},include,,${AB}\n101,,,${AB}\n`, /row 3: unknown id "101"/);
  await bad(`${head}${A},include,,${AB}\n${A},include,,${AB}\n`, /row 3: MED-101 is in row 2 too/);
  await bad(`${head}${A},include,,${AB}\n${B},yes,,${AB}\n`, /row 3: MED-102: "yes" is not include, exclude or maybe/);
  await bad(`${head},include,,${AB}\n`, /row 2: unknown id ""/);
  await bad('id,decision,sheet\nMED-101,include,a pass 1 AB\n', /no column "reason"/);
  await bad('id,decision,reason,sheet,Decision\n', /more than one column "decision"/);
  await bad(`${head}${A},include,"not closed\n${B},include,,\n`, /row 2: a quotation mark is not closed/);
  await bad(`${head}${A},include,two,${AB}, cells\n`, /row 2: more cells than the header/);
  await bad('id;decision;reason;by\nMED-101;include;;AB\n', /sheet of disagreements/);
  await bad(Buffer.from(`${head}${A},include,,${AB}\n`, 'utf16le'), /no column "id"/); // UTF-16 without its mark
  assert.equal((await s.collect(1, 'claude', made)).code, 1);
  assert.match((await s.collect(2, 'ab', s.filled(made, { [A]: { decision: 'include', sheet: 'a pass 2 AB' } }))).err, /not agreed as include or maybe at pass 1/);
  assert.equal(s.raw(), before);
});

test('formula characters are escaped on the way out and come back as they were', async (t) => {
  const s = sandbox(t);
  const titles = ['=HYPERLINK("x") in a title', '\'=quoted formula', '\'Real-world\' data', '@at the start', '+5 points', '-5', '-dose of drug'];
  await s.start(titles.map((title, i) => paper(i + 1, title)));
  const made = (await s.sheet(1, 'ab')).json.sheet;
  const cells = [...readFileSync(join(s.root, made), 'utf8').matchAll(/"MED-\d+","((?:[^"]|"")*)"/g)].map((m) => m[1].replaceAll('""', '"'));
  assert.deepEqual(cells, ['\'=HYPERLINK("x") in a title', '\'\'=quoted formula', '\'Real-world\' data', '\'@at the start', '\'+5 points', '-5', '\'-dose of drug']);
  assert.deepEqual(s.rowsOf(made).slice(1).map((r) => r[1].replace(/^'(?='*[=+@-])/, '')), titles);
  const reasons = ['=1+1', 'plain', '\'as said\'', '- not randomised', '-5', '@x', ''];
  const answers = Object.fromEntries(reasons.map((reason, i) => [`MED-${i + 1}`, ['exclude', reason]]));
  // A new cell is typed as it is; the ones the script wrote carry the apostrophes it added, and Excel keeps them.
  const escaped = s.filled(made, answers, toCsv);
  assert.equal((await s.collect(1, 'ab', escaped)).code, 0);
  const given = () => Object.values(s.records()).map((r) => r.human[1].AB.reason);
  assert.deepEqual(given(), reasons);
  // The next sheet carries them out and back unchanged, one that starts with an apostrophe before a formula too.
  const stored = s.state();
  stored.records['MED-2'].human[1].AB.reason = reasons[1] = '\'=1';
  writeFileSync(join(s.root, 'research', 'a', 'review.json'), JSON.stringify(stored));
  const again = (await s.sheet(1, 'ab')).json.sheet;
  const r = await s.collect(1, 'ab', again);
  assert.deepEqual([r.json.unchanged, r.json.changed, r.json.added], [7, 0, 0], r.err);
  assert.deepEqual(given(), reasons);
});

test('agree: equal answers settle, kappa, the others go to a sheet people decide', async (t) => {
  const s = sandbox(t);
  await s.start([101, 102, 103, 104, 105].map((n) => paper(n)));
  const E = 'MED-105';
  assert.match((await s.systematic('agree', 'a', '--pass', '1')).err, /nobody has judged/);
  await s.judge(1, 'ab', { [A]: 'include', [B]: ['exclude', 'no surgery'], [C]: 'include', [D]: ['exclude', 'animals'], [E]: 'include' });
  await s.judge(1, 'cd', { [A]: 'maybe', [B]: 'exclude', [C]: ['exclude', '=single arm'], [D]: ['include', 'looks fine'] });
  const r = await s.agree(1);
  assert.deepEqual(r.reviewers, { AB: 5, CD: 4 });
  assert.deepEqual([r.agreed, r.disagreements.ids, r.judgedByFewer.ids], [{ include: 0, maybe: 1, exclude: 1 }, [C, D], [E]]);
  // Both judged 4: goes on/goes on, out/out, on/out, out/on. po = .5, pe = .5.
  assert.deepEqual([r.kappa.bothJudged, r.kappa.rawAgreement, r.kappa.value], [4, 0.5, 0]);
  assert.match(r.kappa.on, /goes on .* against excluded/);
  let records = s.records();
  assert.deepEqual(records[A].agreed[1], { verdict: 'maybe', reason: '', by: 'AB + CD' });
  assert.deepEqual([records[B].status, records[B].reason, records[B].decidedBy], ['excluded', 'no surgery', 'AB + CD']);
  assert.deepEqual([C, D, E].map((id) => records[id].agreed), [undefined, undefined, undefined]);
  const rows = s.rowsOf(r.sheet);
  assert.deepEqual(rows[0], ['id', 'title', 'year', 'link', 'AB decision', 'AB reason', 'CD decision', 'CD reason', 'decision', 'reason', 'by', 'sheet']);
  assert.deepEqual(rows[1].slice(4), ['include', '', 'exclude', '\'=single arm', '', '', '', 'a pass 1 disagreements']);
  const before = s.raw();
  const refuse = async (answers, why) => {
    const bad = await s.systematic('agree', 'a', '--pass', '1', '--file', s.filled(r.sheet, answers));
    assert.equal(bad.code, 1, bad.out);
    assert.match(bad.err, why);
    assert.equal(s.raw(), before);
  };
  await refuse({ [C]: { decision: 'include' } }, /row 2: MED-103: "by" must hold the initials/);
  await refuse({ [C]: { decision: 'include', by: 'Claude' } }, /"by" must hold/);
  await refuse({ [C]: { decision: 'perhaps', by: 'AB' } }, /not include, exclude or maybe/);
  const settled = await s.agree(1, s.filled(r.sheet, { [C]: { decision: 'exclude', reason: 'single arm', by: 'ab, cd' } }));
  assert.deepEqual([settled.settledFromFile, settled.disagreements.ids], [1, [D]]);
  records = s.records();
  assert.deepEqual([records[C].status, records[C].agreed[1].by, records[C].agreed[1].reason], ['excluded', 'AB + CD', 'single arm']);
  // Collecting the same answers again changes nothing; the settlement stands.
  const same = await s.judge(1, 'ab', {});
  assert.deepEqual([same.unchanged, same.changed, same.reopened], [5, 0, []]);
  assert.equal(s.records()[C].status, 'excluded');
  // An emptied cell keeps the earlier answer, and says so.
  const emptied = await s.judge(1, 'ab', { [A]: { decision: '', reason: '' } });
  assert.deepEqual([emptied.keptFromBefore, s.records()[A].human[1].AB.verdict], [[A], 'include']);
  // A changed answer reopens what was agreed.
  const changed = await s.judge(1, 'cd', { [A]: 'exclude', [C]: 'include' });
  assert.deepEqual([changed.changed, changed.reopened], [2, [A, C]]);
  records = s.records();
  assert.deepEqual([A, C].map((id) => [records[id].status, records[id].agreed?.[1]]), [['candidate', undefined], ['candidate', undefined]]);
  const after = await s.agree(1);
  assert.deepEqual([after.disagreements.ids, after.agreed.include], [[A, D], 1]); // C: both now include
});

test('what one person settled alone opens when a second joins; what two agreed, or a third settled, does not', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include', [B]: 'include', [C]: ['exclude', 'no'] });
  const one = await s.agree(1);
  assert.match(one.oneReviewer, /only AB.*report must say so/);
  assert.deepEqual([one.agreed, one.judgedByFewer.ids, one.disagreements.count], [{ include: 2, maybe: 0, exclude: 1 }, [D], 0]);
  assert.match(one.kappa, /two reviewers, not 1/);
  const joined = await s.judge(1, 'cd', { [A]: 'include' });
  assert.deepEqual([joined.openedForSecondReviewer.count, joined.openedForSecondReviewer.ids], [2, [B, C]]);
  assert.deepEqual([B, C].map((id) => [s.records()[id].status, s.records()[id].agreed]), Array(2).fill(['candidate', undefined]));
  const two = await s.agree(1);
  assert.deepEqual([two.judgedByFewer.ids, s.records()[A].agreed[1].by], [[B, C, D], 'AB + CD']);
  assert.match(two.kappa.value, /not calculable/);
  // A third person: what two agreed stays, and so does what one of them settled from a disagreement.
  await s.judge(1, 'cd', { [B]: 'exclude' });
  const asked = await s.agree(1);
  await s.agree(1, s.filled(asked.sheet, { [B]: { decision: 'include', by: 'gh' } }));
  const third = await s.judge(1, 'ef', { [C]: 'exclude' });
  assert.equal(third.openedForSecondReviewer, undefined);
  const three = await s.agree(1);
  assert.match(three.kappa, /not 3/);
  assert.deepEqual([A, B].map((id) => s.records()[id].agreed?.[1].by), ['AB + CD', 'GH']);
  const against = await s.judge(1, 'ef', { [A]: 'exclude' });
  assert.deepEqual([against.reopened, s.records()[A].agreed], [[A], undefined]);
  // Withdrawn down to one reviewer: that one settles alone again, and it is said.
  await s.systematic('withdraw', 'a', '--pass', '1', '--reviewer', 'ef', '--yes');
  const left = await s.systematic('withdraw', 'a', '--pass', '1', '--reviewer', 'cd', '--yes');
  assert.match(left.json.oneReviewer, /only AB is left/, left.err);
  assert.equal((await s.agree(1)).agreed.include, 2);
  assert.equal(s.records()[C].agreed[1].by, 'AB');
});

test('pass 2: only what goes on, include or exclude, and the lists follow the agreed verdicts', async (t) => {
  const s = sandbox(t);
  await s.start();
  assert.match((await s.research('fetch', 'a')).err, /4 record\(s\) have no decision.*agree/);
  assert.match((await s.sheet(2, 'ab')).err, /no record is agreed/);
  await s.judge(1, 'ab', { [A]: 'include', [B]: 'maybe', [C]: 'include', [D]: ['exclude', 'animals'] });
  await s.agree(1);
  assert.match((await s.research('list', 'a')).out, /4 records: 3 candidate, 0 included, 1 excluded[^]*MED-101 \|.*to full text/);
  const fetched = await s.research('fetch', 'a');
  assert.equal(fetched.code, 0, fetched.err);
  assert.deepEqual(fetched.json.abstract.map((x) => x.id), [A, B, C]);
  assert.equal((await s.research('fetch', 'a', '--paper', D, '--file', s.file('p.txt', 'text'))).code, 1);
  const made = (await s.sheet(2, 'ab')).json.sheet;
  assert.deepEqual(s.rowsOf(made).slice(1).map((r) => [r[0], r[5]]), [[A, ''], [B, ''], [C, '']]);
  const before = s.raw();
  for (const [answer, why] of [['maybe', /not maybe/], [['exclude'], /needs a reason/]]) {
    assert.match((await s.collect(2, 'ab', s.filled(made, { [A]: answer }))).err, why);
  }
  assert.equal(s.raw(), before);
  await s.judge(2, 'ab', { [A]: 'include', [B]: ['exclude', 'wrong comparator'] });
  await s.agree(2);
  let records = s.records();
  assert.deepEqual([A, B, C, D].map((id) => records[id].status), ['included', 'excluded', 'candidate', 'excluded']);
  assert.equal(records[B].reason, 'wrong comparator');
  assert.equal((await s.research('tables', 'a')).code, 0);
  const dir = join(s.root, 'research', 'a');
  assert.match(readFileSync(join(dir, 'search-log.md'), 'utf8'), /Excluded: 2\n- Included: 1/);
  assert.match(readFileSync(join(dir, 'excluded.csv'), 'utf8'), /"wrong comparator","AB"/);
  // Pass 1 changed to exclude: the record is out of pass 2 whatever was agreed there; back again and it counts again.
  const out = await s.judge(1, 'ab', { [A]: ['exclude', 'on reflection'] });
  assert.deepEqual([out.reopened, s.records()[A].status], [[A], 'candidate']);
  await s.agree(1);
  assert.deepEqual([s.records()[A].status, s.records()[A].reason], ['excluded', 'on reflection']);
  await s.judge(1, 'ab', { [A]: 'include' });
  await s.agree(1);
  assert.equal(s.records()[A].status, 'included');
});

test('no AI command writes a human or agreed verdict, and neither AI sees the other first', async (t) => {
  const s = sandbox(t);
  await s.start();
  const untouched = (after) => {
    assert.ok(!/"(human|agreed|decidedBy)"/.test(s.raw()), after);
    assert.ok(Object.values(s.records()).every((r) => r.status === 'candidate'), after);
  };
  s.file('replies.json', JSON.stringify({ suggest: { [A]: { verdict: 'include', reason: 'GEMINI-REASON' } } }));
  const gemini = await s.research('suggest', 'a');
  assert.equal(gemini.code, 0, gemini.err);
  assert.ok(!/\d include|\d exclude/.test(gemini.out), gemini.out);
  untouched('research suggest');
  const hidden = async () => (await s.research('list', 'a')).out + (await s.research('list', 'a', '--paper', A)).out;
  assert.ok(!(await hidden()).includes('GEMINI-REASON'));
  const claude = (pass, list, by = 'claude') => s.systematic('suggest', 'a', '--pass', String(pass), '--by', by, '--decisions', s.file('c.json', JSON.stringify(list)));
  for (const bad of [[{ id: 'none', verdict: 'include', reason: 'r' }], [{ id: A, verdict: 'yes', reason: 'r' }], [{ id: A, verdict: 'include' }]]) assert.equal((await claude(1, bad)).code, 1);
  assert.equal((await claude(1, [], 'ab')).code, 1);
  const saved = await claude(1, [{ id: A, verdict: 'exclude', reason: 'CLAUDE-REASON', human: 'include' }]);
  assert.deepEqual(saved.json, { saved: 1, pass: 1, without: 3 }, saved.err);
  untouched('systematic suggest');
  assert.ok((await hidden()).includes('GEMINI-REASON'));
  assert.ok(!(await s.research('list', 'a', '--paper', B)).out.includes('single arm')); // Claude has none for B yet
  assert.ok(!readFileSync(join(s.root, 'agy.log'), 'utf8').includes('CLAUDE-REASON'));
  assert.match((await s.sheet(1, 'ab', '--with-ai')).err, /3 record\(s\) have no suggestion by Claude.*, 0 none by Gemini/);
  assert.equal((await claude(1, [B, C, D].map((id) => ({ id, verdict: 'include', reason: 'r' })))).code, 0);
  const made = (await s.sheet(1, 'ab', '--with-ai')).json.sheet;
  assert.deepEqual(s.rowsOf(made)[0].slice(7), ['claude', 'claude reason', 'gemini', 'gemini reason', 'sheet']);
  assert.deepEqual(s.rowsOf(made)[1].slice(5), ['', '', 'exclude', 'CLAUDE-REASON', 'include', 'GEMINI-REASON', 'a pass 1 AB']);
  const late = await claude(1, [{ id: A, verdict: 'include', reason: 'changed my mind' }]);
  assert.match(late.err, /nothing saved: MED-101: Claude's suggestion is saved and Gemini's exists/);
  // Collected as it is, the AI columns decide nothing.
  const r = await s.collect(1, 'ab', made);
  assert.deepEqual([r.json.added, r.json.empty], [0, 4], r.err);
  assert.equal((await s.systematic('agree', 'a', '--pass', '1')).code, 1);
  untouched('collect of an empty sheet with AI columns');
});

test('pass 2 suggestions read the full text, one paper a worker', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include', [B]: 'include', [C]: ['exclude', 'no'], [D]: ['exclude', 'no'] });
  await s.agree(1);
  await s.research('fetch', 'a');
  await s.research('fetch', 'a', '--paper', A, '--file', s.file('p.txt', 'Trial number 101 of the drug. FULL-TEXT-OF-101'));
  const before = s.state().records;
  const r = await s.research('suggest', 'a', '--pass', '2');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /no full text.*MED-102/);
  assert.match(r.out, /1 of 2 records have a suggestion/);
  const jobs = readFileSync(join(s.root, 'agy.log'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(jobs.length, 1);
  assert.match(jobs[0].paper, /FULL-TEXT-OF-101/);
  assert.match(jobs[0].prompt, /full text, paper\.txt/);
  const { [A]: after, ...others } = s.records();
  assert.equal(after.fullSuggestion.verdict, 'exclude');
  assert.deepEqual([after.human, after.agreed, after.status], [before[A].human, before[A].agreed, 'candidate']);
  assert.deepEqual(others, { [B]: before[B], [C]: before[C], [D]: before[D] });
  assert.ok(!(await s.research('list', 'a')).out.includes('full text out'));
  await s.systematic('suggest', 'a', '--pass', '2', '--by', 'claude', '--decisions', s.file('c.json', `[{"id":"${A}","verdict":"include","reason":"r"}]`));
  assert.match((await s.research('list', 'a')).out, /MED-101 .*full text out: single arm/);
});

const TWIN = (n, ...more) => ['TI  - One and the same trial report', 'AU  - Solomon, S.', 'PY  - 2022', ...more, `AN  - ${n}`];

async function twins(t) {
  const s = sandbox(t);
  await s.start([TWIN(1, 'PM  - 900'), paper(101)]);
  await s.imported('Embase', [TWIN(2, 'AB  - The abstract.')]);
  const K = 'MED-900';
  const E = Object.keys(s.records()).find((id) => id !== K && id !== A);
  return { s, K, E };
}

test('dedupe after screening: both people\'s answers move, a conflict opens the record, --keep-both restores', async (t) => {
  const { s, K, E } = await twins(t);
  await s.judge(1, 'ab', { [K]: 'include', [E]: ['exclude', 'abstract only'], [A]: 'include' });
  await s.judge(1, 'cd', { [E]: 'include', [A]: 'include' });
  await s.agree(1);
  const before = s.records();
  assert.equal(before[K].status, 'candidate');
  const merged = await s.systematic('dedupe', 'a');
  assert.equal(merged.code, 0, merged.err);
  assert.equal(merged.json.duplicates, 1);
  assert.deepEqual(merged.json.openAgain, [{ id: K, conflict: ['pass 1 AB'] }]);
  let kept = s.records()[K];
  assert.deepEqual([Object.keys(kept.human[1]), kept.agreed, kept.status], [['CD'], undefined, 'candidate']);
  const undone = await s.systematic('dedupe', 'a', '--keep-both', `${K},${E}`);
  assert.equal(undone.code, 0, undone.err);
  assert.deepEqual(s.records(), before);

  await s.systematic('dedupe', 'a', '--merge', `${K},${E}`);
  // The dup's row in an old sheet, which would undo nothing but disagrees: refused, both ids named.
  const stale = await s.collect(1, 'ab', s.file('old.csv', `id,decision,reason,sheet\n${E},exclude,abstract only,a pass 1 AB\n`));
  assert.match(stale.err, new RegExp(`${E} is now a duplicate of ${K}`));
  // Judged again: the record is closed, and neither another dedupe nor a new search opens it.
  const again = await s.sheet(1, 'ab', '--new');
  assert.deepEqual(s.rowsOf(again.json.sheet).slice(1).map((r) => r[0]), [K]);
  assert.equal((await s.collect(1, 'ab', s.filled(again.json.sheet, { [K]: 'include' }))).code, 0);
  await s.agree(1);
  kept = s.records()[K];
  assert.deepEqual([kept.agreed[1].verdict, kept.agreed[1].by, kept.conflict], ['include', 'AB + CD', undefined]);
  await s.imported('Scopus', [TWIN(1, 'PM  - 900', 'AB  - A longer abstract than the one before.')]);
  assert.equal((await s.systematic('dedupe', 'a')).json.openAgain, undefined);
  assert.equal(s.records()[K].agreed[1].verdict, 'include');
  // Taken apart again, the dup has exactly what it had; the answer given since stays with the record it was given for.
  await s.systematic('dedupe', 'a', '--keep-both', `${K},${E}`);
  assert.deepEqual(s.records()[E], before[E]);
  assert.equal(s.records()[K].human[1].AB.verdict, 'include');
});

test('dedupe: opposed agreed verdicts open the record; a dup\'s row fills only what is empty', async (t) => {
  const { s, K, E } = await twins(t);
  const sheet = (await s.sheet(1, 'cd')).json.sheet;
  await s.judge(1, 'ab', { [K]: 'include', [E]: ['exclude', 'x'], [A]: 'include' });
  await s.agree(1);
  const r = await s.systematic('dedupe', 'a');
  assert.deepEqual(r.json.openAgain[0].conflict, ['pass 1 AB', 'pass 1 agreed']);
  assert.equal(s.records()[K].status, 'candidate');
  const filled = await s.collect(1, 'cd', s.filled(sheet, { [E]: 'include' }));
  assert.deepEqual([filled.json.added, filled.json.appliedToKept], [1, [`${E} -> ${K}`]], filled.err);
  assert.equal(s.records()[K].human[1].CD.verdict, 'include');
  assert.equal(s.records()[E].human[1].CD.verdict, 'include');
  assert.equal(s.records()[K].own.human?.[1]?.CD, undefined);
  const both = await s.collect(1, 'cd', s.file('two.csv', `id,decision,reason,sheet\n${K},include,,a pass 1 CD\n${E},exclude,r,a pass 1 CD\n`));
  assert.match(both.err, new RegExp(`${E} is now a duplicate of ${K}`));
});

test('after a later search new records are undecided, earlier decisions stay, --new lists them', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include', [B]: 'include', [C]: ['exclude', 'no'], [D]: ['exclude', 'no'] });
  await s.agree(1);
  const before = s.records();
  await s.imported('Scopus', [paper(101), paper(200)]);
  const records = s.records();
  assert.deepEqual([records['MED-200'].status, records['MED-200'].human], ['candidate', undefined]);
  for (const id of [A, C]) assert.deepEqual([records[id].human, records[id].agreed, records[id].status], [before[id].human, before[id].agreed, before[id].status]);
  const fresh = await s.sheet(1, 'ab', '--new');
  assert.deepEqual(s.rowsOf(fresh.json.sheet).slice(1).map((r) => r[0]), ['MED-200']);
  await s.collect(1, 'ab', s.filled(fresh.json.sheet, { 'MED-200': 'include' }));
  assert.match((await s.sheet(1, 'ab', '--new')).json.note, /judged every record/);
});

test('5,000 records: sheet, collect and agree in seconds', async (t) => {
  const s = sandbox(t);
  await s.start(Array.from({ length: 5000 }, (_, i) => paper(i + 1)));
  const started = Date.now();
  const made = (await s.sheet(1, 'ab')).json.sheet;
  const answers = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`MED-${i + 1}`, 'include']));
  assert.equal((await s.collect(1, 'ab', s.filled(made, answers))).json.added, 5000);
  assert.equal((await s.agree(1)).agreed.include, 5000);
  assert.ok(Date.now() - started < 20_000, `${Date.now() - started} ms`);
  assert.ok(existsSync(join(s.root, made)));
});

test('dedupe: a dup\'s row never overturns what the kept record has agreed', async (t) => {
  const { s, K, E } = await twins(t);
  const sheet = (await s.sheet(1, 'cd')).json.sheet;
  await s.judge(1, 'ab', { [K]: 'include', [A]: 'include' });
  await s.agree(1);
  await s.systematic('dedupe', 'a');
  assert.equal(s.records()[K].agreed[1].verdict, 'include');
  const before = s.raw();
  const r = await s.collect(1, 'cd', s.filled(sheet, { [E]: 'exclude' }));
  assert.match(r.err, new RegExp(`nothing saved.*${E} is now a duplicate of ${K}`));
  assert.equal(s.raw(), before);
});

test('dedupe: a settlement made after a merge holds, also where one reviewer\'s two answers clashed', async (t) => {
  const { s, K, E } = await twins(t);
  await s.judge(1, 'ab', { [K]: 'include', [E]: 'exclude' });
  await s.judge(1, 'cd', { [K]: 'include' });
  await s.judge(1, 'ef', { [E]: 'exclude' });
  await s.systematic('dedupe', 'a');
  const asked = await s.agree(1);
  const settled = await s.agree(1, s.filled(asked.sheet, { [K]: { decision: 'include', by: 'cd ef' } }));
  assert.deepEqual([settled.settledFromFile, s.records()[K].agreed?.[1].verdict], [1, 'include']);
});

test('a sheet is read only as what it was written for; withdraw takes a reviewer\'s pass back', async (t) => {
  const s = sandbox(t);
  await s.start();
  const ab = s.filled((await s.sheet(1, 'ab')).json.sheet, { [A]: 'include', [B]: 'include', [C]: ['exclude', 'no'] });
  assert.equal((await s.collect(1, 'ab', ab)).code, 0);
  await s.start([]);
  const before = s.raw();
  for (const [pass, who] of [[1, 'cd'], [2, 'ab']]) {
    assert.match((await s.collect(pass, who, ab)).err, /nothing saved.*row 2: the "sheet" column says "a pass 1 AB", not "a pass \d \w\w"/);
  }
  const emptied = s.filled(ab, { [B]: { sheet: '' } });
  assert.match((await s.collect(1, 'ab', emptied)).err, /row 3: the "sheet" column says ""/);
  assert.match((await s.collect(1, 'ab', s.file('n.csv', 'id,decision,reason\n'))).err, /no column "sheet"/);
  assert.equal(s.raw(), before);
  await s.judge(1, 'cd', { [A]: 'exclude', [B]: 'include', [C]: 'exclude' });
  const asked = await s.agree(1);
  const settled = s.filled(asked.sheet, { [A]: { decision: 'include', by: 'ef' } });
  const wrong = await s.systematic('agree', 'a', '--pass', '2', '--file', settled);
  assert.match(wrong.err, /"sheet" column says "a pass 1 disagreements", not "a pass 2 disagreements"/);
  await s.agree(1, settled);
  const full = s.raw();
  const withdraw = (who, ...more) => s.systematic('withdraw', 'a', '--pass', '1', '--reviewer', who, ...more);
  const dry = await withdraw('cd');
  assert.deepEqual([dry.json.wouldRemove, dry.json.wouldReopen.ids], [3, [A, B, C]], dry.err);
  assert.equal(s.raw(), full);
  const done = await withdraw('cd', '--yes');
  assert.deepEqual([done.json.removed, done.json.reopened.count], [3, 3], done.err);
  const records = s.records();
  assert.deepEqual([A, B, C].map((id) => [Object.keys(records[id].human[1]), records[id].agreed, records[id].status]), Array(3).fill([['AB'], undefined, 'candidate']));
  assert.equal((await withdraw('cd')).json.wouldRemove, 0);
  assert.deepEqual((await s.agree(1)).agreed, { include: 2, maybe: 0, exclude: 1 });
});

test('an emptied reason or trial is kept and reported; a changed verdict does not take the old reason along', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: ['exclude', 'wrong population'], [B]: 'include' });
  const emptied = await s.judge(1, 'ab', { [A]: { reason: '' } });
  assert.deepEqual([emptied.changed, emptied.keptFromBefore, s.records()[A].human[1].AB.reason], [0, [A], 'wrong population']);
  const changed = await s.judge(1, 'ab', { [A]: { decision: 'include', reason: '' } });
  assert.deepEqual([changed.changed, changed.keptFromBefore, s.records()[A].human[1].AB.reason], [1, [], '']);
  await s.agree(1);
  await s.judge(2, 'ab', { [A]: { decision: 'exclude', reason: 'no control', trial: 'DELIVER' } });
  await s.agree(2);
  const again = await s.judge(2, 'ab', { [A]: { reason: '', trial: '' } });
  assert.deepEqual([again.unchanged, again.keptFromBefore], [1, [A]]);
  const entry = s.records()[A].human[2].AB;
  assert.deepEqual([entry.reason, entry.trial], ['no control', 'DELIVER']);
});

test('--keep-both gives each record the row that was about it, filled alike or not', async (t) => {
  for (const kept of ['', 'exclude']) {
    const { s, K, E } = await twins(t);
    const sheet = (await s.sheet(1, 'ab')).json.sheet;
    await s.systematic('dedupe', 'a', '--merge', `${K},${E}`);
    const filled = s.filled(sheet, { [K]: kept && [kept, 'judged on 900'], [E]: ['exclude', 'judged on the Embase abstract'] });
    const r = await s.collect(1, 'ab', filled);
    assert.equal(r.code, 0, r.err);
    assert.equal(s.records()[K].human[1].AB.verdict, 'exclude');
    await s.agree(1);
    await s.systematic('dedupe', 'a', '--keep-both', `${K},${E}`);
    const records = s.records();
    assert.equal(records[E].human[1].AB.reason, 'judged on the Embase abstract');
    assert.deepEqual([records[K].human?.[1].AB.reason, records[K].status], kept ? ['judged on 900', 'excluded'] : [undefined, 'candidate']);
  }
});

test('merge, judge, --keep-both, judge, merge again: the newer opposite answer reopens', async (t) => {
  const { s, K, E } = await twins(t);
  await s.systematic('dedupe', 'a', '--merge', `${K},${E}`);
  await s.judge(1, 'ab', { [K]: 'include' });
  await s.systematic('dedupe', 'a', '--keep-both', `${K},${E}`);
  await s.judge(1, 'ab', { [E]: 'exclude' });
  const r = await s.systematic('dedupe', 'a', '--merge', `${K},${E}`);
  assert.deepEqual(r.json.openAgain, [{ id: K, conflict: ['pass 1 AB'] }], r.err);
  assert.match(r.json.openAgainWhy, /where only "agreed" is named, run agree/);
  assert.equal(s.records()[K].human?.[1].AB, undefined);
});

test('random merge, judge, settle, separate and merge again against a simple model', () => {
  let seed = 12345;
  const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const pick = (list) => list[random(list.length)];
  const IDS = ['MED-1', 'MED-2', 'MED-3', 'MED-4'];
  const counts = { judged: 0, refused: 0, separated: 0, opposed: 0, pass2: 0, verdicts: 0, trials: 0, opened: 0, splits: 0 };
  for (let run = 0; run < 4000; run++) {
    let review = { topic: 'r', systematic: true, answers: [], records: Object.fromEntries(IDS.map((id, i) => [id, {
      id, pmid: id.slice(4), title: 'One report under one text', year: '2022', authors: `Name${i} A`, journal: '', doi: '', pmcid: '',
      abstract: '', pubTypes: [], openAccess: false, retracted: false, trialIds: [], foundBy: [], sources: [], status: 'candidate', reason: '', group: '',
    }])) };
    const root = (id) => review.records[id].duplicateOf ?? id;
    const own = (id) => review.records[id].own ?? review.records[id];
    const said = {}; // "id pass who" -> the last verdict typed for that record
    const named = {}; // "id who" -> the last trial name typed for that record
    const over = new Set(); // "pass who x y": what was typed for x, on the merged record, was typed over y's
    // What people settled by hand, per record: "id key" -> the entry's own content.
    const settled = () => Object.fromEntries(IDS.flatMap((id) => [1, 2, 'trial'].flatMap((key) => {
      const e = own(id).agreed?.[key];
      return e?.settled ? [[`${id} ${key}`, `${e.verdict ?? e.name} by ${e.by}`]] : [];
    })));
    // A command that fails saves nothing.
    const command = (run_) => {
      const before = structuredClone(review);
      try { return run_(); } catch (error) { review = before; assert.match(error.message, /nothing saved|nobody has judged|answered as different/); counts.refused++; return null; }
    };
    for (let step = 0; step < 24; step++) {
      const x = pick(IDS); const y = pick(IDS); const who = step < 8 ? 'AB' : pick(['AB', 'CD']); const pass = random(2) + 1;
      const op = random(12);
      const where = `run ${run}, step ${step}, op ${op}`;
      const before = settled();
      let may = () => false; // which settlements this command may have changed
      if (op === 0 && root(x) !== root(y)) command(() => dedupe(review, { merge: `${x},${y}` }));
      else if (op === 1 && x !== y) {
        dedupe(review, { keepBoth: `${x},${y}` });
        for (const key of [...over]) { const [, , a, b] = key.split(' '); if (root(a) !== root(b)) over.delete(key); }
        counts.separated++;
      } else if (op === 2 || op === 3) {
        command(() => agree(review, pass));
      } else if (op === 4 || op === 5) {
        const made = command(() => agree(review, 2 - (op - 4)));
        if (made?.disagreements) {
          const at = 2 - (op - 4);
          const [head, ...rows] = parseCsv(Buffer.from(made.disagreements));
          const col = (name) => head.indexOf(name);
          const typed = [];
          for (const row of rows) {
            const d = pick(['', 'include', 'include', 'exclude']); const name = at === 2 ? pick(['', 'ALPHA', 'BETA']) : '';
            if (!d && !name) continue;
            row[col('decision')] = d; row[col('by')] = 'EF';
            if (d) row[col('reason')] = 'r';
            if (name) row[col('trial')] = name;
            typed.push({ id: row[col('id')], d, name });
          }
          if (command(() => settleRows(review, at, [head, ...rows])) !== null) {
            may = (key, now) => typed.some((l) => (key === `${l.id} ${at}` && l.d && now === `${l.d} by EF`) || (key === `${l.id} trial` && l.name && now === `${l.name} by EF`));
            const after = settled();
            for (const l of typed) {
              if (after[`${l.id} ${at}`] !== before[`${l.id} ${at}`]) counts.verdicts++;
              if (after[`${l.id} trial`] !== before[`${l.id} trial`]) counts.trials++;
            }
          }
        }
      } else {
        const verdict = pick(['include', 'include', 'include', 'exclude']);
        const typed = pass === 2 ? pick(['', '', 'ALPHA', 'BETA']) : '';
        const kept = root(x);
        const shown = review.records[kept].human?.[pass]?.[who];
        const key = `${x} ${who}`;
        const name = pass === 2 ? typed || (named[key] ?? '') : '';
        const unchanged = (x === kept ? shown?.verdict : said[`${x} ${pass} ${who}`]) === verdict && (pass === 1 || name === (named[key] ?? ''));
        const reason = pass === 2 && verdict === 'exclude' ? 'r' : '';
        const done = command(() => collect(review, pass, who, [['id', 'decision', 'reason', 'trial', 'text version', 'sheet'], [x, verdict, reason, typed, textVersion(review, review.records[kept]), `r pass ${pass} ${who}`]]));
        if (!done) continue;
        counts.judged++; if (pass === 2) counts.pass2++;
        counts.opened += done.openedForSecondReviewer?.count ?? 0;
        // A collect may take back what was settled, on the records of this row and on what it opens for a second reviewer; it writes none.
        may = (k, now) => now === undefined && root(k.split(' ')[0]) === kept;
        if (!unchanged) {
          said[`${x} ${pass} ${who}`] = verdict;
          if (name) named[key] = name;
          for (const other of IDS) { over.delete(`${pass} ${who} ${other} ${x}`); if (x === kept && other !== x && root(other) === x) over.add(`${pass} ${who} ${x} ${other}`); }
        }
        // Nobody who judged alone is left settled once a second reviewer is there.
        const live = Object.values(review.records).filter((r) => !r.duplicateOf);
        const at = live.filter((r) => pass === 1 || (r.agreed?.[1]?.verdict && r.agreed[1].verdict !== 'exclude'));
        if (new Set(at.flatMap((r) => Object.keys(r.human?.[pass] ?? {}))).size > 1) {
          for (const r of at) {
            const e = r.agreed?.[pass];
            assert.ok(!e?.verdict || e.settled || e.by.includes(' + ') || Object.keys(r.human?.[pass] ?? {}).length > 1, `${where}: ${r.id} stays settled by one`);
          }
        }
      }
      const after = settled();
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (before[key] !== after[key]) assert.ok(may(key, after[key]), `${where}: settled ${key}: ${before[key]} -> ${after[key]}`);
      }
      for (const id of IDS) {
        const r = review.records[id];
        const group = IDS.filter((other) => root(other) === root(id));
        for (const w of ['AB', 'CD']) {
          // No verdict or trial name lost, none on another record.
          for (const p of [1, 2]) assert.equal(own(id).human?.[p]?.[w]?.verdict, said[`${id} ${p} ${w}`], `${where}: own ${id} ${p} ${w}`);
          assert.equal(own(id).human?.[2]?.[w]?.trial, named[`${id} ${w}`], `${where}: trial ${id} ${w}`);
          if (r.duplicateOf) continue;
          for (const p of [1, 2]) {
            const standing = new Set(group.filter((m) => said[`${m} ${p} ${w}`] && !group.some((o) => over.has(`${p} ${w} ${o} ${m}`))).map((m) => said[`${m} ${p} ${w}`]));
            if (standing.size > 1) counts.opposed++;
            assert.equal(r.human?.[p]?.[w]?.verdict, standing.size === 1 ? [...standing][0] : undefined, `${where}: pooled ${id} ${p} ${w}`);
            assert.equal(!!r.conflict?.includes(`pass ${p} ${w}`), standing.size > 1, `${where}: conflict ${id} ${p} ${w}`);
          }
        }
        if (r.duplicateOf) continue;
        // The group is one of the names of its own records, and on a lone record follows from its own entries.
        const typedHere = group.flatMap((m) => ['AB', 'CD'].map((w) => named[`${m} ${w}`])).filter(Boolean);
        const settledHere = group.map((m) => own(m).agreed?.trial?.name).filter(Boolean);
        assert.ok(!r.group || [...typedHere, ...settledHere].includes(r.group), `${where}: group ${id} ${r.group}`);
        const on = r.agreed?.[1]?.verdict && r.agreed[1].verdict !== 'exclude';
        if (group.length === 1) {
          const one = settledHere[0] ?? (new Set(typedHere).size === 1 ? typedHere[0] : '');
          assert.equal(r.group, on ? one : '', `${where}: group of lone ${id}`);
        }
        if (on && !r.group && new Set(typedHere).size > 1) counts.splits++;
      }
    }
  }
  assert.ok(Object.values(counts).every((n) => n > 20), JSON.stringify(counts));
});

test('a disagreement sheet fed again after the answers changed, a row without a decision, "and" in "by"', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include', [B]: 'include' });
  await s.judge(1, 'cd', { [A]: 'exclude', [B]: 'exclude' });
  const first = (await s.agree(1)).sheet;
  const settled = s.filled(first, { [A]: { decision: 'include', by: 'AB and CD' } });
  await s.agree(1, settled);
  assert.equal(s.records()[A].agreed[1].by, 'AB + CD');
  const half = await s.systematic('agree', 'a', '--pass', '1', '--file', s.filled(first, { [B]: { reason: 'typed', by: 'ab' } }));
  assert.match(half.err, /row 3: MED-102: has a reason, trial or "by" but no decision/);
  await s.judge(1, 'ab', { [A]: 'exclude' });
  await s.judge(1, 'cd', { [A]: 'include' });
  const before = s.raw();
  const old = await s.systematic('agree', 'a', '--pass', '1', '--file', settled);
  assert.match(old.err, /nothing saved.*row 2: MED-101: the answers have changed since this sheet was written/);
  assert.equal(s.raw(), before);
});

test('names of AI models and makers are not reviewers; --semicolon writes and reads', async (t) => {
  const s = sandbox(t);
  await s.start();
  for (const who of ['CLAUDE3', 'gemini2', 'o3', 'GPT', 'gpt5', 'Opus', 'sonnet', 'HAIKU', 'ChatGPT', 'OpenAI', 'anthropic', 'llama', 'Mistral', 'copilot', 'deepseek']) assert.equal((await s.sheet(1, who)).code, 1, who);
  const made = await s.sheet(1, 'ab', '--semicolon');
  assert.match(made.json.sheet, /AB\.csv$/, made.err);
  assert.ok(readFileSync(join(s.root, made.json.sheet), 'utf8').startsWith('\uFEFF"id";"title";'));
  assert.equal(made.json.excel, undefined);
  assert.equal((await s.collect(1, 'ab', s.filled(made.json.sheet, { [A]: 'include' }, (rows) => csv(rows, ';')))).json.added, 1);
  assert.match((await s.sheet(1, 'ab')).json.excel, /--semicolon/);
});

test('Windows-1252 quotes and dashes are read as such', () => {
  assert.equal(decoded(Buffer.from([0x93, 0x41, 0x94, 0x96, 0x97, 0x92, 0x80, 0xe9])).text, '\u201cA\u201d\u2013\u2014\u2019\u20ac\u00e9');
});

test('--with-ai shows Claude alone when Gemini cannot be used, and says so', async (t) => {
  const s = sandbox(t);
  await s.start([paper(101)]);
  await s.systematic('suggest', 'a', '--pass', '1', '--by', 'claude', '--decisions', s.file('c.json', `[{"id":"${A}","verdict":"include","reason":"r"}]`));
  assert.match((await s.sheet(1, 'ab', '--with-ai')).err, /0 record\(s\) have no suggestion by Claude.*, 1 none by Gemini/);
  const without = (...args) => new Promise((done) => execFile(process.execPath, [here('../scripts/systematic.mjs'), ...args], {
    cwd: s.root, encoding: 'utf8', env: { ...process.env, AGY_CMD: JSON.stringify([join(s.root, 'no-such-agy')]) },
  }, (error, out, err) => done({ out, err })));
  const r = await without('sheet', 'a', '--pass', '1', '--reviewer', 'ab', '--with-ai');
  assert.match(r.out, /Gemini cannot be used.*only Claude's column/, r.err);
  const made = JSON.parse(r.out).sheet;
  assert.deepEqual(s.rowsOf(made)[0].slice(7), ['claude', 'claude reason', 'sheet']);
});

test('pass 2: the trial a person names is the group, differing names are a disagreement', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include', [B]: 'include', [C]: 'include', [D]: ['exclude', 'no'] });
  await s.judge(1, 'cd', { [A]: 'include', [B]: 'include', [C]: 'include', [D]: 'exclude' });
  await s.agree(1);
  const made = (await s.sheet(2, 'ab')).json.sheet;
  assert.deepEqual(s.rowsOf(made)[0].slice(5), ['decision', 'reason', 'trial', 'text version', 'sheet']);
  await s.judge(2, 'ab', { [A]: { decision: 'include', trial: 'DELIVER' }, [B]: { decision: 'include', trial: 'DELIVER' }, [C]: { decision: 'include', trial: 'nct 01234567' } });
  await s.judge(2, 'cd', { [A]: { decision: 'include', trial: 'Emperor' }, [B]: 'include', [C]: { decision: 'include', trial: 'NCT01234567' } });
  const r = await s.agree(2);
  assert.deepEqual(r.disagreements.ids, [A], JSON.stringify(r));
  assert.deepEqual([B, C].map((id) => [s.records()[id].group, s.records()[id].groupBy]), [['DELIVER', 'person'], ['NCT01234567', 'person']]);
  assert.deepEqual(s.rowsOf(r.sheet)[0].slice(4), ['AB decision', 'AB reason', 'AB trial', 'CD decision', 'CD reason', 'CD trial', 'decision', 'reason', 'trial', 'by', 'text version', 'sheet']);
  const unsaid = await s.systematic('agree', 'a', '--pass', '2', '--file', s.filled(r.sheet, { [A]: { decision: 'include', by: 'ab' } }));
  assert.match(unsaid.err, /different trials: say which/);
  await s.agree(2, s.filled(r.sheet, { [A]: { decision: 'include', trial: 'DELIVER', by: 'ab' } }));
  assert.equal(s.records()[A].group, 'DELIVER');
  // The registry link leaves a person's group alone.
  await s.systematic('dedupe', 'a');
  assert.deepEqual([s.records()[A].group, s.records()[B].group], ['DELIVER', 'DELIVER']);
  // Taken back with the agreement.
  await s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'ab', '--yes');
  assert.deepEqual([s.records()[A].group, s.records()[A].groupBy], ['Emperor', 'person']); // the name CD typed is left
});

// Verdicts pool across copies only where both were given on one text, so both get the same file first.
async function sameFile(s, ...ids) {
  await s.judge(1, 'ab', { [A]: ['exclude', 'x'] });
  await s.agree(1);
  s.file('one.txt', 'the one paper');
  for (const id of ids) assert.equal((await s.research('fetch', 'a', '--paper', id, '--file', 'one.txt')).code, 0);
}

test('trials: a settlement made on a duplicate is not copied to the kept record', async (t) => {
  const { s, K, E } = await twins(t);
  await s.judge(1, 'ab', { [K]: 'include', [E]: 'include' });
  await s.agree(1);
  await sameFile(s, K, E);
  await s.judge(2, 'ab', { [K]: 'include', [E]: 'include' });
  await s.judge(2, 'cd', { [E]: ['exclude', 'no'] });
  const asked = await s.agree(2);
  assert.deepEqual(asked.disagreements.ids, [E]);
  await s.systematic('dedupe', 'a', '--merge', `${K},${E}`);
  await s.agree(2, s.filled(asked.sheet, { [E]: { decision: 'include', reason: 'settled on E', by: 'ef' } }));
  await s.judge(2, 'ab', { [K]: { trial: 'DELIVER' } });
  await s.agree(2);
  await s.systematic('dedupe', 'a', '--keep-both', `${K},${E}`);
  const records = s.records();
  assert.ok(!records[K].agreed[2]?.settled, JSON.stringify(records[K].agreed));
  assert.deepEqual([records[E].agreed[2].by, records[E].group, records[K].group], ['EF', '', 'DELIVER']);
});

test('trials: two names across merged records are a disagreement, one name alone applies', async (t) => {
  for (const [onK, onE, group] of [['DELIVER', 'EMPEROR', ''], ['', 'EMPEROR', 'EMPEROR']]) {
    const { s, K, E } = await twins(t);
    await s.judge(1, 'ab', { [K]: 'include', [E]: 'include' });
    await s.agree(1);
    await sameFile(s, K, E);
    await s.judge(2, 'ab', { [K]: { decision: 'include', trial: onK }, [E]: { decision: 'include', trial: onE } });
    await s.agree(2);
    await s.systematic('dedupe', 'a', '--merge', `${K},${E}`);
    const r = await s.agree(2);
    assert.equal(s.records()[K].group, group);
    assert.deepEqual(r.differentTrialNames?.ids, group ? undefined : [K]);
    if (group) continue;
    assert.equal(s.rowsOf(r.sheet)[1][6], 'DELIVER / EMPEROR');
    const verdict = s.records()[K].agreed[2];
    await s.agree(2, s.filled(r.sheet, { [K]: { trial: 'DELIVER', by: 'ef' } }));
    assert.deepEqual([s.records()[K].group, s.records()[K].agreed[2]], ['DELIVER', verdict]);
    await s.systematic('dedupe', 'a', '--keep-both', `${K},${E}`);
    assert.deepEqual([s.records()[K].group, s.records()[E].group], ['DELIVER', 'EMPEROR']);
  }
});

test('trials: names typed after the verdict was settled are asked, settled apart, and a new name takes back the name only', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include' });
  await s.judge(1, 'cd', { [A]: 'include' });
  await s.agree(1);
  await s.judge(2, 'ab', { [A]: 'include' });
  await s.judge(2, 'cd', { [A]: ['exclude', 'x'] });
  await s.agree(2, s.filled((await s.agree(2)).sheet, { [A]: { decision: 'include', by: 'ef' } }));
  const verdict = s.records()[A].agreed[2];
  await s.judge(2, 'ab', { [A]: { trial: 'DELIVER' } });
  await s.judge(2, 'cd', { [A]: { trial: 'EMPEROR' } });
  const r = await s.agree(2);
  assert.deepEqual([r.disagreements.ids, r.differentTrialNames.ids, s.records()[A].group], [[A], [A], '']);
  const sheet = s.filled(r.sheet, { [A]: { trial: 'DELIVER', by: 'gh' } });
  // An old sheet is refused when only a trial name changed since.
  await s.judge(2, 'ab', { [A]: { trial: 'PRESERVED' } });
  assert.match((await s.systematic('agree', 'a', '--pass', '2', '--file', sheet)).err, /answers have changed/);
  await s.judge(2, 'ab', { [A]: { trial: 'DELIVER' } });
  await s.agree(2, sheet);
  const entry = () => s.records()[A].agreed;
  assert.deepEqual([entry()[2], entry().trial.by, s.records()[A].group], [verdict, 'GH', 'DELIVER']);
  // A changed name takes back the settled name; the verdict stays.
  const changed = await s.judge(2, 'cd', { [A]: { trial: 'SOLOIST' } });
  assert.deepEqual([changed.reopened, entry()[2], entry().trial, s.records()[A].group], [[], verdict, undefined, '']);
  await s.agree(2, s.filled((await s.agree(2)).sheet, { [A]: { trial: 'DELIVER', by: 'gh' } }));
  // Withdrawing who settled the name takes back the name only.
  await s.systematic('withdraw', 'a', '--pass', '2', '--reviewer', 'gh', '--yes');
  assert.deepEqual([entry()[2], entry().trial, s.records()[A].group], [verdict, undefined, '']);
});

test('a reason typed on a row that only asks for the trial name is refused, not dropped', async (t) => {
  const s = sandbox(t);
  await s.start();
  await s.judge(1, 'ab', { [A]: 'include' });
  await s.judge(1, 'cd', { [A]: 'include' });
  await s.agree(1);
  await s.judge(2, 'ab', { [A]: { decision: 'include', trial: 'DELIVER' } });
  await s.judge(2, 'cd', { [A]: { decision: 'include', trial: 'EMPEROR' } });
  const { sheet } = await s.agree(2);
  const typed = s.filled(sheet, { [A]: { decision: 'include', reason: 'the protocol paper', trial: 'DELIVER', by: 'gh' } });
  assert.match((await s.systematic('agree', 'a', '--pass', '2', '--file', typed)).err, /reason typed here would be lost/);
  assert.equal(s.records()[A].agreed.trial, undefined);
  await s.agree(2, s.filled(sheet, { [A]: { trial: 'DELIVER', by: 'gh' } }));
  assert.equal(s.records()[A].group, 'DELIVER');
});

test('dedupe: agree never writes over what people settled by hand, it asks again', async (t) => {
  const { s, K, E } = await twins(t);
  await s.judge(1, 'ab', { [K]: 'exclude' });
  await s.judge(1, 'cd', { [K]: 'include' });
  await s.agree(1, s.filled((await s.agree(1)).sheet, { [K]: { decision: 'include', by: 'ef' } }));
  await s.judge(1, 'cd', { [E]: 'exclude' });
  const hand = () => (s.records()[K].own ?? s.records()[K]).agreed[1];
  const before = hand();
  await s.systematic('dedupe', 'a');
  // CD's two answers clash, so only AB's is left to read: that settles nothing.
  const r = await s.agree(1);
  assert.deepEqual([r.judgedByFewer.ids.includes(K), hand().by, hand().verdict, s.records()[K].status], [true, before.by, before.verdict, 'candidate']);
});
