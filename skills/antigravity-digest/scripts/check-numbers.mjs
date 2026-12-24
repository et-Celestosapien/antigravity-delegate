// Compares the numbers in a digest with the text layer of its source pages.
//   node check-numbers.mjs big.pdf --first 890 --last 891 --digest out.md
// INVENTED? = in the digest, not in the source. DROPPED? = in the source, not in the digest. Footers and dates are noise.
// shortcut: compares sets, so a right number in the wrong place passes; flowcharts and scrambled tables still need a human look.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { main, pdfText } from './pdf-text.mjs';

// Workers write 10^9 with superscript characters; the text layer flattens them to plain digits.
const flatten = (text) => text.replace(/[⁰¹²³⁴-⁹₀-₉]/g, (c) => c.normalize('NFKC'));
const numbers = (text) => new Set((flatten(text).match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,(\d{3})/g, '$1')));

main(() => {
  const one = { type: 'string' };
  const { positionals: [pdf], values: { first, last, digest } } = parseArgs({ allowPositionals: true, options: { first: one, last: one, digest: one } });
  if (!pdf || !first || !last || !digest) throw new Error('usage: check-numbers.mjs <file.pdf> --first <page> --last <page> --digest <file.md>');
  const source = numbers(pdfText(pdf, '-f', first, '-l', last));
  if (!source.size) throw new Error(`No numbers in the text layer of pages ${first}-${last} (scanned PDF?).`);
  const mine = numbers(readFileSync(digest, 'utf8'));
  const missing = (from, other) => [...from].filter((n) => !other.has(n)).sort().join(' ') || 'none';
  return [
    `source numbers: ${source.size}   digest numbers: ${mine.size}`,
    `INVENTED? (in digest, not in source): ${missing(mine, source)}`,
    `DROPPED?  (in source, not in digest): ${missing(source, mine)}`,
  ].join('\n');
});
