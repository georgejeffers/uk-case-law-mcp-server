import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formatJudgment } from '../dist/format.js';
import { compareNumbers, parseJudgment } from '../dist/judgment.js';

const fixture = name => readFileSync(new URL(`fixtures/${name}.xml`, import.meta.url), 'utf8');
const uksc = parseJudgment(fixture('uksc-2024-1'), 'uksc/2024/1');
const ukut = parseJudgment(fixture('ukut-aac-2025-332'), 'ukut/aac/2025/332');
const ewca = parseJudgment(fixture('ewca-civ-2007-588'), 'ewca/civ/2007/588');

const read = (judgment, options = {}) => formatJudgment(judgment, { offset: 0, includeMetadata: false, ...options });
const paragraphs = judgment => judgment.blocks.filter(b => b.number && b.kind === 'body').map(b => b.number);

/** A minimal judgment around some decision XML. */
const judgmentOf = decision => parseJudgment(
  `<akomaNtoso><judgment><meta><identification><FRBRWork/></identification></meta><header/><judgmentBody><decision>${decision}</decision></judgmentBody></judgment></akomaNtoso>`,
  'test/2024/1',
);
const paragraph = (n, text) => `<paragraph eId="para_${n}"><num>${n}.</num><content><p>${text}</p></content></paragraph>`;

test('metadata comes from the document', () => {
  assert.equal(uksc.title, 'Paul and another v Royal Wolverhampton NHS Trust');
  assert.equal(uksc.citation, '[2024] UKSC 1');
  assert.equal(uksc.court, 'The Supreme Court');
  assert.equal(uksc.date, '2024-01-11');
  assert.equal(uksc.judges.length, 6);
});

test('a court code is made readable when the document has no court name', () => {
  const judgment = parseJudgment(
    '<akomaNtoso><judgment><meta><proprietary><court>EWHC-Chancery-IntellectualProperty</court></proprietary></meta><judgmentBody/></judgment></akomaNtoso>', 'x');
  assert.equal(judgment.court, 'EWHC Chancery Intellectual Property');
});

test('text around emphasis and links keeps its order', () => {
  const second = uksc.blocks.find(b => b.anchor === 'para_2').text;
  assert.match(second, /by another person: Baker v Bolton \(1808\) 1 Camp 493 \(Lord Ellenborough\); Admiralty Comrs v SS Amerika \[1917\] AC 38\. This is still/);
});

test('text that is only a number is read as text', () => {
  // Version 1 crashed here with "text.trim is not a function".
  assert.equal(read(judgmentOf('<level><content><p class="Quote">2024</p></content></level>')), '## 2024');
});

test('numeric entities are decoded', () => {
  assert.match(uksc.blocks.find(b => b.anchor === 'para_2').text, /“in a civil court, the death/);
});

test('numbered headings are not mistaken for paragraphs', () => {
  assert.deepEqual(paragraphs(uksc).slice(0, 8), ['1', '2', '3', '4', '5', '6', '7', '8']);
  const text = read(uksc, { paragraphs: '1' });
  assert.match(text, /## 1\. Introduction\n\n\[1\] \(https:\/\/caselaw\.nationalarchives\.gov\.uk\/uksc\/2024\/1#lvl_1\) We all die/);
});

test('numbering inside quotations is not a paragraph of the judgment', () => {
  assert.deepEqual(paragraphs(ukut), ['1', '2', '3', '4', '1', '2', '3', '4', '5', '6', '27', '28']);
  assert.match(read(ukut, { paragraphs: '27' }), /^> 8\./m);
  assert.throws(() => read(ukut, { paragraphs: '29' }), /no paragraph 29\. Its paragraphs run from 1 to 28/);
});

test('repeated paragraph numbers are all returned, each with its own link and a warning', () => {
  const text = read(ukut, { paragraphs: '1', includeMetadata: true });
  assert.match(text, /4 paragraph numbers are used more than once/);
  assert.match(text, /\[1\] (?!\()/);
  assert.match(text, /\[1\] \(https:\/\/caselaw\.nationalarchives\.gov\.uk\/ukut\/aac\/2025\/332#lvl_3\) These two cases/);
});

test('unnumbered text is never given a number', () => {
  const judgment = judgmentOf(`${paragraph(1, 'First.')}<level><content><p>An unnumbered quotation.</p></content></level>${paragraph(2, 'Second.')}`);
  assert.equal(read(judgment), '[1] First.\n\nAn unnumbered quotation.\n\n[2] Second.');
  assert.equal(read(judgment, { paragraphs: '1' }), '[1] First.\n\nAn unnumbered quotation.');
});

test('a second judge\'s paragraphs are attributed to that judge', () => {
  assert.match(read(uksc, { paragraphs: '145' }), /^\(Under the heading "lord Burrows \(dissenting\):"\)\n\[145\]/);
  assert.match(read(ewca, { paragraphs: '83' }), /^## Lord Justice Keene:\n\n\[83\] I agree\.$/);
  assert.match(read(ewca, { paragraphs: '84' }), /^## Lord Justice Mummery:\n\n\[84\] I also agree\.$/);
});

test('paragraph ranges are applied, and bad ones are errors', () => {
  assert.equal(
    read(ewca, { paragraphs: '82' }),
    '(Under the heading "Lord Justice Jacob:")\n[82] So I think the appeal should be dismissed.',
  );
  assert.match(read(ewca, { paragraphs: '83-90' }), /The last paragraph of this judgment is \[84\]\.$/);
  assert.match(read(uksc, { paragraphs: '8-45' }), /The source has no paragraph numbered 9, 10,/);
  assert.throws(() => read(ewca, { paragraphs: 'the end' }), /not a paragraph range/);
  assert.throws(() => read(ewca, { paragraphs: '84-83' }), /runs backwards/);
});

test('contains finds wording whatever the quote marks or case', () => {
  assert.match(read(uksc, { contains: '"IN A CIVIL COURT, the death' }), /\n\[2\] /);
  assert.throws(() => read(uksc, { contains: 'negligent moon landing' }), /exact wording/);
});

test('lettered and decimal paragraph numbers sort in order', () => {
  assert.deepEqual(['11', '10A', '10.2', '10', '9', '10.10'].sort(compareNumbers), ['9', '10', '10.2', '10.10', '10A', '11']);
  const judgment = judgmentOf(['1', '2', '2A', '3'].map(n => paragraph(n, `Text ${n}.`)).join(''));
  assert.equal(read(judgment, { paragraphs: '2A' }), '[2A] Text 2A.');
  assert.equal(read(judgment, { paragraphs: '2-3' }), '[2] Text 2.\n\n[2A] Text 2A.\n\n[3] Text 3.');
});

test('long text is split into parts that join up without loss', () => {
  const long = 'word '.repeat(10_000).trim();
  const judgment = judgmentOf(paragraph(1, 'Short.') + paragraph(2, long) + paragraph(3, 'End.'));
  let offset = 0;
  let joined = '';
  for (let part = 0; part < 5; part++) {
    const output = read(judgment, { offset });
    const [, text, next] = /^([\s\S]*?)(?:\n\nIncomplete: .* offset=(\d+) .*)?$/.exec(output);
    assert.ok(output.length < 33_000);
    if (part > 0) assert.match(text, /^\(Continuing paragraph \[2\]\)|^\[/);
    joined += `${text.replace(/^\(Continuing.*\)\n/, '')} `;
    if (!next) break;
    offset = Number(next);
  }
  assert.equal(joined.replace(/\s+/g, ' ').trim(), `[1] Short. [2] ${long} [3] End.`);
});

test('an offset means the same place with or without metadata', () => {
  const offset = read(uksc).indexOf('[2] Under the common law');
  assert.ok(offset > 0);
  for (const includeMetadata of [true, false]) {
    assert.match(read(uksc, { offset, includeMetadata }), /"\)\n\[2\] Under the common law/);
  }
});

test('a decision held only as a PDF says so and links to it', () => {
  const text = read(parseJudgment(fixture('siac-pdf-only'), 'tna.9cvw7s87'));
  assert.match(text, /only as a PDF/);
  assert.match(text, /https:\/\/caselaw\.nationalarchives\.gov\.uk\/tna\.9cvw7s87\/data\.pdf/);
});
