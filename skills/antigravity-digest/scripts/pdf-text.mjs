import { spawnSync } from 'node:child_process';

export function pdfText(pdf, ...range) {
  const r = spawnSync('pdftotext', ['-layout', '-enc', 'UTF-8', ...range.map(String), pdf, '-'], { encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.error?.code === 'ENOENT') throw new Error('pdftotext not found: install poppler (macOS: brew install poppler; Linux: apt install poppler-utils) or Git for Windows');
  if (r.status !== 0) throw new Error(`pdftotext failed: ${(r.stderr || r.error?.message || '').trim()}`);
  return r.stdout;
}

export function main(run) {
  try { console.log(run()); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
