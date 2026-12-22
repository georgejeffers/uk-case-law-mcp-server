// Reads a judgment out of LegalDocML (Akoma Ntoso) XML.
//
// The document is kept as an ordered list of blocks. Paragraph numbers come only
// from the source: a block is numbered when the judgment numbers it, and
// everything else is left unnumbered.

import { XMLParser } from 'fast-xml-parser';
import { attributeBlocks, readCoram } from './attribution.js';

export interface Block {
  text: string;
  /** The text without its footnotes, for finding wording that runs across one. */
  textWithoutNotes: string;
  /** Number printed in the judgment, for example "23" or "23A". Can repeat within a judgment. */
  number: string | null;
  /** Fragment that links to this block on Find Case Law. */
  anchor: string | null;
  /** "line" is a short unnumbered line that could be a heading or the end of the paragraph above. */
  kind: 'front' | 'heading' | 'judge' | 'line' | 'body';
  /** The document attached to the judgment that this block is in, such as "Annex 1". Null for the judgment itself. */
  part: string | null;
  /** The heading naming the judge or judges who wrote this block, when the document makes that clear. */
  judge: string | null;
}

export interface Judgment {
  title: string;
  citation: string | null;
  court: string;
  date: string | null;
  judges: string[];
  path: string;
  blocks: Block[];
}

// fast-xml-parser's ordered output: each node is { tagName: children, ':@': attributes }.
type XmlNode = { ':@'?: Record<string, string> } & { [tag: string]: XmlNode[] | string };

const parser = new XMLParser({
  // Without this, text around inline tags (emphasis, links) comes back out of order.
  preserveOrder: true,
  ignoreAttributes: false,
  removeNSPrefix: true,
  htmlEntities: true,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

const tagOf = (node: XmlNode): string => Object.keys(node).find(key => key !== ':@') ?? '';
const childrenOf = (node: XmlNode): XmlNode[] => {
  const children = node[tagOf(node)];
  return Array.isArray(children) ? children : [];
};
const attr = (node: XmlNode, name: string): string | undefined => node[':@']?.[`@_${name}`];

function findAll(nodes: XmlNode[], tag: string): XmlNode[] {
  return nodes.flatMap(node => (tagOf(node) === tag ? [node] : findAll(childrenOf(node), tag)));
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

export function parseJudgment(xml: string, path: string): Judgment {
  const root = parser.parse(xml) as XmlNode[];
  const meta = findAll(root, 'meta')[0];
  const body = findAll(root, 'judgmentBody')[0];
  if (!meta || !body) throw new Error('Find Case Law returned a document this server cannot read as a judgment.');

  const work = childrenOf(findAll([meta], 'FRBRWork')[0] ?? {});
  const valueOf = (tag: string, name: string) => findAll(work, tag).map(n => attr(n, name)).find(Boolean) ?? null;
  const proprietary = childrenOf(findAll([meta], 'proprietary')[0] ?? {});
  const metaText = (tag: string) => oneLine(findAll(proprietary, tag).map(inlineText).join(' ')) || null;

  const authorId = valueOf('FRBRauthor', 'href')?.replace(/^#/, '');
  const courtName = findAll([meta], 'TLCOrganization').find(o => attr(o, 'eId') === authorId);
  const judges = findAll([meta], 'TLCPerson')
    .filter(person => attr(person, 'eId')?.startsWith('judge-'))
    .map(person => oneLine(attr(person, 'showAs') ?? ''));

  // Everything in the document except its metadata ends up in a block.
  const sections = childrenOf(findAll(root, 'judgment')[0] ?? {}).filter(node => !['meta', '#text'].includes(tagOf(node)));
  const bodyIndex = sections.findIndex(node => tagOf(node) === 'judgmentBody');
  const front = sections.slice(0, bodyIndex).map(node => renderBlocks(childrenOf(node))).filter(Boolean).join('\n');
  const blocks = collectBlocks(childrenOf(body));
  classifyNumberedHeadings(blocks);
  keepContinuations(blocks);
  if (front && blocks.length > 0) blocks.unshift(makeBlock(front, { kind: 'front' }));
  blocks.push(...sections.slice(bodyIndex + 1).flatMap(collectParts));
  attributeBlocks(blocks, readCoram(stripNotes(front), judges));
  for (const block of blocks) {
    block.textWithoutNotes = stripNotes(block.text);
    block.text = showNotes(block.text);
  }

  return {
    title: valueOf('FRBRname', 'value') ?? 'Untitled',
    citation: metaText('cite'),
    court: (courtName && attr(courtName, 'showAs')) || humanizeCourtCode(metaText('court') ?? 'Unknown court'),
    date: valueOf('FRBRdate', 'date'),
    judges,
    path,
    blocks,
  };
}

// Fallback for documents that give a court code (e.g. "EWHC-Chancery-IntellectualProperty") but no name.
function humanizeCourtCode(code: string): string {
  return code.replace(/-/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Annexes, schedules and anything else after the judgment. Each keeps its own numbering. */
function collectParts(section: XmlNode): Block[] {
  const attachments = findAll([section], 'attachment');
  const documents = attachments.length > 0 ? attachments.flatMap(childrenOf) : [section];
  const counts = new Map<string, number>();
  return documents.filter(node => tagOf(node) !== '#text').flatMap(document => {
    const name = attr(document, 'name') ?? tagOf(document);
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    const part = `${name[0]!.toUpperCase()}${name.slice(1)} ${count}`;
    const blocks = childrenOf(document).filter(node => tagOf(node) !== 'meta').flatMap(node => collectBlocks([node]));
    return blocks.map(block => ({ ...block, part }));
  });
}

function makeBlock(text: string, fields: Partial<Block>): Block {
  return { text, textWithoutNotes: text, number: null, anchor: null, kind: 'body', part: null, judge: null, ...fields };
}

// Elements that only group paragraphs. Text is collected from inside them.
const GROUPS = new Set(['paragraph', 'level', 'decision', 'introduction', 'background', 'arguments', 'motivation', 'remedies',
  'conclusions', 'mainBody', 'hcontainer', 'section', 'part', 'chapter', 'division']);
const isGroup = (node: XmlNode) => GROUPS.has(tagOf(node));

/** The numbers of all paragraphs that are elements in their own right. */
function paragraphNumbers(nodes: XmlNode[]): string[] {
  return nodes.filter(isGroup).flatMap(node =>
    tagOf(node) === 'paragraph' ? [numberOf(node)].filter(number => number !== null) : paragraphNumbers(childrenOf(node)));
}

function collectBlocks(nodes: XmlNode[], numbers = new Set(paragraphNumbers(nodes))): Block[] {
  return nodes.flatMap(node => {
    const children = childrenOf(node);
    const anchor = attr(node, 'eId');
    // A numbered paragraph is one block, so any numbering inside the legislation
    // or judgments it quotes stays part of its text.
    if (tagOf(node) === 'paragraph') return splitSwallowed(children, numbers).flatMap(parts => toBlocks(parts, anchor));
    if (!isGroup(node)) return toBlocks([node]);

    if (children.some(child => tagOf(child) === 'num')) {
      return [...toBlocks(children.filter(child => !isGroup(child)), anchor), ...collectBlocks(children.filter(isGroup), numbers)];
    }
    // Unnumbered text: one block per source paragraph, in document order.
    const blocks: Block[] = [];
    let groups: XmlNode[] = [];
    for (const child of [...children, null]) {
      if (child && isGroup(child)) {
        groups.push(child);
        continue;
      }
      if (child && tagOf(child) === '#text' && !String(child['#text']).trim()) continue;
      blocks.push(...collectBlocks(groups, numbers));
      groups = [];
      if (!child) break;
      const parts = tagOf(child) === 'content' ? childrenOf(child) : [child];
      blocks.push(...parts.flatMap(part => toBlocks([part], anchor, attr(node, 'class') === 'author')));
    }
    return blocks;
  });
}

const labelOf = (node: XmlNode): string => {
  const num = childrenOf(node).find(child => tagOf(child) === 'num');
  return num ? oneLine(inlineText(num)) : '';
};
// "12." and "[12]" number a paragraph. "(1)" and "(a)" number a list item or heading.
const readNumber = (label: string): string | null => /^\[?(\d+(?:\.\d+)*[A-Z]{0,2})[\].:]*$/i.exec(label)?.[1] ?? null;
const numberOf = (node: XmlNode): string | null => readNumber(labelOf(node));

/**
 * The source sometimes puts paragraph 24 inside paragraph 23, as if it were a list item.
 * Take it out when it carries the next number and no paragraph beside it has that number.
 */
function splitSwallowed(children: XmlNode[], numbers: Set<string>): XmlNode[][] {
  const own = readNumber(labelOf({ paragraph: children } as XmlNode));
  if (own === null || !/^\d+$/.test(own)) return [children];
  const groups: XmlNode[][] = [[]];
  let next = Number(own) + 1;
  let listStarted = false;
  for (const child of children) {
    const number = tagOf(child) === 'subparagraph' ? numberOf(child) : null;
    if (number === String(next) && !numbers.has(number) && !listStarted) {
      // An unnumbered line just before it is probably its heading.
      const last = groups.at(-1)!.filter(node => tagOf(node) !== '#text').at(-1);
      if (last && tagOf(last) === 'subparagraph' && !labelOf(last) && looksLikeHeading(renderBlocks([last]))) {
        const group = groups.at(-1)!;
        groups.push(group.splice(group.lastIndexOf(last)));
      }
      groups.push([...childrenOf(child)]);
      next++;
      continue;
    }
    if (number !== null) listStarted = true;
    groups.at(-1)!.push(child);
  }
  return groups;
}

function toBlocks(parts: XmlNode[], anchor?: string, byJudge = false): Block[] {
  const num = parts.find(part => tagOf(part) === 'num');
  const label = num ? oneLine(inlineText(num)) : '';
  const number = readNumber(label);
  const content = renderBlocks(parts.filter(part => part !== num));
  if (!content && !number) return [];

  let kind: Block['kind'] = 'body';
  if (byJudge) kind = 'judge';
  else if (parts.some(isMarkedAsHeading)) kind = 'heading';
  else if (looksLikeHeading(content)) kind = 'line';
  return [makeBlock(label && !number ? `${label} ${content}` : content, { number, anchor: anchor ?? null, kind })];
}

function looksLikeHeading(text: string): boolean {
  return text.length <= 150 && !text.includes('\n') && !/[.;:,”"]$/.test(text);
}

/** Whether the source itself presents this as a heading: by its element or class, or in bold, underlined or capital letters. */
function isMarkedAsHeading(node: XmlNode): boolean {
  if (tagOf(node) === 'heading') return true;
  const text = renderBlocks([node]);
  if (!looksLikeHeading(text) || !/\p{L}/u.test(text)) return false;
  const emphasised = (item: XmlNode): boolean => {
    if (tagOf(item) === '#text') return !String(item['#text']).trim();
    if (/font-weight:\s*bold|text-decoration-line:\s*underline/.test(attr(item, 'style') ?? '') || /head/i.test(attr(item, 'class') ?? '')) return true;
    return childrenOf(item).every(emphasised);
  };
  return text === text.toUpperCase() || emphasised(node);
}

/**
 * Separates numbered headings from numbered paragraphs.
 *
 * Judgments often number both, so "2." can be a heading that follows paragraph 7.
 * The paragraphs are the longest run of increasing numbers, preferring blocks that
 * read like prose when two share a number. Anything in that run is a
 * paragraph however short it is.
 */
function classifyNumberedHeadings(blocks: Block[]): void {
  const numbered = blocks.filter(block => block.number !== null);
  const score: number[] = [];
  const previous: number[] = [];
  let end = -1;
  numbered.forEach((block, i) => {
    let best = -1;
    for (let j = 0; j < i; j++) {
      const follows = compareNumbers(numbered[j]!.number!, block.number!) < 0;
      if (follows && (best === -1 || score[j]! >= score[best]!)) best = j;
    }
    previous[i] = best;
    // Length of the run decides. How many of its blocks read like prose breaks ties.
    score[i] = (score[best] ?? 0) + 10_000 + (block.kind === 'body' ? 2 : block.kind === 'line' ? 1 : 0);
    if (end === -1 || score[i]! >= score[end]!) end = i;
  });
  const paragraphs = new Set<Block>();
  for (let i = end; i !== -1; i = previous[i]!) paragraphs.add(numbered[i]!);
  for (const block of paragraphs) block.kind = 'body';

  // What is left may be long headings, or paragraphs of a separate sequence such as
  // an annex. Treat each run of them as headings if most of it reads that way.
  let run: Block[] = [];
  const closeRun = () => {
    if (run.filter(block => block.kind !== 'body').length * 2 > run.length) {
      for (const block of run) block.kind = 'heading';
    }
    run = [];
  };
  for (const block of numbered) {
    if (paragraphs.has(block)) continue;
    const last = run.at(-1);
    if (last && compareNumbers(last.number!, block.number!) >= 0) closeRun();
    run.push(block);
  }
  closeRun();
}

/**
 * A "heading" straight after text that stops mid-sentence or ends in a colon is the
 * rest of that text, whatever the source calls it. A "line" is returned with both neighbours.
 */
function keepContinuations(blocks: Block[]): void {
  blocks.forEach((block, i) => {
    const before = blocks[i - 1];
    if (block.kind === 'heading' && block.number === null && before?.kind === 'body' && /[\p{L}\p{N},:–-]$/u.test(stripNotes(before.text).trimEnd())) {
      block.kind = 'line';
    }
  });
}

/** Orders paragraph numbers: 9 < 10 < 10.1 < 10A < 11. */
export function compareNumbers(a: string, b: string): number {
  const split = (value: string) => value.toUpperCase().match(/\d+|[A-Z]+/g) ?? [];
  const [left, right] = [split(a), split(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const [x, y] = [left[i], right[i]];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const difference = /\d/.test(x) && /\d/.test(y) ? Number(x) - Number(y) : x < y ? -1 : x > y ? 1 : 0;
    if (difference !== 0) return difference;
  }
  return 0;
}

// ---- Text rendering ----

// Private-use characters mark footnotes until the text is finished, so that they can
// be taken out again however many brackets they contain.
const NOTE_START = '\uE000';
const NOTE_END = '\uE001';
const showNotes = (text: string) => text.replaceAll(NOTE_START, ' [footnote ').replaceAll(NOTE_END, '] ').replace(/ {2,}/g, ' ').replace(/ +$/gm, '');
const stripNotes = (text: string) => text.replace(/\uE000[^\uE001]*\uE001/g, '');

/** Text of a run of inline nodes, in document order. */
function inlineText(node: XmlNode): string {
  const tag = tagOf(node);
  if (tag === '#text') return String(node['#text']);
  if (tag === 'marker' || tag === 'br') return ' ';
  if (tag === 'img') return ' [image] ';
  if (tag === 'authorialNote') {
    return `${NOTE_START}${attr(node, 'marker') ?? ''}: ${oneLine(renderBlocks(childrenOf(node)))}${NOTE_END}`;
  }
  const text = childrenOf(node).map(inlineText).join('');
  // Keep 10² from reading as 102.
  return /vertical-align:\s*super/.test(attr(node, 'style') ?? '') && /^\s*[-−+]?\d+\s*$/.test(text) ? `^${text.trim()}` : text;
}

const INLINE = new Set(['#text', 'span', 'a', 'ref', 'marker', 'br', 'img', 'authorialNote', 'inline', 'party', 'role', 'judge',
  'lawyer', 'docDate', 'docketNumber', 'neutralCitation', 'courtType', 'docTitle', 'date', 'b', 'i', 'u', 'sup', 'sub', 'em', 'strong']);

/** Text of block-level nodes, one line per block. Quoted material is prefixed with "> ". */
function renderBlocks(nodes: XmlNode[]): string {
  const lines: string[] = [];
  let run = '';
  const flush = () => {
    const text = oneLine(run);
    // Drop blank lines and "- - - -" rules, but keep "..." because it marks text left out of a quotation.
    if (/[^\s\-–—_*]/.test(text)) lines.push(text);
    run = '';
  };

  for (const node of nodes) {
    const tag = tagOf(node);
    if (INLINE.has(tag)) {
      run += inlineText(node);
      continue;
    }
    flush();
    const children = childrenOf(node);
    if (tag === 'table') {
      for (const row of children.filter(child => tagOf(child) === 'tr')) {
        const cells = childrenOf(row)
          .filter(cell => tagOf(cell) !== '#text')
          .map(cell => renderBlocks(childrenOf(cell)).replace(/\n/g, ' '));
        if (cells.some(Boolean)) lines.push(cells.join(' | '));
      }
      continue;
    }
    const num = children.find(child => tagOf(child) === 'num');
    const label = num ? oneLine(inlineText(num)) : '';
    let text = renderBlocks(children.filter(child => child !== num));
    if (label) text = `${label} ${text}`.trimEnd();
    if (tag === 'embeddedStructure') text = text.replace(/^/gm, '> ');
    if (text.trim() && text !== '> ') lines.push(text);
  }
  flush();
  return lines.join('\n');
}
