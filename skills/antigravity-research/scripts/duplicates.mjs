// Records of one paper from several databases: merged when certain, listed for a person when not. Nothing is deleted.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// What a kept record can receive from its duplicates. `own` holds its own values, so a merge can be undone.
const KEYS = ['pmid', 'pmcid', 'doi', 'abstract', 'openAccess', 'retracted', 'authors', 'journal', 'year', 'pubTypes', 'trialIds', 'foundBy', 'sources', 'human', 'agreed', 'other'];
// The state of a record's text: which text it has, the "not retrieved" mark, and `textFrom`, the duplicate whose file is read.
const TEXT = ['text', 'imageTables', 'notRetrieved', 'unmarked', 'textFrom'];
const snapshot = (r) => structuredClone({ ...Object.fromEntries([...KEYS, ...TEXT].filter((k) => k in r).map((k) => [k, r[k]])), text: r.text ?? null });
// Where the text a record shows is kept, in papers/.
export const textFile = (r) => `${r.textFrom ?? r.id}.txt`;
const union = (a, b) => [...new Set([...a, ...b])];

// A title or name without markup, Latin and Greek accents and case.
const plain = (s) => String(s ?? '').replace(/<\/?(i|b|u|em|strong|sup|sub|scp|sc|italic|bold|inf|br|span|mml:\w+)\b[^<>]*>/gi, '')
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/[®©™]/g, '')
  .normalize('NFKD').replace(/(?<=[\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+/gu, '').toLowerCase();
// The key under which titles meet: "&" and "and", and a lone Greek letter and its name, meet too and are then asked.
const GREEK = Object.fromEntries([...'αβγδεζηθικλμνξοπρστυφχψω'].map((c, i) => [c, 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega'.split(' ')[i]]));
const norm = (s) => plain(s).replaceAll('&', ' and ').replace(/(?<!\p{Script=Greek})[α-ω](?!\p{Script=Greek})/gu, (c) => ` ${GREEK[c] ?? c} `)
  .match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)?.join(' ') ?? '';
// A hyphen that is a minus sign: "HER2-", "(-)", "-5". Between two words it is punctuation.
const MINUS = /(?<=[\p{L}\p{N}\p{M})\]])[-‐‑–](?![\p{L}\p{N}([])|(?<![\p{L}\p{N}\p{M})\]])[-‐‑–](?=\p{N})|\(\s*[-‐‑–]\s*\)/gu;
// What two titles must share to be certainly the same: the words and every sign that changes a meaning.
const exactly = (s) => plain(s).replace(MINUS, ' − ').match(/[\p{L}\p{N}\p{M}]+|[\p{Sm}\p{So}\p{Sc}%‰/\\*#&†‡]/gu)?.join(' ') ?? '';

const GENERIC = /^(in )?(the )?(invited )?(authors? (s )?)?(reply|replies|responses?|corrections?|corrigend(um|a)|errat(um|a)|editorial( comments?| commentary)?|comments?|commentary|commentaries|letters?|retraction|introduction|preface|foreword|abstracts?|discussion|news|summary)( (to|from|by) .*)?$/;
// Notice wording at the start of a title: "Correction to:", "Erratum". "Correction of iron deficiency" is an ordinary title.
const NOTICE = /^\W*((erratum|errata|corrigendum|corrigenda|expression of concern|(retraction|correction) (note|notice)|comment on|correction to)\b|(correction|retraction|comment|commentary)( (to|for|on|of))?\s*($|[:\]"“'‘—–]|- ))[\s:\]"“'‘—–-]*((to|for|on|of)\b[\s:]*)?/;
const kind = (word) => (/errat|corrig|correction/.test(word) ? 'erratum' : word.match(/retraction|comment|protocol|concern/)?.[0] ?? '');
// What a title says of itself, and what the database's publication type says.
const noticeOf = (r, title) => kind(plain(r.title).match(NOTICE)?.[1] ?? '') || (/\bstudy protocol\b|\bprotocol (for|of) (a|an|the)\b|\bprotocol$/.test(title) ? 'protocol' : '');
const typeOf = (r) => kind(r.pubTypes.join('\n').match(/^(published erratum|retraction of publication|comment|clinical trial protocol)$/im)?.[0].toLowerCase() ?? '');
const STOP = /^(a|an|the|of|in|on|for|and|or|to|with|by|vs|versus)$/;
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
    year: Number(r.year) || null, conference: r.pubTypes.includes('Conference abstract'), notice: noticeOf(r, title), type: typeOf(r),
    typed: r.pubTypes.some((t) => t !== 'Conference abstract'), registry: registry(r),
    bare: norm(plain(r.title).replace(NOTICE, '')) || title, words: new Set(title.split(' ').filter((w) => w && !STOP.test(w))),
  };
}
const gap = (a, b) => (a.year && b.year ? Math.abs(a.year - b.year) : null);
const KIND = 'one is an erratum, retraction notice, comment or protocol';
// Under one PubMed ID only the title can tell them apart; under one DOI a type that one record lacks is no difference.
function kindsDiffer(a, b) {
  if (a.pmid && a.pmid === b.pmid) return a.notice !== b.notice;
  if (a.doi && a.doi === b.doi) return a.notice !== b.notice || (a.type !== b.type && a.typed && b.typed);
  return (a.notice || a.type) !== (b.notice || b.type);
}
// A conference abstract and a paper: same first author, a year apart at most, 60% of the shorter title's words shared.
function reworded(a, b) {
  if (a.conference === b.conference || (a.doi && a.doi === b.doi) || a.title === b.title || !a.surname || a.surname !== b.surname || gap(a, b) === null || gap(a, b) > 1) return null;
  const [few, more] = [a.words, b.words].sort((p, q) => p.size - q.size);
  let shared = 0;
  for (const w of few) if (more.has(w)) shared++;
  return few.size && shared >= 0.6 * few.size ? [false, 'one is a conference abstract, most title words shared'] : null;
}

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
  if (kindsDiffer(a, b)) return [false, `same DOI, ${KIND}`];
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
  if (kindsDiffer(a, b)) return KIND;
  if (a.pmid && b.pmid) return a.pmid === b.pmid ? null : 'different PubMed IDs';
  if (a.doi && b.doi) return a.doi !== b.doi ? 'different DOIs' : doiRule(a, b)[0] ? null : 'titles differ';
  if (a.exact !== b.exact) return 'titles differ';
  if (!compatible(a.journal, b.journal)) return 'different journals';
  if (a.conference !== b.conference) return 'one is a conference abstract';
  if (a.surname && b.surname && a.surname !== b.surname) return 'different first authors';
  return gap(a, b) > 1 ? 'years differ' : null;
}

// Why these clusters must not become one record (tier: person, or the script's own evidence). Returns [why, idA, idB].
function conflict(clusters, tier, apart, faces) {
  const members = clusters.flat();
  const ids = members.map((r) => r.id).filter(apart.heard).sort();
  const pair = apart.between(ids, ids);
  if (pair) return [`${pair.sort().join(' and ')} were answered as different`];
  if (members.length > 1 && members.some(registry)) return ['a registry entry is not a duplicate of a paper'];
  if (tier === 'person') return null;
  // Records that compare alike are checked once, so a thousand copies stay quick.
  const distinct = new Map();
  clusters.forEach((cluster, at) => {
    for (const r of cluster) {
      const { id, words, ...rest } = faces.get(r.id);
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
// shortcut: in a large group a record is compared with its 50 neighbours, and an uncertain one is listed with the next only; such a group is named (`crowds`) so that a person can answer it as a whole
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
  const differ = kindsDiffer(a, b);
  if (!differ && GENERIC.test(a.title)) return (x && y && x !== y) || apart > 1 ? null : [false, 'same generic title'];
  const why = differ ? KIND : a.exact !== b.exact ? 'but signs or spelling differ'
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

// A person's answers, oldest first: { same, ids } says that all those records are one paper, or all different ones.
// Ids listed together in an inner list were merged when a "different" answer was given: it says nothing about the pairs among them.
// The latest answer that speaks about both records of a pair decides, so what is saved grows with the answers only.
function answered(answers) {
  const places = answers.map((a) => new Map(a.ids.flatMap((one, at) => [one].flat().map((id) => [id, at]))));
  const held = new Map(); // record id -> the answers that hold it
  places.forEach((place, n) => { for (const id of place.keys()) (held.get(id) ?? held.set(id, []).get(id)).push(n); });
  const decider = (a, b) => {
    const mine = held.get(a) ?? [];
    for (let i = mine.length - 1; i >= 0; i--) {
      const at = places[mine[i]].get(b);
      if (at !== undefined && (answers[mine[i]].same || at !== places[mine[i]].get(a))) return mine[i];
    }
    return -1;
  };
  const different = (a, b) => answers[decider(a, b)]?.same === false;
  const between = (one, other) => {
    for (const a of one) for (const b of other) if (different(a, b)) return [a, b];
    return null;
  };
  return { decider, different, between, heard: (id) => held.has(id) };
}

// `large` names the groups in which not every pair was asked.
export function findDuplicates(records, { answers = [] } = {}) {
  const sorted = [...records].sort((a, b) => (a.id < b.id ? -1 : 1));
  const byId = new Map(sorted.map((r) => [r.id, r]));
  // By its own values: what a kept record received from its duplicates is no evidence about it.
  const faces = new Map(sorted.map((r) => [r.id, face({ ...r, ...r.own })]));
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
  const apart = answered(answers);

  // A title that opens with "Correction to:" and the like is filed with the title of its paper.
  const titleKey = (f) => (!f.registry && /\p{L}/u.test(f.title) ? [f.bare] : []);
  // Reworded abstracts: the papers of the same first author and about the same year, 20 listed for each.
  const abstractPairs = () => {
    const papers = new Map();
    for (const f of all) if (!f.conference && !f.registry && f.surname && f.year) add(papers, `${f.surname}|${f.year}`, f);
    return all.filter((f) => f.conference && f.surname && f.year).flatMap((a) => {
      const like = [];
      // shortcut: 200 unanswered matches for one abstract at a time; the rest follow once these are answered
      for (const year of [a.year - 1, a.year, a.year + 1]) {
        for (const p of papers.get(`${a.surname}|${year}`) ?? []) if (like.length < 200 && reworded(a, p) && !apart.different(a.id, p.id)) like.push(p);
      }
      if (like.length > 20) crowds.push({ shared: `conference abstract ${a.id} and similar papers`, bucket: [a, ...like], judge: reworded });
      return like.slice(0, 20).map((p) => [a, p, ...reworded(a, p)]);
    });
  };
  const titled = new Set(all.filter((f) => f.surname && f.title).map((f) => `${f.surname}|${f.title}`));
  const starts = (f) => (f.registry || !f.surname || !f.title ? [] : f.title.split(' ')
    .map((_, i, w) => `${f.surname}|${w.slice(0, i + 1).join(' ')}`).filter((k) => titled.has(k)));
  // Only a title that some longer one begins with makes a group.
  const extended = new Set(all.flatMap((f) => starts(f).slice(0, -1)));
  const startKeys = (f) => starts(f).filter((k) => extended.has(k));
  const strength = ['pmid', 'doi', 'title', 'person'];
  const join = (roots, edges, tier) => {
    for (const [a, b, why] of edges) {
      const x = rootBefore(a); const y = rootBefore(b);
      const link = { why, rank: strength.indexOf(tier) };
      add(links, x, { ...link, to: y });
      add(links, y, { ...link, to: x });
    }
    const [start, ...rest] = roots;
    groups.set(start, roots.flatMap((r) => groups.get(r)));
    for (const r of rest) { parent.set(r, start); groups.delete(r); }
  };
  // Why the groups of two records must stay apart, whatever a person said of the two.
  const against = (a, b) => (find(a) === find(b) ? null : conflict([groups.get(find(a)), groups.get(find(b))], 'person', apart, faces)?.[0]);
  // Each "same" answer by itself, the newest first. Of the records it still connects, those that nothing keeps from any other are joined.
  const said = answers.map(({ same, ids }, n) => ({ same, n, ids: ids.filter((id) => byId.has(id)) })).filter((a) => a.same).reverse();
  for (const connected of said.flatMap(({ ids }) => ids.reduce((sets, id) => {
    const near = sets.filter((set) => set.some((other) => !apart.different(id, other)));
    return [...sets.filter((set) => !near.includes(set)), [...near.flat(), id]];
  }, []))) {
    const named = [...new Map(connected.map((id) => [find(id), id])).values()];
    const free = named.filter((a) => !named.some((b) => against(a, b)));
    if (free.length > 1) join(free.map(find), free.slice(1).map((id) => [free[0], id, 'answered by a person']), 'person');
  }
  const tiers = [
    ['pmid', () => {
      const first = new Map();
      return all.filter((f) => f.pmid).flatMap((f) => (first.has(f.pmid) ? [[first.get(f.pmid), f, true, 'same PubMed ID']] : (first.set(f.pmid, f), [])));
    }],
    ['doi', () => pairs(all, (f) => (f.doi ? [`DOI ${f.doi}`] : []), (f) => f.exact, doiRule, crowds)],
    ['title', () => [
      ...pairs(all, titleKey, (f) => `${f.surname} ${f.year}`, titleRule, crowds),
      ...pairs(all, startKeys, (f) => f.title, startRule, crowds),
      ...abstractPairs(),
    ]],
  ];
  // Strong evidence first. A connected set is merged only as a whole and only without a conflict: none is bridged, whatever the order.
  for (const [tier, edgesOf] of tiers) {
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
      const against = conflict(roots.map((r) => groups.get(r)), tier, apart, faces);
      if (against) {
        const [reason, p, q] = against;
        for (const [a, b, why] of edges) doubts.push([a, b, `${why}, but ${reason}`]);
        if (p) doubts.push([p, q, reason]);
        continue;
      }
      join(roots, edges, tier);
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

  const large = new Map();
  const name = (shared, ids) => {
    const group = `G-${createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 8)}`;
    if (!large.has(group)) large.set(group, { group, shared, size: ids.flat().length, ids });
  };
  const pairOf = (x, y) => [keptAs.get(x), keptAs.get(y)].sort();
  const held = new Map(); // the answered records under each record that would be kept, worked out once
  const heardIn = (root) => held.get(root) ?? held.set(root, groups.get(root).map((r) => r.id).filter(apart.heard)).get(root);
  const separated = (x, y) => !!apart.between(heardIn(x), heardIn(y));
  const uncertain = []; const asked = new Set();
  // A pair answered as the same that is still apart stays a question, about the very records named; more than six of one answer are a group.
  for (const { ids, n } of said) {
    const open = ids.flatMap((a, i) => ids.slice(i + 1).filter((b) => find(a) !== find(b) && apart.decider(a, b) === n).map((b) => [a, b]));
    const why = ([a, b]) => `you said same, but ${[[a, b], ...ids.flatMap((c) => [[a, c], [b, c]])].reduce((found, two) => found ?? against(...two), null)}`;
    for (const [a, b] of open) asked.add(pairOf(find(a), find(b)).join());
    if (open.length <= 6) { uncertain.push(...open.map((pair) => [...pair, why(pair)])); continue; }
    const parts = new Map();
    for (const id of new Set(open.flat().sort())) add(parts, find(id), id);
    name(why(open[0]), [...parts.values()].map((one) => (one.length > 1 ? one : one[0])));
  }
  // Any other doubt is about the two records that would be kept, asked once.
  for (const [a, b, why] of doubts) {
    const x = find(a); const y = find(b);
    if (x === y) continue;
    const pair = pairOf(x, y);
    if (asked.has(pair.join()) || separated(x, y)) continue;
    asked.add(pair.join());
    uncertain.push([...pair, why]);
  }

  for (const { shared, bucket, judge } of crowds) {
    const roots = bucket.map((f) => find(f.id));
    if (new Set(roots).size < 2) continue;
    let budget = 1e6; // a group too large to check through is named too
    const unasked = (a, i) => bucket.some((b, j) => {
      if (j <= i || roots[i] === roots[j]) return false;
      return !separated(roots[i], roots[j]) && !asked.has(pairOf(roots[i], roots[j]).join()) && (--budget < 0 || !!judge(a, b));
    });
    if (!bucket.some(unasked)) continue;
    // The records that are still kept: an answer about the group is about them.
    name(shared, [...new Set(roots.map((r) => keptAs.get(r)))].sort());
  }
  return { certain, uncertain, ...(large.size ? { large: [...large.values()] } : {}) };
}

// What people decided, in a systematic review. Include and maybe both go on to full text.
export const side = (verdict) => (verdict === 'exclude' ? 'out' : 'on');
export const goesOn = (r) => !!r.agreed?.[1]?.verdict && side(r.agreed[1].verdict) === 'on';

// An answer given after a merge names the records it has seen (`merged`) and stands over theirs.
export const standing = (members, of) => {
  const held = members.map((m) => [m.id, of(m)]).filter(([, e]) => e);
  return held.filter(([id]) => !held.some(([, e]) => e.merged?.includes(id))).map(([, e]) => e);
};

// Two ways of typing one trial name are one name.
export const trialKey = (name) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export const otherTrial = (a, b) => !!trialKey(a) && !!trialKey(b) && trialKey(a) !== trialKey(b);

// The trial of one record and its duplicates, read from their entries and never copied. A name people settled (`agreed.trial`,
// apart from the verdicts) stands; else the one name the reviewers typed. `split`: two names stand, and there is no group.
export function trialState(members) {
  const distinct = (names) => [...new Map(names.map((n) => [trialKey(n), n])).values()];
  const said = {}; const all = [];
  for (const who of new Set(members.flatMap((m) => Object.keys(m.human?.[2] ?? {})))) {
    // An entry without a name stands over no name.
    const names = distinct(standing(members, (m) => (trialKey(m.human?.[2]?.[who]?.trial) ? m.human[2][who] : null)).map((e) => e.trial));
    if (names.length) { said[who] = names.join(' / '); all.push(...names); }
  }
  const names = distinct(all);
  const settled = standing(members, (m) => m.agreed?.trial).filter((e) => e.name);
  if (!settled.length) return { said, names, split: names.length > 1, name: names.length === 1 ? names[0] : '' };
  const covered = new Set(members.flatMap((m) => m.agreed?.trial?.merged ?? []));
  const split = distinct(settled.map((e) => e.name)).length > 1 || members.some((m) => !covered.has(m.id) && !m.agreed?.trial?.name
    && Object.values(m.human?.[2] ?? {}).some((e) => otherTrial(e.trial, settled[0].name)));
  return { said, names, split, name: split ? '' : settled[0].name };
}

// The status every list, count and table reads follows the agreed verdicts and nothing else.
export function settle(r, members = [r]) {
  const first = r.agreed?.[1];
  const second = goesOn(r) ? r.agreed[2] : null;
  const last = first?.verdict === 'exclude' ? first : second?.verdict ? second : null;
  const retracted = last && last.verdict !== 'exclude' && r.retracted;
  Object.assign(r, { status: !last ? 'candidate' : retracted || last.verdict === 'exclude' ? 'excluded' : 'included', reason: retracted ? 'retracted' : last?.reason ?? '' });
  if (last) r.decidedBy = last.by; else delete r.decidedBy;
  // A trial a person named is the group, and the registry link leaves it alone.
  const trial = goesOn(r) ? trialState(members).name : '';
  if (trial) { Object.assign(r, { group: trial, groupBy: 'person' }); delete r.linked; } else if (r.groupBy) { r.group = ''; delete r.groupBy; }
}

// The pooled view of what people entered on a kept record and its duplicates; each entry stays on the record it was made on.
// Where two that stand are opposed, the record is open again and `conflict` says for whom.
function poolDecisions(kept, dups) {
  const members = [{ id: kept.id, ...kept.own }, ...dups];
  const human = {}; const agreed = {}; const conflict = [];
  for (const pass of [1, 2]) {
    let clashed = false;
    for (const who of new Set(members.flatMap((m) => Object.keys(m.human?.[pass] ?? {})))) {
      const said = standing(members, (m) => m.human?.[pass]?.[who]);
      if (new Set(said.map((e) => side(e.verdict))).size > 1) { clashed = true; conflict.push(`pass ${pass} ${who}`); }
      else (human[pass] ??= {})[who] = said.find((e) => e.verdict === 'maybe') ?? said[0];
    }
    const held = standing(members, (m) => m.agreed?.[pass]);
    const said = held.filter((v) => v.verdict);
    const one = said.find((v) => v.verdict === 'maybe') ?? said[0];
    if (!one) continue;
    const covered = new Set(members.flatMap((m) => m.agreed?.[pass]?.merged ?? []));
    // Another record's readers, with no agreed verdict of their own, may say otherwise.
    const split = said.some((v) => side(v.verdict) !== side(one.verdict)) || members
      .some((m) => !covered.has(m.id) && !m.agreed?.[pass]?.verdict && Object.values(m.human?.[pass] ?? {}).some((e) => side(e.verdict) !== side(one.verdict)));
    if (split) conflict.push(`pass ${pass} agreed`);
    // What was agreed after every merge stands over a reviewer whose two answers clash.
    else if (!clashed || members.every((m) => covered.has(m.id) || m.agreed?.[pass] === one)) agreed[pass] = one;
  }
  for (const [key, value] of Object.entries({ human, agreed })) { if (Object.keys(value).length) kept[key] = value; else delete kept[key]; }
  if (conflict.length) kept.conflict = conflict;
}

// A record taken apart takes its answers along: no entry stands over a record outside its group.
function unstamp(records) {
  const rootOf = (id) => records[id]?.duplicateOf ?? id;
  for (const r of Object.values(records)) {
    const own = r.own ?? r;
    const lost = (e) => {
      if (!e?.merged) return false;
      const had = e.merged.length;
      e.merged = e.merged.filter((id) => rootOf(id) === rootOf(r.id));
      return e.merged.length < had;
    };
    for (const pass of [1, 2, 'trial']) {
      Object.values(own.human?.[pass] ?? {}).forEach(lost);
      const agreed = own.agreed?.[pass];
      // What was derived from a record now gone is derived again by agree. What people settled by hand stays, and so does
      // what this record's own answers carry.
      const carried = () => agreed.by.split(' + ').every((who) => { const e = own.human?.[pass]?.[who]; return e && side(e.verdict) === side(agreed.verdict); });
      if (lost(agreed) && agreed.verdict && !agreed.settled && !carried()) delete own.agreed[pass];
    }
    if (own.agreed && !Object.keys(own.agreed).length) delete own.agreed;
  }
}

function restore(r) {
  delete r.conflict;
  if (!r.own) return;
  // Merged before the text state was kept in `own`: what the record holds is its own.
  const keys = 'text' in r.own ? [...KEYS, ...TEXT] : KEYS;
  for (const k of keys) { if (k in r.own) r[k] = r.own[k]; else delete r[k]; }
  delete r.own;
}

const WHOLE = { pdf: 2, full: 1 };
// The best whole text of any of them, a supplied one first, the kept record's own on a tie. A "not retrieved" mark holds
// while none has a whole text and nobody has judged one.
function poolText(kept, dups) {
  const best = dups.reduce((a, b) => ((WHOLE[b.text] ?? 0) > (WHOLE[a.text] ?? 0) ? b : a), kept);
  const judged = [kept.own, ...dups].some((m) => m.human?.[2] || m.agreed?.[2]);
  if (WHOLE[best.text]) {
    if (best !== kept) Object.assign(kept, { text: best.text, imageTables: best.imageTables ?? 0, textFrom: best.id });
    delete kept.notRetrieved;
  } else if (![kept, ...dups].some((m) => m.notRetrieved)) return;
  else if (!judged) Object.assign(kept, { text: 'none', imageTables: 0, notRetrieved: true });
  else if (kept.notRetrieved) { delete kept.notRetrieved; kept.text = null; }
}

// The kept record as its own values plus what its duplicates have, computed afresh.
export function repool(review, id, copies = Object.values(review.records).filter((r) => r.duplicateOf === id)) {
  const kept = review.records[id];
  restore(kept);
  const dups = copies.sort((a, b) => (a.id < b.id ? -1 : 1));
  if (dups.length) {
    kept.own = snapshot(kept);
    kept.sources = [...new Map([kept, ...dups].flatMap((r) => r.sources ?? []).map((s) => [`${s.name}\n${s.id}`, s])).values()];
  }
  for (const d of dups) {
    for (const k of ['pmid', 'pmcid', 'doi', 'authors', 'journal', 'year']) kept[k] ||= d[k];
    if (d.abstract.length > kept.abstract.length) kept.abstract = d.abstract;
    kept.openAccess ||= d.openAccess && kept.pmcid === d.pmcid;
    kept.retracted ||= d.retracted;
    for (const k of ['pubTypes', 'trialIds', 'foundBy']) kept[k] = union(kept[k], d[k]);
  }
  if (dups.length) { poolDecisions(kept, dups); poolText(kept, dups); }
  if (review.systematic) settle(kept, dups.length ? [{ id, ...kept.own }, ...dups] : [kept]);
}

// ---- what a person said at full text holds only for the text it was said on

// Which text a record shows: whose it is and its hash. Before a fetch that is title and abstract, what the sheet shows.
function hashes(review, r) {
  let text = `${r.title}\n${r.abstract}`;
  if (['abstract', 'full', 'pdf'].includes(r.text)) try { text = readFileSync(join('research', review.topic, 'papers', textFile(r)), 'utf8'); } catch { /* gone: fetch says so */ }
  const plain = text.replace(/\r\n?/g, '\n');
  return [plain, text, plain.replaceAll('\n', '\r\n')].map((t) => createHash('sha256').update(t).digest('hex').slice(0, 16));
}
export const textVersion = (review, r) => `${r.textFrom ?? r.id} ${hashes(review, r)[0]}`;
const among = (on, found) => found.includes(on.split(' ')[1]);
// Was `on` said on the text this record shows?
export const sameText = (on, review, r) => among(on, hashes(review, r));

// The places of a record's own values that hold what a person said at full text: each reviewer, the agreement, the settled trial.
const slots = (own) => [...Object.entries(own.human?.[2] ?? {}), ...(own.agreed?.[2] ? [['agreed', own.agreed[2]]] : []), ...(own.agreed?.trial ? [['trial', own.agreed.trial]] : [])];
const slotOf = (slot) => (slot === 'agreed' ? ['agreed', 2] : slot === 'trial' ? ['agreed', 'trial'] : ['human', 2, slot]);
function put(own, slot, entry) {
  const path = slotOf(slot); const last = path.pop();
  let at = own;
  for (const key of path) at = at[key] ??= {};
  if (entry) { at[last] = entry; return; }
  delete at[last];
  for (const key of ['human', 'agreed']) {
    if (own[key]?.[2] && !Object.keys(own[key][2]).length) delete own[key][2];
    if (own[key] && !Object.keys(own[key]).length) delete own[key];
  }
}
const said = (e) => !!(e?.verdict || e?.name);

// Verdicts from before texts were recorded count as given on the text shown now.
export function stamp(review) {
  for (const r of Object.values(review.records)) {
    const version = () => textVersion(review, review.records[r.duplicateOf ?? r.id]);
    for (const [, e] of slots(r.own ?? r)) if (said(e)) e.on ??= version();
  }
}

// A verdict on a text that is not the record's is kept in `other`; it comes back when that text is shown again, on the
// record whose text was judged. `stale` names who has judged another text only. Nothing a person said is deleted.
export function retext(review) {
  const { records } = review;
  const rootOf = (id) => records[id].duplicateOf ?? id;
  const shown = new Map();
  const at = (root) => shown.get(root) ?? shown.set(root, hashes(review, records[root])).get(root);
  const changed = new Set();
  for (const r of Object.values(records)) {
    const own = r.own ?? r; const root = rootOf(r.id);
    for (const [slot, e] of slots(own)) {
      if (!e.on || among(e.on, at(root))) continue;
      (own.other ??= []).push({ slot, e });
      put(own, slot);
      changed.add(root);
    }
  }
  for (const r of Object.values(records)) {
    const own = r.own ?? r;
    for (const item of [...own.other ?? []]) {
      const { slot, e } = item;
      let to = r;
      if (!among(e.on, at(rootOf(r.id)))) {
        to = records[e.on.split(' ')[0]];
        if (!to || rootOf(to.id) === rootOf(r.id) || !among(e.on, at(rootOf(to.id)))) continue;
      }
      const target = to.own ?? to;
      const holds = slotOf(slot).reduce((o, key) => o?.[key], target);
      // Of two on one text the newer counts; the older is kept.
      if (said(holds) && holds.at >= e.at) {
        if (to === r) continue;
        (target.other ??= []).push(item);
      } else {
        if (said(holds)) (target.other ??= []).push({ slot, e: holds });
        if (e.merged) e.merged = e.merged.filter((id) => records[id] && rootOf(id) === rootOf(to.id));
        put(target, slot, e);
        changed.add(rootOf(to.id));
      }
      own.other.splice(own.other.indexOf(item), 1);
      if (!own.other.length) delete own.other;
      changed.add(rootOf(r.id));
    }
  }
  for (const root of changed) {
    if (Object.values(records).some((c) => c.duplicateOf === root)) repool(review, root);
    else settle(records[root]);
  }
  const stale = new Map();
  for (const r of Object.values(records)) {
    delete r.stale;
    for (const { slot } of (r.own ?? r).other ?? []) if (slot !== 'agreed' && slot !== 'trial') (stale.get(rootOf(r.id)) ?? stale.set(rootOf(r.id), new Set()).get(rootOf(r.id))).add(slot);
  }
  for (const [root, who] of stale) {
    const open = [...who].filter((w) => !records[root].human?.[2]?.[w]).sort();
    if (open.length && !records[root].notRetrieved) records[root].stale = open;
  }
}

// Who settled a record by hand on a text it no longer has, until it is agreed again.
export function settledBefore(review, root) {
  const r = review.records[root];
  if (r.agreed?.[2]?.verdict || r.notRetrieved) return '';
  const past = Object.values(review.records).filter((c) => c.id === root || c.duplicateOf === root).flatMap((c) => (c.own ?? c).other ?? []);
  return [...new Set(past.filter((x) => x.slot === 'agreed' && x.e.settled && x.e.verdict).map((x) => x.e.by))].join(', ');
}

// What a reply says about them: who has to judge which record again, and how.
export function judgedOnAnother(review, list = Object.values(review.records).filter((r) => r.stale).map((r) => ({ id: r.id, reviewers: r.stale }))) {
  if (!list.length) return {};
  const named = list.map((x) => { const by = settledBefore(review, x.id); return by ? { ...x, settlementSetAside: by } : x; });
  return { judgedOnAnotherText: named, judgeAgain: `these full-text verdicts were given on another text: they are kept and do not count. Each reviewer named judges again: systematic sheet ${review.topic} --pass 2 --reviewer <initials> --new, then collect and agree` };
}

// A database gave a kept record newer details: they are its own.
export function keepOwn(old, fresh, foundBy) {
  const own = { ...old.own, ...snapshot(fresh) };
  own.foundBy = union(old.own.foundBy, [foundBy]);
  // A database knows nothing of the text.
  for (const k of TEXT) { if (k in old.own) own[k] = old.own[k]; else delete own[k]; }
  return own;
}

// The registry entry and the papers that name its number, and no other trial, are one study.
function link(review) {
  for (const r of Object.values(review.records)) {
    if (r.linked && r.group === r.linked) r.group = '';
    delete r.linked;
  }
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
    for (const r of study) if (!r.group) Object.assign(r, { group, linked: group });
  }
}

// Takes a person's answer, then merges all that is certain.
export function dedupe(review, { merge, keepBoth, by }) {
  const { records } = review;
  if (review.systematic) stamp(review);
  const rootOf = (id) => records[id].duplicateOf ?? id;
  const groupOf = (id) => Object.values(records).filter((r) => r.id === rootOf(id) || r.duplicateOf === rootOf(id));
  const release = (r) => { delete r.duplicateOf; delete r.duplicateWhy; };
  const listed = (value, option) => {
    const ids = value.split(',').map((s) => s.trim());
    if (ids.length < 2 || new Set(ids).size < ids.length) throw new Error(`${option} takes two or more different ids: <idA>,<idB>[,...]`);
    for (const id of ids) if (!Object.hasOwn(records, id)) throw new Error(`unknown paper ${id}`);
    return ids.sort();
  };
  review.answers ??= [];
  const say = (same, ids) => { review.answers = [...review.answers.filter((a) => a.same !== same || JSON.stringify(a.ids) !== JSON.stringify(ids)), { same, ids, ...(by ? { by } : {}) }]; };
  if (merge !== undefined) {
    const ids = listed(merge, '--merge');
    const groups = [...new Set(ids.map(rootOf))].map((root) => groupOf(root));
    if (groups.length > 1) {
      const nobody = answered([]);
      const against = conflict(groups, 'person', nobody)?.[0];
      if (against) throw new Error(`not merged: ${against}`);
      // This answer settles the pairs among the ids named; any other "different" one between these groups stands.
      const { different } = answered(review.answers);
      const named = new Set(ids);
      const standing = groups.flatMap((one, i) => groups.slice(i + 1).flatMap((other) => one.flatMap((a) => other
        .filter((b) => !(named.has(a.id) && named.has(b.id)) && different(a.id, b.id)).map((b) => [a.id, b.id]))));
      if (standing.length) {
        const all = [...new Set([...ids, ...standing.flat()])].sort();
        throw new Error(`not merged: ${standing[0].join(' and ')} were answered as different: if all of these are one paper, run systematic dedupe ${review.topic} --merge ${all.join(',')}`);
      }
    }
    say(true, ids);
  }
  if (keepBoth !== undefined) {
    let ids;
    if (/^G-/.test(keepBoth.trim())) {
      const named = findDuplicates(Object.values(records), review).large?.find((g) => g.group === keepBoth.trim());
      if (!named) throw new Error(`no open group ${keepBoth.trim()}: its records changed or it is answered, run dedupe again`);
      ({ ids } = named);
    } else ids = listed(keepBoth, '--keep-both');
    say(false, ids);
    // A group that holds two of them comes apart whole; what is still certain is merged again below.
    const roots = ids.map((one) => rootOf([one].flat()[0]));
    for (const root of new Set(roots.filter((r, i) => roots.indexOf(r) !== i))) {
      groupOf(root).forEach(release);
      repool(review, root);
    }
  }
  const { certain, uncertain, large = [] } = findDuplicates(Object.values(records), review);
  const copies = new Map(certain.map(([keep]) => [keep, []]));
  const moved = new Map(certain.map(([keep, drop]) => [drop, keep]));
  for (const [keep, drop, why] of certain) {
    restore(records[drop]);
    if (review.systematic) settle(records[drop]);
    Object.assign(records[drop], { duplicateOf: keep, duplicateWhy: why });
  }
  for (const r of Object.values(records)) {
    if (moved.has(r.duplicateOf)) r.duplicateOf = moved.get(r.duplicateOf);
    copies.get(r.duplicateOf)?.push(r);
  }
  unstamp(records);
  for (const [id, dups] of copies) repool(review, id, dups);
  if (review.systematic) for (const r of Object.values(records)) if (!r.own) settle(r); // a pooled one is settled by repool
  if (review.systematic) retext(review);
  link(review);
  return { certain, uncertain, large };
}
