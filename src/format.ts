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
  const { text, note } = paginate(layOut(selected, url, judgment), options.offset);
  return [header.join('\n'), text, missingNote(judgment, options), note].filter(Boolean).join('\n\n');
}

/** Says when part of a requested range does not exist, so a gap is not mistaken for missing output. */
function missingNote(judgment: Judgment, { paragraphs, contains }: ReadOptions): string {
  if (paragraphs === undefined || contains !== undefined) return '';
  const { start, end } = parseRange(paragraphs);
  const available = paragraphNumbers(judgment);
  const last = [...available].sort(compareNumbers).at(-1)!;
  const notes: string[] = [];
  const missing: number[] = [];
  for (let n = Math.ceil(Number.parseFloat(start)); n <= Math.min(Number.parseInt(end, 10), Number.parseInt(last, 10)); n++) {
    if (!available.some(number => Number.parseInt(number, 10) === n)) missing.push(n);
  }
  if (missing.length > 0) {
    notes.push(`The source has no paragraph numbered ${missing.join(', ')}.`, ...missing.map(n => whereInside(judgment, n)));
  }
  if (compareNumbers(end, last) > 0 && !last.startsWith(`${end}.`)) notes.push(`The last paragraph of this judgment is [${last}].`);
  return notes.filter(Boolean).join(' ');
}

/** Finds a number that the source prints inside another paragraph. */
function whereInside(judgment: Judgment, n: number): string {
  const holder = judgment.blocks.find(block => isParagraph(block) && new RegExp(`^${n}\\. `, 'm').test(block.text));
  return holder ? `A passage numbered ${n} appears inside [${holder.number}].` : '';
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
  const parts = [...new Set(judgment.blocks.map(block => block.part).filter(part => part !== null))];
  if (parts.length > 0) {
    const all = layOut(judgment.blocks, url, judgment);
    const places = parts.map(part => `${part} (offset=${all.find(item => item.block.part === part)!.start})`);
    lines.push(
      `Attached after the judgment: ${places.join(', ')}. To read one, call again with that offset and without paragraphs or contains. ` +
      'Attachments have their own numbering, which is not the judgment\'s.',
    );
  }
  lines.push('Contains information licensed under the Open Justice - Licence v2.0.');
  return lines;
}

const isParagraph = (block: Block) => block.number !== null && block.kind === 'body' && block.part === null;

function paragraphNumbers(judgment: Judgment): string[] {
  return judgment.blocks.filter(isParagraph).map(block => block.number!);
}

function range(numbers: string[]): string {
  const sorted = [...numbers].sort(compareNumbers);
  return `${sorted[0]} to ${sorted.at(-1)}`;
}

function select(judgment: Judgment, { paragraphs, contains }: ReadOptions): Block[] {
  const inRange = paragraphs === undefined ? judgment.blocks : selectRange(judgment.blocks, paragraphs, judgment);
  if (contains === undefined) return inRange;

  const found = findWording(inRange, contains);
  if (found.length === 0) {
    throw new Error(
      `No ${paragraphs === undefined ? 'part of the judgment' : `text in paragraphs ${paragraphs}`} contains "${contains}". ` +
      'This matches exact wording, so try a shorter phrase or a single word.',
    );
  }
  return found;
}

/**
 * Finds the blocks that contain some wording. Layout is ignored: the wording can run
 * over line breaks and list labels, from one block into the next, and past a footnote.
 */
function findWording(blocks: Block[], wording: string): Block[] {
  const wanted = normalise(wording).replace(/^"(.*)"$/, '$1');
  const found = new Set<Block>();
  if (wanted === '') return [];
  const withoutLabels = (text: string) => text.replace(/^((?:> ?)*)[“"]?\(?[a-z0-9]{1,4}[.)] /gim, '$1');
  const versions = [
    (block: Block) => block.text,
    (block: Block) => block.textWithoutNotes,
    (block: Block) => withoutLabels(block.textWithoutNotes),
  ];
  for (const version of versions) {
    let whole = '';
    const spans = blocks.map(block => {
      const start = whole.length;
      whole += `${normalise(version(block))} `;
      return { block, start, end: whole.length - 1 };
    });
    for (let at = whole.indexOf(wanted); at !== -1; at = whole.indexOf(wanted, at + 1)) {
      for (const { block, start, end } of spans) if (start < at + wanted.length && end > at) found.add(block);
    }
  }
  return blocks.filter(block => found.has(block));
}

const normalise = (text: string) =>
  text.toLowerCase().replace(/^(> ?)+/gm, '').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐‑–—]/g, '-').replace(/…/g, '...').replace(/\s+/g, ' ').replace(/ (?=[.,;:?!)])/g, '').trim();

function parseRange(paragraphs: string): { start: string; end: string } {
  const match = /^\[?(\d+(?:\.\d+)*[a-z]{0,2})\]?(?:\s*(?:-|–|to)\s*\[?(\d+(?:\.\d+)*[a-z]{0,2})\]?)?$/i.exec(paragraphs.trim());
  if (!match) throw new Error(`"${paragraphs}" is not a paragraph range. Use one number or a range, such as "23" or "23-45".`);
  const start = match[1]!;
  const end = match[2] ?? start;
  if (compareNumbers(start, end) > 0) throw new Error(`The range "${paragraphs}" runs backwards. Put the lower number first.`);
  return { start, end };
}

function selectRange(blocks: Block[], paragraphs: string, judgment: Judgment): Block[] {
  const { start, end } = parseRange(paragraphs);
  const available = paragraphNumbers(judgment);
  if (available.length === 0) {
    throw new Error('This document has no numbered paragraphs. Leave out "paragraphs" to read it from the start, or use "contains" to find wording in it.');
  }

  const selected = new Set<Block>();
  // Unnumbered lines since the last text. A heading belongs with the paragraph after it.
  // A plain line could belong to either, so it is returned with both.
  let headings: Block[] = [];
  let inRange = false;
  for (const block of blocks) {
    if (block.part !== null) break;
    if (block.kind === 'heading' || block.kind === 'judge' || block.kind === 'line') {
      if (inRange && block.kind === 'line') [...headings, block].forEach(item => selected.add(item));
      headings.push(block);
      continue;
    }
    if (isParagraph(block)) {
      inRange = compareNumbers(block.number!, start) >= 0
        && (compareNumbers(block.number!, end) <= 0 || block.number!.startsWith(`${end}.`));
    }
    if (inRange) [...headings, block].forEach(item => selected.add(item));
    headings = [];
  }
  if (selected.size === 0) {
    const inside = /^\d+$/.test(paragraphs.trim()) ? ` ${whereInside(judgment, Number(paragraphs))}` : '';
    throw new Error(`This judgment has no paragraph ${paragraphs}. Its paragraphs run from ${range(available)}.${inside}`.trimEnd());
  }
  return blocks.filter(block => selected.has(block));
}

function render(block: Block, url: string): string {
  if (isParagraph(block)) {
    const link = block.anchor === `para_${block.number}` ? '' : `(${url}${block.anchor ? `#${block.anchor}` : ''}) `;
    return `[${block.number}] ${link}${block.text}`;
  }
  const text = block.number === null ? block.text : `${block.number}. ${block.text}`;
  return block.kind === 'heading' || block.kind === 'judge' ? `## ${text}` : text;
}

interface Part { text: string; block: Block; start: number; judge: string | null }

const NO_JUDGE = 'The document does not make clear which judge this is, or whether it is a judge';

/** Renders blocks, noting wherever the judge or the attached document changes. */
function layOut(blocks: Block[], url: string, judgment: Judgment): Part[] {
  const namesJudges = judgment.blocks.some(block => block.judge !== null);
  let judge: string | null | undefined;
  let attached: string | null = null;
  let start = 0;
  return blocks.map(block => {
    const notes: string[] = [];
    if (block.part !== attached) notes.push(`# ${block.part} (attached to the judgment, not part of it)`);
    attached = block.part;
    if (block.part === null && block.kind !== 'front') {
      if (namesJudges && block.judge !== judge && block.kind !== 'judge') {
        notes.push(block.judge === null ? `(${NO_JUDGE})` : `(Under the heading "${block.judge}")`);
      }
      judge = block.judge;
    }
    const part = { text: [...notes, render(block, url)].join('\n'), block, start, judge: block.judge };
    start += part.text.length + 2;
    return part;
  });
}

/** Returns one page of text starting at a character offset, ending between blocks where possible. */
function paginate(parts: Part[], offset: number): { text: string; note: string } {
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
  const isNoted = first.start === offset && /^[(#]/.test(first.text);
  const resumed = [
    first.start < offset ? `continuing ${isParagraph(first.block) ? `paragraph [${first.block.number}]` : 'the previous passage'}` : '',
    first.block.part !== null && !isNoted ? `in ${first.block.part}, attached to the judgment` : '',
    first.judge && first.block.kind !== 'judge' && !isNoted ? `under the heading "${first.judge}"` : '',
  ].filter(Boolean).join(', ');

  return {
    text: (offset > 0 && resumed ? `(${resumed[0]!.toUpperCase()}${resumed.slice(1)})\n` : '') + whole.slice(offset, end).trim(),
    note: end < whole.length
      ? `Incomplete: this is characters ${offset} to ${end} of ${whole.length}. To continue, repeat the call with offset=${end} and the same other arguments.`
      : '',
  };
}
