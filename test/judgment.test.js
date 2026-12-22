import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { formatJudgment } from '../dist/format.js';
import { compareNumbers, parseJudgment } from '../dist/judgment.js';

const fixture = name => readFileSync(new URL(`fixtures/${name}.xml`, import.meta.url), 'utf8');
const uksc = parseJudgment(fixture('uksc-2024-1'), 'uksc/2024/1');
const ukut = parseJudgment(fixture('ukut-aac-2025-332'), 'ukut/aac/2025/332');
const lloyd = parseJudgment(fixture('ewca-civ-2019-1599'), 'ewca/civ/2019/1599');
const annexed = parseJudgment(fixture('ewhc-kb-2025-3005'), 'ewhc/kb/2025/3005');
const uber = parseJudgment(fixture('ewca-civ-2018-2748'), 'ewca/civ/2018/2748');
const ewca = parseJudgment(fixture('ewca-civ-2007-588'), 'ewca/civ/2007/588');

const read = (judgment, options = {}) => formatJudgment(judgment, { offset: 0, includeMetadata: false, ...options });
const paragraphs = judgment => judgment.blocks.filter(b => b.number && b.kind === 'body').map(b => b.number);

/** A minimal judgment around some decision XML. */
const judgmentOf = (decision, before = '') => parseJudgment(
  `<akomaNtoso><judgment><meta><identification><FRBRWork/></identification></meta><header>${before && `<p>MR JUSTICE LOWER</p><p>Before:</p>${before}<p>Between:</p><p>MR SMITH</p>`}</header><judgmentBody><decision>${decision}</decision></judgmentBody></judgment></akomaNtoso>`,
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
  assert.equal(read(judgmentOf('<level><content><p class="Quote">2024</p></content></level>')), '2024');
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

const heading = text => `<level><content><p><span style="font-weight:bold">${text}</span></p></content></level>`;
const coram = [
  'THE LORD BURNETT OF MALDON, LORD CHIEF JUSTICE OF ENGLAND AND WALES', 'SIR TERENCE ETHERTON, MASTER OF THE ROLLS',
  'DAME VICTORIA SHARP, PRESIDENT OF THE KING’S BENCH DIVISION SIR GEOFFREY VOS, CHANCELLOR OF THE HIGH COURT',
  'LORD JUSTICE DAVIS', 'LORD JUSTICE LEWISON and LADY JUSTICE ASPLIN', 'LORD JUSTICE BEAN', 'and', 'MRS JUSTICE O’FARRELL DBE',
].map(name => `<p>${name}</p>`).join('');
/** Who paragraph 2 is attributed to when this heading comes between it and Lord Justice Davis's paragraph 1. */
const judgeAfter = text =>
  judgmentOf(heading('Lord Justice Davis:') + paragraph(1, 'First.') + heading(text) + paragraph(2, 'Second.'), coram)
    .blocks.find(block => block.number === '2').judge;

test('headings that name the judges in the case are recognised in the forms courts use', () => {
  for (const name of [
    'Dame Victoria Sharp P:', 'Sir Geoffrey Vos C:', 'Sir Terence Etherton MR and Lord Justice Bean:', 'Lord Burnett of Maldon CJ:',
    'Lord Justice Lewison and Lady Justice Asplin:', 'Lewison LJ:', 'MRS JUSTICE O’FARRELL:', 'The Chancellor:', 'The Master of the Rolls:',
    'Sir Geoffrey Vos, The Chancellor of the High Court:', 'Lady Justice Asplin (dissenting):', 'Lord Justice Bean (with whom Lord Justice Lewison agrees):',
  ]) {
    assert.equal(judgeAfter(name), name);
  }
  assert.equal(judgeAfter('Lord Justice Lewison :'), 'Lord Justice Lewison:');
});

test('a name that is not one of the judges ends the attribution instead of taking it over', () => {
  for (const name of ['Mr Smith:', 'Mr Justice Lower:', 'Lord Justice Unknown:', 'Lady Justice Asplin and Mr Smith:', 'Sarah Jones:', 'Mr Justice Davis:']) {
    assert.equal(judgeAfter(name), null, name);
  }
});

test('the source marking a line as an author does not make it a judge', () => {
  const marked = text => judgmentOf(
    `${heading('Lord Justice Davis:')}${paragraph(1, 'First.')}<level class="author"><content><p>${text}</p></content></level>${paragraph(2, 'Second.')}`, coram)
    .blocks.find(block => block.number === '2').judge;
  assert.equal(marked('Lord Dunedin said:'), null);
  assert.equal(marked('Lord Dunedin:'), null);
  assert.equal(marked('lady justice asplin (dissenting):'), 'lady justice asplin (dissenting):');
});

test('sentences and topic headings that mention a judge or a title do not end the attribution', () => {
  for (const text of ['Costs Issues', 'By his terminology, Lord Justice Bean squarely confronts the paradox.', 'As Lord Justice Bean points out, the authorities agree.']) {
    assert.equal(judgeAfter(text), 'Lord Justice Davis:', text);
  }
});

test('an ordinary heading leaves the attribution alone', () => {
  for (const name of ['The facts', 'The judge’s reasoning', '(4) The judgment of Lord Justice Bean', 'Lord Justice Bean’s approach', 'THE MAIN ISSUE']) {
    assert.equal(judgeAfter(name), 'Lord Justice Davis:', name);
  }
});

test('attribution in a real judgment follows each judge', () => {
  assert.match(read(lloyd, { paragraphs: '90' }), /^\(Under the heading "Sir Geoffrey Vos C:"\)/);
  assert.match(read(lloyd, { paragraphs: '91' }), /^## Lord Justice Davis:/);
  assert.equal(read(lloyd, { paragraphs: '92' }), '## Dame Victoria Sharp P:\n\n[92] I also agree.');
});

test('a passage whose judge is unclear says so when other parts are attributed', () => {
  const judgment = judgmentOf(heading('Lord Justice Davis:') + paragraph(1, 'First.') + heading('Mr Smith:') + paragraph(2, 'Second.'), coram);
  assert.match(read(judgment, { paragraphs: '2' }), /does not make clear which judge this is/);
});

test('annexes are included, labelled and searchable, and their numbers are not the judgment\'s', () => {
  assert.match(read(annexed, { contains: 'Whitehouse' }), /^# Annex 1 \(attached to the judgment, not part of it\)\n[\s\S]*7 \| Anthony Whitehouse/);
  const overview = read(annexed, { paragraphs: '29', includeMetadata: true });
  const offset = Number(/Annex 2 \(offset=(\d+)\)/.exec(overview)[1]);
  assert.match(read(annexed, { offset }), /^# Annex 2 /);
  assert.doesNotMatch(read(annexed, { paragraphs: '29' }), /Annex/);
  assert.match(read(annexed), /# Annex 1 [\s\S]*# Annex 2 /);
});

test('a short line after a paragraph is returned with it', () => {
  const judgment = judgmentOf(
    `${paragraph(1, 'The clause reads:')}<level><content><p>No assignment without consent</p></content></level>${heading('Discussion')}${paragraph(2, 'Second.')}`);
  assert.equal(read(judgment, { paragraphs: '1' }), '[1] The clause reads:\n\nNo assignment without consent');
  assert.match(read(judgment, { paragraphs: '2' }), /^No assignment without consent\n\n## Discussion\n\n\[2\] Second\.$/);
});

test('text the source splits off a paragraph as a heading is still returned with it', () => {
  assert.match(read(uber, { paragraphs: '130' }), /Argyle Park Taxis Ltd v\n\nHer Majesty’s Commissioners .*VAT Tribunal case no\. 20277\n\n\(2007\), Bath Taxis/);
  const bold = judgmentOf(paragraph(1, 'The clause reads:') + heading('No assignment without consent') + paragraph(2, 'Second.'));
  assert.equal(read(bold, { paragraphs: '1' }), '[1] The clause reads:\n\nNo assignment without consent');
});

test('missing paragraphs are reported even when the range runs past the end', () => {
  const text = read(judgmentOf(paragraph(22, 'A.') + paragraph(23, 'B.') + paragraph(25, 'C.')), { paragraphs: '22-95' });
  assert.match(text, /The source has no paragraph numbered 24\. The last paragraph of this judgment is \[25\]\.$/);
});

test('a paragraph the source nests inside the one before it can be read by its number', () => {
  assert.match(read(lloyd, { paragraphs: '24' }), /## The CPR\n\n\[24\] \(.*#para_23\) CPR Part 19\.6/);
  assert.doesNotMatch(read(lloyd, { paragraphs: '23' }), /CPR Part 19/);
});

test('a number that stays inside another paragraph is pointed to', () => {
  const judgment = judgmentOf(
    `<paragraph><num>1.</num><intro><p>He said:</p></intro><subparagraph><num>1.</num><content><p>x</p></content></subparagraph><subparagraph><num>2.</num><content><p>y</p></content></subparagraph></paragraph>${paragraph(3, 'End.')}`);
  assert.throws(() => read(judgment, { paragraphs: '2' }), /no paragraph 2\..*A passage numbered 2 appears inside \[1\]/);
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

test('contains finds wording across footnotes, line breaks, list labels, quote marks and blocks', () => {
  assert.match(read(lloyd, { contains: 'before this court. This is, in my judgment, a misinterpretation' }), /\[54\]/);
  assert.match(read(lloyd, { contains: 'before this court. [footnote 15: See [69]-[71]' }), /\[54\]/);
  for (const wording of ['under section 13, and (b) that there is a substantial risk', 'under section 13, and that there is a substantial risk']) {
    assert.match(read(lloyd, { contains: wording }), /\[23\]/);
  }
  assert.match(read(uber, { contains: 'Argyle Park Taxis Ltd v Her Majesty’s Commissioners' }), /\[130\]/);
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
