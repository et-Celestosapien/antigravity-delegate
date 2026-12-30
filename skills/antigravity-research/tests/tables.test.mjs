import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { toCsv } from '../scripts/tables.mjs';
import { checkFact } from '../scripts/text.mjs';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const PAPER_1 = 'We randomly assigned 120 patients to two groups.\nMedian survival was 49.4 months with drug and 24.0 months with placebo (hazard ratio 0.66; p<0.001).\nGrade 3 events were common in the NEO-X 2 cohort.\nThe change was -3.2 points in adults ≥65 years.';
const PAPER_2 = 'We enrolled 300 patients in this trial.\nMedian survival was 31.5 months with surgery alone in total.';
const fact = (value, quote) => ({ value, quote, ok: true });
const none = fact('Not reported', '');
const change = fact('adults ≥65 years', 'The change was -3.2 points in adults ≥65 years.');
const form = (over = {}) => ({
  id: 'MED-1', text: 'full', design: none, population: change, randomised: fact('120', 'randomly assigned 120 patients'), completion: none, follow_up: none, funding: none,
  arms: [{ name: 'drug', n: none, regimen: none }],
  results: [{ outcome: 'Survival', main: true, timepoint: 'median', comparison: 'drug vs placebo', population: 'all randomised', finding: fact('49.4 vs 24.0 months, p<0.001', 'Median survival was 49.4 months with drug and 24.0 months with placebo (hazard ratio 0.66; p<0.001).') }],
  harms: [], limitations: [], ...over,
});
const form2 = () => form({ id: 'MED-2', text: 'abstract', randomised: fact('300', 'We enrolled 300 patients'), arms: [], results: [{ outcome: 'Survival', main: true, timepoint: 'median', comparison: 'surgery', population: 'resected', finding: fact('31.5 months', 'Median survival was 31.5 months with surgery') }] });

const record = (id, over = {}) => ({
  id, pmid: id.slice(4), doi: `10.1/${id.toLowerCase()}`, title: `Trial ${'ABCDEFG'[id.slice(4) - 1]}`, authors: 'Müller A, Li B.', journal: 'J Test', year: '2021',
  status: 'included', reason: '', group: '', text: 'full', preprint: false, retracted: false, imageTables: 0, foundBy: ['search: x'], trialIds: [], pubTypes: [], ...over,
});

function sandbox(t, { records, forms = { 'MED-1': form(), 'MED-2': form2() }, papers = { 'MED-1': PAPER_1, 'MED-2': PAPER_2 }, ...over } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tables-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(root, 'research', 'a');
  for (const d of ['papers', 'extract']) mkdirSync(join(dir, d), { recursive: true });
  const put = (path, value) => writeFileSync(join(dir, path), typeof value === 'string' ? value : JSON.stringify(value));
  records ??= [record('MED-1'), record('MED-2', { text: 'abstract' })];
  put('review.json', {
    topic: 'a', question: { population: 'adults aged ≥18 years' }, unmatched: [], searches: [{ query: 'oesophagus', date: '2026-12-25', hits: 57, taken: 2 }],
    quotaBefore: { gemini: { weekly: { left: 0.95 }, '5h': { left: 0.95 } } }, records: Object.fromEntries(records.map((r) => [r.id, r])), ...over,
  });
  for (const [id, f] of Object.entries(forms)) put(`extract/${id}.json`, f);
  for (const [id, p] of Object.entries(papers)) put(`papers/${id}.txt`, p);
  const run = (command, env = {}, args = []) => new Promise((done) => execFile(process.execPath, [here('../scripts/research.mjs'), command, 'a', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, AGY_CMD: JSON.stringify([process.execPath, here('fake-agy.mjs')]), AGY_DELEGATE_HOME: join(root, 'home'), ...env },
  }, (error, out, err) => done({ code: error?.code ?? 0, out, err })));
  const read = (path) => readFileSync(join(dir, path), 'utf8');
  const state = () => JSON.parse(read('review.json'));
  // Data rows of a CSV as objects.
  const csv = (path) => {
    const [head, ...rows] = read(path).slice(1).split('\r\n').filter(Boolean).map((l) => l.slice(1, -1).split('","').map((c) => c.replaceAll('""', '"')));
    return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
  };
  // The summary with the entries of references.md under it, unless it lists its own.
  const summary = (text) => put('summary.md', /^## References/m.test(text) ? text : `${text}\n## References\n\n${read('references.md').replace(/^# References\n\n/, '')}`);
  const finish = async (text, env) => {
    const made = await run('tables');
    assert.equal(made.code, 0, made.err);
    summary(text);
    return run('finish', env);
  };
  return { root, dir, run, read, put, state, csv, finish, summary };
}

test('toCsv: BOM, quoting, formulas guarded, negative numbers left alone', () => {
  assert.equal(toCsv([['Müller ≥5', '=1+1', '-3.2', 'a"b']]), '\uFEFF"Müller ≥5","\'=1+1","-3.2","a""b"\r\n');
  assert.equal(toCsv([['+1', '@x', '\tx', '\rx', '-1+cmd', '-3', null]]), '\uFEFF"\'+1","\'@x","\'\tx","\'\rx","\'-1+cmd","-3",""\r\n');
});

test('toCsv: formulas behind leading blanks and in full-width signs are guarded too', () => {
  for (const v of [' =1', '\n=1', ' \r\n+1', '  @x', ' -1+cmd', '＝1', '＋1', '－1', '＠x', ' ＝1']) assert.equal(toCsv([[v]]), `\uFEFF"'${v}"\r\n`, JSON.stringify(v));
  assert.equal(toCsv([[' -3.2', ' x = 1']]), '\uFEFF" -3.2"," x = 1"\r\n');
});

test('a "Not reported" fact keeps no unchecked quote', () => {
  assert.deepEqual(checkFact({ value: 'Not reported', quote: 'deaths were 77 in all' }, 'x'), { value: 'Not reported', quote: '', ok: true });
});

describe('commands', { concurrency: true }, () => {
  test('evidence.csv: a row per result and harm, at least one per paper, labels and arms', async (t) => {
    const harms = [{ event: 'Death', finding: fact('120', 'randomly assigned 120 patients') }];
    const arms = [{ name: 'drug', n: fact('120', 'randomly assigned 120 patients'), regimen: { value: '7 mg', quote: 'x', ok: true } }];
    const s = sandbox(t, {
      records: [record('MED-1', { group: 'NCT00000001', imageTables: 2 }), record('MED-2', { text: 'abstract', preprint: true }), record('MED-3', { text: 'none' })],
      forms: { 'MED-1': form({ harms, arms }), 'MED-2': form2() },
    });
    const r = await s.run('tables');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /MED-3/);
    const rows = s.csv('evidence.csv');
    assert.deepEqual(rows.map((x) => [x.ref, x.kind, x.main]), [['1', 'result', 'yes'], ['1', 'harm', ''], ['2', 'result', 'yes'], ['3', '', '']]);
    assert.deepEqual([rows[0]['trial group'], rows[0].study, rows[0].year, rows[0].text, rows[0].preprint, rows[0]['missing tables']], ['NCT00000001', 'Trial A', '2021', 'full text', '', '2']);
    assert.deepEqual([rows[2].text, rows[2].preprint], ['abstract only', 'preprint']);
    assert.equal(rows[0].arms, 'drug: n=120; UNVERIFIED');
    assert.deepEqual([rows[0].outcome, rows[0].finding, rows[0].checked], ['Survival', '49.4 vs 24.0 months, p<0.001', 'yes']);
    assert.match(rows[0].quote, /hazard ratio/);
    assert.deepEqual(rows.map((x) => x.population), ['all randomised', '', 'resected', '']);
    assert.equal(rows[3].checked, 'not extracted: no text');
  });

  test('studies.md: a block per trial group in reference order, verified values only', async (t) => {
    const harms = [{ event: 'Death', finding: fact('120', 'randomly assigned 120 patients') }];
    const arms = [{ name: 'drug', n: fact('120', 'randomly assigned 120 patients'), regimen: { value: '7 mg', quote: 'x', ok: true } }];
    const limitations = [fact('surgery alone', 'with surgery alone in total')];
    const s = sandbox(t, {
      records: [record('MED-1', { group: 'NEO', imageTables: 2 }), record('MED-2', { text: 'abstract', preprint: true }), record('MED-3', { text: 'none', group: 'NEO' })],
      forms: { 'MED-1': form({ harms, arms }), 'MED-2': { ...form2(), limitations } },
    });
    assert.match((await s.run('tables')).out, /studies\.md/);
    const text = s.read('studies.md');
    assert.deepEqual(text.match(/^##+ .*$/gm), ['## NEO [1] [3]', '### [1] Trial A (2021)', '### [3] Trial C (2021)', '## [2]', '### [2] Trial B (2021)']);
    const [one, three, two] = text.split(/^### /m).slice(1);
    for (const line of ['Text: full text; 2 table(s) missing', 'Design: Not reported', 'Population: adults ≥65 years', 'Randomised: 120', 'Completion: Not reported', 'Follow-up: Not reported',
      'Arm: drug: n=120; UNVERIFIED', 'Result (primary): Survival, median; drug vs placebo; all randomised: 49.4 vs 24.0 months, p<0.001', 'Harm: Death: 120', 'Limitation: none extracted']) assert.ok(one.includes(`- ${line}\n`), one);
    assert.match(three, /UNVERIFIED: not extracted: no text/);
    assert.match(two, /- Text: abstract only; preprint\n[\s\S]*- Limitation: surgery alone\n/);
  });

  test('a fact that came from the follow-up is marked in the checked column', async (t) => {
    const results = [{ ...form().results[0], finding: { ...form().results[0].finding, corrected: true } }];
    const s = sandbox(t, { forms: { 'MED-1': form({ results }), 'MED-2': form2() } });
    assert.equal((await s.run('tables')).code, 0);
    assert.deepEqual(s.csv('evidence.csv').map((x) => x.checked), ['yes (corrected)', 'yes']);
  });

  test('a fact that fails is UNVERIFIED and its value is in no file, whatever the stored flag says', async (t) => {
    const stale = fact('88.8 months', 'Median survival was 49.4 months with drug');
    const s = sandbox(t, { forms: { 'MED-1': form({ results: [{ outcome: 'Survival', main: true, timepoint: '7 years', comparison: 'drug', population: '77 treated', finding: stale }] }), 'MED-2': form2() } });
    const r = await s.run('tables');
    assert.equal(r.code, 0, r.err);
    const [row] = s.csv('evidence.csv');
    assert.deepEqual([row.finding, row.quote, row.timepoint, row.population], ['UNVERIFIED', '', 'UNVERIFIED', 'UNVERIFIED']);
    assert.match(row.checked, /not in the quote/);
    for (const f of ['evidence.csv', 'excluded.csv', 'references.md', 'search-log.md']) assert.doesNotMatch(s.read(f), /88\.8/);
    assert.doesNotMatch(r.out, /88\.8/);
  });

  test('tables: a paper without a usable form is named and the rest is written', async (t) => {
    const s = sandbox(t, { forms: { 'MED-1': form() } });
    s.put('extract/MED-2.json', '{ broken');
    const r = await s.run('tables');
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /MED-2.*not valid JSON/);
    assert.equal(s.csv('evidence.csv').length, 2);
    assert.equal(s.read('extract/MED-2.json'), '{ broken');
  });

  test('excluded.csv, references.md and search-log.md', async (t) => {
    const s = sandbox(t, {
      records: [record('MED-1', { preprint: true }), record('MED-2', { text: 'abstract' }), record('MED-3', { status: 'excluded', reason: 'wrong population', decidedBy: 'suggestion' }),
        record('MED-4', { status: 'candidate', retracted: true }), record('MED-5', { status: 'candidate' }), record('MED-6', { text: 'pdf' })],
      unmatched: [{ title: 'A ghost study', doi: '10.9/x', pmid: '', reason: 'no database record' }],
      searches: [{ query: 'a | b', date: '2026-12-25', hits: 57, taken: 5 }, { query: 'websearch: one | two', date: '2026-12-26', hits: 3, taken: 1 }, { query: 'references and citations of MED-1, title has: x', date: '2026-12-26', hits: 9, taken: 2 }],
    });
    assert.equal((await s.run('tables')).code, 0);
    assert.deepEqual(s.csv('excluded.csv').map((r) => [r.title, r.reason, r['decided by']]), [['Trial C', 'wrong population', 'suggestion'], ['Trial D', 'retracted', ''], ['A ghost study', 'no database record', '']]);
    const refs = s.read('references.md');
    assert.match(refs, /^\[1\] Müller A, Li B\. Trial A\. J Test\. 2021\. https:\/\/doi\.org\/10\.1\/med-1 PMID: 1 \(preprint\)$/m);
    assert.match(refs, /^\[2\] .*\(abstract only\)$/m);
    assert.match(refs, /^\[3\] .*Trial F.*\(supplied by user\)$/m);
    assert.doesNotMatch(refs, /Trial [CDE]/);
    const log = s.read('search-log.md');
    assert.match(log, /\| Europe PMC \| a \\\| b \| 2026-12-25 \| 57 \| 5 \|/);
    assert.match(log, /\| web search \| one \\\| two \| 2026-12-26 \| 3 \| 1 \|/);
    assert.match(log, /\| reference lists \| .*\| 9 \| 2 \|/);
    assert.match(log, /A ghost study/);
    assert.match(log, /Found: 6\b.*Excluded: 2\b.*Included: 3\b/s);
  });

  test('reference numbers stay when tables runs again, a paper is added or one is dropped', async (t) => {
    const s = sandbox(t, { records: [record('MED-2', { text: 'abstract' }), record('MED-3', { status: 'candidate' })] });
    await s.run('tables');
    const state = s.state();
    state.records = { 'MED-1': record('MED-1'), ...state.records };
    state.records['MED-3'].status = 'included';
    s.put('review.json', state);
    await s.run('tables');
    await s.run('tables');
    assert.deepEqual(['MED-1', 'MED-2', 'MED-3'].map((id) => s.state().records[id].ref), [2, 1, 3]);
    assert.match(s.read('references.md'), /^\[1\] .*Trial B[\s\S]*^\[2\] .*Trial A[\s\S]*^\[3\] .*Trial C/m);
  });

  test('a refreshed database record keeps its reference number', async (t) => {
    const server = createServer((req, res) => res.end(JSON.stringify({ hitCount: 1, resultList: { result: [{ id: '1', source: 'MED', title: 'Trial A' }] } })));
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    t.after(() => server.close());
    const s = sandbox(t);
    await s.run('tables');
    const r = await s.run('search', { EPMC_BASE: `http://127.0.0.1:${server.address().port}` }, ['--query', 'x']);
    assert.equal(r.code, 0, r.err);
    assert.equal(s.state().records['MED-1'].ref, 1);
  });

  const problems = (out) => out.split('\n').filter((l) => /^line \d+:/.test(l));

  test('finish: a clean summary passes and prints the quota table last', async (t) => {
    const s = sandbox(t);
    const r = await s.finish(`# Quick evidence review: 2 drugs

## Findings 2021

The question is about adults ≥18 years.
1. Median survival was 49.4 months with drug vs. 24.0 months with placebo (p<0.001) [1].
2. Surgery alone gave 31.5 months (2021) [2].

- 120 patients were randomised in NCT01726452 and JCOG1109 [1].
- Grade 3 events occurred in NEO-X 2 [1].

| Study | Median |
|---|---|
| Trial A [1] | 49.4 |
| Trial B [2] | 31.5 |

The change was -3.2 points [1]. Both used 5-FU and CD8 staining [1-2].
From 1 search, 2 papers were found and 2 included.
`);
    assert.deepEqual(problems(r.out), [], r.out);
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /\| Antigravity quota left \| Before \| After \| Used \| Resets \|/);
    assert.match(r.out, /\| gemini weekly \| 95% \| 90% \| 5% \|/);
    assert.match(r.out.trim().split('\n').at(-1), /^\| claude/);
  });

  const AUDITED = `# Review

## Short answer
Survival was 49.4 months with drug [1]. Both trials
report survival [1, 2].

## Limits
A search found more.
`;
  const auditSandbox = async (t, replies, over) => {
    const s = sandbox(t, over);
    assert.equal((await s.run('tables')).code, 0);
    s.put('summary.md', AUDITED);
    const log = join(s.root, 'log.jsonl');
    const reply = (audit, more) => writeFileSync(join(s.root, 'replies.json'), JSON.stringify({ audit, ...more }));
    reply(replies);
    const env = { FAKE_LOG: log, FAKE_REPLIES: join(s.root, 'replies.json'), AGY_MODELS_SOURCE: here('../../antigravity-delegate/tests/catalog.json') };
    const audit = (more) => s.run('audit', { ...env, ...more });
    const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
    return { ...s, audit, reply, calls };
  };
  const judged = (number, verdict = 'supported', quote = 'randomly assigned 120 patients') => ({ number, verdict, reason: `because ${number}`, quote });
  const both = (first, second, omissions = []) => ({ statements: [first, second].filter(Boolean), omissions });
  // One reply serves every paper: quotes are from paper 1 only.
  const one = (statements, omissions) => ({ statements, omissions: omissions ?? [] });

  test('audit: every cited paper gets its sentences; only what is not plainly supported is printed', async (t) => {
    const omissions = Array.from({ length: 7 }, (_, i) => ({ what: `harm ${i}`, quote: i ? 'Grade 3 events were common' : 'nobody ever wrote this' }));
    const s = await auditSandbox(t, one([judged(1, 'overstated'), judged(2)], omissions), { papers: { 'MED-1': PAPER_1, 'MED-2': `${PAPER_2}\nrandomly assigned 120 patients` } });
    const r = await s.audit();
    assert.equal(r.code, 0, r.err); // verdicts and omissions are not failures
    const [a, b] = s.calls().sort((x, y) => x.paper.length === y.paper.length ? 0 : x.paper.startsWith('We randomly') ? -1 : 1);
    assert.equal(s.calls().length, 2);
    assert.match(a.prompt, /This paper is \[1\]/);
    assert.match(a.prompt, /1\. line 4, under "Short answer": Survival was 49\.4 months with drug \[1\]\.\n2\. line 4, under "Short answer": Both trials report survival \[1, 2\]\./);
    assert.match(a.prompt, /only its part/);
    assert.match(b.prompt, /abstract/);
    assert.doesNotMatch(b.prompt, /49\.4/);
    assert.match(r.out, /^line 4 \[1\]: overstated: because 1 Quote: "randomly assigned 120 patients"\n  Survival was 49\.4 months with drug \[1\]\.$/m);
    assert.doesNotMatch(r.out, /because 2/);
    assert.match(r.out, /^omission \[1\]: harm 0 Quote not found: "nobody ever wrote this"$/m);
    assert.match(r.out, /^omission \[1\]: harm 1 Quote: /m);
    assert.doesNotMatch(r.out, /harm 2/);
    assert.match(r.out, /^2 statement\(s\) checked/m);
  });

  test('audit: a bad quote is shown, "not in this paper" may have none, unchanged sentences are not judged again', async (t) => {
    const s = await auditSandbox(t, one([judged(1, 'supported', 'survival doubled with drug'), judged(2, 'not in this paper', '')]), { records: [record('MED-1'), record('MED-2', { text: 'none' })] });
    const r = await s.audit();
    assert.equal(r.code, 1);
    assert.match(r.out, /MED-2: failed: .*no text/);
    assert.match(r.out, /^line 4 \[1\]: supported: because 1 Quote not found: "survival doubled with drug"$/m);
    assert.match(r.out, /^line 4 \[1\]: not in this paper: because 2\n/m);
    s.put('summary.md', AUDITED.replace('report survival [1, 2]', 'report it [1]'));
    s.reply(one([judged(1, 'wrong')]));
    const again = await s.audit();
    assert.equal(again.code, 0, again.err);
    const { prompt } = s.calls()[1];
    assert.match(prompt, /1\. line 4.*report it/);
    assert.doesNotMatch(prompt, /\d\. line 4.*Survival was 49\.4/);
    assert.match(prompt, /Survival was 49\.4/);
    assert.match(again.out, /supported: because 1 Quote not found[\s\S]*wrong: because 1 Quote: /);
    await s.audit();
    assert.equal(s.calls().length, 2);
    s.put('papers/MED-1.txt', `${PAPER_1}\nnew text`);
    s.reply(one([judged(1), judged(2)]));
    const clean = await s.audit();
    assert.equal(s.calls().length, 3);
    assert.equal(clean.out.trim(), '2 statement(s) checked against 1 paper(s): no problems found');
  });

  test('audit: a removed sentence redoes the omissions; a stopped or failed run resumes', async (t) => {
    const s = await auditSandbox(t, one([judged(1), judged(2)]), { records: [record('MED-1'), record('MED-2', { text: 'none' })] });
    const low = await s.audit({ FAKE_GEMINI: '0.05' });
    assert.equal(low.code, 1);
    assert.match(low.out, /MED-1: not started: Gemini quota.*run audit again later/);
    s.reply(one([judged(1)]));
    assert.match((await s.audit()).out, /MED-1: failed: the worker did not judge every statement/);
    s.reply(one([judged(1), judged(2)]));
    await s.audit();
    assert.equal(s.calls().length, 2);
    s.put('summary.md', '# Review\n\n## Short answer\nSurvival was 49.4 months with drug [1].\n');
    s.reply(one([]));
    assert.equal((await s.audit()).code, 0);
    assert.equal(s.calls().length, 3);
  });

  test('finish: says whether the present sentences were audited and which papers are never cited', async (t) => {
    const s = await auditSandbox(t, one([judged(1)]), { records: [record('MED-1'), record('MED-2', { text: 'abstract' })] });
    await s.run('tables');
    s.summary('# R\n\nSurvival was 49.4 months [1].\n');
    const before = await s.run('finish');
    assert.equal(before.code, 0, before.out);
    assert.match(before.out, /^audit: not run on the present sentences of \[1\]/m);
    assert.match(before.out, /^not cited in summary\.md: \[2\] MED-2$/m);
    await s.audit();
    assert.match((await s.run('finish')).out, /^audit: run on the present sentences$/m);
    s.summary('# R\n\nMedian survival was 49.4 months [1].\n');
    assert.match((await s.run('finish')).out, /^audit: not run/m);
  });

  test('finish: unknown citations and unsupported numbers, all at once, with line and text', async (t) => {
    const s = sandbox(t);
    const r = await s.finish(`# Review

Survival was 99.9 months [1].
See also [9].
Median survival was 31.5 months [1].
The p value was 0.001 [1] and the threshold <0.05 [1].
The change was 3.2 points [1].
Grade 4 toxicity was seen [1].
Survival was
49.4 vs. 77 months
with drug [1].
- 49.4 months was the median [2].
- A median of 31.5 mo. in that arm was seen [1].
`);
    assert.equal(r.code, 1);
    assert.match(r.err, /^research: .*9 problem.*\n$/);
    const found = problems(r.out);
    assert.match(found[0], /^line 3: 99\.9 .*"Survival was 99\.9 months \[1\]\."/);
    assert.match(found[1], /^line 4: \[9\] has no reference/);
    assert.match(found[2], /^line 5: 31\.5 /);
    assert.match(found[3], /^line 6: 0\.001, <0\.05 /);
    assert.match(found[4], /^line 7: 3\.2 /);
    assert.match(found[5], /^line 8: 4 /);
    assert.match(found[6], /^line 9: 77 /);
    assert.match(found[7], /^line 12: 49\.4 /);
    assert.match(found[8], /^line 13: 31\.5 /);
    assert.match(r.out, /\| Antigravity quota left \| Before \| After \|/);
  });

  test('finish: a table that cannot be written is named, and the summary is still checked', async (t) => {
    const s = sandbox(t);
    await s.finish('# R\n\nFollow-up was 61 months [1].\n');
    rmSync(join(s.dir, 'evidence.csv'));
    mkdirSync(join(s.dir, 'evidence.csv'));
    const r = await s.run('finish');
    assert.equal(r.code, 1);
    assert.match(r.out, /evidence\.csv could not be written \(E\w+\): close it/);
    assert.match(r.out, /^line 3: .*61/m);
    assert.match((await s.run('tables')).err, /evidence\.csv could not be written/);
  });

  test('finish: rechecks the forms, so a stale ok flag supports nothing', async (t) => {
    const s = sandbox(t, { forms: { 'MED-1': form({ follow_up: fact('61 months', 'follow-up was 61 months') }), 'MED-2': form2() } });
    const r = await s.finish('# R\n\nFollow-up was 61 months [1].\n');
    assert.equal(r.code, 1);
    assert.match(problems(r.out)[0], /^line 3: 61 /);
  });

  test('finish: a paper with nothing verified cannot alone carry numbers', async (t) => {
    const s = sandbox(t, { forms: { 'MED-1': form() } });
    const bad = await s.finish('# R\n\nA 2021 trial of adults ≥18 reported this [2].\n');
    assert.equal(bad.code, 1);
    assert.match(problems(bad.out)[0], /^line 3: \[2\] .*not extracted or UNVERIFIED/);
    s.summary('# R\n\nTwo trials from 2021 agree [1][2].\nTrial B had no numbers [2].\n');
    assert.equal((await s.run('finish')).code, 0);
  });

  test('finish: the review may not call itself systematic, but may cite systematic reviews', async (t) => {
    const s = sandbox(t);
    const bad = await s.finish('# A systematic review of drugs\n\nText.\n');
    assert.equal(bad.code, 1);
    assert.match(problems(bad.out)[0], /^line 1: .*systematic/);
    s.summary('# Quick review (not a systematic review)\n\n## Evidence\n\nOne systematic review agrees [1].\n');
    assert.equal((await s.run('finish')).code, 0);
  });

  test('finish: missing summary fails, unreadable quota alone does not', async (t) => {
    const s = sandbox(t);
    await s.run('tables');
    const none_ = await s.run('finish');
    assert.equal(none_.code, 1);
    assert.match(none_.out, /summary\.md/);
    assert.match(none_.out, /\| Antigravity quota left \| Before \| After \|/);
    s.summary('# R\n\nNothing to add.\n');
    const r = await s.run('finish', { FAKE_GEMINI: 'unreadable' });
    assert.equal(r.code, 0, r.err);
    assert.match(r.out.trim(), /quota unavailable$/);
    assert.equal(existsSync(join(s.dir, 'summary.md')), true);
  });

  // Trial A [1] has 49.4, Trial B [2] has 31.5; each case is one summary and the line problems it must give.
  const check = async (t, body, expected, over) => {
    const s = sandbox(t, over);
    const r = await s.finish(`# R\n\n${body}\n`);
    const found = problems(r.out);
    assert.equal(found.length, expected.length, `${body}\n${r.out}`);
    expected.forEach((e, i) => assert.match(found[i], e, body));
  };

  test('finish: a number of the question does not back a cited sentence', async (t) => {
    await check(t, 'The trial enrolled adults ≥18 [1].', [/: ≥18 in no verified fact of \[1\]/]);
    await check(t, 'The question names adults ≥18 years.', []);
  });

  test('finish: a heading holds no citation and no result', async (t) => {
    await check(t, '### Survival was 99.9 months with drug [1]', [/^line 3: .*heading.*move this into a sentence/]);
    await check(t, '## Survival 77 months', [/^line 3: .*move this into a sentence/]);
    await check(t, '## Drug is better [1]', [/move this into a sentence/]);
    await check(t, '## 3. Adults ≥18 years\n### NEO-X 2 and grade 3 (2021)\n## Review: a', []);
  });

  test('finish: the reference list holds the entries of references.md', async (t) => {
    const s = sandbox(t);
    await s.run('tables');
    const [one, two] = s.read('references.md').split('\n\n').slice(1).map((e) => e.trim());
    const body = '# R\n\nSurvival was 49.4 months [1].\n';
    const finish = async (text) => { s.put('summary.md', text); return s.run('finish'); };
    const wrapped = await finish(`${body}\n## References\n\n- ${one.replace('. J Test', '.\n  J  Test')}, p. 4\n${two}\n`);
    assert.equal(wrapped.code, 0, wrapped.out);
    const none_ = await finish(body);
    assert.equal(none_.code, 1);
    assert.match(none_.out, /no References section/);
    const bad = await finish(`${body}\n## References\n\n[1] Smith J. Another paper entirely. Lancet. 1999.\n\n[7] Invented.\n`);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /^line 7: \[1\] differs from its entry in references\.md/m);
    assert.match(bad.out, /^line 9: \[7\] is no included paper/m);
    const missing = await finish(`${body}\n## References\n\n${two}\n`);
    assert.match(missing.out, /\[1\] is cited but has no entry under References/);
  });

  test('studies.md: results that are not the primary outcome are there too', async (t) => {
    const [primary] = form().results;
    const results = [primary, { ...primary, outcome: 'Response', main: false }];
    const s = sandbox(t, { forms: { 'MED-1': form({ results }), 'MED-2': form2() } });
    await s.run('tables');
    assert.match(s.read('studies.md'), /^- Result \(primary\): Survival, [^\n]*\n- Result: Response, /m);
  });

  test('finish: rebuilds the files, so none is stale', async (t) => {
    const s = sandbox(t);
    assert.equal((await s.run('tables')).code, 0);
    s.summary('# R\n\nIt had 120 patients [1].\n');
    const changed = form({ follow_up: fact('61 months', 'follow-up was 61 months') });
    changed.results[0].finding = fact('24.0 months', '24.0 months with placebo');
    s.put('extract/MED-1.json', changed);
    s.put('evidence.csv', 'old');
    assert.equal((await s.run('finish')).code, 0);
    assert.equal(s.csv('evidence.csv')[0].finding, '24.0 months');
    assert.match(s.read('studies.md'), /24\.0 months/);
  });

  test('finish: lists audit findings that are still open', async (t) => {
    const s = await auditSandbox(t, one([judged(1, 'wrong'), judged(2, 'supported', 'nobody ever wrote this')]), { records: [record('MED-1'), record('MED-2', { text: 'none' })] });
    s.summary('# R\n\nSurvival was 49.4 months [1]. The trial had 120 patients [1].\n');
    await s.audit();
    const r = await s.run('finish');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^audit finding still open, line 3 \[1\]: wrong$/m);
    assert.match(r.out, /^audit finding still open, line 3 \[1\]: supported, quote not found$/m);
    s.summary('# R\n\nThe trial had 120 randomised patients [1].\n');
    assert.doesNotMatch((await s.run('finish')).out, /still open/);
  });

  test('finish: names the sentences that cite nothing, outside Question, Limits and References', async (t) => {
    const s = sandbox(t);
    const r = await s.finish(`# Review

## Question
Does the drug work?

## Short answer
The drug does not prolong survival and is dangerous.

| Study | Verdict |
|---|---|
| Trial A | harmful |

## Limits
One search only.
### Missing data
Some tables are images.
`);
    assert.equal(r.code, 0, r.out);
    assert.deepEqual(r.out.split('\n').filter((l) => l.startsWith('not cited, so')), ['not cited, so not audited: line 7: "The drug does not prolong survival and is dangerous."', 'not cited, so not audited: line 11: "| Trial A | harmful |"']);
    assert.match(r.out, /^audit: nothing cited$/m);
  });

  test('audit: two answers for one statement are none', async (t) => {
    const s = await auditSandbox(t, one([judged(1), judged(1, 'wrong'), judged(2)]));
    assert.match((await s.audit()).out, /MED-1: failed: the worker did not judge every statement/);
  });

  test('finish: a sentence ends at a full stop whatever comes next', async (t) => {
    for (const next of ['pCR favoured drug [2].', 'mRNA was measured [2].', '≥ half responded [2].', '[2] agreed.', '"so" did others [2].']) {
      await check(t, `Survival was 31.5 months [1]. ${next}`, [/^line 3: 31\.5 in no verified fact of \[1\]/]);
    }
    await check(t, 'Survival was 31.5 months [1]. p<0.001 was seen [2].', [/: 31\.5 /, /: <0\.001 in no verified fact of \[2\]/]);
    await check(t, 'Survival was 49.4 months. [1] Surgery gave 31.5 months. [2]\nBoth vs. 120 patients (e.g. 49.4 months) [1].', []);
    await check(t, 'Survival was 31.5 months. [2] agreed on that.', [/: 31\.5 needs a citation/]);
  });

  test('finish: table rows without leading pipes do not share citations', async (t) => {
    await check(t, 'Study | Median\n---|---\nTrial A [1] | 31.5\nTrial B [2] | 49.4', [/^line 5: 31\.5 /, /^line 6: 49\.4 /]);
  });

  test('finish: an uncited sentence may hold only question numbers and review counts', async (t) => {
    await check(t, 'In adults ≥18, 2 papers came from 1 search.', []);
    await check(t, 'Median survival was 49.4 months in 2021.', [/: 49\.4, 2021 needs a citation/]);
    await check(t, 'Grade 3 events were common.', [/: 3 needs a citation/]);
  });

  test('finish: % belongs to its number', async (t) => {
    const forms = { 'MED-1': form({ follow_up: fact('55 patients', 'of whom 55 patients'), funding: fact('5–10% and 70 %', 'in 5–10% and 70 % of cases') }), 'MED-2': form2() };
    const papers = { 'MED-1': `${PAPER_1}\nof whom 55 patients\nin 5–10% and 70 % of cases`, 'MED-2': PAPER_2 };
    const over = { forms, papers };
    await check(t, 'It was 55% [1].', [/: 55% \(found without %\) in no verified fact of \[1\]/], over);
    await check(t, 'It was 55 percent [1].', [/: 55% \(found without %\)/], over);
    await check(t, 'It was 70 patients [1].', [/: 70 \(found only with %\)/], over);
    await check(t, 'It was 5 [1].', [/: 5 \(found only with %\)/], over);
    await check(t, 'It was 55 [1], 5% to 10 % [1], 5-10% [1] and 70% [1].', [], over);
  });

  test('finish: raw text backs only grades, stages and trial names', async (t) => {
    const papers = { 'MED-1': `${PAPER_1}\nDFS 24 months. ORR 40 overall. arm 7. CROSS 4 trial. FAST 6 protocol. Stage 3 disease. CROSS 9 months.`, 'MED-2': PAPER_2 };
    const over = { papers, records: [record('MED-1', { group: 'CROSS' }), record('MED-2', { text: 'abstract' })] };
    for (const [body, n] of [['DFS 24 months was seen [1].', 24], ['ORR 40 was seen [1].', 40], ['In arm 7 it rose [1].', 7], ['FAST 6 was used [1].', 6], ['CROSS 9 months was seen [1].', 9]]) {
      await check(t, body, [new RegExp(`: ${n} in no verified fact`)], over);
    }
    await check(t, 'Stage 3 patients in CROSS 4 and NEO-X 2 had grade 3 events [1].', [], over);
  });

  test('finish: ">" is a comparator unless the block began as a quotation', async (t) => {
    const forms = { 'MED-1': form({ follow_up: fact('90%', 'response in 90% overall') }), 'MED-2': form2() };
    const over = { forms, papers: { 'MED-1': `${PAPER_1}\nresponse in 90% overall`, 'MED-2': PAPER_2 } };
    await check(t, 'Response was seen in\n> 90% of patients [1].', [/: >90% /], over);
    await check(t, '> Response was seen in 90% [1].\n> It was 90% [1].\n\n> 90% responded [1].', [], over);
  });
});
