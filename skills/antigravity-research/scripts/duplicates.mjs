// Records of one paper from several databases: merged when certain, listed for a person when not. Nothing is deleted.

// What a kept record can receive from its duplicates. `own` holds its own values, so a merge can be undone.
const KEYS = ['pmid', 'pmcid', 'doi', 'abstract', 'openAccess', 'retracted', 'authors', 'journal', 'year', 'pubTypes', 'trialIds', 'foundBy', 'sources'];
const snapshot = (r) => structuredClone(Object.fromEntries(KEYS.filter((k) => k in r).map((k) => [k, r[k]])));
const union = (a, b) => [...new Set([...a, ...b])];

// A title or name without markup, Latin and Greek accents and case.
const plain = (s) => String(s ?? '').replace(/<\/?(i|b|u|em|strong|sup|sub|scp|sc|italic|bold|inf|br|span|mml:\w+)\b[^<>]*>/gi, '')
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/[®©™]/g, '')
  .normalize('NFKD').replace(/(?<=[\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+/gu, '').toLowerCase();
const norm = (s) => plain(s).match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)?.join(' ') ?? '';
// A hyphen that is a minus sign: "HER2-", "(-)", "-5". Between two words it is punctuation.
const MINUS = /(?<=[\p{L}\p{N}\p{M})\]])[-‐‑–](?![\p{L}\p{N}([])|(?<![\p{L}\p{N}\p{M})\]])[-‐‑–](?=\p{N})|\(\s*[-‐‑–]\s*\)/gu;
// What two titles must share to be certainly the same: the words and every sign that changes a meaning.
const exactly = (s) => plain(s).replace(MINUS, ' − ').match(/[\p{L}\p{N}\p{M}]+|[\p{Sm}\p{So}\p{Sc}%‰/\\*#&†‡]/gu)?.join(' ') ?? '';

const GENERIC = /^(in )?(the )?(invited )?(authors? (s )?)?(reply|replies|responses?|corrections?|corrigend(um|a)|errat(um|a)|editorial( comments?| commentary)?|comments?|commentary|commentaries|letters?|retraction|introduction|preface|foreword|abstracts?|discussion|news|summary)( (to|from|by) .*)?$/;
const NOTICE = /^(erratum|errata|corrigendum|corrigenda|correction|retraction|expression of concern|comment|commentary)( (note|notice))?( (to|for|on|of))?( |$)/;
// A notice about a paper, or its protocol, is not the paper.
function kindOf(r, title) {
  const word = title.match(NOTICE)?.[1] || (/\bstudy protocol\b|\bprotocol (for|of) (a|an|the)\b|\bprotocol$/.test(title) ? 'protocol' : '')
    || r.pubTypes.join('\n').match(/^(published erratum|retraction of publication|comment|clinical trial protocol)$/im)?.[0].toLowerCase() || '';
  return word.match(/errat|corrig|correction/) ? 'erratum' : word.match(/retraction|comment|protocol|concern/)?.[0] ?? '';
}
const doiOf = (r) => String(r.doi ?? '').toLowerCase().match(/10\.\d{4,9}\/\S+/)?.[0].replace(/[.,;]+$/, '') ?? '';
const registry = (r) => r.id.startsWith('CT-');

// "Bhatt DL, Szarek M", "Bhatt, Deepak L.; Szarek, Michael" and "van der Berg J." alike.
function surname(authors) {
  const name = String(authors ?? '').split(/[;,]/)[0].trim().split(/\s+/);
  while (name.length > 1 && /^((\p{Lu}\.?-?){1,3}|Jr\.?|Sr\.?)$/u.test(name.at(-1))) name.pop();
  return norm(name.join(' ')).replaceAll(' ', '');
}

// Databases abbreviate journals: word by word, one is the start of the other ("N Engl J Med"), but "Cancers" is not "Cancer".
const journalOf = (s) => norm(String(s ?? '').replace(/\(.*?\)|\[.*?\]/g, '').split(/\s*[:=]\s/)[0]).split(' ').filter((w) => w && !/^(the|of|and)$/.test(w));
const sameWord = (a, b) => (a.startsWith(b) || b.startsWith(a)) && ![`${a}s`, `${a}es`].includes(b) && ![`${b}s`, `${b}es`].includes(a);
const compatible = (a, b) => !a.length || !b.length || (a.length === b.length && a.every((w, i) => sameWord(w, b[i])));

// What the rules compare, worked out once for each record.
function face(r) {
  const title = norm(r.title);
  return {
    id: r.id, pmid: r.pmid, doi: doiOf(r), title, exact: exactly(r.title), surname: surname(r.authors), journal: journalOf(r.journal),
    year: Number(r.year) || null, conference: r.pubTypes.includes('Conference abstract'), kind: kindOf(r, title), registry: registry(r),
  };
}
const gap = (a, b) => (a.year && b.year ? Math.abs(a.year - b.year) : null);
const KIND = 'one is an erratum, retraction notice, comment or protocol';

const verdicts = (r) => [r.status, r.agreed, ...Object.values(r.human ?? {})].map((v) => String(v?.decision ?? v).match(/^(includ|exclud)/)?.[1]).filter(Boolean);
// Kept: a decision, then a PubMed ID, then the most information.
const rank = (r) => [r.agreed || Object.keys(r.human ?? {}).length ? 2 : r.status !== 'candidate' ? 1 : 0, r.pmid ? 1 : 0,
  [r.doi, r.pmcid, r.abstract, r.authors, r.journal, r.year, r.title].filter(Boolean).length, r.abstract?.length ?? 0];
const better = (a, b) => {
  const x = rank(a); const y = rank(b);
  const i = x.findIndex((v, n) => v !== y[n]);
  return i < 0 ? (a.id < b.id ? -1 : 1) : y[i] - x[i];
};

// Same DOI: one title may be the other without its subtitle.
function doiRule(a, b) {
  if (a.kind !== b.kind) return [false, `same DOI, ${KIND}`];
  const [short, long] = [a.exact, b.exact].sort((p, q) => p.length - q.length);
  const same = short && short === long;
  // "Reply" is the start of too many, and what follows a subtitle's colon is a word, not a sign.
  const shortened = short && short.split(' ').length >= 4 && long.startsWith(`${short} `) && /^[\p{L}\p{N}]/u.test(long.slice(short.length + 1))
    && a.surname && a.surname === b.surname && gap(a, b) !== null && gap(a, b) <= 1 && a.conference === b.conference;
  const agree = (same || shortened) && !(GENERIC.test(a.title) && a.surname !== b.surname);
  return agree ? [true, 'same DOI'] : [false, 'same DOI, different titles'];
}

// Why two records must not be joined by the script, whatever chain of others leads from one to the other.
function disagree(a, b) {
  if (a.kind !== b.kind) return KIND;
  if (a.pmid && b.pmid) return a.pmid === b.pmid ? null : 'different PubMed IDs';
  if (a.doi && b.doi) return a.doi !== b.doi ? 'different DOIs' : doiRule(a, b)[0] ? null : 'titles differ';
  if (a.exact !== b.exact) return 'titles differ';
  if (!compatible(a.journal, b.journal)) return 'different journals';
  if (a.conference !== b.conference) return 'one is a conference abstract';
  if (a.surname && b.surname && a.surname !== b.surname) return 'different first authors';
  return gap(a, b) > 1 ? 'years differ' : null;
}

// Why these clusters must not become one record (tier: person, or the script's own evidence). Returns [why, idA, idB].
function conflict(clusters, tier, keptBoth, faces) {
  const members = clusters.flat();
  const ids = new Set(members.map((r) => r.id));
  if (keptBoth.some(([a, b]) => ids.has(a) && ids.has(b))) return ['a pair among them was answered as different'];
  if (new Set(members.flatMap(verdicts)).size > 1) return ['opposite decisions'];
  if (members.length > 1 && members.some(registry)) return ['a registry entry is not a duplicate of a paper'];
  if (tier === 'person') return null;
  // Records that compare alike are checked once, so a thousand copies stay quick.
  const distinct = new Map();
  clusters.forEach((cluster, at) => {
    for (const r of cluster) {
      const { id, ...rest } = faces.get(r.id);
      const key = JSON.stringify(rest);
      const seen = distinct.get(key);
      if (!seen) distinct.set(key, { id, at });
      else if (seen.at !== at) seen.at = -1;
    }
  });
  const list = [...distinct.values()];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      // Two of one cluster were joined before; only new neighbours are judged.
      if (list[i].at === list[j].at && list[i].at !== -1) continue;
      const why = disagree(faces.get(list[i].id), faces.get(list[j].id));
      if (why) return [why, list[i].id, list[j].id];
    }
  }
  return null;
}

// Pairs of records that share a key. `judge` returns [sure, why] or null.
// shortcut: in a large group a record is compared with its 50 neighbours, and an uncertain one is listed with the next only; such a group is named (`crowds`) so that a person looks at it
function pairs(records, keys, order, judge, crowds) {
  const buckets = new Map();
  for (const r of records) for (const k of keys(r)) if (k) (buckets.get(k) ?? buckets.set(k, []).get(k)).push(r);
  const found = [];
  for (const [shared, bucket] of buckets) {
    bucket.sort((a, b) => order(a).localeCompare(order(b)) || (a.id < b.id ? -1 : 1));
    if (bucket.length > 20) crowds.push({ shared, bucket, judge });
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
  if (a.doi && a.doi === b.doi) return null; // a shared DOI is judged by its own rule
  const x = a.surname; const y = b.surname;
  const apart = gap(a, b);
  if (a.kind === b.kind && GENERIC.test(a.title)) return (x && y && x !== y) || apart > 1 ? null : [false, 'same generic title'];
  const why = a.kind !== b.kind ? KIND : a.exact !== b.exact ? 'but signs differ'
    : a.pmid && b.pmid && a.pmid !== b.pmid ? 'different PubMed IDs'
      : a.doi && b.doi && !(a.pmid && a.pmid === b.pmid) ? 'different DOIs'
        : apart === null ? 'a year is missing' : apart > 1 ? 'years differ' : !x || !y ? 'a first author is missing' : x !== y ? 'different first authors'
          : !compatible(a.journal, b.journal) ? 'different journals' : a.conference !== b.conference ? 'one is a conference abstract' : null;
  return why ? [false, `same title, ${why}`] : [true, 'same title, year and first author'];
}

// Without a shared DOI, a title that is the start of another (a missing subtitle) is a question.
function startRule(a, b) {
  if ((a.doi && a.doi === b.doi) || gap(a, b) === null || gap(a, b) > 1) return null;
  const [short, long] = [a.title, b.title].sort((p, q) => p.length - q.length);
  return long.startsWith(`${short} `) ? [false, 'one title is the start of the other'] : null;
}

// Answers already given: `keptBoth` pairs are different papers, `merged` pairs are the same one.
// `large` names the groups in which not every pair was asked.
export function findDuplicates(records, { keptBoth = [], merged = [] } = {}) {
  const sorted = [...records].sort((a, b) => (a.id < b.id ? -1 : 1));
  const byId = new Map(sorted.map((r) => [r.id, r]));
  const faces = new Map(sorted.map((r) => [r.id, face(r)]));
  const all = [...faces.values()];
  const rootBefore = (id) => byId.get(id).duplicateOf ?? id;
  const parent = new Map(sorted.map((r) => [r.id, r.duplicateOf ?? r.id]));
  const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)));
  const groups = new Map();
  for (const r of sorted) (groups.get(find(r.id)) ?? groups.set(find(r.id), []).get(find(r.id))).push(r);
  const before = [...groups.keys()];
  const links = new Map(); // the joins made, by the records as they were before
  const doubts = []; const crowds = [];
  const add = (map, key, value) => (map.get(key) ?? map.set(key, []).get(key)).push(value);

  // A title that opens with "Correction to:" and the like is filed with the title of its paper.
  const titleKey = (f) => (!f.registry && /\p{L}/u.test(f.title) ? [f.title.replace(NOTICE, '') || f.title] : []);
  const titled = new Set(all.filter((f) => f.surname && f.title).map((f) => `${f.surname}|${f.title}`));
  const starts = (f) => (f.registry || !f.surname || !f.title ? [] : f.title.split(' ')
    .map((_, i, w) => `${f.surname}|${w.slice(0, i + 1).join(' ')}`).filter((k) => titled.has(k)));
  // Only a title that some longer one begins with makes a group.
  const extended = new Set(all.flatMap((f) => starts(f).slice(0, -1)));
  const startKeys = (f) => starts(f).filter((k) => extended.has(k));
  const tiers = {
    person: () => merged.filter(([a, b]) => byId.has(a) && byId.has(b)).map(([a, b]) => [faces.get(a), faces.get(b), true, 'answered by a person']),
    pmid: () => {
      const first = new Map();
      return all.filter((f) => f.pmid).flatMap((f) => (first.has(f.pmid) ? [[first.get(f.pmid), f, true, 'same PubMed ID']] : (first.set(f.pmid, f), [])));
    },
    doi: () => pairs(all, (f) => (f.doi ? [`DOI ${f.doi}`] : []), (f) => f.exact, doiRule, crowds),
    title: () => [
      ...pairs(all, titleKey, (f) => `${f.surname} ${f.year}`, titleRule, crowds),
      ...pairs(all, startKeys, (f) => f.title, startRule, crowds),
    ],
  };
  // Strong evidence first. A connected set is merged only as a whole and only without a conflict: none is bridged, whatever the order.
  const strength = ['pmid', 'doi', 'title', 'person'];
  for (const [tier, edgesOf] of Object.entries(tiers)) {
    const sure = [];
    for (const [a, b, certain, why] of edgesOf()) (certain ? sure : doubts).push([a.id, b.id, why]);
    const next = new Map();
    for (const [a, b, why] of sure) {
      const x = find(a); const y = find(b);
      if (x === y) continue;
      add(next, x, [y, a, b, why]);
      add(next, y, [x, a, b, why]);
    }
    const seen = new Set();
    for (const start of next.keys()) {
      if (seen.has(start)) continue;
      seen.add(start);
      const roots = [start]; const edges = [];
      for (let i = 0; i < roots.length; i++) {
        for (const [to, a, b, why] of next.get(roots[i])) {
          edges.push([a, b, why]);
          if (!seen.has(to)) { seen.add(to); roots.push(to); }
        }
      }
      const against = conflict(roots.map((r) => groups.get(r)), tier, keptBoth, faces);
      if (against) {
        const [reason, p, q] = against;
        for (const [a, b, why] of edges) doubts.push([a, b, `${why}, but ${reason}`]);
        if (p) doubts.push([p, q, reason]);
        continue;
      }
      for (const [a, b, why] of edges) {
        const x = rootBefore(a); const y = rootBefore(b);
        const link = { why, rank: strength.indexOf(tier) };
        add(links, x, { ...link, to: y });
        add(links, y, { ...link, to: x });
      }
      for (const r of roots.slice(1)) parent.set(r, start);
      groups.set(start, roots.flatMap((r) => groups.get(r)));
      for (const r of roots.slice(1)) groups.delete(r);
    }
  }

  const certain = [];
  const joined = new Map();
  for (const root of before) add(joined, find(root), byId.get(root));
  const keptAs = new Map();
  for (const [final, roots] of joined) {
    const [keep, ...rest] = roots.sort(better);
    keptAs.set(final, keep.id);
    // The reason is the weakest join on the way from the kept record.
    const way = new Map([[keep.id, null]]);
    for (const [from, so] of way) for (const l of links.get(from) ?? []) if (!way.has(l.to)) way.set(l.to, so?.rank > l.rank ? so : l);
    for (const r of rest) certain.push([keep.id, r.id, way.get(r.id).why]);
  }

  // A doubt is about the two records that would be kept, asked once.
  const pairOf = (x, y) => [keptAs.get(x), keptAs.get(y)].sort();
  const apart = new Set(keptBoth.filter(([a, b]) => byId.has(a) && byId.has(b)).map(([a, b]) => pairOf(find(a), find(b)).join()));
  const uncertain = new Map();
  for (const [a, b, why] of doubts) {
    const x = find(a); const y = find(b);
    if (x === y) continue;
    const pair = pairOf(x, y);
    if (!apart.has(pair.join()) && !uncertain.has(pair.join())) uncertain.set(pair.join(), [...pair, why]);
  }

  const large = new Map();
  for (const { shared, bucket, judge } of crowds) {
    const roots = bucket.map((f) => find(f.id));
    if (new Set(roots).size < 2) continue;
    let budget = 1e6; // a group too large to check through is named too
    const unasked = (a, i) => bucket.some((b, j) => {
      if (j <= i || roots[i] === roots[j]) return false;
      const pair = pairOf(roots[i], roots[j]).join();
      return !uncertain.has(pair) && !apart.has(pair) && (--budget < 0 || !!judge(a, b));
    });
    const ids = bucket.map((f) => f.id).sort();
    if (bucket.some(unasked)) large.set(ids.join(), { shared, size: ids.length, ids });
  }
  return { certain, uncertain: [...uncertain.values()], ...(large.size ? { large: [...large.values()] } : {}) };
}

const DECISION = ['status', 'reason', 'decidedBy'];

function restore(r) {
  // Unless a person has decided anew, what a retracted copy overruled comes back.
  if (r.overruled && r.status === 'excluded' && r.reason === 'retracted') {
    for (const k of DECISION) { if (k in r.overruled) r[k] = r.overruled[k]; else delete r[k]; }
  }
  delete r.overruled;
  if (!r.own) return;
  for (const k of KEYS) { if (k in r.own) r[k] = r.own[k]; else delete r[k]; }
  delete r.own;
}

// The kept record as its own values plus what its duplicates have, computed afresh.
export function repool(review, id) {
  const kept = review.records[id];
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
  if (kept.retracted && kept.status === 'included') {
    if (!kept.own?.retracted) kept.overruled = Object.fromEntries(DECISION.filter((k) => k in kept).map((k) => [k, kept[k]]));
    Object.assign(kept, { status: 'excluded', reason: 'retracted' });
  }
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
    review.keptBoth = review.keptBoth.filter(([p, q]) => p !== a || q !== b);
    if (rootOf(a) !== rootOf(b)) {
      const against = conflict([one, other], 'person', [])?.[0];
      if (against) throw new Error(`not merged: ${against}${against === 'opposite decisions' ? ': screen them so that they agree, then merge' : ''}`);
      const within = (group, id) => group.some((r) => r.id === id);
      const earlier = review.keptBoth.find(([p, q]) => (within(one, p) && within(other, q)) || (within(one, q) && within(other, p)));
      if (earlier) throw new Error(`not merged: ${earlier.join(' and ')} were answered as different: if they are the same paper after all, --merge ${earlier.join(',')} first`);
    }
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
  const { certain, uncertain, large = [] } = findDuplicates(Object.values(records), review);
  for (const [keep, drop, why] of certain) {
    restore(records[drop]);
    for (const r of Object.values(records)) if (r.duplicateOf === drop) r.duplicateOf = keep;
    Object.assign(records[drop], { duplicateOf: keep, duplicateWhy: why });
  }
  for (const id of new Set(certain.map(([keep]) => keep))) repool(review, id);
  link(review);
  return { certain, uncertain, large };
}
