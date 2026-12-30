import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { hostname, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const fixture = (name) => readFileSync(here(`fixtures/${name}`), 'utf8');
const RECORDS = JSON.parse(fixture('records.json'));
const REFERENCES = JSON.parse(fixture('references.json'));
const [OPEN, PAYWALLED, SECOND, RETRACTED, PREPRINT, BARE] = ['MED-35971840', 'MED-37634149', 'MED-42805715', 'MED-39702045', 'PPR-PPR1400658', 'MED-33749597'];
const words = (s) => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];

// Stand-in for Europe PMC. A plain query returns the records whose ids it names, or all of them for "all".
const seen = [];
const broken = new Set(); // paths that answer 500
const replies = new Map(); // paths that answer 200 with this instead
const meanwhile = new Map(); // paths that first run this, as another command would during the wait
let gate = null; // { size, held }: searches are answered together, once `size` of them wait
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  seen.push(decodeURIComponent(req.url.replaceAll('+', ' ')));
  meanwhile.get(url.pathname)?.();
  const send = (body, status = 200) => { res.writeHead(status); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  if (broken.has(url.pathname)) return send('boom', 500);
  if (replies.has(url.pathname)) return send(replies.get(url.pathname));
  if (url.pathname.endsWith('/references')) return send({ hitCount: 3, referenceList: { reference: url.searchParams.get('page') === '1' ? [...REFERENCES, { title: 'A book about coronary stents' }] : [] } });
  if (url.pathname.endsWith('/citations')) return send({ hitCount: 1, citationList: { citation: url.searchParams.get('page') === '1' ? [{ source: 'MED', id: '42805715', title: RECORDS[2].title }] : [] } });
  if (url.pathname === '/PMC9508991/fullTextXML') return send(fixture('fulltext.xml'));
  if (url.pathname !== '/search') return send('no', 404);
  const q = url.searchParams.get('query');
  let found;
  if (q.startsWith('DOI:')) found = RECORDS.filter((r) => q === `DOI:"${r.doi}"`);
  else if (q.startsWith('TITLE:')) found = RECORDS.filter((r) => words(q.slice(6)).every((w) => words(r.title).includes(w)));
  else if (q.includes('EXT_ID:')) found = RECORDS.filter((r) => q.includes(`EXT_ID:${r.id} AND SRC:${r.source}`));
  else found = q === 'all' ? RECORDS : RECORDS.filter((r) => q.split(' ').includes(r.id));
  const from = +(url.searchParams.get('cursorMark').replace('*', '') || 0);
  const to = from + Math.min(+url.searchParams.get('pageSize'), 4); // small pages, so the cursor is followed
  const answer = () => send({ hitCount: found.length, nextCursorMark: to < found.length ? String(to) : url.searchParams.get('cursorMark'), resultList: { result: found.slice(from, to) } });
  if (!gate) return answer();
  if (gate.held.push(answer) === gate.size) for (const held of gate.held.splice(0)) held();
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
server.unref();
process.env.EPMC_BASE = `http://127.0.0.1:${server.address().port}`;
process.env.EPMC_WAIT = '1';
const { search, confirm, linked } = await import('../scripts/europepmc.mjs');

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'research-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (args, env = {}, cwd = root) => new Promise((done) => execFile(process.execPath, [here('../scripts/research.mjs'), ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, AGY_CMD: JSON.stringify([process.execPath, here('../../antigravity-delegate/tests/fake-agy.mjs')]), AGY_DELEGATE_HOME: join(root, 'home'), ...env },
  }, (error, out, err) => {
    let json; try { json = JSON.parse(out); } catch { /* a table or an error */ }
    done({ code: error?.code ?? 0, out, err, json });
  }));
  const file = (name, content) => { writeFileSync(join(root, name), typeof content === 'string' ? content : JSON.stringify(content)); return name; };
  const state = () => JSON.parse(readFileSync(join(root, 'research', 'a', 'review.json'), 'utf8'));
  const start = () => run(['start', 'a', '--anywhere', '--question', file('q.json', { population: 'adults' })]); // the sandbox is a temporary folder
  const screen = (decisions) => run(['screen', 'a', '--decisions', file('d.json', decisions)]);
  const edit = (change) => { const s = state(); change(s); writeFileSync(join(root, 'research', 'a', 'review.json'), JSON.stringify(s)); };
  // What `suggest` would have saved; records not named here are suggested out.
  const suggest = (given = {}) => edit((s) => { for (const r of Object.values(s.records)) r.suggestion = { verdict: 'exclude', reason: 'single arm', trial: '', report: 'other', ...given[r.id] }; });
  // Includes these and excludes every other record, as fetch wants a decision on all of them.
  const decide = (...ids) => { suggest(); return screen(Object.keys(state().records).map((id) => (ids.includes(id) ? { id, include: true } : { id, include: false, reason: `other population: ${id}` }))); };
  const rest = (decisions) => run(['screen', 'a', '--decisions', file('d.json', decisions), '--rest']);
  return { root, run, file, state, start, screen, suggest, rest, decide, edit };
}

async function filled(t) {
  const s = sandbox(t);
  await s.start();
  await s.run(['search', 'a', '--query', 'all']);
  return s;
}

test('start: topic is checked, quota table printed, nothing overwritten', async (t) => {
  const s = sandbox(t);
  const q = s.file('q.json', { population: 'adults' });
  for (const bad of ['../x', 'A', '-a', 'a/b']) assert.equal((await s.run(['start', bad, '--anywhere', '--question', q])).code, 1, bad);
  const first = await s.start();
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^\| Antigravity quota left \| Before \| Resets \|/);
  assert.match(first.out, /\| gemini weekly \| 90% \|/);
  assert.doesNotMatch(first.out, /After/);
  assert.equal(readFileSync(join(s.root, 'research', 'a', '.gitignore'), 'utf8'), 'papers/\n');
  assert.deepEqual(s.state().question, { population: 'adults' });
  assert.equal(s.state().quotaBefore.gemini.weekly.left, 0.9);
  const again = await s.start();
  assert.equal(again.code, 1);
  assert.match(again.err, /^research: .*already exists.*\n$/);
});

test('start works without agy', async (t) => {
  const s = sandbox(t);
  const r = await s.run(['start', 'a', '--anywhere', '--question', s.file('q.json', {})], { AGY_CMD: '["no-such-agy-here"]' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /quota unavailable/);
  assert.equal(s.state().quotaBefore, null);
});

test('records, and a cut-off search is never silent', async () => {
  const { hits, records } = await search('all', 100);
  assert.equal(hits, 6);
  assert.equal(records.length, 6);
  const by = Object.fromEntries(records.map((r) => [r.id, r]));
  assert.equal(by[RETRACTED].retracted, true);
  assert.equal(by[PREPRINT].preprint, true);
  assert.deepEqual([by[OPEN].openAccess, by[PAYWALLED].openAccess], [true, false]);
  assert.deepEqual(by[PAYWALLED].trialIds, ['NCT03171311']);
  assert.doesNotMatch(by[PAYWALLED].abstract, /<h4>/);
  assert.match(by[PAYWALLED].abstract, /^Background\n/);
  assert.equal((await search('all', 2)).records.length, 2);
});

test('a raw "<" in an abstract is text, not a tag', async () => {
  RECORDS.push({ id: '1', source: 'MED', title: 'T', abstractText: '<h4>Results</h4>ratio was < 0.85 or > 1.18, <i>p</i> &lt; 0.001 at 10<sup>9</sup>/L' });
  try { assert.equal((await search('1', 1)).records[0].abstract, 'Results\nratio was < 0.85 or > 1.18, p < 0.001 at 10^9/L'); }
  finally { RECORDS.pop(); }
});

test('search: one record per paper, decisions survive, both numbers reported', async (t) => {
  const s = await filled(t);
  assert.equal((await s.screen([{ id: OPEN, include: true, reason: 'fits' }])).code, 0);
  const again = await s.run(['search', 'a', '--query', `${OPEN.slice(4)} ${PAYWALLED.slice(4)}`]);
  assert.equal(again.code, 0, again.err);
  assert.equal(Object.keys(s.state().records).length, 6);
  assert.equal(s.state().records[OPEN].foundBy.length, 2);
  assert.equal(s.state().records[OPEN].status, 'included');
  const cut = (await s.run(['search', 'a', '--query', 'all', '--max', '2'])).json;
  assert.deepEqual([cut.hits, cut.taken], [6, 2]);
  assert.match(cut.note, /6.*2/);
  const logged = s.state().searches.at(-1);
  assert.deepEqual([logged.query, logged.hits, logged.taken], ['all', 6, 2]);
  assert.match(logged.date, /^\d{4}-\d\d-\d\d$/);
});

test('confirm: DOI, then PubMed ID, then title; a different title is refused', async () => {
  const paper = RECORDS[1];
  assert.equal((await confirm({ title: paper.title, doi: `https://doi.org/${paper.doi.toUpperCase()}` })).id, PAYWALLED);
  assert.equal((await confirm({ title: paper.title, doi: '10.0/none', pmid: paper.pmid })).id, PAYWALLED);
  assert.equal((await confirm({ title: 'oct or angiography guidance for PCI in complex bifurcation lesions' })).id, PAYWALLED);
  assert.equal(await confirm({ title: RECORDS[0].title, doi: paper.doi, pmid: RECORDS[0].pmid }), null);
  assert.equal(await confirm({ title: 'A trial nobody ever ran', doi: '10.0/none', pmid: '999' }), null);
  await confirm({ title: 'He said "stop" \\ twice' });
  assert.ok(seen.at(-1).includes('TITLE:"He said \\"stop\\" \\\\ twice"'), seen.at(-1));
});

test('cited: references and citing papers, filtered by title before lookup', async (t) => {
  const s = await filled(t);
  const state = s.state();
  delete state.records[SECOND];
  writeFileSync(join(s.root, 'research', 'a', 'review.json'), JSON.stringify(state));
  const r = await s.run(['cited', 'a', '--paper', PAYWALLED, '--match', 'outcome,unrelated']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([r.json.listed, r.json.noId, r.json.titleNotMatched, r.json.taken], [4, 1, 2, 1]);
  assert.deepEqual(s.state().records[SECOND].foundBy, [`cited: ${PAYWALLED}`]);
  assert.equal((await s.run(['cited', 'a', '--paper', 'MED-0', '--match', 'x'])).code, 1);
});

test('list: compact text, trials first, newest first, filters and one paper in full', async (t) => {
  const s = await filled(t);
  s.edit((state) => {
    for (const r of Object.values(state.records)) Object.assign(r, { pubTypes: ['Journal Article'], title: `T ${r.id}`, year: '2020' });
    const set = (id, change) => Object.assign(state.records[id], change);
    set(OPEN, { pubTypes: ['Randomized Controlled Trial'], year: '2019', group: 'ESOPEC' });
    set(PAYWALLED, { title: 'A randomised comparison', year: '2024' });
    set(SECOND, { pubTypes: ['Clinical Trial, Phase III'], year: '2022' });
    set(RETRACTED, { title: 'A meta-analysis of randomized trials', year: '2018' });
    set(PREPRINT, { pubTypes: ['Systematic Review'], year: '2025' });
    set(BARE, { title: 'A non-randomised cohort', year: '2026' });
  });
  await s.screen([{ id: OPEN, include: true }]);
  const r = await s.run(['list', 'a']);
  assert.equal(r.code, 0, r.err);
  const lines = r.out.trim().split('\n');
  assert.equal(lines[0], 'page 1 of 1, 6 records: 5 candidate, 1 included, 0 excluded');
  assert.equal(lines[1], `same trial NCT03171311: ${PAYWALLED}, ${SECOND}`);
  assert.deepEqual(lines.slice(2).map((l) => l.split(' | ')[0]), [PAYWALLED, SECOND, OPEN, RETRACTED, BARE, PREPRINT]);
  assert.equal(lines[4], `${OPEN} | 2019 | RCT | open access | ESOPEC | included | T ${OPEN}`);
  assert.match(lines[5], /\| META \| retracted, open access \|/);
  assert.match(lines[6], /\| 2026 \| no abstract \| candidate \|/);
  assert.match(lines[7], /\| REVIEW \| preprint/);
  const some = (await s.run(['list', 'a', '--status', 'included'])).out;
  assert.ok(some.includes(OPEN) && !some.includes(`${BARE} |`), some);
  assert.equal((await s.run(['list', 'a', '--status', 'maybe'])).code, 1);
  const one = (await s.run(['list', 'a', '--paper', PAYWALLED])).out;
  assert.ok(one.includes(s.state().records[PAYWALLED].abstract) && one.includes('NCT03171311'), one);
});

test('list: pages that fit, no record split, titles shortened', async (t) => {
  const s = await filled(t);
  s.edit((state) => {
    for (let i = 0; i < 300; i++) state.records[`MED-${i}`] = { ...state.records[BARE], id: `MED-${i}`, title: `${i} ${'long '.repeat(60)}END`, trialIds: i < 2 ? ['NCT00000001'] : [] };
  });
  const first = (await s.run(['list', 'a', '--status', 'candidate'])).out;
  const total = +first.match(/^page 1 of (\d+), 306 records/)[1];
  assert.ok(total > 1);
  assert.equal(first.split('\n')[1].startsWith('same trial'), true);
  const rows = [];
  for (let page = 1; page <= total; page++) {
    const out = page === 1 ? first : (await s.run(['list', 'a', '--status', 'candidate', '--page', `${page}`])).out;
    assert.ok(out.length <= 25000, `page ${page}: ${out.length}`);
    assert.ok(out.startsWith(`page ${page} of ${total}, `), out.slice(0, 40));
    const lines = out.trim().split('\n');
    if (page < total) assert.equal(lines.pop(), `more: list a --page ${page + 1} --status candidate`);
    else assert.doesNotMatch(out, /^more:/m);
    rows.push(...lines.slice(1).filter((l) => !l.startsWith('same trial')));
  }
  assert.equal(new Set(rows.map((l) => l.split(' | ')[0])).size, 306);
  assert.equal(rows.length, 306);
  assert.ok(rows.every((l) => l.split(' | ').at(-1).length <= 160 && !l.includes('END')));
  for (const bad of ['0', `${total + 1}`, 'x']) assert.equal((await s.run(['list', 'a', '--page', bad])).code, 1, bad);
});

// Twelve randomised trials, MED-0 to MED-11.
async function trials(t) {
  const s = await filled(t);
  s.edit((state) => {
    for (let i = 0; i < 12; i++) state.records[`MED-${i}`] = { ...state.records[BARE], id: `MED-${i}`, pmid: `99${i}`, title: `Three-arm phase III trial comparing regimen ${i} with surgery alone`, trialIds: [`NCT0000000${i}`], pubTypes: ['Randomized Controlled Trial'] };
    state.records[BARE].pubTypes = [];
  });
  return s;
}
const no = (id, reason = 'single arm') => ({ id, include: false, reason });
const all = Array.from({ length: 12 }, (_, i) => `MED-${i}`);

test('screen: a trial without a suggestion may not share a reason, but leaves for one of its own', async (t) => {
  const s = await trials(t);
  const r = await s.screen([no('MED-0'), no(BARE)]);
  assert.equal(r.code, 1);
  assert.match(r.err, /nothing saved: 1 randomised trial\(s\) .*MED-0 .*\(no suggestion: run suggest a\).*reason of its own/);
  assert.equal(s.state().records[BARE].status, 'candidate');
  assert.equal((await s.screen([no(BARE)])).code, 0); // not a trial
  const own = await s.screen([no('MED-0', 'animals only, no patients enrolled')]);
  assert.equal(own.code, 0, own.err);
  assert.equal(s.state().records['MED-0'].status, 'excluded');
});

test('screen: where both readers say exclude, any number may share a reason', async (t) => {
  const s = await trials(t);
  s.suggest();
  const r = await s.screen(all.map((id) => no(id, 'secondary analysis of DELIVER')));
  assert.equal(r.code, 0, r.err);
  assert.equal(s.state().records['MED-11'].decidedBy, 'claude');
});

test('screen: where the readers disagree, a trial needs a reason of its own', async (t) => {
  const s = await trials(t);
  s.suggest({ 'MED-0': { verdict: 'include', reason: 'compares the two' }, 'MED-1': { verdict: 'unsure', reason: 'arms unclear' } });
  assert.equal((await s.screen([no('MED-2')])).code, 0);
  const title = s.state().records['MED-0'].title;
  // A title, an id or a number does not make a reason another one.
  for (const [a, b] of [['single arm', ' Single  ARM'], [`single arm: ${title}`, 'single arm (MED-1, PMID 991)'], ['single arm NCT00000000', 'single arm, 2019']]) {
    const r = await s.screen([no('MED-0', a), no('MED-1', b)]);
    assert.equal(r.code, 1, b);
    assert.match(r.err, /nothing saved: 2 randomised trial\(s\).*MED-0 Three-arm.*\(Gemini: include: compares the two\).*MED-1 .*\(Gemini: unsure: arms unclear\).*reason of its own/);
  }
  assert.equal(s.state().records['MED-0'].status, 'candidate');
  const ok = await s.screen([no('MED-0', 'no perioperative chemotherapy arm'), no('MED-1', 'no surgery')]);
  assert.equal(ok.code, 0, ok.err);
  // A later paper may not take a disputed trial's reason either.
  assert.match((await s.screen([no('MED-3', 'no surgery')])).err, /1 randomised trial\(s\).*MED-1 /);
  s.suggest({ 'MED-4': { verdict: 'include', report: 'secondary' }, 'MED-5': { verdict: 'unsure', report: 'protocol' } });
  const shared = await s.screen([no('MED-4', 'main report included'), no('MED-5', 'main report included')]);
  assert.equal(shared.code, 0, shared.err); // only the main report of a trial is protected
});

test('screen --rest: excludes what Gemini suggests out, names what still needs a decision', async (t) => {
  const s = await trials(t);
  s.suggest({ 'MED-0': { verdict: 'include', trial: 'DELIVER', report: 'main' }, 'MED-1': { verdict: 'unsure', trial: 'TOPGEAR' }, 'MED-2': { trial: 'PRESERVE', report: 'main' }, 'MED-3': { trial: 'ESOPEC' }, 'MED-4': { verdict: 'include', trial: 'Neo-AEGIS' } });
  s.edit((state) => { delete state.records['MED-5'].suggestion; });
  const r = await s.rest([{ id: 'MED-4', include: true }, { id: 'MED-6', include: true, group: 'deliver' }]);
  assert.equal(r.code, 0, r.err);
  const { records } = s.state();
  assert.deepEqual([records['MED-2'].status, records['MED-2'].reason, records['MED-2'].decidedBy], ['excluded', 'single arm', 'suggestion']);
  assert.deepEqual([records['MED-4'].decidedBy, records['MED-0'].status, records['MED-5'].status], ['claude', 'candidate', 'candidate']);
  assert.deepEqual(r.json.open.toDecide, ['MED-0', 'MED-1', 'MED-5']);
  assert.deepEqual(r.json.open.trialsNotCovered, ['TOPGEAR: MED-1', 'PRESERVE: MED-2']);
  assert.deepEqual(r.json.totals, { records: Object.keys(records).length, included: 2, excluded: Object.values(records).filter((x) => x.status === 'excluded').length });
  assert.equal(r.json.excludedBySuggestion, 12 - 5 + 6); // the other made-up trials and the six found ones
  await s.run(['search', 'a', '--query', 'all']);
  assert.equal(s.state().records[BARE].suggestion.verdict, 'exclude');
  assert.equal(s.state().records[BARE].decidedBy, 'suggestion');
});

test('list: suggested in first, then unsure, then out, each with a short reason and trial', async (t) => {
  const s = await filled(t);
  s.edit((state) => { for (const r of Object.values(state.records)) Object.assign(r, { pubTypes: [], title: `T ${r.id}` }); });
  s.suggest({ [BARE]: { verdict: 'include', reason: `meets | the\nrules ${'x'.repeat(200)}`, trial: 'NEO' }, [OPEN]: { verdict: 'unsure', reason: 'arms unclear' } });
  const lines = (await s.run(['list', 'a'])).out.trim().split('\n').filter((l) => / \| /.test(l));
  assert.deepEqual(lines.slice(0, 2).map((l) => l.split(' | ')[0]), [BARE, OPEN]);
  assert.match(lines[0], /\| in: meets \/ the rules x+\.\.\. \(NEO\) \| T /);
  assert.ok(lines[0].match(/in: (.*) \(NEO\)/)[1].length <= 80);
  assert.match(lines[1], /\| \?: arms unclear \| T /);
  assert.match(lines[2], /\| out: single arm \| T /);
});

test('screen: a reason must name a rule', async (t) => {
  const s = await filled(t);
  for (const reason of ['', 'Not directly relevant / lower priority for quick review', 'low priority', 'less  relevant', 'for this quick review']) {
    const r = await s.screen([{ id: BARE, include: false, reason }]);
    assert.equal(r.code, 1, reason);
    assert.match(r.err, /reason.*"single arm", "not oesophageal cancer", "no surgery"/);
  }
  assert.equal(s.state().records[BARE].status, 'candidate');
});

test('screen: says what is still open', async (t) => {
  const s = await filled(t);
  await s.run(['search', 'a', '--query', 'all', '--max', '2']);
  s.edit((state) => {
    state.searches.push({ query: 'websearch: q', hits: 3, taken: 1, also_seen: ['bifurcation', 'NEOTRIAL'] });
    state.searches.push({ query: 'references and citations of x', hits: 9, taken: 1 });
  });
  const r = await s.screen([{ id: BARE, include: false, reason: 'no surgery' }]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json.open.undecided, 5);
  assert.deepEqual(r.json.open.cutOff, [{ source: 'Europe PMC', query: 'all', hits: 6, taken: 2 }]);
  assert.match(r.json.open.toSeeTheRest, /same query.*Europe PMC up to 500, PubMed and ClinicalTrials\.gov up to 10000.*narrow/);
  assert.deepEqual(r.json.open.alsoSeenNotFound, ['NEOTRIAL']);
  await s.run(['search', 'a', '--query', 'all']);
  assert.equal((await s.screen([])).json.open.cutOff, undefined);
});

test('fetch: refuses while a record has no decision', async (t) => {
  const s = await filled(t);
  await s.screen([{ id: OPEN, include: true }]);
  for (const args of [['fetch', 'a'], ['fetch', 'a', '--paper', OPEN, '--file', s.file('mine.txt', 'Mine.')]]) {
    const r = await s.run(args);
    assert.equal(r.code, 1);
    assert.match(r.err, /5 record\(s\) have no decision/);
  }
  assert.equal(s.state().records[OPEN].text, null);
});

test('start: prints the review folder and refuses a temporary one', async (t) => {
  const s = sandbox(t);
  const q = s.file('q.json', {});
  const refused = await s.run(['start', 'a', '--question', q]);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /temporary folder.*project folder/);
  assert.ok(!existsSync(join(s.root, 'research')));
  const forced = await s.run(['start', 'a', '--question', q, '--anywhere']);
  assert.ok(forced.out.includes(join('research', 'a')) && forced.out.includes(basename(s.root)), forced.out);
  const project = mkdtempSync(here('project-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const fine = await s.run(['start', 'a', '--question', join(s.root, q)], {}, project);
  assert.equal(fine.code, 0, fine.err);
  assert.ok(fine.out.includes(join(basename(project), 'research', 'a')), fine.out);
});

test('screen: any rejection saves nothing', async (t) => {
  const s = await filled(t);
  const state = s.state();
  const extra = Array.from({ length: 30 }, (_, i) => `MED-${i}`);
  for (const id of extra) state.records[id] = { ...state.records[OPEN], id };
  writeFileSync(join(s.root, 'research', 'a', 'review.json'), JSON.stringify(state));
  const good = { id: BARE, include: false, reason: 'no data' };
  for (const [bad, why] of [
    [{ id: RETRACTED, include: true }, /retracted/],
    [{ id: 'MED-nope', include: true }, /unknown/],
    [{ id: OPEN, include: false, reason: ' ' }, /reason/],
  ]) {
    const r = await s.screen([good, bad]);
    assert.equal(r.code, 1);
    assert.match(r.err, why);
    assert.equal(s.state().records[BARE].status, 'candidate');
  }
  const over = await s.screen([...extra, OPEN].map((id) => ({ id, include: true })));
  assert.match(over.err, /30/);
  assert.equal(s.state().records[OPEN].status, 'candidate');
  const ok = await s.screen([...extra.map((id) => ({ id, include: true, group: 'g' })), good]);
  assert.equal(ok.code, 0, ok.err);
  assert.equal(s.state().records['MED-0'].group, 'g');
  assert.equal(s.state().records[BARE].reason, 'no data');
});

test('fetch: full, abstract, none; a failed download is retried and not called abstract-only', async (t) => {
  const s = await filled(t);
  await s.decide(OPEN, PAYWALLED, BARE);
  const paper = (id) => join(s.root, 'research', 'a', 'papers', `${id}.txt`);
  broken.add('/PMC9508991/fullTextXML');
  seen.length = 0;
  const failed = await s.run(['fetch', 'a']);
  assert.equal(failed.code, 1);
  assert.equal(seen.filter((u) => u.includes('fullTextXML')).length, 3);
  assert.match(failed.err, /run fetch again.*http:\/\/127\.0\.0\.1:\d+\/PMC9508991\/fullTextXML/);
  assert.equal(failed.json.failed[0].id, OPEN);
  assert.equal(s.state().records[OPEN].text, null);
  assert.ok(!existsSync(paper(OPEN)));
  assert.equal(s.state().records[PAYWALLED].text, 'abstract');
  broken.clear();
  const r = await s.run(['fetch', 'a']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual(r.json.full, [OPEN]);
  assert.deepEqual(r.json.abstract, [{ id: PAYWALLED, link: `https://doi.org/${RECORDS[1].doi}` }]);
  assert.deepEqual(r.json.none.map((p) => p.id), [BARE]);
  assert.deepEqual([OPEN, PAYWALLED, BARE].map((id) => s.state().records[id].text), ['full', 'abstract', 'none']);
  assert.match(readFileSync(paper(OPEN), 'utf8'), /ferritin level <100 ng\/mL/);
  assert.match(readFileSync(paper(PAYWALLED), 'utf8'), /^OCT or Angiography.*\nBackground\n/);
  assert.ok(!existsSync(paper(BARE)));
  assert.deepEqual(readdirSync(join(s.root, 'research', 'a')).sort(), ['.gitignore', 'papers', 'review.json']);
});

test('fetch --file: a supplied paper is stored and never overwritten', async (t) => {
  const s = await filled(t);
  const mine = s.file('mine.txt', 'Full paper the owner bought.');
  await s.decide();
  assert.equal((await s.run(['fetch', 'a', '--paper', PAYWALLED, '--file', mine])).code, 1); // not included yet
  await s.decide(PAYWALLED);
  assert.equal((await s.run(['fetch', 'a', '--paper', PAYWALLED, '--file', s.file('x.docx', 'x')])).code, 1);
  assert.equal((await s.run(['fetch', 'a', '--paper', PAYWALLED])).code, 1);
  const r = await s.run(['fetch', 'a', '--paper', PAYWALLED, '--file', mine]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual((await s.run(['fetch', 'a'])).json.pdf, [PAYWALLED]);
  assert.equal(s.state().records[PAYWALLED].text, 'pdf');
  assert.equal(readFileSync(join(s.root, 'research', 'a', 'papers', `${PAYWALLED}.txt`), 'utf8'), 'Full paper the owner bought.');
});

test('a 500 is retried twice, then reported with its address; help lists every command', async (t) => {
  broken.add('/search');
  seen.length = 0;
  try { await assert.rejects(search('all', 5), /500.*http:\/\/127\.0\.0\.1:\d+\/search\?query=all/); }
  finally { broken.clear(); }
  assert.equal(seen.length, 3);
  const help = (await sandbox(t).run([])).out;
  for (const c of ['start', 'search', 'cited', 'list', 'suggest', 'screen', '--rest', 'fetch', '--file']) assert.ok(help.includes(c), c);
});

test('fetch: without an article body it is abstract-only, never full', async (t) => {
  const s = await filled(t);
  await s.decide(OPEN);
  t.after(() => replies.clear());
  for (const reply of [
    '<article><front><article-meta><title-group><article-title>T</article-title></title-group><abstract><p>A</p></abstract></article-meta></front></article>',
    '<article><front/><body> </body><sub-article><body><p>A reply letter</p></body></sub-article></article>',
    '<html><body><p>Service temporarily unavailable</p></body></html>',
  ]) {
    replies.set('/PMC9508991/fullTextXML', reply);
    const r = await s.run(['fetch', 'a']);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([r.json.full, r.json.abstract.map((p) => p.id)], [[], [OPEN]], reply);
    assert.equal(s.state().records[OPEN].text, 'abstract');
  }
});

test('fetch: tables that are only images are counted and shown', async (t) => {
  const s = await filled(t);
  await s.decide(OPEN);
  t.after(() => replies.clear());
  const image = '<table-wrap id="T1"><label>Table 1.</label><graphic/></table-wrap>';
  replies.set('/PMC9508991/fullTextXML', `<article><body><p>Text</p>${image}<table-wrap><table><tr><td>1</td></tr></table><table-wrap-foot/></table-wrap>${image}</body></article>`);
  const missing = [{ id: OPEN, link: `https://doi.org/${RECORDS[0].doi}`, imageTables: 2 }];
  assert.deepEqual((await s.run(['fetch', 'a'])).json.missingTables, missing);
  await s.run(['search', 'a', '--query', 'all']);
  assert.equal(s.state().records[OPEN].imageTables, 2);
  assert.equal(s.state().records[PAYWALLED].imageTables, 0);
  assert.deepEqual((await s.run(['fetch', 'a'])).json.missingTables, missing);
  assert.match((await s.run(['list', 'a'])).out, /image tables: 2/);
});

test('confirm: look-alike titles are not the paper', async (t) => {
  const real = 'Dapagliflozin in patients with heart failure and reduced ejection fraction';
  const paper = (id, title, doi) => ({ id, source: 'MED', pmid: id, title, doi });
  const size = RECORDS.length;
  t.after(() => RECORDS.splice(size));
  RECORDS.push(
    paper('1', `Erratum: ${real}.`, '10.1/erratum'),
    paper('2', `${real}: study protocol.`),
    paper('3', real.replace('reduced', 'preserved')),
    ...[4, 5, 6, 7, 8].map((i) => paper(`${i}`, `${real}: part ${i}`)),
  );
  assert.equal(await confirm({ title: real }), null);
  RECORDS.push(paper('9', `${real}.`, '10.1/real'));
  assert.equal((await confirm({ title: real })).id, 'MED-9'); // ninth in the results
  const near = await confirm({ title: real, doi: '10.1/erratum' });
  assert.deepEqual([near.id, near.titleNote], ['MED-1', `asked for: ${real}`]);
  assert.equal((await confirm({ title: real, doi: '10.1/real' })).titleNote, undefined);
  RECORDS.splice(size);
  RECORDS.push(paper('10', `RETRACTED: ${real}`, '10.1/gone'));
  for (const ask of [{ title: real }, { title: real, doi: '10.1/gone' }]) {
    const found = await confirm(ask);
    assert.deepEqual([found?.id, found?.titleNote], ['MED-10', undefined]);
  }
});

test('a title note is flagged and survives a new search', async (t) => {
  const s = await filled(t);
  const state = s.state();
  state.records[OPEN].titleNote = 'asked for: X';
  writeFileSync(join(s.root, 'research', 'a', 'review.json'), JSON.stringify(state));
  await s.run(['search', 'a', '--query', 'all']);
  assert.match((await s.run(['list', 'a'])).out, /asked for: X/);
});

test('fetch: a supplied file that is gone is reported, not relabelled', async (t) => {
  const s = await filled(t);
  await s.decide(OPEN);
  await s.run(['fetch', 'a', '--paper', OPEN, '--file', s.file('mine.txt', 'Mine.')]);
  rmSync(join(s.root, 'research', 'a', 'papers', `${OPEN}.txt`));
  const r = await s.run(['fetch', 'a']);
  assert.equal(r.code, 1);
  assert.deepEqual(r.json.failed, [{ id: OPEN, error: 'supplied file is missing, give it again' }]);
  assert.equal(s.state().records[OPEN].text, 'pdf');
});

test('a reply without a hit count is an error, not no hits', async (t) => {
  t.after(() => replies.clear());
  replies.set('/search', { errCode: 1 });
  await assert.rejects(search('all', 5), /hit count.*\/search\?/);
  replies.set('/MED/37634149/references', {});
  await assert.rejects(linked({ id: PAYWALLED }), /hit count.*references/);
});

test('cited: matched references the lookup does not return are counted', async (t) => {
  const s = await filled(t);
  const r = await s.run(['cited', 'a', '--paper', PAYWALLED, '--match', 'lesion,bifurcation']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([r.json.taken, r.json.notFound], [1, 2]);
});

test('a title that starts with RETRACTED or WITHDRAWN counts as retracted', async (t) => {
  const size = RECORDS.length;
  t.after(() => RECORDS.splice(size));
  const titles = ['RETRACTED: A trial', '[Withdrawn] A review', 'retracted article: A cohort', 'Citations of retracted articles', 'Withdrawn patients in trials', 'Retracted articles in oncology', '(WITHDRAWN ARTICLE) A trial'];
  RECORDS.push(...titles.map((title, i) => ({ id: `${i + 1}`, source: 'MED', title })));
  const s = sandbox(t);
  await s.start();
  await s.run(['search', 'a', '--query', 'all']);
  assert.deepEqual(titles.map((_, i) => s.state().records[`MED-${i + 1}`].retracted), [true, true, true, false, false, false, true]);
  const r = await s.screen([{ id: 'MED-1', include: true }]);
  assert.equal(r.code, 1);
  assert.match(r.err, /MED-1 is retracted and cannot be included/);
});

test('search, cited and fetch keep what another command saved during their waits', async (t) => {
  t.after(() => meanwhile.clear());
  const s = sandbox(t);
  await s.start();
  const during = (path, change) => meanwhile.set(path, () => {
    const state = s.state();
    change(state);
    writeFileSync(join(s.root, 'research', 'a', 'review.json'), JSON.stringify(state));
  });
  const note = (title) => during('/search', (state) => { if (!state.unmatched.some((u) => u.title === title)) state.unmatched.push({ title }); });
  const titles = () => s.state().unmatched.map((u) => u.title);

  note('during search');
  assert.equal((await s.run(['search', 'a', '--query', 'all'])).code, 0);
  assert.deepEqual(titles(), ['during search']);

  meanwhile.clear();
  during('/MED/37634149/references', (state) => { state.marker = 'during cited'; });
  assert.equal((await s.run(['cited', 'a', '--paper', PAYWALLED, '--match', 'lesion,bifurcation'])).code, 0);
  assert.equal(s.state().marker, 'during cited');

  meanwhile.clear();
  await s.decide(OPEN);
  during('/PMC9508991/fullTextXML', (state) => { state.marker = 'during fetch'; state.records[OPEN].titleNote = 'kept'; });
  assert.equal((await s.run(['fetch', 'a'])).code, 0);
  assert.deepEqual([s.state().marker, s.state().records[OPEN].titleNote, s.state().records[OPEN].text], ['during fetch', 'kept', 'full']);

  // A file attached while fetch waits is not overwritten.
  const paper = join(s.root, 'research', 'a', 'papers', `${OPEN}.txt`);
  rmSync(paper);
  during('/PMC9508991/fullTextXML', (state) => { state.records[OPEN].text = 'pdf'; writeFileSync(paper, 'Mine.'); });
  assert.deepEqual((await s.run(['fetch', 'a'])).json.pdf, [OPEN]);
  assert.deepEqual([s.state().records[OPEN].text, readFileSync(paper, 'utf8')], ['pdf', 'Mine.']);
});

test('fetch --file: a different file drops the old extract, the same file keeps it', async (t) => {
  const s = await filled(t);
  await s.decide(OPEN);
  const form = join(s.root, 'research', 'a', 'extract', `${OPEN}.json`);
  mkdirSync(join(s.root, 'research', 'a', 'extract'));
  const attach = (text) => s.run(['fetch', 'a', '--paper', OPEN, '--file', s.file('mine.txt', text)]);
  await attach('Mine.');
  writeFileSync(form, '{}');
  await attach('Mine.');
  assert.ok(existsSync(form));
  await attach('Another.');
  assert.equal(existsSync(form), false);
});

test('commands started together all succeed and nothing is lost', async (t) => {
  t.after(() => { gate = null; });
  const s = await filled(t);
  s.edit((state) => { for (let i = 0; i < 3000; i++) state.records[`MED-${i}`] = { ...state.records[OPEN], id: `MED-${i}` }; }); // slow enough to overlap
  gate = { size: 8, held: [] };
  const queries = Array.from({ length: 8 }, (_, i) => `MED-${i}x`);
  const done = await Promise.all(queries.map((q) => s.run(['search', 'a', '--query', q])));
  assert.deepEqual(done.filter((r) => r.code).map((r) => r.err), []);
  assert.deepEqual(s.state().searches.map((x) => x.query).sort(), ['all', ...queries].sort());
  assert.deepEqual(readdirSync(join(s.root, 'research', 'a')).sort(), ['.gitignore', 'review.json']);
});

test('a lock is taken only from a process that is gone, however old it is', async (t) => {
  const s = await filled(t);
  const lock = join(s.root, 'research', 'a', 'review.lock');
  const hold = (pid, host = hostname()) => { mkdirSync(lock); writeFileSync(join(lock, `${pid}~${process.platform}~${host}~x`), ''); const old = new Date(Date.now() - 3_600_000); utimesSync(lock, old, old); };
  const search = () => s.run(['search', 'a', '--query', 'all']);
  hold(spawnSync(process.execPath, ['-e', '']).pid); // ended
  const taken = await search();
  assert.equal(taken.code, 0, taken.err);
  assert.equal(existsSync(lock), false);
  mkdirSync(lock); // left empty by a command killed while releasing it
  assert.equal((await search()).code, 0);
  for (const [pid, host] of [[process.pid, hostname()], [999999, 'another-machine']]) {
    hold(pid, host);
    const held = await search();
    assert.equal(held.code, 1, host);
    assert.match(held.err, new RegExp(`process ${pid} on ${host}.*writing.*run this one again.*delete .*review\\.lock`));
    assert.equal(existsSync(lock), true);
    rmSync(lock, { recursive: true });
  }
  assert.equal(s.state().searches.length, 3);
});

test('a cut-off lock owner name is not read as a process on "undefined"', async (t) => {
  const s = await filled(t);
  const lock = join(s.root, 'research', 'a', 'review.lock');
  mkdirSync(lock); writeFileSync(join(lock, '123'), '');
  const r = await s.run(['search', 'a', '--query', 'all']);
  assert.match(r.err, /another command is still writing/);
});

test('a save never writes over a review file that changed since it was read', async (t) => {
  const s = await filled(t);
  const code = `import { readFileSync, writeFileSync } from 'node:fs';
import { update } from ${JSON.stringify(new URL('../scripts/research.mjs', import.meta.url).href)};
update('a', (review) => { const f = 'research/a/review.json'; writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), marker: 'theirs' })); review.marker = 'mine'; });`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { cwd: s.root, encoding: 'utf8' });
  assert.match(r.stderr, /review\.json changed while this command worked, nothing was saved: run it again/);
  assert.equal(s.state().marker, 'theirs');
  assert.deepEqual(readdirSync(join(s.root, 'research', 'a')).sort(), ['.gitignore', 'review.json']);
});

test('a mark set while fetch runs wins over the fetch', async (t) => {
  const s = await filled(t);
  s.edit((state) => {
    state.systematic = true;
    for (const r of Object.values(state.records)) r.agreed = { 1: { verdict: r.id === OPEN ? 'include' : 'exclude', reason: 'x', by: 'AB' } };
  });
  t.after(() => meanwhile.clear());
  meanwhile.set('/PMC9508991/fullTextXML', () => s.edit((state) => { Object.assign(state.records[OPEN], { text: 'none', notRetrieved: true }); }));
  const r = await s.run(['fetch', 'a']);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([s.state().records[OPEN].text, s.state().records[OPEN].notRetrieved, r.json.full], ['none', true, []]);
  assert.equal(existsSync(join(s.root, 'research', 'a', 'papers', `${OPEN}.txt`)), false);
});

test('fetch --file: a paper whose title is not at its start is noted', async (t) => {
  const s = await filled(t);
  await s.decide(OPEN);
  const attach = (text) => s.run(['fetch', 'a', '--paper', OPEN, '--file', s.file('mine.txt', text)]);
  const other = await attach('Slow cooking. Braise the onions until they are soft, then add the stock.');
  assert.equal(other.code, 0, other.err);
  assert.match(other.json.note, /title.*check that this file is MED-35971840/);
  const right = await attach(`Original article\n${RECORDS[0].title.toUpperCase()}\nBackground`);
  assert.equal(right.json.note, undefined);
});
