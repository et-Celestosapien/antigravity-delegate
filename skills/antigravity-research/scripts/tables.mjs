// The files a person reads (CSV tables, references, search log) and the check of the written summary.
import { amounts, numbers } from './text.mjs';

// A duplicate stays in review.json and counts nowhere else.
export const live = (review) => Object.values(review.records).filter((r) => !r.duplicateOf);
export const included = (review) => live(review).filter((r) => r.status === 'included' && !r.retracted);
// Every fact of a form, wherever it sits.
const facts = (v) => (v && typeof v === 'object' ? ('quote' in v ? [v] : Object.values(v).flatMap(facts)) : []);
const isExcluded = (r) => r.status === 'excluded' || r.retracted;

// A leading apostrophe stops Excel running a cell as a formula; a plain negative number stays a number.
const cell = (v) => {
  const s = String(v ?? '');
  return `"${(/^[\t\r]|^\s*(?:[=+@＝＋－＠]|-(?!\d+(?:\.\d+)?$))/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
};
// The BOM makes Excel read UTF-8.
export const toCsv = (rows, sep = ',') => `\uFEFF${rows.map((r) => `${r.map(cell).join(sep)}\r\n`).join('')}`;

const TEXT = { full: 'full text', abstract: 'abstract only', pdf: 'supplied by user' };

// The reason a fact failed, without the parts of its value.
const reason = (fact) => String(fact.why ?? 'not checked').replace(/not in the quote: [^;]*/, 'a number or unit in the value is not in the quote');

// What a file may show of a form. Labels are the worker's own words, so a number in one must at least be in the paper.
export function verified(text) {
  const printed = new Set(numbers(text));
  return {
    label: (s) => (numbers(s).every((n) => printed.has(n)) ? s : 'UNVERIFIED'),
    value: (f) => (f.ok ? f.value : 'UNVERIFIED'),
  };
}
// The parser's message may quote the broken file.
const notExtracted = (why) => `not extracted: ${why.replace(/ \(.*\)/, '')}`;

function evidence(papers) {
  const head = ['ref', 'trial group', 'study', 'year', 'text', 'preprint', 'arms', 'kind', 'main', 'outcome', 'timepoint', 'comparison', 'population', 'finding', 'quote', 'checked', 'missing tables'];
  const rows = papers.flatMap(({ record: r, form, text, why }) => {
    const start = [r.ref, r.group, r.title, r.year, TEXT[r.text] ?? 'no text', r.preprint ? 'preprint' : ''];
    const end = r.imageTables || '';
    const { label, value } = verified(text);
    const empty = (checked, arms = '') => [...start, arms, '', '', '', '', '', '', '', '', checked, end];
    if (!form) return [empty(notExtracted(why))];
    const arms = form.arms.map((a) => `${label(a.name)}: n=${value(a.n)}; ${value(a.regimen)}`).join(' | ');
    const row = (kind, main, outcome, timepoint, comparison, population, f) => [...start, arms, kind, main, label(outcome), label(timepoint), label(comparison), label(population),
      value(f), f.ok ? f.quote : '', f.ok ? (f.corrected ? 'yes (corrected)' : 'yes') : reason(f), end];
    const out = [
      ...form.results.map((x) => row('result', x.main ? 'yes' : 'no', x.outcome, x.timepoint, x.comparison, x.population, x.finding)),
      ...form.harms.map((h) => row('harm', '', h.event, '', '', '', h.finding)),
    ];
    return out.length ? out : [empty('no results extracted', arms)];
  });
  return toCsv([head, ...rows]);
}

function excluded(review) {
  return toCsv([['id', 'title', 'year', 'doi', 'pmid', 'reason', 'decided by'],
    ...live(review).filter(isExcluded).map((r) => [r.id, r.title, r.year, r.doi, r.pmid, r.retracted && !/retract/i.test(r.reason) ? ['retracted', r.reason].filter(Boolean).join('; ') : r.reason, r.decidedBy]),
    ...review.unmatched.map((u) => ['', u.title, '', u.doi, u.pmid, u.reason, ''])]);
}

const sentence = (s) => `${String(s).replace(/[.\s]+$/, '')}.`;

function entry(r) {
  const labels = [r.text === 'abstract' && 'abstract only', r.preprint && 'preprint', r.text === 'pdf' && 'supplied by user'].filter(Boolean);
  return [`[${r.ref}]`, ...[r.authors, r.title, r.journal, r.year].filter(Boolean).map(sentence),
    r.doi && `https://doi.org/${r.doi}`, r.pmid && `PMID: ${r.pmid}`, labels.length && `(${labels.join('; ')})`].filter(Boolean).join(' ');
}
// Not a Markdown list: that would renumber the entries after a gap.
const references = (papers) => `# References\n\n${papers.map((p) => entry(p.record)).join('\n\n')}\n`;

// The sheet the summary is written from: a block per trial group, or per paper without one, in reference order.
function studies(papers) {
  const groups = new Map();
  for (const paper of papers) {
    const key = paper.record.group || paper.record.id;
    groups.set(key, [...(groups.get(key) ?? []), paper]);
  }
  const study = ({ record: r, form, text, why }) => {
    const labels = [TEXT[r.text] ?? 'no text', r.preprint && 'preprint', r.imageTables && `${r.imageTables} table(s) missing`].filter(Boolean);
    const { label, value } = verified(text);
    const some = (name, items) => (items.length ? items : ['none extracted']).map((s) => `${name}: ${s}`);
    const lines = !form ? [`UNVERIFIED: ${notExtracted(why)}`] : [
      ...[['Design', 'design'], ['Population', 'population'], ['Randomised', 'randomised'], ['Completion', 'completion'], ['Follow-up', 'follow_up']].map(([name, k]) => `${name}: ${value(form[k])}`),
      ...some('Arm', form.arms.map((a) => `${label(a.name)}: n=${value(a.n)}; ${value(a.regimen)}`)),
      ...(form.results.length ? form.results.map((x) => `Result${x.main ? ' (primary)' : ''}: ${label(x.outcome)}, ${label(x.timepoint)}; ${label(x.comparison)}; ${label(x.population)}: ${value(x.finding)}`) : ['Result: none extracted']),
      ...some('Harm', form.harms.map((h) => `${label(h.event)}: ${value(h.finding)}`)),
      ...some('Limitation', form.limitations.map(value)),
    ];
    return [`### [${r.ref}] ${r.title.replace(/\.$/, '')} (${r.year})`, '', ...[`Text: ${labels.join('; ')}`, ...lines].map((l) => `- ${l.replace(/\s+/g, ' ')}`)].join('\n');
  };
  return `# Studies\n\n${[...groups.values()].map((group) => [
    `## ${[group[0].record.group, ...group.map((p) => `[${p.record.ref}]`)].filter(Boolean).join(' ')}`, ...group.map(study),
  ].join('\n\n')).join('\n\n')}\n`;
}

const md = (s) => String(s ?? '').replace(/\s+/g, ' ').replaceAll('|', '\\|');

function searchLog(review) {
  const rows = review.searches.map((s) => {
    const source = s.source ?? (s.query.startsWith('websearch: ') ? 'web search' : s.query.startsWith('references and citations of ') ? 'reference lists' : 'Europe PMC');
    return `| ${md(source)} | ${md(s.query.replace(/^websearch: /, ''))} | ${s.date} | ${s.hits} | ${s.taken} |`;
  });
  const records = live(review);
  const found = Object.keys(review.records).length;
  return ['# Search log', '', '| Source | Query | Date | Hits | Taken |', '|---|---|---|---|---|', ...rows, '',
    '## Unmatched papers (not cited)', '',
    ...(review.unmatched.length ? review.unmatched.map((u) => `- ${md(u.title)} ${md(u.doi)} ${md(u.pmid)}: ${md(u.reason)}`) : ['None.']), '',
    '## Counts', '', `- Found: ${found}`, ...(found > records.length ? [`- Duplicates removed: ${found - records.length}`] : []), `- Excluded: ${records.filter(isExcluded).length}`, `- Included: ${included(review).length}`, ''].join('\n');
}

export const buildTables = (review, papers) => ({
  'evidence.csv': evidence(papers), 'studies.md': studies(papers), 'excluded.csv': excluded(review), 'references.md': references(papers), 'search-log.md': searchLog(review),
});

// Citation marks: [1], [1, 2], [1-3]. Square brackets in a summary are for these only.
const MARK = /\[\s*\d+(?:\s*[,;\p{Pd}]\s*\d+)*\s*\]/gu;
const cited = (s) => [...new Set([...s.matchAll(MARK)].flatMap(([mark]) => [...mark.matchAll(/(\d+)(?:\s*\p{Pd}\s*(\d+))?/gu)]
  .flatMap(([, a, b]) => Array.from({ length: Math.max(1, Math.min(100, (b ?? a) - a + 1)) }, (_, i) => +a + i))))];

// Digits that belong to a name: JCOG1109, PD-L1, KEYNOTE-585, 5-FU.
const NAME = /(?<![\p{L}\p{N}])(?:(?=\p{L}*\p{Lu})\p{L}+\d[\p{L}\p{N}]*|\p{Lu}\p{L}*\p{Lu}\p{L}*-\d+\p{L}*|\d-\p{Lu}{2,})(?![\p{L}\p{N}%]|[.,]\d)/gu;
// "grade 3" or "NEO-AEGIS 2": a label and a whole number, not followed by a unit or a time.
const UNIT = String.raw`(?:%|(?:[Pp]er ?cent|[Mm]onths?|mos?|[Yy]ears?|yrs?|[Ww]eeks?|wks?|[Dd]ays?|[Hh]ours?|[Mm]in(?:ute)?s?|mg|µg|mcg|g|kg|m[Ll]|[Ll]|mmol|µmol|c?Gy|mm ?Hg|cm|mm|points?)(?![\p{L}\p{N}]))`;
const LABELLED = new RegExp(String.raw`(?<![\p{L}\p{N}])(\p{L}+(?:-\p{L}+)*)\s+(\d+)(?![\p{L}\p{N}]|[.,]\d|[\s\p{Pd}]*${UNIT})`, 'gu');
// A trial name is hyphenated with a capital, or is in capitals and in the title or trial group of a cited paper.
const isLabel = (w, cited) => /^(?:grade|stage|phase|type|ecog|asa)$/i.test(w) || /^(?=.*\p{Lu})\p{L}+(?:-\p{L}+)+$/u.test(w)
  || (/^\p{Lu}{3,}$/u.test(w) && cited.some((s) => s.names.has(w.toLowerCase())));
const flat = (s) => s.replace(/\p{Pd}/gu, '-').replace(/\s+/g, ' ').toLowerCase();

const BULLET = /^\s*(?:[-*+]|(\d{1,2})[.)])\s+/;
const STOP = /[.!?][*_"”’')]*/g;
const ABBREVIATION = /\b(?:[Vv]s|al|e\.g|i\.e|approx|cf|ca|Fig|No|Dr)\.$/;
const MARKS = new RegExp(`^(?:\\s*${MARK.source})+`, 'u');

// Paragraphs, list items, table rows and headings with the line each starts on. `aside`: under Question or Limits.
// The lines of the reference list are kept apart, in `references` (null without such a section).
function blocks(lines) {
  const out = [];
  let open = null;
  let skip = 0;
  let aside = 0;
  let title = '';
  out.references = null;
  lines.forEach((raw, i) => {
    const heading = raw.match(/^\s{0,3}(#{1,6})\s+(.*)/);
    if (heading) {
      open = null;
      title = heading[2].trim();
      const level = heading[1].length;
      if (level <= skip) skip = 0;
      if (level <= aside) aside = 0;
      if (/^(?:references|reference list|sources|bibliography)\s*:?\s*$/i.test(title)) {
        skip = level;
        out.references ??= [];
      } else if (!skip) out.push({ line: i + 1, text: title, heading: true });
      if (!aside && /^(?:question|limits|limitations)\s*:?\s*$/i.test(title)) aside = level;
      return;
    }
    // ">" marks a quotation only where the block starts as one; wrapped into a paragraph it is "more than".
    const quote = /^\s*>\s/.test(raw) && (!open || open.quote);
    const line = quote ? raw.replace(/^\s*>\s+/, '') : raw;
    if (skip && line.trim()) out.references.push({ line: i + 1, text: line });
    if (skip || !line.trim()) { open = null; return; }
    const bullet = line.match(BULLET);
    // A wrapped line that happens to start "24. " is not a list item.
    const item = bullet && (!bullet[1] || bullet[1] === '1' || !open || open.item);
    // A table row needs no leading pipe.
    if (/(?<!\\)\|/.test(line)) {
      const last = out.at(-1);
      // A row is read under its table's header row.
      const head = last?.row && last.end === i ? last.head : line.trim();
      out.push({ line: i + 1, end: i + 1, head, under: head === line.trim() ? title : `${title}; table columns ${head}`, text: line.replace(BULLET, ''), row: true, aside: !!aside });
      open = null;
    } else if (item || !open) {
      open = { line: i + 1, under: title, text: item ? line.replace(BULLET, '') : line, item: !!item, quote, aside: !!aside };
      out.push(open);
    } else open.text += `\n${line}`;
  });
  return out;
}

// A sentence ends at any full stop: splitting too often only raises a false alarm, too seldom hides a wrong citation.
function sentences({ line, under, text, row }) {
  const starts = [0];
  for (const stop of row ? [] : text.matchAll(STOP)) {
    const before = text.slice(0, stop.index);
    let end = stop.index + stop[0].length;
    if (ABBREVIATION.test(`${before}.`)) continue;
    // "months. [1]" keeps its mark; after "months [1]." or before a lower-case word the mark opens the next sentence.
    const marks = text.slice(end).match(MARKS)?.[0];
    if (marks && !/\]\s*[*_"”’')]*$/.test(before) && !/^\s*\p{Ll}/u.test(text.slice(end + marks.length))) end += marks.length;
    const gap = text.slice(end).match(/^\s+/)?.[0];
    if (gap && end >= starts.at(-1)) starts.push(end + gap.length);
  }
  return starts.map((from, i) => ({ line: line + text.slice(0, from).split('\n').length - 1, under, text: text.slice(from, starts[i + 1] ?? text.length) }));
}

const linesOf = (summary) => summary.replace(/^\uFEFF/, '').split(/\r?\n/);
const squeeze = (s) => s.replace(/\s+/g, ' ').trim();
const prose = (all) => all.filter((b) => !b.heading);
// The sentences of the summary that cite a paper.
export const claims = (summary) => prose(blocks(linesOf(summary))).flatMap(sentences)
  .map((s) => ({ line: s.line, under: s.under, text: squeeze(s.text), refs: cited(s.text) }))
  .filter((s) => s.refs.length);
// Those that cite none and so are never audited. A table's header row and rule line say nothing by themselves.
export const uncited = (summary) => prose(blocks(linesOf(summary))).filter((b) => !b.aside && !(b.row && b.head === b.text.trim())).flatMap(sentences)
  .filter((s) => !cited(s.text).length && /\p{L}/u.test(s.text))
  .map((s) => ({ line: s.line, text: squeeze(s.text) }));

// The list a reader follows: each cited paper under its number, as references.md has it; more may follow an entry.
function checkReferences(section, papers, citedRefs) {
  if (!section) return ['summary.md has no References section: copy the entries from references.md'];
  const listed = [];
  for (const { line, text } of section) {
    const item = text.replace(/^\s*(?:[-*+]|\d{1,3}[.)])\s+(?=\[)/, '').trim();
    const mark = item.match(/^\[(\d+)\]/);
    if (mark) listed.push({ line, n: +mark[1], text: item });
    else if (listed.length) listed.at(-1).text += ` ${item}`;
  }
  const entries = new Map(papers.map((p) => [p.record.ref, squeeze(entry(p.record))]));
  const wrong = listed.flatMap(({ line, n, text }) => {
    const want = entries.get(n);
    if (!want) return [`line ${line}: [${n}] is no included paper: "${squeeze(text)}"`];
    const have = squeeze(text);
    return have.startsWith(want) && !/^[\p{L}\p{N}]/u.test(have.slice(want.length)) ? [] : [`line ${line}: [${n}] differs from its entry in references.md: "${have}"`];
  });
  const missing = [...citedRefs].filter((n) => entries.has(n) && !listed.some((l) => l.n === n));
  return [...wrong, ...missing.map((n) => `[${n}] is cited but has no entry under References`)];
}

// `uncalled`: for a systematic review, what keeps the report from calling it one ('' when nothing does).
export function checkSummary(summary, review, papers, uncalled = 'not a systematic review') {
  const lines = linesOf(summary);
  const problems = [];
  const report = (line, what, text) => problems.push(`line ${line}: ${what}: "${squeeze(text)}"`);

  // Only the title and first heading: an included paper may well be a systematic review.
  for (const i of new Set([lines.findIndex((l) => l.trim()), lines.findIndex((l) => /^\s{0,3}#/.test(l))])) {
    if (i >= 0 && /(?<!\bnot (?:a |a full )?)systematic(?:ally)?[\s-]+(?:\w+[\s-]+)?review/i.test(lines[i]) && (!review.systematic || uncalled)) {
      report(i + 1, review.systematic ? `this review cannot be called systematic (${uncalled})` : 'this review is not a systematic review', lines[i]);
    }
  }

  const sources = new Map(papers.map((p) => {
    const good = p.form ? facts(p.form).filter((f) => f.ok && !/^not reported\.?$/i.test(f.value.trim())) : [];
    const names = new Set(`${p.record.title} ${p.record.group}`.toLowerCase().match(/\p{L}+/gu));
    return [p.record.ref, { usable: good.length > 0, text: flat(p.text), names, numbers: [...good.flatMap((f) => [...amounts(f.value), ...amounts(f.quote)]), ...amounts(p.record.year)] }];
  }));
  const records = live(review);
  const asked = amounts(JSON.stringify(review.question));
  const counts = [review.searches.length, Object.keys(review.records).length, records.length, records.filter(isExcluded).length, sources.size].map(String);

  // The numbers a text states; names and labels such as "grade 3" are not among them.
  const stated = (text, behind) => amounts(text.replace(MARK, ' ; ').replace(NAME, ' ; ').replace(LABELLED, (all, word, n) =>
    (isLabel(word, behind) && behind.some((s) => new RegExp(`(?<![\\p{L}\\p{N}])${flat(word)} ${n}(?!\\p{N}|[.,]\\d)`, 'u').test(s.text)) ? ' ; ' : all)));
  const all = blocks(lines);
  const citedRefs = new Set();

  // A heading is not audited, so it may state no result: no citation, and only numbers that need none.
  const plain = new Set([...asked, ...counts, ...papers.flatMap((p) => amounts(p.record.year))]);
  for (const { line, text } of all.filter((b) => b.heading)) {
    const topic = `: ${review.topic}`;
    const words = (text.endsWith(topic) ? text.slice(0, -topic.length) : text).replace(/^\d{1,2}[.)]\s+/, '');
    if (cited(words).length || stated(words, [...sources.values()]).some((n) => !plain.has(n))) report(line, 'a heading states a result, move this into a sentence', text);
  }

  for (const { line, text } of prose(all).flatMap(sentences)) {
    const refs = cited(text);
    for (const n of refs) citedRefs.add(n);
    const unknown = refs.filter((n) => !sources.has(n));
    for (const n of unknown) report(line, `[${n}] has no reference`, text);
    const behind = refs.flatMap((n) => sources.get(n) ?? []);
    const found = stated(text, behind);
    if (!found.length) continue;
    if (refs.length && behind.length && !behind.some((s) => s.usable)) {
      report(line, `${refs.map((n) => `[${n}]`).join('')} is not extracted or UNVERIFIED and is all that is behind these numbers`, text);
      continue;
    }
    // A cited sentence says what its papers say; only one without a citation may use the question and this review's counts.
    const allowed = new Set(refs.length ? behind.flatMap((s) => s.numbers) : [...asked, ...counts]);
    const wrong = [...new Set(found.filter((n) => !allowed.has(n)))].map((n) => {
      if (n.endsWith('%')) return allowed.has(n.slice(0, -1)) ? `${n} (found without %)` : n;
      return allowed.has(`${n}%`) ? `${n} (found only with %)` : n;
    });
    if (wrong.length) report(line, `${wrong.join(', ')} ${refs.length ? `in no verified fact of ${refs.map((n) => `[${n}]`).join('')}` : 'needs a citation'}`, text);
  }
  return [...problems, ...checkReferences(all.references, papers, citedRefs)];
}
