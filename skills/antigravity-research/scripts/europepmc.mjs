// Europe PMC requests, and its replies turned into records. Nothing personal is ever sent.
import { paperText } from './text.mjs';

const BASE = process.env.EPMC_BASE || 'https://www.ebi.ac.uk/europepmc/webservices/rest';
const WAIT = Number(process.env.EPMC_WAIT ?? 1000);

async function get(path) {
  const address = BASE + path;
  for (let attempt = 1; ; attempt++) {
    let why;
    try {
      const response = await fetch(address, { signal: AbortSignal.timeout(30_000) });
      if (response.ok) return await response.text();
      why = `HTTP ${response.status}`;
      if (response.status < 500 && response.status !== 429) attempt = 3;
    } catch (error) { why = error.cause?.message || error.message; }
    if (attempt >= 3) throw Object.assign(new Error(`${why} from ${address}`), { status: why });
    await new Promise((done) => setTimeout(done, attempt * WAIT));
  }
}

// Abstracts mix HTML with bare "<" signs ("p < 0.001"), which must not be read as tags.
const plain = (s) => paperText(String(s ?? '')
  .replace(/<(?!\/?(?:h\d|p|i|b|u|sub|sup|title|sec|br|em|strong|italic|bold)\b[^<>]*>)/gi, '&lt;')
  .replace(/<(\/?)h\d>/gi, '<$1title>'));
const line = (s) => plain(s).replace(/\s+/g, ' ').trim();

function toRecord(r) {
  const pubTypes = r.pubTypeList?.pubType ?? [];
  const title = line(r.title);
  const abstract = plain(r.abstractText);
  return {
    id: `${r.source}-${r.id}`, pmid: r.pmid ?? null, pmcid: r.pmcid ?? null, doi: r.doi?.toLowerCase() ?? null, title,
    authors: r.authorString ?? '', journal: r.journalInfo?.journal?.title ?? '', year: r.pubYear ?? '', abstract, pubTypes,
    // Full text exists only when both flags are set.
    openAccess: r.isOpenAccess === 'Y' && r.inEPMC === 'Y' && /^PMC\d+$/.test(r.pmcid),
    retracted: pubTypes.includes('Retracted Publication') || retractedTitle(title), preprint: r.source === 'PPR',
    trialIds: [...new Set(`${title} ${abstract}`.match(/\b(?:NCT|ISRCTN)\d{8}\b/g))],
    imageTables: 0,
    foundBy: [], status: 'candidate', reason: '', group: '', text: null,
  };
}

// Some retractions show only in the title, as "RETRACTED:" or "[Withdrawn]".
export const retractedTitle = (title) => /^[^\p{L}\p{N}]*(?:retracted|withdrawn)(?:\s+(?:article|paper))?\s*(?::|\p{Pe})/iu.test(title);

// A reply that is not a result list must not read as "nothing found".
async function getList(path) {
  const reply = JSON.parse(await get(path));
  if (typeof reply.hitCount !== 'number') throw new Error(`no hit count in the reply from ${BASE}${path}`);
  return reply;
}

// The id becomes a file name, so anything unexpected is dropped.
const safe = (r) => /^[A-Z]+-[A-Za-z0-9]+$/.test(`${r.source}-${r.id}`);

export async function search(query, max) {
  const records = [];
  let hits = 0;
  for (let cursor = '*'; records.length < max; ) {
    const params = new URLSearchParams({ query, format: 'json', resultType: 'core', pageSize: Math.min(100, max - records.length), cursorMark: cursor });
    const reply = await getList(`/search?${params}`);
    const page = reply.resultList?.result ?? [];
    hits = reply.hitCount;
    records.push(...page.filter(safe).map(toRecord));
    if (!page.length || !reply.nextCursorMark || reply.nextCursorMark === cursor) break;
    cursor = reply.nextCursorMark;
  }
  return { hits, records: records.slice(0, max) };
}

const quoted = (s) => `"${String(s).replace(/[\\"]/g, '\\$&')}"`;
const words = (s) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// A retraction notice added in front of a title does not make it another paper.
const exactTitle = (asked, found) => words(asked).join(' ') === words(found.replace(/^\W*retracted(?: article)?\W*:\s*/i, '')).join(' ');

function sameTitle(a, b) {
  const [x, y] = [new Set(words(a)), new Set(words(b))];
  return [...x].filter((w) => y.has(w)).length >= 0.8 * Math.max(x.size, y.size, 1);
}

// An identifier that leads to a differently titled paper is a wrong identifier: no falling back to another lookup.
export async function confirm({ title, doi, pmid }) {
  const name = title ? line(title) : '';
  const id = String(doi ?? '').trim().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();
  const queries = [id && `DOI:${quoted(id)}`, /^\d+$/.test(pmid) && `EXT_ID:${pmid} AND SRC:MED`].filter(Boolean);
  for (const query of queries) {
    const { records } = await search(query, 5);
    if (!records.length) continue;
    if (!name) return records[0];
    const exact = records.find((r) => exactTitle(name, r.title));
    if (exact) return exact;
    const near = records.find((r) => sameTitle(name, r.title));
    return near ? { ...near, titleNote: `asked for: ${name}` } : null;
  }
  if (!name) return null;
  // With no identifier, only the same words in the same order will do: errata and protocols are near misses.
  const { records } = await search(`TITLE:${quoted(name)}`, 100);
  return records.find((r) => exactTitle(name, r.title)) ?? null;
}

// Reference and citation lists carry little more than a title, so keep() chooses which entries are looked up in full.
export async function linked(record, keep = () => true) {
  const [source, ...rest] = record.id.split('-');
  const wanted = new Set();
  for (const kind of ['reference', 'citation']) {
    for (let page = 1, got = 0; ; page++) {
      const reply = await getList(`/${source}/${rest.join('-')}/${kind}s?format=json&page=${page}&pageSize=1000`);
      const entries = reply[`${kind}List`]?.[kind] ?? [];
      for (const e of entries) {
        const entry = { ...e, title: line(e.title) };
        if (keep(entry) && entry.id && safe(entry)) wanted.add(`(EXT_ID:${entry.id} AND SRC:${entry.source})`);
      }
      got += entries.length;
      if (!entries.length || got >= reply.hitCount) break;
    }
  }
  const queries = [...wanted];
  const records = [];
  for (let i = 0; i < queries.length; i += 50) records.push(...(await search(queries.slice(i, i + 50).join(' OR '), 50)).records);
  return records;
}

const paperIds = (r) => ({ pmid: /^\d+$/.test(r.pmid) ? r.pmid : '', pmcid: /^PMC\d+$/.test(r.pmcid) ? r.pmcid : '', doi: r.doi?.toLowerCase() ?? '' });
// One paper only when an identifier is shared and none that both have differs.
const samePaper = (a, b) => Object.keys(a).some((k) => a[k] && a[k] === b[k]) && Object.keys(a).every((k) => !a[k] || !b[k] || a[k] === b[k]);

// For records another database gave: each record's id to the PMC id of its open full text, or ''.
export async function openText(records) {
  const queries = records.map((r) => {
    const { pmid, pmcid, doi } = paperIds(r);
    return pmid ? `(EXT_ID:${pmid} AND SRC:MED)` : pmcid ? `PMCID:${pmcid}` : doi ? `DOI:${quoted(doi)}` : '';
  }).filter(Boolean);
  const found = queries.length ? (await search(queries.join(' OR '), 4 * queries.length)).records.filter((f) => f.openAccess) : [];
  return new Map(records.map((r) => {
    const open = new Set(found.filter((f) => samePaper(paperIds(r), paperIds(f))).map((f) => f.pmcid));
    return [r.id, open.size === 1 ? [...open][0] : ''];
  }));
}

export async function fullText(pmcid) {
  try { return await get(`/${pmcid}/fullTextXML`); } catch (error) {
    if (error.status === 'HTTP 404') return null;
    throw error;
  }
}
