import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFact, numbers, paperText } from '../scripts/text.mjs';

const cell = (t, a = '') => `<td ${a}>${t}</td>`;
test('table cells keep their column under merged cells', () => {
  const xml = `<body><table><tr>${cell('OS', 'rowspan="2"')}${cell('A 48·0')}${cell('B 49·2')}</tr><tr>${cell('A 55%')}${cell('B 57%')}</tr><tr>${cell('All', 'colspan="2"')}${cell('x')}</tr></table></body>`;
  assert.deepEqual(paperText(xml).trim().split('\n'), ['OS | A 48·0 | B 49·2', 'OS | A 55% | B 57%', 'All | All | x']);
});
test('empty, self-closed and trailing merged cells still hold their column', () => {
  const xml = '<body><table><tbody><tr><td/><td><p>Male</p></td><td rowspan="2">last</td></tr><tr><td></td><td>Female</td></tr></tbody></table></body>';
  assert.deepEqual(paperText(xml).split('\n'), [' | Male | last', ' | Female | last']);
});
test('citations are dropped, powers kept, references and metadata left out', () => {
  const t = paperText('<front><journal-meta>445</journal-meta><abstract><p>Aim</p></abstract></front><body><p>was 55%<sup><xref ref-type="bibr">12</xref></sup> at 10<sup>9</sup>/L, p&lt;0·05</p></body><back><ref-list>Smith 1999</ref-list></back>');
  assert.match(t, /Aim/); assert.match(t, /was 55% at 10\^9\/L, p<0·05/); assert.doesNotMatch(t, /445|Smith/);
});
const bib = (n) => `<xref ref-type="bibr" rid="r${n}">${n}</xref>`;
for (const [name, xml, expected] of [
  ['cited ranges and lists vanish', `a 55%<sup>${bib(1)},${bib(2)}–<sup>${bib(4)}</sup></sup> b [${bib(5)}, ${bib(6)}] c<sup> </sup>.`, 'a 55% b c.'],
  ['bare citation lists leave no commas', `care.${bib(1)}, ${bib(2)}, ${bib(3)} For`, 'care. For'],
  ['charges are not citations', 'CD8<sup>−</sup> Ca<sup>2+</sup>', 'CD8^− Ca^2+'],
  ['inline tags add no spaces', 'the <italic>p</italic> value of H<sub>2</sub>O was <bold>0·<italic>05</italic></bold>', 'the p value of H2O was 0·05'],
  ['footnote digit does not stick', 'n=71<xref ref-type="table-fn">1</xref> m<sup><xref ref-type="table-fn">2</xref></sup>', 'n=71^1 m^2'],
  ['entities', '&amp;lt; &#183;&#x2265; &quot;q&quot; <![CDATA[a<b]]><!-- no -->', '&lt; ·≥ "q" a<b'],
  ['maths', '<mml:math><mml:msup><mml:mn>10</mml:mn><mml:mn>9</mml:mn></mml:msup><mml:mfrac><mml:mn>3</mml:mn><mml:mn>4</mml:mn></mml:mfrac></mml:math><tex-math>x99</tex-math>', '10^93/4'],
]) test(`text: ${name}`, () => assert.equal(paperText(`<body><p>${xml}</p></body>`), expected));
test('title, captions and table notes are kept', () => {
  const t = paperText('<?xml version="1.0"?><!DOCTYPE article><article><front><article-meta><title-group><article-title>Title</article-title></title-group><aff>Leeds</aff></article-meta></front><floats-group><table-wrap><caption><p>Cap</p></caption><table-wrap-foot><fn><p>Note</p></fn></table-wrap-foot></table-wrap></floats-group></article>');
  assert.equal(t, 'Title\nCap\nNote');
});

const paper = 'Median survival was 48·0 months (95% CI 33·6–64·8) in 1,250 patients. Response was 45.4% overall. Change was −3.2 points.';
for (const [name, value, quote, ok] of [
  ['exact', '48.0 (33.6-64.8)', 'survival was 48·0 months (95% CI 33·6–64·8)', true],
  ['spacing and symbols', '48.0', 'Median  survival was 48.0 months ( 95% CI 33.6-64.8 )', true],
  ['thousands', '1250', '(95% CI 33.6–64.8) in 1250 patients', true],
  ['altered number', '49.0', 'survival was 48·0 months (95% CI', false],
  ['altered quote', '49.0', 'survival was 49·0 months (95% CI', false],
  ['starts mid-number', '5.4%', '5.4% overall. Change was', false],
  ['ends mid-number', '45', 'Response was 45', false],
  ['lost minus sign', '3.2', 'Change was −3.2 points', false],
  ['minus dropped from quote', '3.2', '3.2 points. Change was', false],
  ['negative value', '-3.2', 'Change was -3.2 points', true],
  ['shortened quote', '48.0', 'Median survival was 48·0 ... 1,250 patients', false],
  ['quote too short to prove anything', '48.0', '48·0', false],
  ['no quote', '48.0', '', false],
  ['no value', '', 'Response was 45.4% overall', false],
  ['not reported', 'Not reported', '', true],
]) test(`fact: ${name}`, () => assert.equal(checkFact({ value, quote }, paper).ok, ok));

for (const [name, text, value, quote, ok] of [
  ['power kept', 'count was 5 × 10^9/L', '5 × 10⁹/L', 'count was 5 × 10⁹/L', true],
  ['superscript characters are not digits', 'count was 5 × 10⁹/L', '109', 'count was 5 × 109', false],
  ['power cut off', 'count was 5 × 10^9/L', '10', 'was 5 × 10', false],
  ['spaced thousands', 'we enrolled 1\u2009250 patients here', '250', '250 patients here', false],
  ['no leading zero', 'the value of p=.05 here', '05', '05 here and', false],
  ['sentence end is not a decimal', 'seen in 2019. 45 patients died', '45', '45 patients died', true],
  ['across cells', 'OS | 48·0 | 49·2', '49.2', 'OS | 48.0 | 49.2', true],
  ['minus after a numeric cell', 'Change | 12 (3%) | −3.2 points | 5', '3.2', '3.2 points | 5', false],
  ['minus after a number in prose', 'the groups lost 5 −3.2 points each', '3.2', '3.2 points each', false],
]) test(`fact: ${name}`, () => assert.equal(checkFact({ value, quote }, text).ok, ok));

test('a failed fact says why, and numbers are listed', () => {
  assert.match(checkFact({ value: '49', quote: 'Response was 45.4% overall' }, paper).why, /49/);
  assert.deepEqual(numbers('1,250 pts, 33·6–64·8, −3.2'), ['1250', '33.6', '64.8', '-3.2']);
});

for (const [name, text, value, quote, ok] of [
  ['"=" claimed, paper says "<"', 'the difference was p<0.001 in all', 'p=0.001', 'difference was p<0.001', false],
  ['"<" claimed, paper says "="', 'the difference was p=0.05 in all', 'p<0.05', 'difference was p=0.05', false],
  ['same comparator, spaced', 'the difference was p < 0.001 in all', 'p<0.001', 'difference was p<0.001', true],
  ['"<=" is "≤"', 'age <= 65 years were eligible', '≤65', 'age ≤ 65 years', true],
  ['"=" matches a bare cell', 'OS | 0.82 | 0.41', 'p=0.82', 'OS | 0.82 | 0.41', true],
  ['starts after "<"', 'the difference was p<0.001 in all patients', 'p=0.001', '0.001 in all patients', false],
  ['starts after "≥"', 'age ≥65 years were eligible', '65', '65 years were eligible', false],
  ['words not in quote', 'mortality was not significantly reduced here', 'significantly reduced mortality', 'significantly reduced here', false],
  ['words in quote', 'mortality was not significantly reduced here', 'not significantly reduced', 'not significantly reduced here', true],
  ['wrong unit', 'the dose was 5 g daily', '5 mg', 'dose was 5 g', false],
  ['missing %', 'response in 45 of the patients', '45%', 'response in 45 of', false],
  ['both micro signs', 'the dose was 5 \u00b5g daily', '5 \u03bcg', 'dose was 5 \u00b5g', true],
  ['spaced minus', 'change was − 3.2 points overall', '3.2', '3.2 points overall', false],
  ['spaced minus kept', 'change was − 3.2 points overall', '-3.2', 'change was −3.2 points', true],
  ['spaced minus in a cell', 'Change | 12 (3) | − 3.2 points | 5', '3.2', '3.2 points | 5', false],
  ['spaced thousands', 'we saw 12 500 cases here', '500', '500 cases here', false],
  ['spaced thousands, whole quote', 'we saw 12 500 cases here', '500', 'we saw 12 500 cases', false],
  ['spaced thousands, right value', 'we saw 12 500 cases here', '12500', 'we saw 12 500 cases', true],
  ['cells are not joined', 'n | 12 | 500 | total', '12500', '12 | 500 | total', false],
  ['cells are two numbers, real quote', 'n | 12 | 500 | total', '500', '12 | 500 | total', true],
  ['rows are two numbers', 'n | 12\n500 | total | x', '500', '500 | total | x', true],
  ['spaced range', 'CI 33.6 – 64.8 months overall', '64.8', '64.8 months overall', true],
]) test(`fact: ${name}`, () => assert.equal(checkFact({ value, quote }, text).ok, ok));

test('numbers keep their comparator', () => assert.deepEqual(numbers('p<0.001, ≥65, p = 0.05'), ['<0.001', '≥65', '0.05']));
