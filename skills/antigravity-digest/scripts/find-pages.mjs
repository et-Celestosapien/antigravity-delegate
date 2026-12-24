// Lists the PDF pages whose text layer matches a pattern, with a short preview.
//   node find-pages.mjs big.pdf gemcitabine [--also cisplatin]... [--max 40]
// --also: another pattern that must match on the same page. Patterns are case-insensitive regular expressions.
import { parseArgs } from 'node:util';
import { main, pdfText } from './pdf-text.mjs';

main(() => {
  const { positionals: [pdf, pattern], values } = parseArgs({ allowPositionals: true, options: { also: { type: 'string', multiple: true, default: [] }, max: { type: 'string', default: '40' } } });
  if (!pdf || !pattern) throw new Error('usage: find-pages.mjs <file.pdf> <pattern> [--also <pattern>]... [--max 40]');
  const wanted = [pattern, ...values.also].map((p) => new RegExp(p, 'i'));
  const pages = pdfText(pdf).split('\f').slice(0, -1); // every page ends with a form feed
  if (!pages.some((p) => p.trim().length > 50)) throw new Error('No text layer (scanned PDF?). Send the file whole or OCR it first.');
  const hits = pages.flatMap((text, i) => (wanted.every((w) => w.test(text)) ? [{ text, page: i + 1 }] : []));
  const shown = hits.slice(0, Number(values.max));
  return [
    ...shown.map(({ text, page }) => `${String(page).padStart(5)}: ${text.split('\n').map((l) => l.trim().replace(/\s{2,}/g, ' ')).filter(Boolean).slice(0, 2).join(' // ').slice(0, 150)}`),
    `${pages.length} pages searched, ${hits.length} matched, ${shown.length} shown`,
  ].join('\n');
});
