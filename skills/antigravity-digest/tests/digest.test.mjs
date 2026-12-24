import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'digest-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const pdf = join(dir, 'two pages.pdf');
writeFileSync(pdf, makePdf(['Gemcitabine 1,250 mg/m2 on day 1 and day 8 with cisplatin 70 mg/m2', 'Follow-up imaging every 12 weeks for the first two years, then yearly after that']));

// Smallest valid PDF with one text line per page.
function makePdf(lines) {
  const objects = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${lines.length}/Kids[${lines.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  lines.forEach((line, i) => {
    const stream = `BT /F1 10 Tf 50 700 Td (${line}) Tj ET`;
    objects.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + i * 2} 0 R>>`, `<</Length ${stream.length}>>stream\n${stream}\nendstream`);
  });
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => { const at = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return at; });
  const xref = out.length;
  return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
}
const run = (script, ...args) => spawnSync('node', [fileURLToPath(new URL(`../scripts/${script}`, import.meta.url)), ...args], { encoding: 'utf8' });

test('finds the page where every pattern matches', () => {
  const { stdout, stderr } = run('find-pages.mjs', pdf, 'GEMCITABINE', '--also', 'cisplatin');
  assert.match(stdout, /^\s+1: Gemcitabine[\s\S]*2 pages searched, 1 matched/, stderr);
  assert.match(run('find-pages.mjs', pdf, 'gemcitabine', '--also', 'yearly').stdout, /0 matched/);
});

test('flags invented and dropped numbers, treating m² as m2 and 1,250 as 1250', () => {
  const digest = join(dir, 'd.md');
  writeFileSync(digest, 'Gemcitabine 1250 mg/m² days 1 and 8, cisplatin 75 mg/m²');
  const { stdout, stderr } = run('check-numbers.mjs', pdf, '--first', '1', '--last', '1', '--digest', digest);
  assert.match(stdout, /not in source\): 75\n.*not in digest\): 70\n/, stderr);
});

test('a missing file is an error, not an empty result', () => {
  assert.equal(run('find-pages.mjs', join(dir, 'none.pdf'), 'x').status, 1);
});
