// Records of one paper from several databases: merged when certain, listed for a person when not. Nothing is deleted.

// What a kept record can receive from its duplicates. `own` holds its own values, so a merge can be undone.
const KEYS = ['pmid', 'pmcid', 'doi', 'abstract', 'openAccess', 'retracted', 'authors', 'journal', 'year', 'pubTypes', 'trialIds', 'foundBy', 'sources'];
const snapshot = (r) => structuredClone(Object.fromEntries(KEYS.filter((k) => k in r).map((k) => [k, r[k]])));
const union = (a, b) => [...new Set([...a, ...b])];

const norm = (s) => String(s ?? '').replace(/<\/?[a-z][^<>]*>/gi, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu)?.join(' ') ?? '';
const GENERIC = /^(in )?(authors? (s )?)?(reply|response|correction|corrigendum|erratum|editorial|comment|commentary|letter|retraction|introduction|preface|foreword|abstracts?|discussion|news|summary)( (to|from|by) .*)?$/;
const doiOf = (r) => String(r.doi ?? '').toLowerCase().match(/10\.\d{4,9}\/\S+/)?.[0].replace(/[.,;]+$/, '') ?? '';
const registry = (r) => r.id.startsWith('CT-');

// "Bhatt DL, Szarek M", "Bhatt, Deepak L.; Szarek, Michael" and "van der Berg J." alike.
function surname(authors) {
  const name = String(authors ?? '').split(/[;,]/)[0].trim().split(/\s+/);
  while (name.length > 1 && /^((\p{Lu}\.?-?){1,3}|Jr\.?|Sr\.?)$/u.test(name.at(-1))) name.pop();
  return norm(name.join(' ')).replaceAll(' ', '');
}

// Databases abbreviate journals: word by word, one is the start of the other ("N Engl J Med").
const journalOf = (s) => norm(String(s ?? '').replace(/\(.*?\)|\[.*?\]/g, '').split(/\s*[:=]\s/)[0]).split(' ').filter((w) => w && !/^(the|of|and)$/.test(w));
const compatible = (a, b) => !a.length || !b.length || (a.length === b.length && a.every((w, i) => w.startsWith(b[i]) || b[i].startsWith(w)));

const verdicts = (r) => [r.status, r.agreed, ...Object.values(r.human ?? {})].map((v) => String(v?.decision ?? v).match(/^(includ|exclud)/)?.[1]).filter(Boolean);
// Kept: a decision, then a PubMed ID, then the most information.
const rank = (r) => [r.agreed || Object.keys(r.human ?? {}).length ? 2 : r.status !== 'candidate' ? 1 : 0, r.pmid ? 1 : 0,
  [r.doi, r.pmcid, r.abstract, r.authors, r.journal, r.year, r.title].filter(Boolean).length, r.abstract?.length ?? 0];
const better = (a, b) => {
  const x = rank(a); const y = rank(b);
  const i = x.findIndex((v, n) => v !== y[n]);
  return i < 0 ? (a.id < b.id ? -1 : 1) : y[i] - x[i];
};

// Why these must not become one record on the script's own evidence (tier: person, pmid, doi or title).
function conflict(members, tier, keptBoth) {
  const ids = new Set(members.map((r) => r.id));
  if (keptBoth.some(([a, b]) => ids.has(a) && ids.has(b))) return 'a pair among them was answered as different';
  if (new Set(members.flatMap(verdicts)).size > 1) return 'opposite decisions';
  if (members.length > 1 && members.some(registry)) return 'a registry entry is not a duplicate of a paper';
  if (tier === 'person') return null;
  const all = (of) => [...new Set(members.map(of).filter(Boolean))];
  if (all((r) => r.pmid).length > 1) return 'different PubMed IDs';
  const withDoi = members.filter(doiOf);
  if (all(doiOf).length > 1 && !(withDoi.every((r) => r.pmid) && new Set(withDoi.map((r) => r.pmid)).size === 1)) return 'different DOIs';
  if (tier !== 'title') return null;
  const journals = all((r) => journalOf(r.journal).join(' ')).map((j) => j.split(' '));
  if (journals.some((a, i) => journals.slice(i + 1).some((b) => !compatible(a, b)))) return 'different journals';
  if (new Set(members.map((r) => r.pubTypes.includes('Conference abstract'))).size > 1) return 'one is a conference abstract';
  const years = all((r) => Number(r.year));
  return years.length && Math.max(...years) - Math.min(...years) > 1 ? 'years differ' : null;
}

// Pairs of records that share a key. `judge` returns [sure, why] or null.
// shortcut: in a large group a record is compared with its 50 neighbours, and an uncertain one is listed with the next only; index finer if a real pair is missed
function pairs(records, key, order, judge) {
  const buckets = new Map();
  for (const r of records) {
    const k = key(r);
    if (k) (buckets.get(k) ?? buckets.set(k, []).get(k)).push(r);
  }
  const found = [];
  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => order(a).localeCompare(order(b)) || (a.id < b.id ? -1 : 1));
    for (let i = 0; i < bucket.length; i++) {
      for (let j = i + 1; j < bucket.length && j <= i + 50; j++) {
        const verdict = judge(bucket[i], bucket[j]);
        if (verdict && (verdict[0] || bucket.length <= 20 || j === i + 1)) found.push([bucket[i], bucket[j], ...verdict]);
      }
    }
  }
  return found;
}

function titleRule(a, b) {
  if (doiOf(a) && doiOf(a) === doiOf(b)) return null; // a shared DOI is judged by its own rule
  const x = surname(a.authors); const y = surname(b.authors);
  const gap = a.year && b.year ? Math.abs(a.year - b.year) : null;
  if (GENERIC.test(norm(a.title))) return (x && y && x !== y) || gap > 1 ? null : [false, 'same generic title'];
  const why = a.pmid && b.pmid && a.pmid !== b.pmid ? 'different PubMed IDs'
    : doiOf(a) && doiOf(b) && !(a.pmid && a.pmid === b.pmid) ? 'different DOIs'
      : gap === null ? 'a year is missing' : gap > 1 ? 'years differ' : !x || !y ? 'a first author is missing' : x !== y ? 'different first authors'
        : !compatible(journalOf(a.journal), journalOf(b.journal)) ? 'different journals'
          : a.pubTypes.includes('Conference abstract') !== b.pubTypes.includes('Conference abstract') ? 'one is a conference abstract' : null;
  return why ? [false, `same title, ${why}`] : [true, 'same title, year and first author'];
}

function doiRule(a, b) {
  const [short, long] = [norm(a.title), norm(b.title)].sort((p, q) => p.length - q.length);
  // A title may be the other without its subtitle; "Reply" is the start of too many.
  const agree = short && (short === long || (short.split(' ').length >= 4 && long.startsWith(`${short} `)))
    && !(GENERIC.test(short) && surname(a.authors) !== surname(b.authors));
  return agree ? [true, 'same DOI'] : [false, 'same DOI, different titles'];
}

// Answers already given: `keptBoth` pairs are different papers, `merged` pairs are the same one.
export function findDuplicates(records, { keptBoth = [], merged = [] } = {}) {
  const sorted = [...records].sort((a, b) => (a.id < b.id ? -1 : 1));
  const byId = new Map(sorted.map((r) => [r.id, r]));
  const parent = new Map(sorted.map((r) => [r.id, r.duplicateOf ?? r.id]));
  const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)));
  const groups = new Map();
  for (const r of sorted) (groups.get(find(r.id)) ?? groups.set(find(r.id), []).get(find(r.id))).push(r);
  const before = [...groups.keys()];
  const reason = new Map(); const doubts = [];

  const tiers = {
    person: () => merged.filter(([a, b]) => byId.has(a) && byId.has(b)).map(([a, b]) => [byId.get(a), byId.get(b), true, 'answered by a person']),
    pmid: () => {
      const first = new Map();
      return sorted.filter((r) => r.pmid).flatMap((r) => (first.has(r.pmid) ? [[first.get(r.pmid), r, true, 'same PubMed ID']] : (first.set(r.pmid, r), [])));
    },
    doi: () => pairs(sorted, doiOf, (r) => norm(r.title), doiRule),
    title: () => pairs(sorted, (r) => (!registry(r) && /\p{L}/u.test(norm(r.title)) ? norm(r.title) : ''), (r) => `${surname(r.authors)} ${r.year}`, titleRule),
  };
  // Strong evidence first. A connected set is merged only as a whole and only without a conflict: none is bridged, whatever the order.
  for (const [tier, edgesOf] of Object.entries(tiers)) {
    const sure = [];
    for (const [a, b, certain, why] of edgesOf()) (certain ? sure : doubts).push([a.id, b.id, why]);
    const links = new Map();
    for (const [a, b, why] of sure) {
      const x = find(a); const y = find(b);
      if (x === y) continue;
      for (const [from, to] of [[x, y], [y, x]]) (links.get(from) ?? links.set(from, []).get(from)).push([to, a, b, why]);
    }
    const seen = new Set();
    for (const start of links.keys()) {
      if (seen.has(start)) continue;
      seen.add(start);
      const roots = [start]; const edges = [];
      for (let i = 0; i < roots.length; i++) {
        for (const [to, a, b, why] of links.get(roots[i])) {
          edges.push([a, b, why]);
          if (!seen.has(to)) { seen.add(to); roots.push(to); }
        }
      }
      const members = roots.flatMap((r) => groups.get(r));
      const against = conflict(members, tier, keptBoth);
      if (against) { for (const [a, b, why] of edges) doubts.push([a, b, `${why}, but ${against}`]); continue; }
      for (const [a, b, why] of edges) for (const id of [a, b]) {
        const root = byId.get(id).duplicateOf ?? id;
        if (!reason.has(root)) reason.set(root, why);
      }
      for (const r of roots.slice(1)) parent.set(r, start);
      groups.set(start, members);
      for (const r of roots.slice(1)) groups.delete(r);
    }
  }

  const certain = [];
  const joined = new Map();
  for (const root of before) (joined.get(find(root)) ?? joined.set(find(root), []).get(find(root))).push(byId.get(root));
  for (const roots of joined.values()) {
    const [keep, ...rest] = roots.sort(better);
    for (const r of rest) certain.push([keep.id, r.id, reason.get(r.id) ?? reason.get(keep.id)]);
  }

  // A doubt is about the two records that would be kept, asked once.
  const keptAs = new Map();
  for (const [final, roots] of joined) keptAs.set(final, roots[0].id);
  const uncertain = new Map();
  for (const [a, b, why] of doubts) {
    const x = find(a); const y = find(b);
    if (x === y) continue;
    const pair = [keptAs.get(x), keptAs.get(y)].sort();
    const one = new Set(groups.get(x).map((r) => r.id)); const other = new Set(groups.get(y).map((r) => r.id));
    if (keptBoth.some(([p, q]) => (one.has(p) && other.has(q)) || (one.has(q) && other.has(p)))) continue;
    if (!uncertain.has(pair.join())) uncertain.set(pair.join(), [...pair, why]);
  }
  return { certain, uncertain: [...uncertain.values()] };
}

function restore(r) {
  if (!r.own) return;
  for (const k of KEYS) { if (k in r.own) r[k] = r.own[k]; else delete r[k]; }
  delete r.own;
}

// The kept record as its own values plus what its duplicates have, computed afresh.
export function repool(review, id) {
  const kept = review.records[id];
  const was = kept.retracted;
  restore(kept);
  const dups = Object.values(review.records).filter((r) => r.duplicateOf === id).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (dups.length) kept.own = snapshot(kept);
  for (const d of dups) {
    for (const k of ['pmid', 'pmcid', 'doi', 'authors', 'journal', 'year']) kept[k] ||= d[k];
    if (d.abstract.length > kept.abstract.length) kept.abstract = d.abstract;
    kept.openAccess ||= d.openAccess && kept.pmcid === d.pmcid;
    kept.retracted ||= d.retracted;
    for (const k of ['pubTypes', 'trialIds', 'foundBy']) kept[k] = union(kept[k], d[k]);
    kept.sources = [...new Map([...(kept.sources ?? []), ...(d.sources ?? [])].map((s) => [`${s.name}\n${s.id}`, s])).values()];
  }
  if (kept.retracted && kept.status === 'included') Object.assign(kept, { status: 'excluded', reason: 'retracted' });
  else if (was && !kept.retracted && kept.reason === 'retracted') Object.assign(kept, { status: 'candidate', reason: '' });
}

// A database gave a kept record newer details: they are its own.
export function keepOwn(old, fresh, foundBy) {
  const own = { ...old.own, ...snapshot(fresh) };
  own.foundBy = union(old.own.foundBy, [foundBy]);
  return own;
}

// The registry entry and the papers that name its number, and no other trial, are one study.
function link(review) {
  const live = Object.values(review.records).filter((r) => !r.duplicateOf).sort((a, b) => (a.id < b.id ? -1 : 1));
  const byTrial = new Map();
  for (const r of live) {
    const numbers = r.trialIds.filter((t) => t.startsWith('NCT'));
    if (!registry(r) && numbers.length === 1) (byTrial.get(numbers[0]) ?? byTrial.set(numbers[0], []).get(numbers[0])).push(r);
  }
  for (const entry of live.filter(registry)) {
    const number = entry.id.slice(3);
    const study = [entry, ...(byTrial.get(number) ?? [])];
    if (study.length < 2) continue;
    const group = study.find((r) => r.group)?.group ?? number;
    for (const r of study) r.group ||= group;
  }
}

const has = (list, a, b) => list.some((p) => p.includes(a) && p.includes(b));

// Takes a person's answer, then merges all that is certain.
export function dedupe(review, { merge, keepBoth }) {
  const { records } = review;
  const rootOf = (id) => records[id].duplicateOf ?? id;
  const groupOf = (id) => Object.values(records).filter((r) => r.id === rootOf(id) || r.duplicateOf === rootOf(id));
  const release = (r) => { delete r.duplicateOf; delete r.duplicateWhy; };
  const pair = (value, option) => {
    const ids = value.split(',').map((s) => s.trim());
    if (ids.length !== 2 || ids[0] === ids[1]) throw new Error(`${option} takes two different ids: <idA>,<idB>`);
    for (const id of ids) if (!Object.hasOwn(records, id)) throw new Error(`unknown paper ${id}`);
    return ids.sort();
  };
  review.merged ??= []; review.keptBoth ??= [];
  if (merge !== undefined) {
    const [a, b] = pair(merge, '--merge');
    const one = groupOf(a); const other = groupOf(b);
    if (rootOf(a) !== rootOf(b)) {
      const against = conflict([...one, ...other], 'person', []);
      if (against) throw new Error(`not merged: ${against}${against === 'opposite decisions' ? ': screen them so that they agree, then merge' : ''}`);
    }
    review.keptBoth = review.keptBoth.filter(([p, q]) => !(one.some((r) => r.id === p || r.id === q) && other.some((r) => r.id === p || r.id === q)));
    if (!has(review.merged, a, b)) review.merged.push([a, b]);
  }
  if (keepBoth !== undefined) {
    const [a, b] = pair(keepBoth, '--keep-both');
    if (!has(review.keptBoth, a, b)) review.keptBoth.push([a, b]);
    review.merged = review.merged.filter(([p, q]) => p !== a || q !== b);
    if (rootOf(a) === rootOf(b)) {
      // The whole group comes apart; what is still certain is merged again below.
      const root = rootOf(a);
      groupOf(root).forEach(release);
      repool(review, root);
    }
  }
  const { certain, uncertain } = findDuplicates(Object.values(records), review);
  for (const [keep, drop, why] of certain) {
    restore(records[drop]);
    for (const r of Object.values(records)) if (r.duplicateOf === drop) r.duplicateOf = keep;
    Object.assign(records[drop], { duplicateOf: keep, duplicateWhy: why });
  }
  for (const id of new Set(certain.map(([keep]) => keep))) repool(review, id);
  link(review);
  return { certain, uncertain };
}
