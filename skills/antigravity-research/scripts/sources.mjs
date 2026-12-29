// PubMed and ClinicalTrials.gov requests, and RIS or PubMed-format exports turned into records. Nothing personal is ever sent.
import { createHash } from 'node:crypto';
import { retractedTitle } from './europepmc.mjs';

const PUBMED = process.env.PUBMED_BASE || 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const CTGOV = process.env.CTGOV_BASE || 'https://clinicaltrials.gov/api/v2';
const WAIT = Number(process.env.NCBI_WAIT ?? 350); // NCBI allows 3 requests a second without a key
const PUBMED_MOST = 10_000; // esearch gives no more than this for one query
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function get(address, options) {
  for (let attempt = 1; ; attempt++) {
    await pause(WAIT);
    let why;
    try {
      const response = await fetch(address, { ...options, signal: AbortSignal.timeout(60_000) });
      if (response.ok) return await response.text();
      why = `HTTP ${response.status}`;
      if (response.status < 500 && response.status !== 429) attempt = 3;
    } catch (error) { why = error.cause?.message || error.message; }
    if (attempt >= 3) throw new Error(`${why} from ${address}`);
    await pause(attempt * 3 * WAIT);
  }
}

// Stage 1's record shape. The id becomes a file name, so it is built only from checked digits or a hash.
// With no PubMed ID or registration only an identical record repeats an id: likely duplicates are listed for a person, not merged.
function record({ pmid = null, pmcid = null, doi = null, nct = null, title = '', authors = [], journal = '', year = '', abstract = '', pubTypes = [], numbers = '' }, name, sourceId) {
  const id = pmid ? `MED-${pmid}` : nct ? `CT-${nct}`
    : `IMP-${createHash('sha256').update([doi, title, year, authors[0], journal, abstract].join('|').normalize('NFC').toLowerCase()).digest('hex').slice(0, 12)}`;
  return {
    id, pmid, pmcid, doi, title, authors: authors.join(authors.some((a) => a.includes(',')) ? '; ' : ', '), journal, year, abstract, pubTypes,
    openAccess: false, retracted: pubTypes.includes('Retracted Publication') || retractedTitle(title), preprint: pubTypes.includes('Preprint'),
    trialIds: [...new Set(`${nct ?? ''} ${title} ${abstract} ${numbers}`.match(/\b(?:NCT|ISRCTN)\d{8}\b/g))],
    imageTables: 0, foundBy: [], status: 'candidate', reason: '', group: '', text: null,
    source: name, sources: [{ name, id: sourceId || pmid || nct || id }],
  };
}

const doiOf = (s) => s?.match(/10\.\d{4,9}\/\S+/)?.[0].replace(/[.,;]+$/, '').toLowerCase() ?? null;
// Joined exports leave byte order marks in the middle of a file.
const lines = (text) => text.split(/\r\n|\r|\n/).map((l) => l.replace(/^\uFEFF+/, ''));
const STRAY = 'text outside a record';

// Tagged lines to entries { line, tags: { TAG: [values] } }. A line with no tag continues the one above.
// PubMed format has no end tag: a blank line, or a line that is neither tagged nor indented, ends the record.
function entries(text, tag, starts, ends) {
  const found = []; const stray = [];
  let entry = null; let last = null; let outside = false;
  for (const [i, line] of lines(text).entries()) {
    const [, name, value = ''] = line.match(tag) ?? [];
    const key = name?.trim();
    if (key === starts) found.push(entry = { line: i + 1, tags: {} });
    if (ends && key === ends) { entry = null; outside = false; continue; }
    if (!ends && !key && !/^\s+\S/.test(line)) entry = null;
    if (!entry) {
      if (line.trim() && !outside) stray.push({ line: i + 1, why: STRAY });
      outside = !!line.trim();
      continue;
    }
    outside = false;
    if (key) (last = entry.tags[key] ??= []).push(value.trim());
    else if (line.trim()) last[last.length - 1] += ` ${line.trim()}`;
  }
  return { found, stray };
}

function medline({ tags: t }, name) {
  const one = (k) => t[k]?.join(' ').replace(/\s+/g, ' ').trim() ?? '';
  return {
    pmid: /^\d+$/.test(one('PMID')) ? one('PMID') : null, pmcid: one('PMC').match(/PMC\d+/)?.[0] ?? null,
    doi: doiOf([...(t.LID ?? []), ...(t.AID ?? [])].find((v) => v.endsWith('[doi]'))),
    title: one('TI') || one('BTI'), authors: [...(t.AU ?? []), ...(t.CN ?? [])], journal: one('JT'), year: one('DP').match(/\d{4}/)?.[0] ?? '',
    abstract: one('AB'), pubTypes: t.PT ?? [], numbers: one('SI'), name,
  };
}

// Only tags that can mean nothing but a PubMed ID: a wrong one would merge two different papers.
const PUBMED_ID = /^(?:PM {2}- (?:PUBMED\s*)?|AN {2}- (?:MEDLINE|PMID):\s*|N1 {2}- PubMed ID: |UR {2}- https?:\/\/(?:pubmed\.ncbi\.nlm\.nih\.gov|www\.ncbi\.nlm\.nih\.gov\/pubmed)\/)(\d+)\b/;

function ris({ tags: t }, name) {
  const one = (...keys) => keys.map((k) => t[k]?.join(' ').replace(/\s+/g, ' ').trim()).find(Boolean) ?? '';
  const pmid = ['PM', 'AN', 'N1', 'UR'].flatMap((k) => (t[k] ?? []).map((v) => `${k}  - ${v}`.match(PUBMED_ID)?.[1])).find(Boolean) ?? null;
  const doi = doiOf(one('DO'));
  const journal = one('JO', 'JF', 'T2', 'J2');
  const numbers = `${one('AN')} ${(t.UR ?? []).filter((u) => /clinicaltrials\.gov/i.test(u)).join(' ')}`;
  // A trial register's entry has no paper identifier and no journal but the register. A paper only names its registration.
  const nct = !pmid && !doi && /^$|^(?:https?:\/\/)?(?:www\.)?clinicaltrials\.gov/i.test(journal) && numbers.match(/\bNCT\d{8}\b/)?.[0];
  return {
    pubTypes: /^(CONF|CPAPER|ABST)$/.test(one('TY')) || /conference|meeting abstract/i.test(one('M3')) ? ['Conference abstract'] : [],
    pmid, doi, nct: nct || null, title: one('TI', 'T1'), authors: [...(t.AU ?? []), ...(t.A1 ?? [])], journal, numbers,
    year: one('PY', 'Y1', 'DA').match(/\d{4}/)?.[0] ?? '', abstract: one('AB', 'N2'), name, sourceId: one('AN'),
  };
}

// `skipped` names every part of the file that did not become a record; `unread` counts those that were records.
export function parseExport(text) {
  const isRis = /^\uFEFF?TY {2}-|[\r\n]TY {2}-/.test(text);
  if (!isRis && !/(?:^\uFEFF?|[\r\n])PMID- /.test(text)) throw new Error('neither RIS nor PubMed format: export again as RIS or PubMed');
  const { found, stray } = isRis ? entries(text, /^([A-Z][A-Z0-9]) {2}-(?: (.*))?$/s, 'TY', 'ER') : entries(text, /^([A-Z][A-Z0-9 ]{3})-(?: (.*))?$/s, 'PMID');
  const records = []; const skipped = stray;
  for (const entry of found) {
    const { name, sourceId, ...fields } = isRis ? ris(entry, 'RIS') : medline(entry, 'PubMed');
    if (fields.title || fields.pmid || fields.doi) records.push(record(fields, name, sourceId));
    else skipped.push({ line: entry.line, why: 'no title, DOI or PubMed ID' });
  }
  return { records, skipped: skipped.sort((a, b) => a.line - b.line), unread: skipped.filter((s) => s.why !== STRAY).length };
}

export async function searchPubmed(query, max) {
  // POST: a full search strategy is too long for an address.
  const reply = JSON.parse(await get(`${PUBMED}/esearch.fcgi`, { method: 'POST', body: new URLSearchParams({ db: 'pubmed', term: query, retmode: 'json', usehistory: 'y', retmax: '0' }) }));
  const found = reply.esearchresult;
  if (!/^\d+$/.test(found?.count)) throw new Error(`no hit count from PubMed: ${found?.ERROR ?? reply.error ?? JSON.stringify(reply).slice(0, 200)}`);
  const hits = Number(found.count);
  const records = []; const skipped = [];
  const want = Math.min(hits, max, PUBMED_MOST);
  for (let from = 0; from < want; from += 200) {
    const params = new URLSearchParams({ db: 'pubmed', query_key: found.querykey, WebEnv: found.webenv, retstart: from, retmax: Math.min(200, want - from), rettype: 'medline', retmode: 'text' });
    const page = await get(`${PUBMED}/efetch.fcgi?${params}`);
    if (!/(?:^|\n)PMID- /.test(page)) throw new Error(`no records in the PubMed reply: ${page.trim().slice(0, 200)}`);
    const read = parseExport(page);
    records.push(...read.records);
    skipped.push(...read.skipped);
  }
  // PubMed drops a term it does not know and searches the rest.
  const unknown = [...(found.errorlist?.phrasesnotfound ?? []), ...(found.errorlist?.fieldsnotfound ?? []), ...(found.warninglist?.quotedphrasesnotfound ?? [])];
  const warnings = unknown.map((w) => `not found: ${w}`);
  if (skipped.length) warnings.push(`${skipped.length} record(s) or line(s) from PubMed not read: ${[...new Set(skipped.map((s) => s.why))].join(', ')}`);
  return { hits, records, ...(warnings.length ? { warnings } : {}) };
}

function trial({ protocolSection: p = {}, hasResults }) {
  const nct = p.identificationModule?.nctId;
  if (!/^NCT\d{8}$/.test(nct)) return null;
  const { briefTitle, officialTitle, acronym } = p.identificationModule;
  const design = p.designModule;
  return {
    ...record({
      nct, title: briefTitle ?? officialTitle ?? '', journal: 'ClinicalTrials.gov', year: p.statusModule?.startDateStruct?.date?.slice(0, 4) ?? '',
      abstract: p.descriptionModule?.briefSummary ?? '', pubTypes: ['Trial registry entry'],
    }, 'ClinicalTrials.gov', nct),
    registry: {
      officialTitle, acronym, status: p.statusModule?.overallStatus, hasResults: !!hasResults, studyType: design?.studyType,
      allocation: design?.designInfo?.allocation, enrolment: design?.enrollmentInfo?.count,
      references: (p.referencesModule?.references ?? []).filter((r) => r.pmid).map(({ pmid, type }) => ({ pmid, type })),
    },
  };
}

export async function searchTrials(query, max) {
  const records = [];
  let hits = null;
  for (let token; records.length < max; ) {
    const params = new URLSearchParams({ 'query.term': query, pageSize: Math.min(1000, max), countTotal: 'true', ...(token ? { pageToken: token } : {}) });
    const reply = JSON.parse(await get(`${CTGOV}/studies?${params}`));
    hits ??= reply.totalCount; // only the first page carries it
    if (!Array.isArray(reply.studies) || typeof hits !== 'number') throw new Error(`no studies or total in the reply from ${CTGOV}`);
    records.push(...reply.studies.map(trial).filter(Boolean));
    token = reply.nextPageToken;
    if (!token || !reply.studies.length) break;
  }
  return { hits, records: records.slice(0, max) };
}
