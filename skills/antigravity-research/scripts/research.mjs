#!/usr/bin/env node
// Commands of a quick evidence review. All state is in research/<topic>/review.json under the current folder.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync, readdirSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pickModel, quotaTable, readQuota, workerCap } from '../../antigravity-delegate/scripts/agy-run.mjs';
import { loadModels } from '../../antigravity-delegate/scripts/models.mjs';
import { pdfText } from '../../antigravity-digest/scripts/pdf-text.mjs';
import { findDuplicates, goesOn, judgedOnAnother, keepOwn, repool, retext, stamp, textFile } from './duplicates.mjs';
import { markedOverVerdicts } from './prisma.mjs';
import { confirm, fullText, linked, search, openText } from './europepmc.mjs';
import { openJudgements } from './judgements.mjs';
import { notSystematic } from './prisma.mjs';
import { buildTables, checkSummary, claims, included, live, uncited } from './tables.mjs';
import { paperText, quoteFault } from './text.mjs';
import { FORM, SUGGESTED, auditPaper, checkForm, extractPaper, fits, olderForm, searchWeb, suggestRecords, summary } from './workers.mjs';

const HELP = `research start <topic> --question <file.json> [--anywhere] [--systematic]   from the project folder; a temporary one needs --anywhere
research search <topic> --query <Europe PMC query> [--max 100]
research cited <topic> --paper <id> --match <words>
research list <topic> [--status candidate|included|excluded] [--page N]   one line per record, suggested in first
research list <topic> --paper <id>                   one record with its abstract
research suggest <topic> [--pass 1|2]                Gemini reads every abstract as second screener; pass 2 (systematic): full texts
research screen <topic> --decisions <file.json> [--rest]   quick reviews only: [{ "id", "include", "reason", "group"? }]; a reason names the rule broken
                                                     --rest also excludes every undecided record Gemini suggests out
research fetch <topic>                               once every record has a decision (systematic: is agreed at pass 1)
research fetch <topic> --paper <id> --file <path.pdf|path.txt>
research fetch <topic> --paper <id> --not-retrieved  systematic: a person says the full text cannot be got; without either option: undo that
research websearch <topic>
research extract <topic>
research verify <topic>
research tables <topic>                              writes studies.md, evidence.csv, excluded.csv, references.md, search-log.md
research audit <topic>                               Gemini checks the cited sentences of summary.md against each paper
research finish <topic>                              rewrites those files and checks summary.md; names open audit findings,
                                                     uncited or unaudited sentences and papers never cited`;
const MAX_INCLUDED = 30;
const STATUSES = ['candidate', 'included', 'excluded'];
const VAGUE = /low(er)?[\s-]*priority|not\s+directly\s+relevant|less\s+relevant|quick\s+review/i;
const PAGE = 25_000; // what a tool result shows inline, with room to spare
const SEE_REST = 'search again with --max up to 500, or narrow the query';
export const SEE_CUT = 'run the same query again on the source named, with a higher --max (Europe PMC up to 500, PubMed and ClinicalTrials.gov up to 10000; systematic search for the last two), or narrow it';

function fail(message) { throw new Error(message); }
export const today = () => new Date().toISOString().slice(0, 10);
const readJsonFile = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));

function folder(topic) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(topic ?? '')) fail('topic must be lower-case letters, digits and hyphens');
  return join('research', topic);
}

export function load(topic) {
  const file = join(folder(topic), 'review.json');
  if (!existsSync(file)) fail(`no review "${topic}" here: run start first`);
  return readJsonFile(file);
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2));
  for (let tries = 1; ; tries++) {
    try { return renameSync(tmp, file); } catch (error) {
      if (tries === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      pause(10 * tries); // Windows: a reader or a scanner holds the file for a moment
    }
  }
}
const save = (review) => writeJson(join(folder(review.topic), 'review.json'), review);

// The lock is a folder holding one empty file whose name says who holds it. It is renamed into place, so it is never seen
// half made, and it is taken only from a process of this machine and system that is gone, however long one holds it.
function gone(owner) {
  const [pid, platform, host] = owner.split('~');
  if (platform !== process.platform || host !== hostname()) return false; // cannot be told from here
  if (Number(pid) === process.pid) return true; // left by an earlier process of this number
  try { process.kill(Number(pid), 0); return false; } catch (error) { return error.code === 'ESRCH'; }
}

// One writer of review.json at a time. `work` is synchronous: never a network request or a worker run in here.
function locked(topic, work) {
  const lock = join(folder(topic), 'review.lock');
  const mine = `${lock}.${process.pid}.tmp`;
  const owner = `${process.pid}~${process.platform}~${hostname()}~${randomUUID().slice(0, 8)}`;
  // Removes that owner's file, then the folder only if empty: a lock renamed in meanwhile is not touched.
  const release = (name) => { try { if (name) unlinkSync(join(lock, name)); rmdirSync(lock); } catch { /* gone, or another's */ } };
  mkdirSync(mine, { recursive: true });
  writeFileSync(join(mine, owner), '');
  for (const end = Date.now() + 10_000; ; pause(20 + 30 * Math.random())) {
    try { renameSync(mine, lock); break; } catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM', 'EACCES'].includes(error.code)) throw error; // EPERM, EACCES: Windows
    }
    let held;
    try { [held] = readdirSync(lock); if (!held || gone(held)) release(held); } catch { /* released meanwhile */ }
    if (Date.now() > end) {
      rmSync(mine, { recursive: true, force: true });
      const [pid, , host] = held?.split('~') ?? [];
      fail(`${host ? `process ${pid} on ${host}` : 'another command'} is still writing ${folder(topic)}: run this one again once it has ended; if no research command is running there, delete ${lock}`);
    }
  }
  try { return work(); } finally { release(owner); }
}

// Load, change and save; nothing is saved when `change` throws, or when the file is no longer what was read.
export const update = (topic, change) => locked(topic, () => {
  const file = join(folder(topic), 'review.json');
  const read = () => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  const before = read();
  const review = load(topic);
  // Verdicts stored without a text version get the text they were given on, before anything changes it.
  if (review.systematic) stamp(review);
  const result = change(review);
  if (review.systematic) retext(review);
  if (read() !== before) fail(`${file} changed while this command worked, nothing was saved: run it again`);
  save(review);
  return result;
});

// Links and Windows short names (CELEST~1) are resolved on both sides. macOS also has /tmp besides tmpdir().
function temporary(path) {
  const real = realpathSync.native(path);
  return [tmpdir(), ...(process.platform === 'win32' ? [] : ['/tmp'])].some((dir) => {
    const inside = relative(realpathSync.native(dir), real);
    return inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
  });
}

function start(topic, o) {
  const dir = folder(topic);
  if (!o.question) fail('--question <file> is required');
  if (!o.anywhere && temporary(process.cwd())) fail('this is a temporary folder, the user would not find the review: run start from the user\'s project folder (--anywhere to use this one)');
  const taken = () => existsSync(join(dir, 'review.json')) && fail(`review "${topic}" already exists: use another topic`);
  taken();
  const question = readJsonFile(o.question);
  const quota = readQuota();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.gitignore'), 'papers/\n');
  locked(topic, () => { taken(); save({ topic, question, ...(o.systematic ? { systematic: true } : {}), quotaBefore: quota, searches: [], unmatched: [], records: {} }); });
  const where = `review folder: ${resolve(dir)}`;
  if (!quota) return `quota unavailable\n\n${where}`;
  return ['| Antigravity quota left | Before | Resets |', '|---|---|---|',
    ...Object.entries(quota).flatMap(([pool, windows]) => Object.entries(windows).map(([name, b]) =>
      `| ${pool} ${name} | ${+(100 * b.left).toFixed(1)}% | ${b.resets ?? '-'} |`)), '', where].join('\n');
}

export const screeningBegan = (review) => Object.values(review.records).some((r) => r.human || r.claude || r.suggestion || r.fullSuggestion);
// People have begun once one judged or was handed a sheet; a model's suggestions alone are said as such.
export const peopleBegan = (review) => Object.values(review.records).some((r) => r.human) || readdirSync(folder(review.topic)).some((f) => /^screening-pass[12]-.*\.csv$/.test(f));
// A systematic review screens only against a stored protocol.
export function protocolFirst(review) {
  if (!review.protocol) fail(`no protocol is stored yet: write it with the user, then run systematic protocol ${review.topic} --file <protocol.md>${peopleBegan(review) ? ' (screening has already begun: decisions are kept, and it is recorded as stored after screening had begun)' : screeningBegan(review) ? ' (AI suggestions already exist: they are kept, and it is recorded as stored after them)' : ''}`);
}

// PRISMA counts by source.
const sourceOf = (review, source) => (review.systematic ? { source } : {});

// Several databases meet in one record: each adds what it has, and an empty value takes nothing away.
function pooled(old, record, foundBy) {
  const name = foundBy.startsWith('cited') ? 'citation searching' : foundBy === 'websearch' ? 'web search' : 'Europe PMC';
  const { source = name, sources = [{ name, id: record.id }], ...rest } = record;
  const supplied = old ? Object.fromEntries(Object.entries(rest).filter(([, v]) => ![null, '', false].includes(v) && v?.length !== 0)) : rest;
  if (old?.doi) delete supplied.doi; // another DOI under the same PubMed ID is the worse one
  if (old?.abstract?.length >= supplied.abstract?.length) delete supplied.abstract;
  return {
    ...supplied, source: old?.source ?? source, trialIds: [...new Set([...(old?.trialIds ?? []), ...record.trialIds])],
    sources: [...new Map([...(old?.sources ?? []), ...sources].map((s) => [`${s.name}\n${s.id}`, s])).values()],
  };
}

// Fresh database details replace the old ones; what was decided about a paper, and anything the database does not give, stays.
export function add(review, records, foundBy) {
  let added = 0;
  const pooledAgain = new Set();
  for (const record of records) {
    const old = review.records[record.id];
    if (!old) added++;
    const fresh = review.systematic ? pooled(old, record, foundBy) : record;
    const next = old ? { ...old, ...fresh, foundBy: old.foundBy, status: old.status, reason: old.reason, group: old.group, text: old.text, imageTables: old.imageTables } : fresh;
    if (!next.foundBy.includes(foundBy)) next.foundBy.push(foundBy);
    if (next.retracted && next.status === 'included') Object.assign(next, { status: 'excluded', reason: 'retracted' });
    review.records[record.id] = next;
    if (old?.own) next.own = keepOwn(old, pooled({ ...old, ...old.own }, record, foundBy), foundBy);
    if (next.duplicateOf || next.own) pooledAgain.add(next.duplicateOf ?? next.id);
  }
  for (const id of pooledAgain) repool(review, id);
  return added;
}

async function searchCommand(topic, o) {
  load(topic);
  const max = Number(o.max ?? 100);
  if (!o.query) fail('--query is required');
  if (!Number.isInteger(max) || max < 1) fail('--max must be a positive whole number');
  const { hits, records } = await search(o.query, max);
  const added = update(topic, (review) => {
    review.searches.push({ ...sourceOf(review, 'Europe PMC'), query: o.query, date: today(), hits, taken: records.length, cut: hits > records.length });
    return add(review, records, `search: ${o.query}`);
  });
  return { query: o.query, hits, taken: records.length, added, ...(hits > records.length ? { note: `cut off: ${hits} hits, only ${records.length} taken; ${SEE_REST}` } : {}) };
}

const known = (review, id) => (Object.hasOwn(review.records, id) ? review.records[id] : fail(`unknown paper ${id}`));

async function cited(topic, o) {
  const paper = known(load(topic), o.paper);
  const wanted = (o.match ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (!wanted.length) fail('--match <words> is required');
  const matched = new Set();
  let listed = 0; let noId = 0; let titleNotMatched = 0;
  const records = await linked(paper, (entry) => {
    listed++;
    if (!entry.id) { noId++; return false; }
    const matches = wanted.some((w) => entry.title.toLowerCase().includes(w));
    if (matches) matched.add(`${entry.source}-${entry.id}`); else titleNotMatched++;
    return matches;
  });
  for (const r of records) matched.delete(r.id);
  const added = update(topic, (review) => {
    review.searches.push({ ...sourceOf(review, 'citation searching'), query: `references and citations of ${paper.id}, title has: ${wanted.join(', ')}`, date: today(), hits: listed, taken: records.length });
    return add(review, records, `cited: ${paper.id}`);
  });
  return { listed, noId, titleNotMatched, notFound: matched.size, taken: records.length, added };
}

// A meta-analysis or review of randomised trials says "randomised" too, so those are recognised before the title is.
function typeOf({ pubTypes, title }) {
  const types = pubTypes.join('; ');
  if (/randomi[sz]ed[ -]controlled[ -]trial|clinical trial, phase iii\b/i.test(types)) return 'RCT';
  if (/meta-?analysis/i.test(`${types}; ${title}`)) return 'META';
  if (/review/i.test(types) || /systematic review/i.test(title)) return 'REVIEW';
  return /(?<!non[- ]?)randomi[sz]ed/i.test(title) ? 'RCT' : '';
}
// The PMC id of the open full text: '' when there is none, undefined when Europe PMC was not yet asked about these identifiers.
const identifiers = (r) => [r.pmid, r.pmcid, r.doi].map((x) => x ?? '').join(' ');
const openPmcid = (r) => (r.openAccess ? r.pmcid : r.open?.ids === identifiers(r) ? r.open.pmcid : undefined);

const flags = (r) => [r.retracted && 'retracted', r.preprint && 'preprint', openPmcid(r) && 'open access', !r.abstract && 'no abstract', r.imageTables && `image tables: ${r.imageTables}`, r.titleNote].filter(Boolean).join(', ');
// A registry entry and an imported record have no page at Europe PMC.
export function linkOf({ id, doi }) {
  if (doi) return `https://doi.org/${doi}`;
  if (id.startsWith('CT-')) return `https://clinicaltrials.gov/study/${id.slice(3)}`;
  return id.startsWith('IMP-') ? '' : `https://europepmc.org/article/${id.replace('-', '/')}`;
}
const row = (parts) => parts.filter(Boolean).join(' | ');
// One table cell out of a worker's words.
const clip = (s, max) => {
  const line = s.replace(/\s+/g, ' ').replaceAll('|', '/').trim();
  return line.length > max ? `${line.slice(0, max - 3)}...` : line;
};
const suggested = ({ suggestion: s }) => s && `${{ include: 'in', unsure: '?', exclude: 'out' }[s.verdict]}: ${clip(s.reason, 80)}${s.trial ? ` (${clip(s.trial, 40)})` : ''}`;
const short = (title) => (title.length > 160 ? `${title.slice(0, 157)}...` : title);

// Compact text: the whole list must be readable in one go.
function list(topic, o) {
  const review = load(topic);
  const unbiased = (r) => (review.systematic ? { ...r, suggestion: r.claude?.[1] && r.suggestion, fullSuggestion: r.claude?.[2] && r.fullSuggestion } : r);
  const full = (r) => r.fullSuggestion && `full text ${suggested({ suggestion: r.fullSuggestion })}`;
  if (o.paper !== undefined) {
    const r = unbiased(known(review, o.paper));
    return [row([r.id, r.year, typeOf(r), flags(r), r.group, r.status, r.duplicateOf && `duplicate of ${r.duplicateOf}`]), r.title, r.authors, r.journal,
      r.pubTypes.join(', '), r.trialIds.join(', '), ...[[r.suggestion, 'suggestion'], [r.fullSuggestion, 'suggestion on the full text']].map(([s, name]) => (s ? `${name}: ${s.verdict}: ${s.reason} (${[s.trial, s.report].filter(Boolean).join(', ')})` : false)), r.reason && `reason: ${r.reason}`, linkOf(r), '', r.abstract || 'no abstract'].filter((x) => x !== false && x !== undefined).join('\n');
  }
  if (o.status !== undefined && !STATUSES.includes(o.status)) fail(`--status must be ${STATUSES.join(', ')}`);
  const records = live(review).map(unbiased);
  const trials = {};
  for (const r of records) for (const t of r.trialIds) (trials[t] ??= []).push(r.id);
  const rank = (r) => ({ RCT: 0, META: 1 })[typeOf(r)] ?? 2;
  const opinion = (r) => SUGGESTED.indexOf(r.suggestion?.verdict ?? 'unsure');
  const counts = `${records.length} records: ${STATUSES.map((s) => `${records.filter((r) => r.status === s).length} ${s}`).join(', ')}`;
  const lines = [
    // Possibly the same patients: Claude judges, nothing is merged here. First, so they are not lost at the end.
    ...Object.entries(trials).filter(([, ids]) => ids.length > 1).map(([trial, ids]) => `same trial ${trial}: ${ids.join(', ')}`),
    ...records.filter((r) => !o.status || r.status === o.status)
      .sort((a, b) => opinion(a) - opinion(b) || rank(a) - rank(b) || String(b.year).localeCompare(String(a.year)))
      .map((r) => row([r.id, r.year, typeOf(r), flags(r), r.group, r.status, review.systematic && r.status === 'candidate' && goesOn(r) && 'to full text', suggested(r), full(r), short(r.title)])),
  ];
  const pages = [[]];
  let size = 0;
  for (const line of lines) {
    if (size && size + line.length > PAGE - 500) { pages.push([]); size = 0; } // 500: first and last line
    pages.at(-1).push(line);
    size += line.length + 1;
  }
  const page = Number(o.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > pages.length) fail(`--page must be 1 to ${pages.length}`);
  const more = page < pages.length ? [`more: list ${topic} --page ${page + 1}${o.status ? ` --status ${o.status}` : ''}`] : [];
  return [`page ${page} of ${pages.length}, ${counts}`, ...pages[page - 1], ...more].join('\n');
}

const words = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
// A title pasted onto a stock reason, whole or from its first 4 words, does not make it another reason.
function ownWords(reason, title) {
  const left = words(reason); const name = words(title);
  const least = Math.min(4, name.length);
  for (let i = 0; least && i < left.length; ) {
    let n = 0;
    while (n < name.length && left[i + n] === name[n]) n++;
    if (n < least) { i++; continue; }
    if (left[i + n] && name[n]?.startsWith(left[i + n])) n++; // a title cut short mid-word
    left.splice(i, n);
  }
  return left;
}

// Duplicate pairs nobody has settled; only a systematic review has them.
function unsettled(review) {
  if (!review.systematic) return null;
  const { certain, uncertain, large = [] } = findDuplicates(Object.values(review.records), review);
  return certain.length || uncertain.length || large.length
    ? { uncertain: uncertain.length, notYetMerged: certain.length, ...(large.length ? { largeGroups: large.length } : {}), run: `systematic dedupe ${review.topic}` } : null;
}

// What a review still lacks, so that nothing cut off or only named is forgotten.
export function stillOpen(review) {
  const records = live(review);
  const last = new Map(review.searches.filter((s) => s.cut !== undefined).map((s) => [`${s.source}\n${s.query}`, s])); // a later full run of the same source clears it
  const cutOff = [...last.values()].filter((s) => s.cut).map(({ source = 'Europe PMC', query, hits, taken }) => ({ source, query, hits, taken }));
  const text = records.map((r) => `${r.title}\n${r.abstract}`).join('\n').toLowerCase();
  const unseen = [...new Set(review.searches.flatMap((s) => s.also_seen ?? []))].filter((name) => !text.includes(name.toLowerCase()));
  const duplicates = unsettled(review);
  return {
    undecided: records.filter((r) => r.status === 'candidate' && !r.notRetrieved).length,
    ...(duplicates ? { duplicates } : {}),
    ...(cutOff.length ? { cutOff, toSeeTheRest: SEE_CUT } : {}),
    ...(unseen.length ? { alsoSeenNotFound: unseen } : {}),
  };
}

const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The words of a reason once its own paper's title, ids and all numbers are gone: what two papers can really share.
function ruleOf(record, reason) {
  const ids = [record.id, record.pmid, record.pmcid, record.doi, ...record.trialIds].filter(Boolean).map(literal);
  const bare = String(reason ?? '').replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${ids.join('|')})(?![\\p{L}\\p{N}])`, 'giu'), ' ');
  return ownWords(bare, record.title).filter((w) => !/^(\p{N}+|pmid|doi)$/u.test(w)).join('');
}

// A randomised trial leaves only when both readers say so, or for a reason that is its own.
function disputes(review, topic) {
  const excluded = live(review).filter((r) => r.status === 'excluded' && !r.retracted);
  const trials = excluded.filter((r) => r.decidedBy !== 'suggestion' && typeOf(r) === 'RCT');
  const tally = {};
  for (const r of excluded) { const rule = ruleOf(r, r.reason); tally[rule] = (tally[rule] ?? 0) + 1; }
  // No suggestion counts as a disagreement: the worker may never give one. Secondary reports may share a reason; notCovered names their trial if no paper stands for it.
  const split = trials.filter((r) => r.suggestion?.verdict !== 'exclude' && !['secondary', 'protocol', 'review'].includes(r.suggestion?.report) && tally[ruleOf(r, r.reason)] > 1);
  const why = ({ suggestion: s }) => (s ? `Gemini: ${s.verdict}: ${clip(s.reason, 80)}` : `no suggestion: run suggest ${topic}`);
  return split.length ? [`${split.length} randomised trial(s) Gemini has not excluded share their reason with another excluded paper: ${split.slice(0, 10).map((r) => `${r.id} ${short(r.title)} (${why(r)})`).join('; ')}${split.length > 10 ? '; ...' : ''}. Read the abstract (list ${topic} --paper <id>), then include it or give it a reason of its own that names the rule it breaks`] : [];
}

// Trials Gemini saw as relevant that no included paper stands for, by group, registration number or title.
function notCovered(review) {
  const records = live(review);
  const spaced = (s) => ` ${words(s).join(' ')} `;
  const plain = (s) => words(s).join('');
  const included = records.filter((r) => r.status === 'included');
  const names = new Set(included.flatMap((r) => [r.group, r.suggestion?.trial, ...r.trialIds]).map(plain));
  const titles = included.map((r) => spaced(r.title));
  const missing = new Map();
  for (const { id, suggestion: s } of records) {
    if (!s?.trial || (s.verdict === 'exclude' && s.report !== 'main')) continue;
    const key = plain(s.trial);
    if (!key || names.has(key) || titles.some((t) => t.includes(spaced(s.trial)))) continue;
    if (!missing.has(key)) missing.set(key, { trial: s.trial, ids: [] });
    missing.get(key).ids.push(id);
  }
  return [...missing.values()].map(({ trial, ids }) => `${trial}: ${ids.join(', ')}`);
}

function screen(topic, o) {
  if (load(topic).systematic) fail(`in a systematic review only people decide: systematic sheet ${topic} --pass 1 --reviewer <initials>, then systematic collect and systematic agree; Claude's view goes in with systematic suggest ${topic} --pass 1 --by claude --decisions <file>`);
  if (!o.decisions) fail('--decisions <file> is required');
  const decisions = readJsonFile(o.decisions);
  if (!Array.isArray(decisions)) fail('the decisions file must hold a list');
  return update(topic, (review) => decide(review, topic, decisions, o.rest));
}

function decide(review, topic, decisions, rest) {
  const problems = []; const vague = [];
  for (const { id, include, reason, group } of decisions) {
    const record = Object.hasOwn(review.records, id) ? review.records[id] : null;
    if (!record) problems.push(`unknown paper ${id}`);
    else if (record.duplicateOf) problems.push(`${id} is a duplicate of ${record.duplicateOf}: decide that one`);
    else if (typeof include !== 'boolean') problems.push(`${id}: include must be true or false`);
    else if (include && record.retracted) problems.push(`${id} is retracted and cannot be included`);
    else if (!include && (!ownWords(reason, record.title).length || VAGUE.test(reason))) vague.push(id);
    else Object.assign(record, { status: include ? 'included' : 'excluded', reason: reason ?? '', group: group ?? record.group, decidedBy: 'claude' });
    if (record && group !== undefined) delete record.linked; // a person's group, no longer the script's
  }
  if (vague.length) problems.push(`${vague.length} exclusion(s) with a reason that names no rule (${vague.slice(0, 10).join(', ')}${vague.length > 10 ? ', ...' : ''}): a reason says which rule the paper breaks, such as "single arm", "not oesophageal cancer", "no surgery"`);
  const count = live(review).filter((r) => r.status === 'included').length;
  if (!review.systematic && count > MAX_INCLUDED) problems.push(`${count} papers would be included, the limit is ${MAX_INCLUDED}`);
  let bySuggestion = 0;
  if (rest) {
    for (const r of live(review)) {
      if (r.status !== 'candidate' || r.suggestion?.verdict !== 'exclude') continue;
      Object.assign(r, { status: 'excluded', reason: r.suggestion.reason, decidedBy: 'suggestion' });
      bySuggestion++;
    }
  }
  problems.push(...disputes(review, topic));
  if (problems.length) fail(`nothing saved: ${problems.join('; ')}`);
  const toDecide = live(review).filter((r) => r.status === 'candidate').map((r) => r.id);
  const trials = notCovered(review);
  return {
    decided: decisions.length, ...(rest ? { excludedBySuggestion: bySuggestion } : {}), totals: { records: live(review).length, included: count, excluded: live(review).filter((r) => r.status === 'excluded').length },
    open: { ...stillOpen(review), ...(rest && toDecide.length ? { toDecide } : {}), ...(trials.length ? { trialsNotCovered: trials } : {}) },
  };
}

// The readable body of a full-text reply, or null when it has none (front matter only, or not an article at all).
function article(xml) {
  const main = xml?.replace(/<(sub-article|response)\b[\s\S]*<\/\1>/g, '');
  const body = /<article[\s>]/.test(main) && main.match(/<body[\s>][\s\S]*<\/body>/)?.[0];
  if (!body || !paperText(body).trim()) return null;
  const tables = main.match(/<table-wrap[\s>][\s\S]*?<\/table-wrap>/g) ?? [];
  return { text: paperText(xml), imageTables: tables.filter((t) => !/<(?:\w+:)?table[\s>]/.test(t)).length };
}

// A kept record's own text state is what a later merge, or the undoing of one, starts from.
function setText(review, id, change) {
  change(review.records[id].own ?? review.records[id]);
  if (review.records[id].own) repool(review, id);
  return review.records[id];
}

async function fetchPapers(topic, o) {
  let review = load(topic);
  const sys = review.systematic;
  const wanted = (r) => (sys ? goesOn(r) && r.status !== 'excluded' : r.status === 'included');
  const undecided = live(review).filter((r) => (sys ? !r.agreed?.[1]?.verdict : r.status === 'candidate')).length;
  if (undecided) fail(`${undecided} record(s) have no decision: ${sys ? `people screen them and agree first (systematic agree ${topic} --pass 1)` : `screen every record first (list ${topic} --status candidate)`}`);
  const dir = join(folder(topic), 'papers');
  const file = (r) => join(dir, textFile(r));
  mkdirSync(dir, { recursive: true });

  const marking = o['not-retrieved'];
  const marked = !marking && o.file === undefined && o.paper !== undefined && known(review, o.paper).notRetrieved;
  if (marking) {
    if (!sys) fail('--not-retrieved is for a systematic review');
    if (!o.paper || o.file !== undefined) fail('--not-retrieved goes with --paper and without --file');
    const record = known(review, o.paper);
    if (record.duplicateOf) fail(`${record.id} is a duplicate of ${record.duplicateOf}`);
    if (!wanted(record)) fail(`${record.id} is not going on to full text: see systematic agree`);
    return update(topic, (now) => {
      const paper = now.records[record.id];
      if (paper.notRetrieved && (paper.human?.[2] || paper.agreed?.[2]?.verdict)) fail(`${paper.id}: ${markedOverVerdicts(topic)}; nothing changed`);
      const held = Object.values(now.records).find((c) => c.duplicateOf === paper.id && ['full', 'pdf'].includes(c.text));
      if (held) fail(`${paper.id}: its duplicate ${held.id} has the full text (research/${topic}/papers/${held.id}.txt), so it was retrieved and nothing changed`);
      const mark = (review) => setText(review, paper.id, (own) => {
        if (!own.notRetrieved) own.unmarked = { text: own.text ?? null, imageTables: own.imageTables ?? 0 };
        Object.assign(own, { text: 'none', imageTables: 0, notRetrieved: true });
      });
      // Tried on a copy: the mark changes the text back to title and abstract, and verdicts given on those return.
      const after = structuredClone(now);
      mark(after);
      retext(after);
      const judges = (c) => [...Object.keys(c.human?.[2] ?? {}), ...(c.agreed?.[2]?.by?.split(' + ') ?? [])];
      const members = Object.values(after.records).filter((c) => c.id === paper.id || c.duplicateOf === paper.id);
      const before = judges(paper);
      const who = [...new Set([...before, ...members.flatMap((c) => judges(c.own ?? c))])].sort();
      if (who.length) fail(`${paper.id}: ${who.join(' and ')} judged its full text${before.length ? '' : ' (title and abstract); those verdicts, set aside for the present text, would count again'}, so it is not marked over their verdicts and nothing changed. If they did not read it: systematic withdraw ${topic} --pass 2 --reviewer <initials> --yes for each, then collect their sheets again with this row empty`);
      mark(now);
      const aside = setAside(formFile(topic, paper.id));
      return { ...(aside ? { extractionSetAside: aside } : {}), notRetrieved: paper.id, title: paper.title, undo: `research fetch ${topic} --paper ${paper.id}` };
    });
  }
  // The mark may sit on a duplicate: each gets back what it had before, and the fetch below asks about the records as they are now.
  if (marked) review = update(topic, (now) => {
    for (const m of Object.values(now.records).filter((c) => c.id === o.paper || c.duplicateOf === o.paper)) {
      const own = m.own ?? m;
      if (!own.notRetrieved) continue;
      Object.assign(own, own.unmarked ?? { text: null });
      delete own.notRetrieved; delete own.unmarked;
    }
    if (now.records[o.paper].own) repool(now, o.paper);
    return now;
  });
  else if (o.paper !== undefined || o.file !== undefined) {
    if (!o.paper || !o.file) fail('--paper and --file go together');
    const record = known(review, o.paper);
    if (record.duplicateOf) fail(`${record.id} is a duplicate of ${record.duplicateOf}`);
    if (!wanted(record)) fail(`${record.id} is not ${sys ? 'going on to full text: see systematic agree' : 'included: screen it first'}`);
    const type = extname(o.file).toLowerCase();
    if (type !== '.pdf' && type !== '.txt') fail('--file must be a .pdf or .txt');
    const text = type === '.pdf' ? pdfText(o.file) : readFileSync(o.file, 'utf8');
    if (!text.trim()) fail(`no text in ${o.file} (a scanned PDF needs OCR first)`);
    const aside = update(topic, (now) => {
      // A form made from the earlier file would count as finished.
      const shown = file(now.records[record.id]);
      const moved = !existsSync(shown) || readFileSync(shown, 'utf8') !== text ? setAside(formFile(topic, record.id)) : '';
      writeFileSync(join(dir, `${record.id}.txt`), text);
      setText(now, record.id, (own) => {
        Object.assign(own, { text: 'pdf', imageTables: 0 });
        delete own.notRetrieved; delete own.unmarked;
      });
      return moved;
    });
    const now = load(topic);
    const stale = now.records[record.id].stale;
    const again = { ...(aside ? { extractionSetAside: aside } : {}), ...judgedOnAnother(now, stale ? [{ id: record.id, reviewers: stale }] : []) };
    // A note, not a refusal: a PDF text layer can be poor.
    const plain = (s) => words(s.normalize('NFKD').replace(/\p{M}/gu, '')).filter((w) => w.length >= 4);
    const head = new Set(plain(text.slice(0, 5000)));
    const title = plain(record.title);
    const other = title.filter((w) => !head.has(w)).length > title.length / 2;
    return { stored: record.id, characters: text.length, ...again, ...(other ? { note: `most words of the title are not near the start of the file: check that this file is ${record.id}, "${record.title}"` } : {}) };
  }

  const done = { full: [], abstract: [], none: [], pdf: [], missingTables: [], failed: [] };
  const report = (r, link) => {
    done[r.text].push(r.text === 'abstract' || r.text === 'none' ? { id: r.id, link } : r.id);
    if (r.imageTables) done.missingTables.push({ id: r.id, link, imageTables: r.imageTables });
  };
  const has = (r) => r.notRetrieved || ((r.text === 'pdf' || r.text === 'full') && existsSync(file(r)));
  // Only a systematic review holds records from other databases (they name their source): Europe PMC is asked which are open.
  const unknown = live(review).filter((r) => wanted(r) && !has(r) && r.text !== 'pdf' && r.source && openPmcid(r) === undefined);
  const unanswered = new Map();
  for (let i = 0; i < unknown.length; i += 50) {
    const batch = unknown.slice(i, i + 50);
    try {
      const open = await openText(batch);
      update(topic, (now) => { for (const r of batch) now.records[r.id].open = { ids: identifiers(r), pmcid: open.get(r.id) }; });
    } catch (error) { for (const r of batch) unanswered.set(r.id, `Europe PMC did not answer, so whether its text is open is not known: run fetch again: ${error.message}`); }
  }
  for (const r of live(load(topic)).filter(wanted)) {
    const link = linkOf(r);
    if (has(r)) { report(r, link); continue; }
    if (r.text === 'pdf') { done.failed.push({ id: r.id, error: 'supplied file is missing, give it again' }); continue; }
    if (unanswered.has(r.id)) { done.failed.push({ id: r.id, error: unanswered.get(r.id) }); continue; }
    let full = null;
    const pmcid = openPmcid(r);
    if (pmcid) {
      try {
        full = article(await fullText(pmcid));
      } catch (error) { done.failed.push({ id: r.id, error: `run fetch again: ${error.message}` }); continue; }
    }
    report(update(topic, (now) => {
      const paper = now.records[r.id];
      if (paper.text === 'pdf' || paper.notRetrieved) return paper; // a file attached or a mark set meanwhile wins
      const text = full ? 'full' : paper.abstract ? 'abstract' : 'none';
      if (text !== 'none') {
        const content = full?.text ?? `${paper.title}\n${paper.abstract}`;
        const own = join(dir, `${paper.id}.txt`);
        // A form made from the earlier text would count as finished.
        if (existsSync(file(paper)) && readFileSync(file(paper), 'utf8') !== content) setAside(formFile(topic, paper.id));
        writeFileSync(own, content);
      }
      return setText(now, paper.id, (own) => Object.assign(own, { text, imageTables: full?.imageTables ?? 0 }));
    }), link);
  }
  if (done.failed.length) {
    console.error(`research: ${done.failed.length} paper(s) failed, ${done.failed[0].id}: ${done.failed[0].error}`);
    process.exitCode = 1;
  }
  return done;
}

// Workers run on Gemini only: under 10% nothing new starts, the Claude pool is not used instead.
function lowGemini(quota) {
  const low = Object.values(quota?.gemini ?? {}).filter((b) => b.left < 0.1);
  return low.length ? `Gemini quota under 10% (resets ${low.map((b) => b.resets ?? 'unknown').join(', ')})` : null;
}

// No quota handed to pickModel: it would fall back to Claude, and lowGemini already decides.
const workerModel = async () => pickModel('coding', (await loadModels()).roles, null).model;

async function websearch(topic) {
  const before = load(topic);
  const quota = readQuota();
  if (lowGemini(quota)) fail(`${lowGemini(quota)}: try again later`);
  const titles = Object.values(before.records).map((r) => r.title);
  const model = await workerModel();
  const { data, error } = await searchWeb({ question: before.question, titles, model });
  if (error) fail(`web search failed: ${error}`);
  const records = []; const unmatched = []; const failed = [];
  for (const paper of data.papers) {
    try {
      // Without a title an identifier could confirm any paper at all.
      const record = paper.title.trim() ? await confirm(paper) : null;
      if (record) records.push(record); else unmatched.push({ title: paper.title, doi: paper.doi, pmid: paper.pmid, reason: 'no database record' });
    } catch (e) { failed.push({ title: paper.title, error: e.message }); }
  }
  const added = update(topic, (review) => {
    const fresh = records.filter((r) => !review.records[r.id]).map((r) => r.id);
    add(review, records, 'websearch');
    const key = (u) => `${u.title} ${u.doi} ${u.pmid}`.toLowerCase();
    const listed = new Set(review.unmatched.map(key));
    for (const u of unmatched) if (!listed.has(key(u))) { listed.add(key(u)); review.unmatched.push(u); }
    review.searches.push({ ...sourceOf(review, 'web search'), query: `websearch: ${data.queries.join(' | ')}`, date: today(), hits: data.papers.length, taken: records.length, also_seen: data.also_seen, model });
    return fresh;
  });
  if (failed.length) {
    console.error(`research: ${failed.length} paper(s) could not be looked up, run websearch again: ${failed[0].error}`);
    process.exitCode = 1;
  }
  return { found: data.papers.length, confirmed: records.length, added, unmatched: unmatched.map((u) => u.title), ...(failed.length ? { failed } : {}), also_seen: data.also_seen };
}

const paperFile = (topic, record) => join(folder(topic), 'papers', textFile(record));
const formFile = (topic, id) => join(folder(topic), 'extract', `${id}.json`);
// A form that no longer counts may hold corrections made by hand: renamed, never deleted.
export function setAside(file) {
  if (!existsSync(file)) return '';
  let n = 1;
  while (existsSync(`${file}.old-${n}`)) n++;
  renameSync(file, `${file}.old-${n}`);
  return `${file}.old-${n}`;
}
const readable = (review) => live(review).filter((r) => r.status === 'included' && ['full', 'abstract', 'pdf'].includes(r.text));
function paperOf(topic, record) {
  if (!existsSync(paperFile(topic, record))) fail('the paper text is missing: run fetch again');
  return readFileSync(paperFile(topic, record), 'utf8');
}
// A form that cannot be read is never overwritten: it may hold corrections made by hand.
// An older one is: with `redo` it counts as absent, otherwise it is named.
function readForm(topic, id, redo = false) {
  const file = formFile(topic, id);
  if (!existsSync(file)) return null;
  let saved;
  try { saved = readJsonFile(file); } catch (error) { fail(`${file} is not valid JSON (${error.message}): fix or delete it`); }
  if (olderForm(saved)) return redo ? null : fail('the form was made with an older form: run extract');
  if (!fits(saved, FORM)) fail(`${file} does not fit the form: fix or delete it`);
  return saved;
}

const oneLine = (error) => error.message.replace(/\s*\n\s*/g, ' ');

function report(lines, failed, what, unit = 'paper(s)') {
  if (failed.length) {
    console.error(`research: ${failed.length} ${unit} ${what}, ${failed[0]}`);
    process.exitCode = 1;
  }
  return [...lines, ...failed].join('\n') || 'no papers';
}

const nameOf = (job) => job.record?.id ?? job.records.map((r) => r.id).join(', ');

// Up to three workers over the queue, each job one paper or one batch of records; nothing new starts when the Gemini quota is low.
export async function lanes(queue, command, failed, work) {
  let stopped = null;
  const model = queue.length ? await workerModel() : null;
  const lane = async (number) => {
    while (queue.length && !stopped) {
      const quota = readQuota();
      stopped = lowGemini(quota);
      if (stopped || number >= workerCap(quota)) return;
      const job = queue.shift();
      try { await work(job, model); } catch (error) { failed.push(`${nameOf(job)}: failed: ${oneLine(error)}`); }
    }
  };
  await Promise.all([0, 1, 2].map(lane));
  if (queue.length) failed.push(`${queue.map(nameOf).join(', ')}: not started: ${stopped}; run ${command} again later`);
}

const BATCH = 25;

async function suggest(topic, o) {
  const before = load(topic);
  if (o.pass !== undefined && !(before.systematic && ['1', '2'].includes(o.pass))) fail('--pass is 1 or 2, in a systematic review only');
  if (before.systematic) protocolFirst(before);
  const second = o.pass === '2';
  const key = second ? 'fullSuggestion' : 'suggestion';
  const scope = (review) => live(review).filter((r) => !second || goesOn(r));
  const todo = scope(before).filter((r) => !r[key]);
  const notes = []; const failed = []; const queue = [];
  if (second) {
    // One paper a worker, on its full text.
    const noText = [];
    for (const r of todo) (['full', 'pdf'].includes(r.text) && existsSync(paperFile(topic, r)) ? queue : noText).push({ records: [r] });
    if (noText.length) notes.push(`no full text, so no suggestion (fetch, or fetch --paper --file): ${noText.map(nameOf).join(', ')}`);
  } else for (let i = 0; i < todo.length; i += BATCH) queue.push({ records: todo.slice(i, i + BATCH) });
  await lanes(queue, 'suggest', failed, async ({ records }, model) => {
    const { found, invented } = await suggestRecords({ question: before.question, records, model, ...(second ? { text: paperOf(topic, records[0]) } : {}) });
    update(topic, (review) => {
      for (const [id, suggestion] of found) if (review.records[id]) review.records[id][key] = { ...suggestion, model };
    });
    const left = records.filter((r) => !found.has(r.id)).map((r) => r.id);
    if (left.length) failed.push(`${left.join(', ')}: left out by the worker, run suggest again`);
    if (invented.length) notes.push(`ignored ids that were not asked for: ${invented.join(', ')}`);
  });
  const all = scope(load(topic));
  const given = all.filter((r) => r[key]);
  // In a systematic review not even the tally: Claude suggests without having seen Gemini's.
  const tally = before.systematic ? ` (list shows one once Claude's is saved: systematic suggest)` : `: ${SUGGESTED.map((v) => `${given.filter((r) => r[key].verdict === v).length} ${v}`).join(', ')}`;
  return report([...notes, `${given.length} of ${all.length} records have a suggestion${tally}`], failed.sort(), 'not suggested', 'group(s) of records');
}

async function extract(topic) {
  const review = load(topic);
  mkdirSync(join(folder(topic), 'extract'), { recursive: true });
  const lines = []; const failed = []; const queue = [];
  for (const record of readable(review)) {
    try {
      const saved = readForm(topic, record.id, true);
      if (saved?.text === record.text) lines.push(summary({ ...saved, id: record.id }));
      else queue.push({ record, older: !saved && existsSync(formFile(topic, record.id)) });
    } catch (error) { failed.push(`${record.id}: failed: ${oneLine(error)}`); }
  }
  await lanes(queue, 'extract', failed, async ({ record, older }, model) => {
    const { saved, note } = await extractPaper({ record, text: paperOf(topic, record), model });
    writeJson(formFile(topic, record.id), saved);
    lines.push([summary(saved), older && 'redone, its form was an older one', note].filter(Boolean).join('; '));
  });
  return report(lines.sort(), failed.sort(), 'not extracted');
}

function verify(topic) {
  const lines = []; const failed = [];
  for (const record of readable(load(topic))) {
    try {
      const saved = readForm(topic, record.id);
      if (!saved) continue;
      if (saved.text !== record.text) fail(`the form was made from ${saved.text} text, the paper is now ${record.text}: run extract`);
      checkForm(saved, paperOf(topic, record));
      writeJson(formFile(topic, record.id), saved);
      lines.push(summary({ ...saved, id: record.id }));
    } catch (error) { failed.push(`${record.id}: failed: ${oneLine(error)}`); }
  }
  return report(lines, failed, 'not verified');
}

// Included papers in reference order, each with its form rechecked against the paper text as it is now.
export function gather(topic, review) {
  return included(review).sort((a, b) => a.ref - b.ref).map((record) => {
    const text = existsSync(paperFile(topic, record)) ? readFileSync(paperFile(topic, record), 'utf8') : '';
    try {
      if (!['full', 'abstract', 'pdf'].includes(record.text)) fail('no text');
      const saved = readForm(topic, record.id);
      if (!saved) fail('run extract');
      if (saved.text !== record.text) fail(`the form was made from ${saved.text} text, the paper is now ${record.text}: run extract`);
      return { record, text, form: checkForm(saved, paperOf(topic, record)) };
    } catch (error) { return { record, text, why: oneLine(error) }; }
  });
}

function rebuild(topic) {
  // A number once given stays, so citations in a written summary keep pointing at the same paper.
  const review = update(topic, (now) => {
    let last = Math.max(0, ...Object.values(now.records).map((r) => r.ref ?? 0));
    for (const record of included(now)) record.ref ??= ++last;
    return now;
  });
  const papers = gather(topic, review);
  const files = buildTables(review, papers);
  // A table open in Excel cannot be written on Windows; the summary is checked all the same.
  const unwritten = [];
  for (const [name, content] of Object.entries(files)) {
    try { writeFileSync(join(folder(topic), name), content); } catch (error) { unwritten.push(`${name} could not be written (${error.code}): close it if it is open, then run this again`); }
  }
  return { review, papers, files, unwritten };
}

function tables(topic) {
  const { papers, files, unwritten } = rebuild(topic);
  if (unwritten.length) fail(unwritten.join('; '));
  return [`wrote ${Object.keys(files).join(', ')} in ${folder(topic)}`,
    ...papers.filter((p) => p.why).map((p) => `not extracted: [${p.record.ref}] ${p.record.id}: ${p.why}`)].join('\n');
}

const auditFile = (topic, id) => join(folder(topic), 'audit', `${id}.json`);
// A finding belongs to the exact sentence under its heading, not to a line number.
const keyOf = (s) => `${s.under}\n${s.text}`;

// What is saved for one paper against what the summary and the paper say now.
function auditState(topic, record, mine) {
  const text = paperOf(topic, record);
  const paper = createHash('sha256').update(text).digest('hex');
  let saved = null;
  try { saved = readJsonFile(auditFile(topic, record.id)); } catch { /* none, or unreadable: audit again */ }
  if (saved?.paper !== paper) saved = null;
  const sentences = [...new Set(mine.map(keyOf))].sort();
  const judge = mine.filter((s, i) => !saved?.findings[keyOf(s)] && mine.findIndex((o) => keyOf(o) === keyOf(s)) === i);
  // The omissions were named against one set of sentences, so a removed one counts too.
  const done = !judge.length && JSON.stringify(saved?.sentences) === JSON.stringify(sentences);
  return { text, paper, saved, sentences, judge, done };
}

// A finding stands until the paper is judged to support the sentence with a passage that is in it.
const openFinding = (f, text) => f.verdict !== 'supported' || !!quoteFault(f.quote, text);

// The summary's citing sentences by reference number.
function citing(topic) {
  const file = join(folder(topic), 'summary.md');
  if (!existsSync(file)) return null;
  const byRef = new Map();
  for (const s of claims(readFileSync(file, 'utf8'))) for (const ref of s.refs) byRef.set(ref, [...(byRef.get(ref) ?? []), s]);
  return new Map([...byRef].sort(([a], [b]) => a - b));
}

async function audit(topic) {
  const review = load(topic);
  const byRef = citing(topic) ?? fail(`summary.md is missing from ${folder(topic)}`);
  if (included(review).some((r) => !r.ref)) fail('an included paper has no reference number: run tables again');
  mkdirSync(join(folder(topic), 'audit'), { recursive: true });
  const failed = []; const queue = []; const papers = [];
  for (const [ref, mine] of byRef) {
    const record = included(review).find((r) => r.ref === ref);
    try {
      if (!record) { failed.push(`[${ref}]: failed: has no reference`); continue; }
      if (!['full', 'abstract', 'pdf'].includes(record.text)) fail('no text to audit against');
      const state = auditState(topic, record, mine);
      papers.push({ record, mine });
      if (!state.done) queue.push({ record, mine, ...state });
    } catch (error) { failed.push(`${record.id}: failed: ${oneLine(error)}`); }
  }
  await lanes(queue, 'audit', failed, async ({ record, mine, text, paper, saved, sentences, judge }, model) => {
    const context = mine.filter((s) => saved?.findings[keyOf(s)]);
    const { verdicts, omissions, tokens } = await auditPaper({ record, text, judge, context, model });
    const found = { ...saved?.findings, ...Object.fromEntries(judge.map((s, i) => [keyOf(s), verdicts[i]])) };
    const findings = Object.fromEntries(sentences.map((k) => [k, found[k]]));
    writeJson(auditFile(topic, record.id), { id: record.id, paper, model, tokens, sentences, findings, omissions });
  });

  const out = []; const left = []; const checked = new Set(); let audited = 0;
  for (const { record, mine } of papers) {
    const { text, saved, done } = auditState(topic, record, mine);
    if (mine.some((s) => saved?.findings[keyOf(s)])) audited++;
    const quoted = (quote) => `${quoteFault(quote, text) ? 'Quote not found' : 'Quote'}: "${quote.replace(/\s+/g, ' ')}"`;
    for (const s of mine) {
      const f = saved?.findings[keyOf(s)];
      if (!f) continue;
      checked.add(keyOf(s));
      // "not in this paper" may come without a quote; any other verdict is only as good as its quote.
      const unquoted = !f.quote.trim() && f.verdict === 'not in this paper';
      if (!openFinding(f, text)) continue;
      out.push({ line: s.line, text: `line ${s.line} [${record.ref}]: ${f.verdict}: ${f.reason.replace(/\s+/g, ' ')}${unquoted ? '' : ` ${quoted(f.quote)}`}\n  ${s.text}` });
    }
    if (done) left.push(...saved.omissions.map((o) => `omission [${record.ref}]: ${o.what.replace(/\s+/g, ' ')} ${quoted(o.quote)}`));
  }
  const findings = [...out.sort((a, b) => a.line - b.line).map((f) => f.text), ...left];
  const count = `${checked.size} statement(s) checked against ${audited} paper(s)${findings.length || failed.length ? '' : ': no problems found'}`;
  return report([...findings, count], failed, 'not audited');
}

// Told by finish, never a failure: Claude may have good reasons.
function notes(topic, review, byRef, summaryText) {
  const stale = []; const open = [];
  for (const r of included(review)) {
    const mine = byRef.get(r.ref);
    if (!mine) continue;
    try {
      const { done, saved, text } = auditState(topic, r, mine);
      if (!done) stale.push(r);
      for (const s of mine) {
        const f = saved?.findings[keyOf(s)];
        if (f && openFinding(f, text)) open.push({ line: s.line, text: `audit finding still open, line ${s.line} [${r.ref}]: ${f.verdict}${f.verdict === 'supported' ? ', quote not found' : ''}` });
      }
    } catch { stale.push(r); }
  }
  const never = included(review).filter((r) => !byRef.has(r.ref));
  const duplicates = unsettled(review);
  return [...open.sort((a, b) => a.line - b.line).map((f) => f.text),
    ...(duplicates ? [`duplicates not settled: ${duplicates.uncertain + duplicates.notYetMerged} pair(s)${duplicates.largeGroups ? `, ${duplicates.largeGroups} large group(s) to look at` : ''}: run ${duplicates.run}`] : []),
    ...uncited(summaryText).map((s) => `not cited, so not audited: line ${s.line}: "${s.text}"`),
    !byRef.size ? 'audit: nothing cited' : stale.length ? `audit: not run on the present sentences of ${stale.map((r) => `[${r.ref}]`).join(', ')}: run audit ${topic}` : 'audit: run on the present sentences',
    ...(never.length ? [`not cited in summary.md: ${never.map((r) => `[${r.ref}] ${r.id}`).join(', ')}`] : [])];
}

function finish(topic) {
  const { quotaBefore } = load(topic);
  const file = join(folder(topic), 'summary.md');
  let problems; let also = [];
  // Whatever goes wrong, the quota table is printed.
  try {
    const { review, papers, unwritten } = rebuild(topic);
    if (!existsSync(file)) problems = [`summary.md is missing from ${folder(topic)}`];
    else {
      const summaryText = readFileSync(file, 'utf8');
      problems = [...unwritten, ...checkSummary(summaryText, review, papers, review.systematic ? notSystematic(review) : undefined)];
      also = notes(topic, review, citing(topic), summaryText);
    }
  } catch (error) { problems = [`finish could not check, run it again: ${oneLine(error)}`]; }
  try {
    const review = load(topic);
    if (review.systematic) also.push(...openJudgements(review).map((line) => `open: ${line}`));
  } catch (error) { also.push(`open judgements could not be listed: ${oneLine(error)}`); }
  const quota = quotaTable(quotaBefore, readQuota());
  if (problems.length) {
    console.error(`research: summary.md has ${problems.length} problem(s)`);
    process.exitCode = 1;
  }
  return [...(problems.length ? problems : ['summary.md: citations and numbers check out']), ...also, '', ...quota].join('\n');
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const one = { type: 'string' };
  try {
    const { positionals: [command, topic], values } = parseArgs({
      allowPositionals: true,
      options: { rest: { type: 'boolean' }, question: one, query: one, max: one, paper: one, match: one, decisions: one, file: one, status: one, page: one, pass: one, anywhere: { type: 'boolean' }, 'not-retrieved': { type: 'boolean' }, systematic: { type: 'boolean' } },
    });
    const commands = {
      start: () => start(topic, values), search: () => searchCommand(topic, values), cited: () => cited(topic, values),
      list: () => list(topic, values), suggest: () => suggest(topic, values), screen: () => screen(topic, values), fetch: () => fetchPapers(topic, values),
      websearch: () => websearch(topic), extract: () => extract(topic), verify: () => verify(topic), audit: () => audit(topic),
      tables: () => tables(topic), finish: () => finish(topic),
    };
    const result = Object.hasOwn(commands, command ?? '') ? await commands[command]() : HELP;
    console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`research: ${error.message.replace(/\s*\n\s*/g, ' ')}`);
    process.exitCode = 1;
  }
}
