// Reads a judgment out of LegalDocML (Akoma Ntoso) XML.
//
// The document is kept as an ordered list of blocks. Paragraph numbers come only
// from the source: a block is numbered when the judgment numbers it, and
// everything else is left unnumbered.

import { XMLParser } from 'fast-xml-parser';

export interface Block {
  text: string;
  /** Number printed in the judgment, for example "23" or "23A". Can repeat within a judgment. */
  number: string | null;
  /** Fragment that links to this block on Find Case Law. */
  anchor: string | null;
  kind: 'front' | 'heading' | 'judge' | 'body';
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

  const front = findAll(root, 'coverPage').concat(findAll(root, 'header'))
    .map(node => renderBlocks(childrenOf(node)))
    .filter(Boolean)
    .join('\n');
  const blocks = collectBlocks(childrenOf(body));
  classifyNumberedHeadings(blocks);
  if (front && blocks.length > 0) {
    blocks.unshift({ text: front, number: null, anchor: null, kind: 'front' });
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

const isStructure = (node: XmlNode) => ['paragraph', 'level', 'decision'].includes(tagOf(node));

function collectBlocks(nodes: XmlNode[]): Block[] {
  return nodes.flatMap(node => {
    const children = childrenOf(node);
    // A numbered paragraph is one block, so any numbering inside the legislation
    // or judgments it quotes stays part of its text.
    if (tagOf(node) === 'paragraph') return toBlocks(children, attr(node, 'eId'));
    if (!isStructure(node)) return toBlocks([node]);

    const [own, nested] = [children.filter(child => !isStructure(child)), children.filter(isStructure)];
    if (own.some(child => tagOf(child) === 'num')) {
      return [...toBlocks(own, attr(node, 'eId')), ...collectBlocks(nested)];
    }
    // Unnumbered text: one block per source paragraph, in document order.
    return children.flatMap(child => {
      if (isStructure(child)) return collectBlocks([child]);
      const parts = tagOf(child) === 'content' ? childrenOf(child) : [child];
      return parts.flatMap(part => toBlocks([part], attr(node, 'eId'), attr(node, 'class') === 'author'));
    });
  });
}

function toBlocks(parts: XmlNode[], anchor?: string, byJudge = false): Block[] {
  const num = parts.find(part => tagOf(part) === 'num');
  const label = num ? oneLine(inlineText(num)) : '';
  // "12." and "[12]" number a paragraph. "(1)" and "(a)" number a list item or heading.
  const number = /^\[?(\d+(?:\.\d+)*[A-Z]{0,2})[\].:]*$/i.exec(label)?.[1] ?? null;
  const content = renderBlocks(parts.filter(part => part !== num));
  if (!content && !number) return [];

  let kind: Block['kind'] = 'body';
  if (byJudge || JUDGE_HEADING.test(content)) kind = 'judge';
  else if (parts.some(part => tagOf(part) === 'heading') || looksLikeHeading(content)) kind = 'heading';
  return [{ text: label && !number ? `${label} ${content}` : content, number, anchor: anchor ?? null, kind }];
}

const JUDGE_HEADING =
  /^(the )?(rt\.? hon\.? )?(lord|lady|sir|dame|mr|mrs|ms|miss|his honour|her honour|judge|master)( (chief |senior )?(justice|judge|president))? [\w’'-]+( [\w’'-]+)?( \([^)]*\))?:$|^(lord|lady|mr|mrs|ms|miss) justice [\w’'-]+$/i;

function looksLikeHeading(text: string): boolean {
  return text.length <= 150 && !text.includes('\n') && !/[.;:,”"]$/.test(text);
}

/**
 * Separates numbered headings from numbered paragraphs.
 *
 * Judgments often number both, so "2." can be a heading that follows paragraph 7.
 * The paragraphs are the longest run of increasing numbers, preferring blocks that
 * do not look like headings when two share a number. Anything in that run is a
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
    score[i] = (score[best] ?? 0) + 10_000 + (block.kind === 'body' ? 1 : 0);
    if (end === -1 || score[i]! >= score[end]!) end = i;
  });
  const paragraphs = new Set<Block>();
  for (let i = end; i !== -1; i = previous[i]!) paragraphs.add(numbered[i]!);
  for (const block of paragraphs) block.kind = 'body';

  // What is left may be long headings, or paragraphs of a separate sequence such as
  // an annex. Treat each run of them as headings if most of it reads that way.
  let run: Block[] = [];
  const closeRun = () => {
    if (run.filter(block => block.kind === 'heading').length * 2 > run.length) {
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

/** Text of a run of inline nodes, in document order. */
function inlineText(node: XmlNode): string {
  const tag = tagOf(node);
  if (tag === '#text') return String(node['#text']);
  if (tag === 'marker' || tag === 'br') return ' ';
  if (tag === 'img') return ' [image] ';
  if (tag === 'authorialNote') {
    return ` [footnote ${attr(node, 'marker') ?? ''}: ${oneLine(renderBlocks(childrenOf(node)))}] `;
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
