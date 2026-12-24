// The files a person reads (CSV tables, references, search log) and the check of the written summary.
import { amounts, numbers } from './text.mjs';

export const included = (review) => Object.values(review.records).filter((r) => r.status === 'included' && !r.retracted);
// Every fact of a form, wherever it sits.
const facts = (v) => (v && typeof v === 'object' ? ('quote' in v ? [v] : Object.values(v).flatMap(facts)) : []);
const isExcluded = (r) => r.status === 'excluded' || r.retracted;

// A leading apostrophe stops Excel running a cell as a formula; a plain negative number stays a number.
const cell = (v) => {
  const s = String(v ?? '');
  return `"${(/^[\t\r]|^\s*(?:[=+@＝＋－＠]|-(?!\d+(?:\.\d+)?$))/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
};
// The BOM makes Excel read UTF-8.
export const toCsv = (rows) => `\uFEFF${rows.map((r) => `${r.map(cell).join(',')}\r\n`).join('')}`;

const TEXT = { full: 'full text', abstract: 'abstract only', pdf: 'supplied by user' };

// The reason a fact failed, without the parts of its value.
const reason = (fact) => String(fact.why ?? 'not checked').replace(/not in the quote: [^;]*/, 'a number or unit in the value is not in the quote');

function evidence(papers) {
  const head = ['ref', 'trial group', 'study', 'year', 'text', 'preprint', 'arms', 'kind', 'main', 'outcome', 'timepoint', 'comparison', 'finding', 'quote', 'checked', 'missing tables'];
  const rows = papers.flatMap(({ record: r, form, text, why }) => {
    const start = [r.ref, r.group, r.title, r.year, TEXT[r.text] ?? 'no text', r.preprint ? 'preprint' : ''];
    const end = r.imageTables || '';
    const printed = new Set(numbers(text));
    // Labels are the worker's own words, so a number in one must at least be in the paper.
    const label = (s) => (numbers(s).every((n) => printed.has(n)) ? s : 'UNVERIFIED');
    const value = (f) => (f.ok ? f.value : 'UNVERIFIED');
    // The parser's message may quote the broken file.
    const empty = (checked, arms = '') => [...start, arms, '', '', '', '', '', '', '', checked, end];
    if (!form) return [empty(`not extracted: ${why.replace(/ \(.*\)/, '')}`)];
    const arms = form.arms.map((a) => `${label(a.name)}: n=${value(a.n)}; ${value(a.regimen)}`).join(' | ');
    const row = (kind, main, outcome, timepoint, comparison, f) => [...start, arms, kind, main, label(outcome), label(timepoint), label(comparison),
      value(f), f.ok ? f.quote : '', f.ok ? (f.corrected ? 'yes (corrected)' : 'yes') : reason(f), end];
    const out = [
      ...form.results.map((x) => row('result', x.main ? 'yes' : 'no', x.outcome, x.timepoint, x.comparison, x.finding)),
      ...form.harms.map((h) => row('harm', '', h.event, '', '', h.finding)),
    ];
    return out.length ? out : [empty('no results extracted', arms)];
  });
  return toCsv([head, ...rows]);
}

function excluded(review) {
  return toCsv([['id', 'title', 'year', 'doi', 'pmid', 'reason'],
    ...Object.values(review.records).filter(isExcluded).map((r) => [r.id, r.title, r.year, r.doi, r.pmid, r.retracted && !/retract/i.test(r.reason) ? ['retracted', r.reason].filter(Boolean).join('; ') : r.reason]),
    ...review.unmatched.map((u) => ['', u.title, '', u.doi, u.pmid, u.reason])]);
}

const sentence = (s) => `${String(s).replace(/[.\s]+$/, '')}.`;

// Not a Markdown list: that would renumber the entries after a gap.
function references(papers) {
  return `# References\n\n${papers.map(({ record: r }) => {
    const labels = [r.text === 'abstract' && 'abstract only', r.preprint && 'preprint', r.text === 'pdf' && 'supplied by user'].filter(Boolean);
    return [`[${r.ref}]`, ...[r.authors, r.title, r.journal, r.year].filter(Boolean).map(sentence),
      r.doi && `https://doi.org/${r.doi}`, r.pmid && `PMID: ${r.pmid}`, labels.length && `(${labels.join('; ')})`].filter(Boolean).join(' ');
  }).join('\n\n')}\n`;
}

const md = (s) => String(s ?? '').replace(/\s+/g, ' ').replaceAll('|', '\\|');

function searchLog(review) {
  const rows = review.searches.map((s) => {
    const source = s.query.startsWith('websearch: ') ? 'web search' : s.query.startsWith('references and citations of ') ? 'reference lists' : 'Europe PMC';
    return `| ${source} | ${md(s.query.replace(/^websearch: /, ''))} | ${s.date} | ${s.hits} | ${s.taken} |`;
  });
  const records = Object.values(review.records);
  return ['# Search log', '', '| Source | Query | Date | Hits | Taken |', '|---|---|---|---|---|', ...rows, '',
    '## Unmatched papers (not cited)', '',
    ...(review.unmatched.length ? review.unmatched.map((u) => `- ${md(u.title)} ${md(u.doi)} ${md(u.pmid)}: ${md(u.reason)}`) : ['None.']), '',
    '## Counts', '', `- Found: ${records.length}`, `- Excluded: ${records.filter(isExcluded).length}`, `- Included: ${included(review).length}`, ''].join('\n');
}

export const buildTables = (review, papers) => ({
  'evidence.csv': evidence(papers), 'excluded.csv': excluded(review), 'references.md': references(papers), 'search-log.md': searchLog(review),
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

// Paragraphs, list items and table rows with the line each starts on. Headings and a reference list are left out.
function blocks(lines) {
  const out = [];
  let open = null;
  let skip = 0;
  lines.forEach((raw, i) => {
    const heading = raw.match(/^\s{0,3}(#{1,6})\s+(.*)/);
    if (heading) {
      open = null;
      if (heading[1].length <= skip) skip = 0;
      if (/^(?:references|reference list|sources|bibliography)\s*:?\s*$/i.test(heading[2])) skip = heading[1].length;
      return;
    }
    // ">" marks a quotation only where the block starts as one; wrapped into a paragraph it is "more than".
    const quote = /^\s*>\s/.test(raw) && (!open || open.quote);
    const line = quote ? raw.replace(/^\s*>\s+/, '') : raw;
    if (skip || !line.trim()) { open = null; return; }
    const bullet = line.match(BULLET);
    // A wrapped line that happens to start "24. " is not a list item.
    const item = bullet && (!bullet[1] || bullet[1] === '1' || !open || open.item);
    // A table row needs no leading pipe.
    if (/(?<!\\)\|/.test(line)) { out.push({ line: i + 1, text: line.replace(BULLET, ''), row: true }); open = null; } else if (item || !open) {
      open = { line: i + 1, text: item ? line.replace(BULLET, '') : line, item: !!item, quote };
      out.push(open);
    } else open.text += `\n${line}`;
  });
  return out;
}

// A sentence ends at any full stop: splitting too often only raises a false alarm, too seldom hides a wrong citation.
function sentences({ line, text, row }) {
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
  return starts.map((from, i) => ({ line: line + text.slice(0, from).split('\n').length - 1, text: text.slice(from, starts[i + 1] ?? text.length) }));
}

export function checkSummary(summary, review, papers) {
  const lines = summary.replace(/^\uFEFF/, '').split(/\r?\n/);
  const problems = [];
  const report = (line, what, text) => problems.push(`line ${line}: ${what}: "${text.replace(/\s+/g, ' ').trim()}"`);

  // Only the title and first heading: an included paper may well be a systematic review.
  for (const i of new Set([lines.findIndex((l) => l.trim()), lines.findIndex((l) => /^\s{0,3}#/.test(l))])) {
    if (i >= 0 && /(?<!\bnot (?:a |a full )?)systematic(?:ally)?[\s-]+(?:\w+[\s-]+)?review/i.test(lines[i])) report(i + 1, 'this review is not a systematic review', lines[i]);
  }

  const sources = new Map(papers.map((p) => {
    const good = p.form ? facts(p.form).filter((f) => f.ok && !/^not reported\.?$/i.test(f.value.trim())) : [];
    const names = new Set(`${p.record.title} ${p.record.group}`.toLowerCase().match(/\p{L}+/gu));
    return [p.record.ref, { usable: good.length > 0, text: flat(p.text), names, numbers: [...good.flatMap((f) => [...amounts(f.value), ...amounts(f.quote)]), ...amounts(p.record.year)] }];
  }));
  const records = Object.values(review.records);
  const asked = amounts(JSON.stringify(review.question));
  const counts = [review.searches.length, records.length, records.filter(isExcluded).length, sources.size].map(String);

  for (const { line, text } of blocks(lines).flatMap(sentences)) {
    const refs = cited(text);
    const unknown = refs.filter((n) => !sources.has(n));
    for (const n of unknown) report(line, `[${n}] has no reference`, text);
    const behind = refs.flatMap((n) => sources.get(n) ?? []);
    const bare = text.replace(MARK, ' ; ').replace(NAME, ' ; ').replace(LABELLED, (all, word, n) =>
      (isLabel(word, behind) && behind.some((s) => new RegExp(`(?<![\\p{L}\\p{N}])${flat(word)} ${n}(?!\\p{N}|[.,]\\d)`, 'u').test(s.text)) ? ' ; ' : all));
    const found = amounts(bare);
    if (!found.length) continue;
    if (refs.length && behind.length && !behind.some((s) => s.usable)) {
      report(line, `${refs.map((n) => `[${n}]`).join('')} is not extracted or UNVERIFIED and is all that is behind these numbers`, text);
      continue;
    }
    // Without a citation only the question and this review's counts can back a number; counts come from no paper.
    const allowed = new Set([...asked, ...(refs.length ? behind.flatMap((s) => s.numbers) : counts)]);
    const wrong = [...new Set(found.filter((n) => !allowed.has(n)))].map((n) => {
      if (n.endsWith('%')) return allowed.has(n.slice(0, -1)) ? `${n} (found without %)` : n;
      return allowed.has(`${n}%`) ? `${n} (found only with %)` : n;
    });
    if (wrong.length) report(line, `${wrong.join(', ')} ${refs.length ? `in no verified fact of ${refs.map((n) => `[${n}]`).join('')}` : 'needs a citation'}`, text);
  }
  return problems;
}
