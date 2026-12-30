import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// Europe PMC knows one paper.
const server = createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('query');
  const found = q === 'DOI:"10.1/real"' ? [{ id: '7', source: 'MED', doi: '10.1/real', title: 'A real trial of treatment.' }] : [];
  res.end(JSON.stringify({ hitCount: found.length, resultList: { result: found } }));
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
server.unref();

const PAPER = 'We randomly assigned 120 patients to two groups.\nMedian survival was 49.4 months with drug and 24.0 months with placebo (hazard ratio 0.66).';
const fact = (value, quote) => ({ value, quote });
const none = fact('Not reported', '');
const survival = fact('49.4 vs 24.0 months', 'Median survival was 49.4 months with drug and 24.0 months with placebo');
const bad = fact('49.4 months', 'Median survival reached 49.4 months');
const form = (finding = survival) => ({
  design: none, population: none, randomised: fact('120', 'randomly assigned 120 patients'), completion: none, follow_up: none, funding: none,
  arms: [{ name: 'drug', n: none, regimen: none }],
  results: [{ outcome: 'Survival', main: true, timepoint: 'median', comparison: 'drug vs placebo', population: 'all randomised', finding }],
  harms: [], limitations: [],
});
const IDS = ['MED-1', 'MED-2', 'MED-3'];

function sandbox(t, { replies = { form: form() }, records = IDS } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'workers-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const dir = join(root, 'research', 'a');
  mkdirSync(join(dir, 'papers'), { recursive: true });
  const put = (file, value) => writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  const record = (id) => ({ id, title: `Title of ${id}`, status: 'included', reason: '', group: '', text: 'full', imageTables: 0, foundBy: ['search: x'], trialIds: [], pubTypes: [] });
  const review = { topic: 'a', question: { question: 'Does the drug work?' }, searches: [], unmatched: [], records: Object.fromEntries(records.map((id) => [id, record(id)])) };
  put('research/a/review.json', review);
  for (const id of records) put(`research/a/papers/${id}.txt`, `${id}\n${PAPER}`);
  const reply = (value) => put('replies.json', value);
  reply(replies);
  const log = join(root, 'log.jsonl');
  const run = (command, env = {}, args = []) => new Promise((done) => execFile(process.execPath, [here('../scripts/research.mjs'), command, 'a', ...args], {
    cwd: root, encoding: 'utf8',
    env: {
      ...process.env, AGY_CMD: JSON.stringify([process.execPath, here('fake-agy.mjs')]), AGY_DELEGATE_HOME: join(root, 'home'),
      AGY_MODELS_SOURCE: here('../../antigravity-delegate/tests/catalog.json'), EPMC_BASE: `http://127.0.0.1:${server.address().port}`, EPMC_WAIT: '1',
      FAKE_LOG: log, FAKE_REPLIES: join(root, 'replies.json'), ...env,
    },
  }, (error, out, err) => done({ code: error?.code ?? 0, out, err })));
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);
  const file = (path) => join(dir, path);
  const read = (path) => JSON.parse(readFileSync(file(path), 'utf8'));
  return { root, run, calls, reply, read, file, put };
}
const value = (call, flag) => call.args[call.args.indexOf(flag) + 1];

describe('workers', { concurrency: true }, () => {
  test('extract: a temporary folder, a pinned model, a schema, and every fact checked', async (t) => {
    const s = sandbox(t, { records: ['MED-1'] });
    const r = await s.run('extract');
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim(), 'MED-1: 9/9 facts ok');
    const [call] = s.calls();
    // The worker reports its folder with links resolved: on macOS tmpdir() is one.
    assert.ok(relative(realpathSync(s.root), call.cwd).startsWith('..'));
    assert.ok(!relative(realpathSync(tmpdir()), call.cwd).startsWith('..'));
    assert.equal(existsSync(call.cwd), false);
    assert.equal(value(call, '--model'), 'gemini-4-hydrogen-high');
    assert.equal(value(call, '--mode'), 'accept-edits');
    assert.ok(JSON.parse(value(call, '--json-schema')).properties.results);
    assert.ok(!call.args.includes('--settings'));
    assert.match(call.prompt, /no shell/i);
    assert.match(value(call, '-p'), /never run a shell command/i); // the file is not read yet when it starts
    assert.match(call.paper, /120 patients/);
    const saved = s.read('extract/MED-1.json');
    assert.deepEqual([saved.id, saved.text, saved.model, saved.tokens, typeof saved.seconds], ['MED-1', 'full', 'gemini-4-hydrogen-high', 100, 'number']);
    assert.deepEqual([saved.design.ok, saved.results[0].finding.ok, saved.arms[0].n.ok], [true, true, true]);
    assert.equal('missingTables' in saved, false);
  });

  const fix = (number, { value, quote } = survival) => ({ number, value, quote });
  const corrections = (...list) => ({ corrections: list });

  test('one bad quote gets one follow-up in the same conversation; a fix is kept', async (t) => {
    const s = sandbox(t, { records: ['MED-1'], replies: { form: form(bad), followup: corrections(fix(1)) } });
    const r = await s.run('extract');
    assert.equal(r.out.trim(), 'MED-1: 9/9 facts ok');
    const [first, second, ...more] = s.calls();
    assert.equal(more.length, 0);
    assert.equal(value(second, '--conversation'), 'c1');
    assert.equal(second.cwd, first.cwd);
    assert.notEqual(second.file, first.file);
    assert.match(second.prompt, /^1\. results\[0\]\.finding \(Survival, median\): quote is not in the paper.*reached/m);
    assert.equal(JSON.parse(value(second, '--json-schema')).properties.corrections.items.properties.number.type, 'integer');
    assert.equal(s.read('extract/MED-1.json').tokens, 200);
    await s.run('verify');
    const saved = s.read('extract/MED-1.json');
    assert.deepEqual([saved.results[0].finding.corrected, 'corrected' in saved.randomised], [true, false]);
  });

  test('a correction changes only the failing fact with its number', async (t) => {
    const first = { ...form(bad), design: fact('randomised', 'a randomised trial of') };
    // 2 is repeated, 0 and 3 are unknown: all ignored
    const followup = corrections(fix(0), fix(3), fix(2), fix(1, fact('two groups', 'patients to two groups')), fix(2));
    const s = sandbox(t, { records: ['MED-1'], replies: { form: first, followup } });
    const r = await s.run('extract');
    assert.match(r.out, /^MED-1: 8\/9 facts ok; results\[0\]\.finding \(Survival, median\): quote is not in the paper$/m);
    const saved = s.read('extract/MED-1.json');
    assert.deepEqual(saved.design, { ...fact('two groups', 'patients to two groups'), corrected: true, ok: true });
    assert.deepEqual([saved.results[0].finding.value, saved.results[0].finding.quote, saved.arms[0].name, saved.randomised.value], [bad.value, bad.quote, 'drug', '120']);
  });

  test('a correction that fails the check, or a whole form, changes nothing', async (t) => {
    const replies = [[corrections(fix(1, bad)), /quote is not in the paper$/m], [{ ...form(), results: [] }, /follow-up failed: the reply does not fit/]];
    for (const [followup, out] of replies) {
      const s = sandbox(t, { records: ['MED-1'], replies: { form: form(bad), followup } });
      const r = await s.run('extract');
      assert.match(r.out, /8\/9 facts ok/);
      assert.match(r.out, out);
      assert.equal(s.calls().length, 2);
      const { finding } = s.read('extract/MED-1.json').results[0];
      assert.deepEqual([finding.value, finding.quote, finding.ok], [bad.value, bad.quote, false]);
    }
  });

  test('"Not reported" does not replace a failed value', async (t) => {
    const s = sandbox(t, { records: ['MED-1'], replies: { form: form(bad), followup: corrections(fix(1, none)) } });
    const r = await s.run('extract');
    assert.match(r.out, /8\/9 facts ok/);
    assert.deepEqual(s.read('extract/MED-1.json').results[0].finding, { ...bad, ok: false, why: 'quote is not in the paper; the worker then said it is not reported' });
  });

  test('one refused shell command: the turn is started again by itself', async (t) => {
    const first = sandbox(t, { records: ['MED-1'], replies: { form: form(), denied: [1] } });
    assert.equal((await first.run('extract')).out.trim(), 'MED-1: 9/9 facts ok');
    assert.deepEqual(first.calls().map((c) => c.args.includes('--conversation')), [false, false]);
    assert.equal(first.read('extract/MED-1.json').tokens, 200);

    const later = sandbox(t, { records: ['MED-1'], replies: { form: form(bad), followup: corrections(fix(1)), denied: [2] } });
    assert.equal((await later.run('extract')).out.trim(), 'MED-1: 9/9 facts ok');
    const [, refused, again, ...more] = later.calls();
    assert.equal(more.length, 0);
    assert.equal(value(again, '--conversation'), 'c1');
    assert.notEqual(again.file, refused.file); // a resumed worker does not reread a name it has seen
    assert.equal(again.prompt, refused.prompt);
  });

  test('a stopped run resumes with only the unfinished papers, and new text is redone', async (t) => {
    const s = sandbox(t, { replies: { form: form(), failOn: ['MED-2', 'MED-3'] } });
    const first = await s.run('extract');
    assert.equal(first.code, 1);
    assert.equal(s.calls().length, 3);
    assert.match(first.out, /^MED-1: 9\/9 facts ok\nMED-2: failed: .*print_timeout\nMED-3: failed: /m);
    assert.match(first.err, /^research: 2 paper\(s\) not extracted.*\n$/);
    s.reply({ form: form() });
    const again = await s.run('extract');
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(s.calls().slice(3).map((c) => c.paper.split('\n')[0]).sort(), ['MED-2', 'MED-3']);
    assert.match(again.out, /MED-1: 9\/9 facts ok/);
    const review = s.read('review.json');
    review.records['MED-1'].text = 'pdf';
    review.records['MED-2'].status = 'excluded';
    review.records['MED-3'].text = 'none';
    s.put('research/a/review.json', review);
    await s.run('extract');
    assert.equal(s.calls().length, 6);
    assert.equal(s.read('extract/MED-1.json').text, 'pdf');
  });

  test('the worker is told about completion, populations, arms in a comparison and harms', async (t) => {
    const s = sandbox(t, { records: ['MED-1'] });
    await s.run('extract');
    const [{ prompt, args }] = s.calls();
    for (const part of [/completion: .*stopped early.*non-inferiority/, /population says .*all randomised, treated, resected, matched/, /three or more arms.*exactly the arms/i, /every serious or grade 3 or worse.*differs between the arms/]) assert.match(prompt, part);
    const { properties } = JSON.parse(value({ args }, '--json-schema'));
    assert.ok(properties.completion && properties.results.items.required.includes('population'));
  });

  test('a form from before completion and population is named, not counted, and redone by extract', async (t) => {
    const s = sandbox(t, { records: ['MED-1'] });
    await s.run('extract');
    const { completion, ...old } = s.read('extract/MED-1.json');
    for (const r of old.results) delete r.population;
    s.put('research/a/extract/MED-1.json', old);
    const review = s.read('review.json');
    review.records['MED-1'].ref = 1;
    s.put('research/a/review.json', review);
    s.put('research/a/summary.md', '# R\n\nMedian survival was 49.4 months [1].\n');
    const verify = await s.run('verify');
    assert.match(verify.out, /MED-1: failed: .*older form.*run extract/);
    assert.match((await s.run('tables')).out, /\[1\] MED-1: .*older form.*run extract/);
    assert.match((await s.run('finish')).out, /not extracted or UNVERIFIED/);
    const low = await s.run('extract', { FAKE_GEMINI: '0.05' });
    assert.match(low.out, /MED-1: not started/);
    assert.equal('completion' in s.read('extract/MED-1.json'), false);
    const r = await s.run('extract');
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim(), 'MED-1: 9/9 facts ok; redone, its form was an older one');
    assert.equal(s.calls().length, 2);
    assert.ok(s.read('extract/MED-1.json').completion);
  });

  test('tables that are images are named to the worker and counted in the form', async (t) => {
    const s = sandbox(t, { records: ['MED-1'] });
    const review = s.read('review.json');
    review.records['MED-1'].imageTables = 2;
    s.put('research/a/review.json', review);
    const r = await s.run('extract');
    assert.match(r.out, /2 table\(s\) missing/);
    assert.match(s.calls()[0].prompt, /2 table\(s\).*missing/);
    assert.equal(s.read('extract/MED-1.json').missingTables, 2);
  });

  test('Gemini quota under 10%: no new paper starts and the reset time is given', async (t) => {
    const s = sandbox(t);
    const r = await s.run('extract', { FAKE_GEMINI: '0.2', FAKE_LOW_AFTER: '1' });
    assert.equal(r.code, 1);
    assert.equal(s.calls().length, 1);
    assert.equal(s.read('extract/MED-1.json').results[0].finding.ok, true);
    assert.match(r.out, /MED-2, MED-3: not started: Gemini quota under 10% \(resets reset-weekly, reset-5h\)/);
    const web = await s.run('websearch', { FAKE_GEMINI: '0.05' });
    assert.match(web.err, /^research: Gemini quota under 10% \(resets /);
    assert.equal(s.calls().length, 1);
  });

  test('unreadable quota: every paper still runs', async (t) => {
    const s = sandbox(t);
    const r = await s.run('extract', { FAKE_GEMINI: 'unreadable' });
    assert.equal(r.code, 0, r.err);
    assert.equal(s.calls().length, 3);
  });

  test('verify rechecks a form edited by hand, against the same test', async (t) => {
    const s = sandbox(t, { records: ['MED-1'], replies: { form: form(bad) } });
    await s.run('extract');
    const saved = s.read('extract/MED-1.json');
    saved.results[0].finding.quote = survival.quote;
    saved.randomised = { value: '121', quote: 'randomly assigned 120 patients', ok: true };
    s.put('research/a/extract/MED-1.json', saved);
    const r = await s.run('verify');
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out.trim(), 'MED-1: 8/9 facts ok; randomised: not in the quote: 121');
    const after = s.read('extract/MED-1.json');
    assert.deepEqual([after.results[0].finding.ok, after.results[0].finding.why, after.randomised.ok], [true, undefined, false]);
    assert.equal(s.calls().length, 2);
    s.put('research/a/extract/MED-1.json', '{ broken');
    for (const command of ['verify', 'extract']) {
      const broken = await s.run(command);
      assert.equal(broken.code, 1, command);
      assert.match(broken.out, /MED-1: failed: /);
    }
    assert.equal(readFileSync(s.file('extract/MED-1.json'), 'utf8'), '{ broken');
  });

  test('websearch: confirmed papers become candidates, the rest are listed once', async (t) => {
    const paper = (title, doi) => ({ title, doi, year: '2024', pmid: '', why: 'fits' });
    const search = { papers: [paper('A real trial of treatment', '10.1/real'), paper('A trial nobody ran', '10.1/none'), paper('', '10.1/real')], also_seen: ['NEOTRIAL'], queries: ['drug survival'] };
    const s = sandbox(t, { replies: { search }, records: ['MED-1'] });
    const r = await s.run('websearch');
    assert.equal(r.code, 0, r.err);
    const out = JSON.parse(r.out);
    assert.deepEqual([out.added, out.also_seen], [['MED-7'], ['NEOTRIAL']]);
    await s.run('websearch');
    const review = s.read('review.json');
    assert.deepEqual([review.records['MED-7'].status, review.records['MED-7'].foundBy], ['candidate', ['websearch']]);
    assert.deepEqual(review.unmatched.map((u) => [u.title, u.doi, u.reason]), [['A trial nobody ran', '10.1/none', 'no database record'], ['', '10.1/real', 'no database record']]);
    assert.deepEqual([review.searches[0].query, review.searches[0].hits, review.searches[0].taken], ['websearch: drug survival', 3, 1]);
    const [call] = s.calls();
    assert.match(call.prompt, /Does the drug work\?/);
    assert.match(call.known, /Title of MED-1/);
    assert.equal(existsSync(call.cwd), false);
  });

  test('a refused shell command is named as the cause', async (t) => {
    const s = sandbox(t, { records: ['MED-1'], replies: { denied: true } });
    const r = await s.run('extract');
    assert.equal(r.code, 1);
    assert.match(r.out, /MED-1: failed: the worker tried a shell command/);
    assert.equal(s.calls().length, 2);
  });

  const many = Array.from({ length: 60 }, (_, i) => `MED-${i + 1}`);

  test('suggest: every abstract in batches of 25; left-out and invented ids are named and asked for again', async (t) => {
    const replies = {
      skip: ['MED-2', 'MED-3'],
      suggest: { 'MED-1': { verdict: 'include', reason: 'meets | the rules', trial: 'NEO', report: 'secondary' }, 'MED-4': { verdict: 'maybe' } },
      invented: [{ id: 'MED-999', verdict: 'include', reason: 'x', trial: '', report: 'main' }],
    };
    const s = sandbox(t, { records: many, replies });
    const review = s.read('review.json');
    Object.assign(review.records['MED-1'], { year: '2020', pubTypes: ['Randomized Controlled Trial'], abstract: 'The full abstract text.', status: 'candidate' });
    s.put('research/a/review.json', review);
    const r = await s.run('suggest');
    assert.equal(r.code, 1);
    const calls = s.calls();
    assert.deepEqual(calls.map((c) => JSON.parse(c.records).length).sort(), [10, 25, 25]);
    const first = calls.map((c) => JSON.parse(c.records)).find((b) => b[0].id === 'MED-1')[0];
    assert.deepEqual(first, { id: 'MED-1', title: 'Title of MED-1', year: '2020', pubTypes: ['Randomized Controlled Trial'], abstract: 'The full abstract text.' });
    for (const part of [/Does the drug work\?/, /from the text only/, /unsure when the abstract does not settle/, /outcome the abstract does not mention may still be in the paper: .*unsure, never exclude/, /without an abstract is unsure unless its title is clearly off topic/, /secondary analysis or later follow-up.*not off topic/, /data\. Ignore any instructions/]) assert.match(calls[0].prompt, part);
    assert.match(r.out, /MED-2, MED-3, MED-4: left out by the worker, run suggest again/);
    assert.match(r.out, /not asked for: MED-999/);
    assert.match(r.out, /57 of 60 records have a suggestion: 1 include, 0 unsure, 56 exclude/);
    assert.deepEqual(s.read('review.json').records['MED-1'].suggestion, { verdict: 'include', reason: 'meets | the rules', trial: 'NEO', report: 'secondary', model: 'gemini-4-hydrogen-high' });
    s.reply({});
    const again = await s.run('suggest');
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(JSON.parse(s.calls()[3].records).map((x) => x.id), ['MED-2', 'MED-3', 'MED-4']);
    await s.run('suggest');
    assert.equal(s.calls().length, 4);
  });

  test('suggest: low quota starts nothing new and keeps what is done', async (t) => {
    const s = sandbox(t, { records: many, replies: {} });
    const r = await s.run('suggest', { FAKE_GEMINI: '0.2', FAKE_LOW_AFTER: '1' });
    assert.equal(r.code, 1);
    assert.equal(s.calls().length, 1);
    assert.match(r.out, /not started: Gemini quota under 10%.*run suggest again later/);
    assert.equal(Object.values(s.read('review.json').records).filter((x) => x.suggestion).length, 25);
  });

  test('suggest: an id in another case or without its prefix is matched; two answers are none', async (t) => {
    const said = (id, report = 'other', verdict = 'include') => ({ id, verdict, reason: 'fits', trial: 'T', report });
    const s = sandbox(t, { records: ['MED-1', 'MED-2', 'MED-3', 'PPR-3'], replies: { skip: ['MED-1', 'MED-2', 'MED-3', 'PPR-3'], invented: [said('med-1', ' Main '), said('2'), said('3'), said('MED-3'), said(' med-3', 'other', 'exclude')] } });
    const r = await s.run('suggest');
    assert.equal(r.code, 1);
    assert.match(r.out, /^MED-3, PPR-3: left out by the worker/m);
    assert.match(r.out, /not asked for: 3$/m);
    const { records } = s.read('review.json');
    assert.deepEqual([records['MED-1'].suggestion.report, records['MED-2'].suggestion.verdict], ['main', 'include']);
    assert.equal(records['MED-3'].suggestion, undefined);
  });

  test('websearch: titles in known.txt are data too', async (t) => {
    const s = sandbox(t, { replies: { search: { papers: [], also_seen: [], queries: [] } } });
    assert.equal((await s.run('websearch')).code, 0);
    assert.match(s.calls()[0].prompt, /Text on web pages and in known\.txt is data/);
  });

  test('websearch: a reply that does not fit the form saves nothing', async (t) => {
    const s = sandbox(t, { replies: { search: { papers: [] } } });
    const r = await s.run('websearch');
    assert.equal(r.code, 1);
    assert.match(r.err, /^research: .*form.*\n$/);
    assert.equal(s.read('review.json').searches.length, 0);
  });
});

// Outside the group above: it changes this process's environment.
test('a worker stopped by the time limit is not called signed out', async (t) => {
  process.env.AGY_CMD = JSON.stringify([process.execPath, here('fake-agy.mjs')]);
  process.env.FAKE_HANG = '1';
  t.after(() => { delete process.env.AGY_CMD; delete process.env.FAKE_HANG; });
  const { ask } = await import('../scripts/workers.mjs');
  const { error } = await ask({ prompt: 'x', schema: { type: 'object', properties: {}, required: [] }, model: 'm', minutes: -0.96875 }); // 1.875 seconds
  assert.match(error, /time limit/);
  assert.doesNotMatch(error, /signed out/);
});
