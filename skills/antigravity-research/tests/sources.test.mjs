import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const fixture = (name) => readFileSync(here(`fixtures/${name}`), 'utf8');
const MEDLINE = fixture('pubmed.txt'); // real efetch reply, cut down
const BLOCKS = MEDLINE.trim().split('\n\n');
const STUDIES = JSON.parse(fixture('trials.json')); // real ClinicalTrials.gov studies, cut down
const RECORDS = JSON.parse(fixture('records.json'));

// One server stands in for all three databases.
const seen = [];
const replies = new Map(); // paths that answer with this [status, body] instead
let pubmed = BLOCKS; // what the next PubMed search finds
let count; // the hit count it claims, when not the number of blocks
let europe = RECORDS;
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let body = '';
  for await (const chunk of req) body += chunk;
  const params = new URLSearchParams(body || url.search);
  seen.push({ path: url.pathname, params, headers: req.headers });
  const send = (b, status = 200) => { res.writeHead(status); res.end(typeof b === 'string' ? b : JSON.stringify(b)); };
  if (replies.has(url.pathname)) { const [status, b] = replies.get(url.pathname); return send(b, status); }
  if (url.pathname === '/esearch.fcgi') return send({ esearchresult: { count: String(count ?? pubmed.length), querykey: '1', webenv: 'W', idlist: [], errorlist: params.get('term').includes('zzz') ? { phrasesnotfound: ['zzz'], fieldsnotfound: [] } : undefined } });
  if (url.pathname === '/efetch.fcgi') {
    const from = +params.get('retstart');
    return send(`\n${pubmed.slice(from, from + +params.get('retmax')).join('\n\n')}\n`);
  }
  if (url.pathname === '/studies') { // one study a page; only the first page counts them
    const at = +(params.get('pageToken') ?? 0);
    return send({ ...(at ? {} : { totalCount: STUDIES.length }), studies: STUDIES.slice(at, at + 1), ...(at + 1 < STUDIES.length ? { nextPageToken: String(at + 1) } : {}) });
  }
  if (url.pathname === '/search') return send({ hitCount: europe.length, nextCursorMark: '*', resultList: { result: europe } });
  return send('no', 404);
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
server.unref();
const base = `http://127.0.0.1:${server.address().port}`;
Object.assign(process.env, { EPMC_BASE: base, PUBMED_BASE: base, CTGOV_BASE: base, EPMC_WAIT: '1', NCBI_WAIT: '1' });
const { searchPubmed, searchTrials, parseExport } = await import('../scripts/sources.mjs');

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), 'sources-'));
  t.after(() => { rmSync(root, { recursive: true, force: true }); pubmed = BLOCKS; count = undefined; europe = RECORDS; replies.clear(); });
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
  const search = (source, query = 'q', ...extra) => systematic(['search', 'a', '--source', source, '--query', query, ...extra]);
  const imported = (content, name = 'Embase') => systematic(['import', 'a', '--file', file('export.ris', content), '--database', name, '--query', "'x':ti", '--date', '2026-12-20']);
  return { root, research, systematic, file, state, edit, start, search, imported };
}

test('PubMed: fields of a real reply', async () => {
  const { hits, records } = await searchPubmed('q', 100);
  assert.equal(hits, 3);
  const [trial, subgroup, retracted] = records;
  assert.equal(trial.id, 'MED-33200892');
  assert.equal(trial.pmid, '33200892');
  assert.equal(trial.doi, '10.1056/nejmoa2030183');
  assert.match(trial.abstract, /inhibitors reduce the risk of hospitalization for heart failure/);
  assert.equal(trial.year, '2021');
  assert.equal(trial.authors, 'Bhatt DL, Szarek M, SOLOIST-WHF Trial Investigators');
  assert.equal(trial.journal, 'The New England journal of medicine');
  assert.deepEqual(trial.trialIds, ['NCT03521934']);
  assert.ok(trial.pubTypes.includes('Randomized Controlled Trial'));
  assert.deepEqual([trial.status, trial.retracted, trial.source], ['candidate', false, 'PubMed']);
  assert.deepEqual(trial.sources, [{ name: 'PubMed', id: '33200892' }]);
  assert.equal(subgroup.title, 'Safety and efficacy of atezolizumab in patients with autoimmune disease: Subgroup analysis of the SAUL study in locally advanced/metastatic urinary tract carcinoma.');
  assert.equal(subgroup.doi, '10.1016/j.ejca.2020.07.023'); // not the [pii] beside it
  assert.equal(retracted.retracted, true);
});

test('PubMed: pages of 200 from the history server, no name or key sent, cap and warnings reported', async (t) => {
  sandbox(t);
  pubmed = Array.from({ length: 450 }, (_, i) => `PMID- ${i + 1}\nTI  - T ${i + 1}`);
  seen.length = 0;
  const all = await searchPubmed('a zzz', 10000);
  assert.equal(all.records.length, 450);
  assert.deepEqual(all.warnings, ['not found: zzz']);
  assert.deepEqual(seen.map((s) => [s.path, s.params.get('retstart'), s.params.get('retmax')]),
    [['/esearch.fcgi', null, '0'], ['/efetch.fcgi', '0', '200'], ['/efetch.fcgi', '200', '200'], ['/efetch.fcgi', '400', '50']]);
  assert.deepEqual([seen[1].params.get('WebEnv'), seen[1].params.get('query_key'), seen[1].params.get('rettype')], ['W', '1', 'medline']);
  for (const s of seen) for (const key of ['email', 'tool', 'api_key']) assert.equal(s.params.get(key), null);
  assert.equal((await searchPubmed('a', 250)).records.length, 250);
  count = 12000;
  seen.length = 0;
  pubmed = Array.from({ length: 10000 }, (_, i) => `PMID- ${i + 1}\nTI  - T`);
  const capped = await searchPubmed('a', 20000);
  assert.deepEqual([capped.hits, capped.records.length], [12000, 10000]);
});

test('PubMed: a reply that is not records fails, nothing is not found', async (t) => {
  sandbox(t);
  replies.set('/efetch.fcgi', [200, '<ERROR>expired</ERROR>']);
  await assert.rejects(searchPubmed('q', 10), /no records/);
  replies.set('/esearch.fcgi', [200, { error: 'API rate limit exceeded' }]);
  await assert.rejects(searchPubmed('q', 10), /hit count/);
  replies.set('/esearch.fcgi', [500, 'boom']);
  await assert.rejects(searchPubmed('q', 10), /HTTP 500/);
  replies.set('/studies', [200, {}]);
  await assert.rejects(searchTrials('q', 10), /studies/);
});

test('ClinicalTrials.gov: paged by token, registry details kept', async () => {
  seen.length = 0;
  const { hits, records } = await searchTrials('sotagliflozin heart', 100);
  assert.equal(hits, 2);
  assert.deepEqual(records.map((r) => r.id), ['CT-NCT02928406', 'CT-NCT03521934']);
  assert.deepEqual(seen.map((s) => s.params.get('pageToken')), [null, '1']);
  assert.equal(seen[0].params.get('query.term'), 'sotagliflozin heart');
  const r = records[1];
  assert.deepEqual([r.pmid, r.doi, r.year, r.source], [null, null, '2018', 'ClinicalTrials.gov']);
  assert.match(r.title, /SOLOIST-WHF/);
  assert.match(r.abstract, /^Primary Objective/);
  assert.deepEqual(r.trialIds, ['NCT03521934']);
  assert.deepEqual([r.registry.status, r.registry.hasResults, r.registry.enrolment, r.registry.allocation], ['TERMINATED', true, 1222, 'RANDOMIZED']);
  assert.deepEqual(r.registry.references[0], { pmid: '39260929', type: 'DERIVED' });
  const one = await searchTrials('x', 1);
  assert.deepEqual([one.hits, one.records.length], [2, 1]);
});

const RIS = [
  'TY  - JOUR', 'AU  - Bhatt, Deepak L.', 'AU  - Szarek, Michael', 'T1  - A trial of sotagliflozin', 'AB  - First line', 'second line of it, NCT03521934',
  'KW  - heart', 'KW  - kidney', 'PY  - 2021/01/14/', 'JO  - N Engl J Med', 'DO  - https://doi.org/10.1056/NEJMoa2030183', 'AN  - 2007000001', 'ER  - ',
  'TY  - JOUR', 'TI  - A record without its end', 'AU  - Doe, J.', 'Y1  - 2020',
  'TY  - CONF', 'TI  - Indexed in PubMed too', 'PM  - PUBMED 33200892', 'ER  -',
  'TY  - JOUR', 'ER  - ',
  'TI  - a stray line with no TY',
  'TY  - JOUR', 'TI  - Registry entry', 'UR  - https://clinicaltrials.gov/show/NCT02928406', 'ER  - ',
];

test('RIS: any line ending, BOM, repeated tags, missing ER, nothing dropped in silence', () => {
  for (const eol of ['\r\n', '\r', '\n']) {
    const { records, skipped } = parseExport('\uFEFF' + RIS.join(eol) + eol);
    assert.equal(records.length, 4);
    const [full, unended, indexed, registry] = records;
    assert.match(full.id, /^IMP-[0-9a-f]{12}$/);
    assert.deepEqual([full.title, full.authors, full.year, full.journal, full.doi], ['A trial of sotagliflozin', 'Bhatt, Deepak L.; Szarek, Michael', '2021', 'N Engl J Med', '10.1056/nejmoa2030183']);
    assert.equal(full.abstract, 'First line second line of it, NCT03521934');
    assert.deepEqual(full.trialIds, ['NCT03521934']);
    assert.equal(full.sources[0].id, '2007000001');
    assert.deepEqual([unended.title, unended.year], ['A record without its end', '2020']);
    assert.deepEqual([indexed.id, indexed.pmid], ['MED-33200892', '33200892']);
    assert.equal(registry.id, 'CT-NCT02928406');
    assert.deepEqual(skipped.map((s) => s.line), [22, 24]);
    assert.match(skipped[0].why, /no title/);
    assert.match(skipped[1].why, /outside a record/);
  }
});

test('ids: the DOI, else title, year and first author', () => {
  const ris = (...lines) => parseExport(['TY  - JOUR', ...lines, 'ER  - '].join('\n')).records[0].id;
  const a = ris('TI  - Same', 'PY  - 2020', 'AU  - Doe, J.');
  assert.equal(ris('T1  - SAME', 'Y1  - 2020', 'A1  - Doe, J.'), a);
  assert.notEqual(ris('TI  - Same', 'PY  - 2021', 'AU  - Doe, J.'), a);
  assert.equal(ris('TI  - One', 'DO  - 10.1000/X'), ris('TI  - Two', 'DO  - doi: 10.1000/x.'));
});

test('PubMed format file, and a file that is neither', () => {
  const { records, skipped } = parseExport(MEDLINE.replaceAll('\n', '\r\n'));
  assert.deepEqual(records.map((r) => r.id), ['MED-33200892', 'MED-32905959', 'MED-9500320']);
  assert.deepEqual(skipped, []);
  assert.throws(() => parseExport('title,year\nA,2020\n'), /neither RIS nor PubMed/);
});

test('5,000 records under 5 seconds', () => {
  const text = Array.from({ length: 5000 }, (_, i) => `TY  - JOUR\r\nTI  - Paper ${i}\r\n${'AU  - Doe, J.\r\n'.repeat(10)}AB  - ${'word '.repeat(300)}\r\nER  - \r\n\r\n`).join('');
  const began = Date.now();
  const { records } = parseExport(text);
  assert.ok(Date.now() - began < 5000);
  assert.equal(new Set(records.map((r) => r.id)).size, 5000);
});

test('start --systematic, and search and import only for such a review', async (t) => {
  const s = sandbox(t);
  await s.start();
  assert.equal('systematic' in s.state(), false);
  const refused = await s.search('pubmed');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /--systematic/);
  assert.equal((await s.imported(RIS.join('\n'))).code, 1);
});

test('search and import: one record per paper, all its sources, the searches logged', async (t) => {
  const s = sandbox(t);
  assert.equal((await s.start('--systematic')).code, 0);
  assert.equal(s.state().systematic, true);
  const first = await s.search('pubmed', 'heart zzz');
  assert.equal(first.code, 0, first.err);
  assert.deepEqual([first.json.hits, first.json.taken, first.json.added, first.json.warnings], [3, 3, 3, ['not found: zzz']]);
  assert.deepEqual((await s.search('trials', 'x', '--max', '1')).json.note.match(/\d+/g), ['2', '1']);
  europe = [{ ...RECORDS[0], id: '33200892', source: 'MED', pmid: '33200892', pmcid: 'PMC1', isOpenAccess: 'Y', inEPMC: 'Y' }];
  assert.equal((await s.research(['search', 'a', '--query', 'all'])).code, 0);
  const file = await s.imported(RIS.join('\n'));
  assert.equal(file.code, 0, file.err);
  assert.deepEqual([file.json.records, file.json.added, file.json.skipped.length], [4, 2, 2]);
  const { records, searches } = s.state();
  assert.equal(Object.keys(records).length, 6);
  const both = records['MED-33200892'];
  assert.deepEqual(both.sources.map((x) => x.name), ['PubMed', 'Europe PMC', 'Embase']);
  assert.equal(both.source, 'PubMed');
  assert.equal(both.openAccess, true); // the import has no such field and takes nothing away
  assert.equal(both.pmcid, 'PMC1');
  assert.deepEqual(both.trialIds, ['NCT03521934', 'NCT03036124']); // both databases' numbers
  assert.deepEqual(searches.map((x) => [x.source, x.hits, x.taken]), [['PubMed', 3, 3], ['ClinicalTrials.gov', 2, 1], ['Europe PMC', 1, 1], ['Embase', 6, 4]]);
  assert.deepEqual([searches[3].query, searches[3].date], ["'x':ti", '2026-12-20']);
  assert.match(searches[0].date, /^\d{4}-\d\d-\d\d$/);
});

test('a repeated search keeps every decision and any field the source does not supply', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.search('pubmed');
  s.edit((state) => Object.assign(state.records['MED-33200892'], { status: 'included', ref: 3, suggestion: { verdict: 'include' }, human: { one: 'include' }, agreed: 'include', madeUp: 1 }));
  assert.equal((await s.search('pubmed')).json.added, 0);
  await s.imported(RIS.join('\n'));
  const r = s.state().records['MED-33200892'];
  assert.deepEqual([r.status, r.ref, r.suggestion, r.human, r.agreed, r.madeUp], ['included', 3, { verdict: 'include' }, { one: 'include' }, 'include', 1]);
  assert.equal(r.sources.length, 2);
  assert.match(r.abstract, /inhibitors/);
});

test('no limit of 30 in a systematic review, and links for records with no paper', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  pubmed = Array.from({ length: 31 }, (_, i) => `PMID- ${i + 1}\nTI  - T ${i + 1}`);
  await s.search('pubmed');
  await s.search('trials');
  const all = Object.keys(s.state().records).map((id) => ({ id, include: true }));
  const r = await s.research(['screen', 'a', '--decisions', s.file('d.json', JSON.stringify(all))]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.json.totals.included, 33);
  assert.match((await s.research(['list', 'a', '--paper', 'CT-NCT03521934'])).out, /https:\/\/clinicaltrials\.gov\/study\/NCT03521934/);
});

test('import: PRISMA needs query and date; bad input saves nothing', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const f = s.file('x.ris', RIS.join('\n'));
  const all = ['--file', f, '--database', 'Embase', '--query', 'q', '--date', '2026-12-20'];
  for (let i = 0; i < all.length; i += 2) {
    const r = await s.systematic(['import', 'a', ...all.slice(0, i), ...all.slice(i + 2)]);
    assert.equal(r.code, 1, all[i]);
    assert.ok(r.err.includes(all[i]), r.err);
  }
  for (const date of ['20.12.2026', '2026-02-30', 'yesterday']) assert.equal((await s.systematic(['import', 'a', ...all.slice(0, -1), date])).code, 1, date);
  assert.equal((await s.imported('TY  - JOUR\nER  - \n')).code, 1);
  assert.equal((await s.systematic(['search', 'a', '--source', 'embase', '--query', 'q'])).code, 1);
  assert.equal((await s.search('pubmed', 'q', '--max', '0')).code, 1);
  assert.deepEqual([s.state().searches, s.state().records], [[], {}]);
});

test('import: UTF-16 and Windows-1252 files read like UTF-8', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const text = 'TY  - JOUR\r\nTI  - Étude of Sjögren\r\nER  - \r\n';
  for (const content of [Buffer.from(`\uFEFF${text}`, 'utf16le'), Buffer.from(text, 'latin1'), text]) {
    const r = await s.imported(content);
    assert.equal(r.code, 0, r.err);
  }
  assert.deepEqual(Object.values(s.state().records).map((r) => r.title), ['Étude of Sjögren']);
});
