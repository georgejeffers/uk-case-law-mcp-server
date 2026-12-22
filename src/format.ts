import { compareNumbers, type Block, type Judgment } from './judgment.js';
import { BASE_URL, type SearchResult } from './tna-client.js';

// About 8,000 tokens, which fits the tool output limits of current MCP clients.
const MAX_CHARS = 32_000;

export interface SearchOutput {
  [key: string]: unknown;
  results: SearchResult[];
  total_at_most: number | null;
  page: number;
  next_page: number | null;
  notes: string[];
}

export function formatSearch({ results, notes, page, next_page, total_at_most }: SearchOutput): string {
  const heading = results.length === 0
    ? 'No judgments found.'
    : `${results.length} judgment${results.length === 1 ? '' : 's'} on page ${page}` +
      (total_at_most === null ? '.' : ` (at most ${total_at_most} matches in total).`);
  const entries = results.map((result, i) => [
    `${i + 1}. ${result.citation ?? 'No neutral citation'}: ${result.title}`,
    `   ${result.court}, ${result.date ?? 'date unknown'}`,
    `   uri: ${result.uri}${result.full_text ? '' : ' (PDF only, no text available)'}`,
    `   ${result.url}`,
  ].join('\n'));
  const more = next_page === null ? [] : [`For more results, repeat the call with page=${next_page}.`];
  return [heading, ...entries, ...notes, ...more].join('\n\n');
}

export interface ReadOptions {
  paragraphs?: string;
  contains?: string;
  offset: number;
  includeMetadata: boolean;
}

export function formatJudgment(judgment: Judgment, options: ReadOptions): string {
  const url = `${BASE_URL}/${judgment.path}`;
  const header = options.includeMetadata ? describe(judgment, url) : [];
  if (judgment.blocks.length === 0) {
    return [
      ...(header.length > 0 ? header : describe(judgment, url)),
      'Find Case Law holds this decision only as a PDF, so its text cannot be returned here. Open the PDF link to read it.',
    ].join('\n');
  }

  const selected = select(judgment, options);
  const { text, note } = paginate(selected, url, options.offset);
  return [header.join('\n'), text, missingNote(judgment, options), note].filter(Boolean).join('\n\n');
}

/** Says when part of a requested range does not exist, so a gap is not mistaken for missing output. */
function missingNote(judgment: Judgment, { paragraphs, contains }: ReadOptions): string {
  if (paragraphs === undefined || contains !== undefined) return '';
  const { start, end } = parseRange(paragraphs);
  const available = paragraphNumbers(judgment);
  const last = [...available].sort(compareNumbers).at(-1)!;
  if (compareNumbers(end, last) > 0 && !last.startsWith(`${end}.`)) return `The last paragraph of this judgment is [${last}].`;
  const missing: number[] = [];
  for (let n = Math.ceil(Number.parseFloat(start)); n <= Number.parseInt(end, 10); n++) {
    if (!available.some(number => Number.parseInt(number, 10) === n)) missing.push(n);
  }
  return missing.length > 0 ? `The source has no paragraph numbered ${missing.join(', ')}.` : '';
}

function describe(judgment: Judgment, url: string): string[] {
  const numbers = paragraphNumbers(judgment);
  const repeated = numbers.length - new Set(numbers).size;
  const lines = [
    `# ${judgment.title}`,
    `Neutral citation: ${judgment.citation ?? 'none'}`,
    `Court: ${judgment.court}`,
    `Date: ${judgment.date ?? 'unknown'}`,
    ...(judgment.judges.length > 0 ? [`Judges: ${judgment.judges.join('; ')}`] : []),
    `Judgment: ${url}`,
    `PDF: ${url}/data.pdf`,
  ];
  if (numbers.length > 0) {
    lines.push(
      `Paragraphs: ${range(numbers)}. Text marked [n] is paragraph n of the judgment. Text without a mark is a heading, quotation or other unnumbered text.`,
      `Paragraph links: ${url}#para_n, except where a paragraph shows its own link.`,
    );
  } else if (judgment.blocks.length > 0) {
    lines.push('Paragraphs: this document has no numbered paragraphs, so cite it without a paragraph number.');
  }
  if (repeated > 0) {
    lines.push(
      `Warning: ${repeated} paragraph number${repeated === 1 ? ' is' : 's are'} used more than once here, for example in an order or annex. ` +
      'Say which part you are citing and use the paragraph\'s own link.',
    );
  }
  lines.push('Contains information licensed under the Open Justice - Licence v2.0.');
  return lines;
}

const isParagraph = (block: Block) => block.number !== null && block.kind === 'body';

function paragraphNumbers(judgment: Judgment): string[] {
  return judgment.blocks.filter(isParagraph).map(block => block.number!);
}

function range(numbers: string[]): string {
  const sorted = [...numbers].sort(compareNumbers);
  return `${sorted[0]} to ${sorted.at(-1)}`;
}

interface SelectedBlock {
  block: Block;
  /** The judge heading this block sits under, for judgments with more than one author. */
  judge: string | null;
}

function select(judgment: Judgment, { paragraphs, contains, includeMetadata }: ReadOptions): SelectedBlock[] {
  let judge: string | null = null;
  let selected: SelectedBlock[] = judgment.blocks.map(block => {
    if (block.kind === 'judge') judge = block.text;
    return { block, judge };
  });
  if (paragraphs === undefined && contains === undefined) {
    return selected.filter(({ block }) => includeMetadata || block.kind !== 'front');
  }

  if (paragraphs !== undefined) selected = selectRange(selected, paragraphs, paragraphNumbers(judgment));
  if (contains !== undefined) {
    const wanted = normalise(contains);
    selected = selected.filter(({ block }) => normalise(block.text).includes(wanted));
    if (selected.length === 0) {
      throw new Error(
        `No ${paragraphs === undefined ? 'part of the judgment' : `text in paragraphs ${paragraphs}`} contains "${contains}". ` +
        'This matches exact wording, so try a shorter phrase or a single word.',
      );
    }
  }
  return selected;
}

const normalise = (text: string) =>
  text.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑–—]/g, '-').replace(/\s+/g, ' ').trim();

function parseRange(paragraphs: string): { start: string; end: string } {
  const match = /^\[?(\d+(?:\.\d+)*[a-z]{0,2})\]?(?:\s*(?:-|–|to)\s*\[?(\d+(?:\.\d+)*[a-z]{0,2})\]?)?$/i.exec(paragraphs.trim());
  if (!match) throw new Error(`"${paragraphs}" is not a paragraph range. Use one number or a range, such as "23" or "23-45".`);
  const start = match[1]!;
  const end = match[2] ?? start;
  if (compareNumbers(start, end) > 0) throw new Error(`The range "${paragraphs}" runs backwards. Put the lower number first.`);
  return { start, end };
}

function selectRange(blocks: SelectedBlock[], paragraphs: string, available: string[]): SelectedBlock[] {
  const { start, end } = parseRange(paragraphs);
  if (available.length === 0) {
    throw new Error('This document has no numbered paragraphs. Leave out "paragraphs" to read it from the start, or use "contains" to find wording in it.');
  }

  const selected: SelectedBlock[] = [];
  let headings: SelectedBlock[] = [];
  let inRange = false;
  for (const item of blocks) {
    const { block } = item;
    if (block.kind === 'heading' || block.kind === 'judge') {
      // A heading belongs with the paragraph after it.
      headings.push(item);
      continue;
    }
    if (isParagraph(block)) {
      inRange = compareNumbers(block.number!, start) >= 0
        && (compareNumbers(block.number!, end) <= 0 || block.number!.startsWith(`${end}.`));
    }
    if (inRange) selected.push(...headings, item);
    headings = [];
  }
  if (selected.length === 0) {
    throw new Error(`This judgment has no paragraph ${paragraphs}. Its paragraphs run from ${range(available)}.`);
  }
  return selected;
}

function render(block: Block, url: string): string {
  if (isParagraph(block)) {
    const link = block.anchor === `para_${block.number}` ? '' : `(${url}${block.anchor ? `#${block.anchor}` : ''}) `;
    return `[${block.number}] ${link}${block.text}`;
  }
  const text = block.number === null ? block.text : `${block.number}. ${block.text}`;
  return block.kind === 'heading' || block.kind === 'judge' ? `## ${text}` : text;
}

/** Returns one page of text starting at a character offset, ending between blocks where possible. */
function paginate(selected: SelectedBlock[], url: string, offset: number): { text: string; note: string } {
  const parts: { text: string; block: Block; start: number }[] = [];
  let position = 0;
  let judge: string | null = null;
  for (const item of selected) {
    const showJudge = item.judge !== judge && item.block.kind !== 'judge';
    judge = item.judge;
    const text = (showJudge ? `(Under the heading "${judge}")\n` : '') + render(item.block, url);
    parts.push({ text, block: item.block, start: position });
    position += text.length + 2;
  }
  const whole = parts.map(part => part.text).join('\n\n');
  if (offset >= whole.length) throw new Error(`offset ${offset} is past the end of the text, which is ${whole.length} characters long.`);

  const limit = offset + MAX_CHARS;
  let end = whole.length;
  if (end > limit) {
    const boundary = parts.map(part => part.start).findLast(start => start > offset && start <= limit);
    // One very long paragraph can fill a whole part. Cut it at a space, not inside a word.
    const space = whole.lastIndexOf(' ', limit);
    end = boundary ?? (space > offset ? space + 1 : limit);
  }

  const first = parts.findLast(part => part.start <= offset)!;
  const firstJudge = selected[parts.indexOf(first)]!.judge;
  const resumed = [
    first.start < offset ? `continuing ${isParagraph(first.block) ? `paragraph [${first.block.number}]` : 'the previous passage'}` : '',
    firstJudge && first.block.kind !== 'judge' ? `under the heading "${firstJudge}"` : '',
  ].filter(Boolean).join(', ');

  return {
    text: (offset > 0 && resumed ? `(${resumed[0]!.toUpperCase()}${resumed.slice(1)})\n` : '') + whole.slice(offset, end).trim(),
    note: end < whole.length
      ? `Incomplete: this is characters ${offset} to ${end} of ${whole.length}. To continue, repeat the call with offset=${end} and the same other arguments.`
      : '',
  };
}
