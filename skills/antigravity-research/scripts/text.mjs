// Paper XML (JATS) to text, and the check that a worker's quote and numbers really are in that text.
const DROPPED = new Set(['ref-list', 'tex-math', 'object-id', 'journal-meta', 'sub-article', 'response']);
const BLOCKS = new Set(['article-title', 'title', 'abstract', 'sec', 'p', 'label', 'caption', 'table-wrap', 'table-wrap-foot', 'table', 'fig', 'fn', 'list-item', 'term', 'def', 'boxed-text', 'disp-formula', 'ack', 'app']);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const CUT = '\0'; // where a citation was removed

const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] !== '#' ? NAMED[e] ?? m : String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)));

function parse(xml) {
  const root = { name: '', attrs: {}, kids: [] };
  const open = [root];
  for (const [t] of xml.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(?:[^<>"']|"[^"]*"|'[^']*')*>|[^<]+|</g)) {
    const top = open.at(-1);
    if (t.startsWith('<![CDATA[')) top.kids.push(t.slice(9, -3));
    else if (t[0] !== '<' || t === '<') top.kids.push(decode(t.replace(/[ \t\r\n]+/g, ' ')));
    else if (t[1] === '/') { if (open.length > 1) open.pop(); }
    else if (t[1] !== '!' && t[1] !== '?') {
      const [, name] = t.match(/^<([^\s/>]*)/);
      const attrs = Object.fromEntries([...t.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], a[2] ?? a[3]]));
      const node = { name, attrs, kids: [] };
      top.kids.push(node);
      if (!t.endsWith('/>')) open.push(node);
    }
  }
  return root;
}

const elements = (node) => node.kids.filter((k) => typeof k !== 'string');
const find = (node, names) => elements(node).flatMap((k) => (names.includes(k.name) ? [k] : DROPPED.has(k.name) ? [] : find(k, names)));
const inner = (node) => node.kids.map(render).join('');

function render(node) {
  if (typeof node === 'string') return node;
  const { name, attrs } = node;
  if (DROPPED.has(name)) return '';
  if (name === 'front') return find(node, ['article-title', 'abstract']).map(render).join('');
  if (name === 'table') return table(node);
  if (name === 'xref') {
    if (attrs['ref-type'] === 'bibr') return CUT;
    const mark = inner(node);
    return /fn$/.test(attrs['ref-type']) && /^\d/.test(mark) ? `^${mark}` : mark; // or n=71 with footnote 1 reads 711
  }
  if (name === 'sup') {
    let text = inner(node).trim();
    if (text.includes(CUT)) {
      if (/^[\0\s,;()[\]–—‐-]*$/.test(text)) return CUT;
      text = text.replace(/[\0\s,;–—-]+$/, '');
    }
    return text && `^${text.replace(/^\^/, '')}`;
  }
  // MathML flattened digit by digit would turn 10 to the 9 into 109.
  const [a, b, c] = elements(node).map((k) => render(k).trim());
  if (name === 'mml:msup') return `${a}^${b}`;
  if (name === 'mml:msubsup') return `${a}${b}^${c}`;
  if (name === 'mml:mfrac') return `${a}/${b}`;
  if (name === 'break') return '\n';
  return BLOCKS.has(name) ? `\n${inner(node)}\n` : inner(node);
}

// Merged cells are repeated into every position they cover, so each result stays under its own arm.
function table(node) {
  const held = []; // held[column] = rowspan still running
  const rows = find(node, ['tr']).map((tr) => {
    const row = [];
    const carry = () => {
      for (let h; (h = held[row.length])?.left; ) { h.left--; row.push(h.text); }
    };
    for (const cell of elements(tr).filter((k) => k.name === 'td' || k.name === 'th')) {
      carry();
      const text = inner(cell).replace(/[ \t\r\n]+/g, ' ').trim();
      for (let i = 0; i < (+cell.attrs.colspan || 1); i++) {
        held[row.length] = { text, left: (+cell.attrs.rowspan || 1) - 1 };
        row.push(text);
      }
    }
    while (held.slice(row.length).some((h) => h?.left)) {
      carry();
      if (held.slice(row.length).some((h) => h?.left)) row.push('');
    }
    return row.join(' | ');
  });
  const rest = elements(node).filter((k) => !['thead', 'tbody', 'tfoot', 'tr', 'colgroup', 'col'].includes(k.name));
  return `\n${rest.map(render).join('')}\n${rows.join('\n')}\n`;
}

export function paperText(xml) {
  return render(parse(xml))
    .replace(/\0(?:[ \t,;–—‐-]*\0)+/g, CUT) // "1, 2" outside sup would leave its commas behind
    .replace(/[ \t]*[[(][ \t]*\0[\0 \t,;–—‐-]*[\])]/g, '')
    .replaceAll(CUT, '')
    .split('\n')
    .map((line) => line.replace(/[ \t\r]+/g, ' ').replace(/^ (?!\|)| $/g, ''))
    .filter(Boolean)
    .join('\n');
}

// Comparison is token by token, so spacing around punctuation never matters and a number is never split.
// A number carries its comparator, minus sign and power. A dash right after a number, word, % or bracket is not a sign,
// nor is a spaced dash after a number (a range).
const NUMBER = String.raw`(?:\d+(?:\.\d+)*|(?<![\p{L}\p{N}])\.\d+)(?:\^-?\d+)?`;
const SIGN = String.raw`(?:(?<![\p{L}\p{N}%)\]])-|(?<![\p{N}%)\]]\s*)-\s+)`;
const TOKEN = new RegExp(String.raw`(?:[<>≤≥]\s*)?${SIGN}?${NUMBER}|\p{L}+|[^\s\p{L}\p{N}]`, 'gu');
const UNITS = new Set(['mg', 'g', 'µg', 'mcg', 'kg', 'gy', 'cgy', 'ml', 'l', 'mmol', 'µmol', '%'].map((u) => u.normalize('NFKC')));
const tokens = (s) => (String(s ?? '')
  .replace(/[⁰¹²³⁴-⁹⁺⁻]+/g, (m) => `^${m.normalize('NFKC')}`)
  .replace(/(?<=\d)[\u00a0\u2009\u202f](?=\d{3}(?!\d))/g, '')
  // "12 500" may be one number, so "500" alone is never read out of it; a "|" or line break keeps cells apart.
  .replace(/(?<=(?<![\d.,^])\d{1,3}(?:\d{3})*) +(?=\d{3}(?!\d))/g, '')
  .normalize('NFKC')
  .replace(/·/g, '.')
  .replace(/[\p{Pd}−]/gu, '-')
  .replace(/<=|=<|≦|⩽/g, '≤')
  .replace(/>=|=>|≧|⩾/g, '≥')
  .replace(/(?<=\d),(?=\d{3}(?!\d))/g, '')
  .replace(/\n/g, '|')
  .toLowerCase()
  .match(TOKEN) ?? []).filter((t) => t !== '|').map((t) => t.replace(/\s+/g, ''));
const isNumber = (t) => /^[<>≤≥]?-?\.?\d/.test(t);
const holds = (all, part) => `\n${all.join('\n')}\n`.includes(`\n${part.join('\n')}\n`);

export const numbers = (s) => tokens(s).filter(isNumber);

// Numbers with their "%": "55 %", "55 percent" and both ends of "5-10%" are percentages.
export function amounts(s) {
  const all = tokens(String(s ?? '').replace(/\s*\bper ?cent\b/gi, '%'));
  const percent = [];
  for (let i = all.length - 1; i >= 0; i--) percent[i] = isNumber(all[i]) && (all[i + 1] === '%' || (['-', 'to'].includes(all[i + 1]) && !!percent[i + 2]));
  return all.flatMap((t, i) => (isNumber(t) ? [percent[i] ? `${t}%` : t] : []));
}

// Why a quote cannot be used, or null when it stands in the text word for word.
export function quoteFault(quote, text) {
  if (String(quote).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length < 3) return 'quote is missing or under three words';
  return holds(tokens(text), tokens(quote)) ? null : 'quote is not in the paper';
}

export function checkFact(fact, text) {
  const value = String(fact.value ?? '').trim();
  const quote = String(fact.quote ?? '');
  const fail = (why) => ({ ...fact, ok: false, why });
  // Its quote is never checked, so it is not kept.
  if (/^not reported\.?$/i.test(value)) return { ...fact, quote: '', ok: true };
  if (!value) return fail('no value');
  const fault = quoteFault(quote, text);
  if (fault) return fail(fault);
  const quoted = tokens(quote);
  const wanted = tokens(value);
  if (!wanted.some(isNumber)) return holds(quoted, wanted) ? { ...fact, ok: true } : fail('value is not in the quote');
  const absent = wanted.filter((t) => (isNumber(t) || UNITS.has(t)) && !quoted.includes(t));
  return absent.length ? fail(`not in the quote: ${absent.join(', ')}`) : { ...fact, ok: true };
}
