import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textVersion } from '../scripts/duplicates.mjs';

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
  if (url.pathname.endsWith('/fullTextXML')) return send(fixture('fulltext.xml'));
  if (url.pathname === '/search') return send({ hitCount: europe.length, nextCursorMark: '*', resultList: { result: europe } });
  if (/\/(references|citations)$/.test(url.pathname)) return send({ hitCount: 0 });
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
  const start = async (...extra) => {
    const r = await research(['start', 'a', '--anywhere', '--question', file('q.json', '{}'), ...extra]);
    if (extra.includes('--systematic')) await systematic(['protocol', 'a', '--file', file('p.md', 'the protocol')]);
    return r;
  };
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

const risOf = (...lines) => ['TY  - JOUR', ...lines, 'ER  - ', ''].join('\n');
const idOf = (...lines) => parseExport(risOf(...lines)).records[0].id;

test('ids: only an identical record repeats one', () => {
  const lines = ['TI  - Same', 'PY  - 2020', 'AU  - Doe, J.', 'JO  - Lancet', 'AB  - final 400 pts'];
  const a = idOf(...lines);
  assert.equal(idOf('T1  - SAME', 'Y1  - 2020', 'A1  - Doe, J.', 'T2  - Lancet', 'N2  - final 400 pts'), a);
  for (const [i, other] of ['TI  - Other', 'PY  - 2021', 'AU  - Roe, R.', 'JO  - Lancet Supplement', 'AB  - interim 40 pts'].entries())
    assert.notEqual(idOf(...lines.with(i, other)), a, other);
  assert.notEqual(idOf(...lines, 'DO  - 10.1000/x'), a);
  // One supplement DOI for many abstracts.
  assert.notEqual(idOf('TI  - One', 'DO  - 10.1000/x'), idOf('TI  - Two', 'DO  - 10.1000/x'));
  assert.notEqual(idOf('DO  - 10.1000/x'), idOf('DO  - 10.1000/y'));
});

test('a registry entry has no journal; a paper that names its registration is a paper', () => {
  const link = 'UR  - https://clinicaltrials.gov/study/NCT02928406';
  const paper = parseExport(risOf('TI  - Abstract A', 'JO  - Lancet', link)).records[0];
  assert.match(paper.id, /^IMP-/);
  assert.deepEqual(paper.trialIds, ['NCT02928406']);
  assert.equal(idOf('TI  - Registry', 'JO  - ClinicalTrials.gov', link), 'CT-NCT02928406');
  assert.equal(idOf('TI  - Registry', 'T2  - https://clinicaltrials.gov/show/NCT02928406', link), 'CT-NCT02928406');
});

test('a byte order mark or a damaged line swallows no record', () => {
  const two = parseExport('PMID- 1\nTI  - One\nAB  -\n\n\uFEFFPMID- 2\nTI  - Two\n');
  assert.deepEqual(two.records.map((r) => [r.id, r.title, r.abstract]), [['MED-1', 'One', ''], ['MED-2', 'Two', '']]);
  const damaged = parseExport('PMID- 1\nTI  - One\nAB  - abs 1\n\nPMID - 2\nTI  - Two\nAB  - abs 2\n');
  assert.deepEqual(damaged.records.map((r) => [r.title, r.abstract]), [['One', 'abs 1']]);
  assert.deepEqual(damaged.skipped, [{ line: 5, why: 'text outside a record' }]);
  const unbroken = parseExport('PMID- 1\nTI  - One\nPMID - 2\nTI  - Two\n');
  assert.deepEqual([unbroken.records[0].title, unbroken.skipped.length], ['One', 1]);
  const ris = parseExport('TY  - JOUR\nTI  - One\n\uFEFFTY  - JOUR\nTI  - Two\nER  - \n');
  assert.deepEqual(ris.records.map((r) => r.title), ['One', 'Two']);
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
  assert.deepEqual([file.json.records, file.json.added, file.json.skipped.length, file.json.merged, file.json.mergedIds, file.json.encoding], [4, 2, 2, 2, ['MED-33200892', 'CT-NCT02928406'], 'utf-8']);
  const { records, searches } = s.state();
  assert.equal(Object.keys(records).length, 6);
  const both = records['MED-33200892'];
  assert.deepEqual(both.sources.map((x) => x.name), ['PubMed', 'Europe PMC', 'Embase']);
  assert.equal(both.source, 'PubMed');
  assert.equal(both.openAccess, true); // the import has no such field and takes nothing away
  assert.equal(both.pmcid, 'PMC1');
  assert.deepEqual(both.trialIds, ['NCT03521934', 'NCT03036124']); // both databases' numbers
  assert.deepEqual(searches.map((x) => [x.source, x.hits, x.taken]), [['PubMed', 3, 3], ['ClinicalTrials.gov', 2, 1], ['Europe PMC', 1, 1], ['Embase', 5, 4]]);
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
  const ids = Object.keys(s.state().records);
  for (const pass of ['1', '2']) {
    const rows = ids.map((id) => `${id},include,,${textVersion({ topic: 'a' }, s.state().records[id])},a pass ${pass} AB\n`).join(''); // nothing fetched
    for (const args of [['collect', 'a', '--reviewer', 'ab', '--file', s.file('d.csv', `id,decision,reason,text version,sheet\n${rows}`)], ['agree', 'a']]) {
      const r = await s.systematic([...args, '--pass', pass]);
      assert.equal(r.code, 0, r.err);
    }
  }
  assert.match((await s.research(['list', 'a'])).out, /33 included/);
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
  for (const [content, encoding] of [[Buffer.from(`\uFEFF${text}`, 'utf16le'), 'utf-16le'], [Buffer.from(text, 'latin1'), 'windows-1252'], [text, 'utf-8']]) {
    const r = await s.imported(content);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.encoding, encoding);
  }
  assert.deepEqual(Object.values(s.state().records).map((r) => r.title), ['Étude of Sjögren']);
});

test('import: the same file never counts twice, and every merge is said', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  const one = 'TY  - JOUR\nTI  - Same\nAB  - a\nER  - \n';
  const r = await s.imported(one + one);
  assert.deepEqual([r.json.records, r.json.added, r.json.merged, r.json.mergedIds.length], [2, 1, 1, 1], r.err);
  assert.deepEqual(s.state().searches[0].merged, r.json.mergedIds);
  const before = s.state();
  const again = await s.imported(one + one, 'Scopus');
  assert.equal(again.code, 1);
  assert.match(again.err, /already imported.*Embase.*nothing added/);
  assert.deepEqual(s.state(), before);
  assert.equal((await s.imported(one)).code, 0); // a changed file is a new import
});

test('a later source keeps the DOI and the longer abstract', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  pubmed = ['PMID- 7\nTI  - T\nAB  - the whole long abstract\nLID - 10.1000/right [doi]'];
  await s.search('pubmed');
  const r = await s.imported(risOf('TI  - T', 'PM  - 7', 'AB  - trunc...', 'DO  - 10.1000/other'));
  assert.equal(r.json.merged, 1, r.err);
  const { doi, abstract } = s.state().records['MED-7'];
  assert.deepEqual([doi, abstract], ['10.1000/right', 'the whole long abstract']);
});

test('PubMed records that cannot be read are named', async (t) => {
  sandbox(t);
  pubmed = ['PMID- 1\nTI  - One', 'PMID- none\nOWN - NLM'];
  const r = await searchPubmed('q', 10);
  assert.equal(r.records.length, 1);
  assert.match(r.warnings[0], /1 record.*not read.*no title/);
});

test('search log and open items: each source named, a cut-off search stays open', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.search('pubmed', 'all', '--max', '1');
  await s.imported(risOf('TI  - T'));
  s.edit((state) => { state.searches[1].query = 'all'; });
  await s.research(['search', 'a', '--query', 'all']);
  const r = await s.systematic(['sheet', 'a', '--pass', '1', '--reviewer', 'ab']);
  assert.deepEqual(r.json.open.cutOff, [{ source: 'PubMed', query: 'all', hits: 3, taken: 1 }], r.err);
  assert.match(JSON.stringify((await s.systematic(['status', 'a'])).json.steps[1]), /Europe PMC up to 500, PubMed.*up to 10000/);
  assert.equal((await s.research(['tables', 'a'])).code, 0);
  const log = readFileSync(join(s.root, 'research', 'a', 'search-log.md'), 'utf8');
  for (const name of ['PubMed', 'Embase', 'Europe PMC']) assert.match(log, new RegExp(`\\| ${name} \\| `));
});

test('citation and web searches carry their source in a systematic review', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.research(['search', 'a', '--query', 'all']);
  await s.research(['cited', 'a', '--paper', Object.keys(s.state().records)[0], '--match', 'nothing']);
  assert.deepEqual(s.state().searches.map((x) => x.source), ['Europe PMC', 'citation searching']);
});

test('a record new after screening is a candidate', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  pubmed = ['PMID- 1\nTI  - One'];
  await s.search('pubmed');
  await s.systematic(['collect', 'a', '--pass', '1', '--reviewer', 'ab', '--file', s.file('d.csv', 'id,decision,reason,sheet\nMED-1,include,,a pass 1 AB\n')]);
  await s.systematic(['agree', 'a', '--pass', '1']);
  pubmed = ['PMID- 1\nTI  - One', 'PMID- 2\nTI  - Two'];
  await s.search('pubmed');
  const { records } = s.state();
  assert.deepEqual([records['MED-1'].agreed[1].verdict, records['MED-2'].status, records['MED-2'].human], ['include', 'candidate', undefined]);
});

test('a line separator inside a PubMed field loses nothing and is not warned about', () => {
  const block = 'PMID- 7\nTI  - A title\nAB  - First\u2028second.\nCOIS- none\u2028 known\nAID - 10.1000/x [doi]\n';
  const { records, skipped } = parseExport(block);
  assert.deepEqual([records[0].abstract, records[0].doi, skipped], ['First second.', '10.1000/x', []]);
});

test('fetch: PubMed records get their open text from Europe PMC, only when the identifiers agree', async (t) => {
  const s = sandbox(t);
  await s.start('--systematic');
  await s.search('pubmed');
  const ids = Object.keys(s.state().records);
  s.edit((r) => { for (const x of Object.values(r.records)) x.agreed = { 1: { verdict: 'include', reason: '', by: 'AB + CD' } }; });
  const [open, other] = ids.map((id) => s.state().records[id]);
  const epmc = (r, more) => ({ id: r.pmid, source: 'MED', pmid: r.pmid, pmcid: 'PMC9508991', doi: r.doi, title: r.title, isOpenAccess: 'Y', inEPMC: 'Y', ...more });
  europe = [epmc(open), epmc(other, { doi: '10.1000/another-paper', pmcid: 'PMC1' })];

  replies.set('/search', [500, 'down']);
  const down = await s.research(['fetch', 'a']);
  assert.equal(down.code, 1);
  assert.match(down.err, /Europe PMC did not answer.*run fetch again/);
  assert.deepEqual([down.json.failed.length, down.json.abstract, down.json.full], [3, [], []]);
  assert.ok(Object.values(s.state().records).every((r) => !r.text));

  replies.clear();
  seen.length = 0;
  const done = await s.research(['fetch', 'a']);
  assert.equal(done.code, 0, done.err);
  assert.deepEqual([done.json.full, done.json.abstract.length], [[open.id], 2]);
  const asked = seen.filter((q) => q.path === '/search');
  assert.equal(asked.length, 1);
  assert.match(asked[0].params.get('query'), new RegExp(`EXT_ID:${open.pmid} AND SRC:MED.* OR `));
  assert.match((await s.research(['list', 'a', '--paper', open.id])).out, /open access/);
  assert.doesNotMatch((await s.research(['list', 'a', '--paper', other.id])).out, /open access/);
  // Known now: not asked again.
  seen.length = 0;
  assert.equal((await s.research(['fetch', 'a'])).code, 0);
  assert.equal(seen.filter((q) => q.path === '/search').length, 0);
});
