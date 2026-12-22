// Works out which judge wrote each part of a judgment.
//
// A wrong attribution is worse than none. A heading only counts as a judge's if
// everyone it names is in the document's own list of judges. Any other heading that
// reads like a name ends the attribution.

import type { Block } from './judgment.js';

type Rank = 'lord justice' | 'justice' | 'lord' | 'knight' | 'judge' | 'none';
interface Person { rank: Rank; surname: string; office: string | null }

export interface Coram { people: Person[]; offices: Set<string> }

const TITLES = new Set(['the', 'rt', 'right', 'hon', 'honourable', 'honorable', 'lord', 'lady', 'baroness', 'chief', 'senior', 'president', 'justice',
  'mr', 'mrs', 'ms', 'miss', 'dr', 'professor', 'sir', 'dame', 'his', 'her', 'honour', 'judge', 'hhj', 'master', 'recorder', 'deputy', 'district',
  'circuit', 'upper', 'first-tier', 'tribunal', 'employment', 'costs', 'registrar', 'icc', 'insolvency']);
const PERSONAL = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'professor']);
const OFFICE_LETTERS: Record<string, string> = { mr: 'mr', p: 'p', c: 'c', cj: 'cj', lcj: 'cj', vp: 'vp' };
const RANK_LETTERS: Record<string, Rank> = { lj: 'lord justice', ljj: 'lord justice', j: 'justice', jj: 'justice' };
const OTHER_LETTERS = new Set(['jsc', 'scj', 'dpsc', 'psc', 'pjsc', 'kc', 'qc', 'dbe', 'cbe', 'obe', 'mbe', 'kbe', 'gbe']);
const OFFICE_PHRASES: [RegExp, string][] = [
  [/\bmaster of the rolls\b/i, 'mr'],
  [/\bvice[- ]president\b|\bv-?p\b/i, 'vp'],
  [/(?<!vice[- ])\bpresident\b/i, 'p'],
  [/\bchancellor\b/i, 'c'],
  [/\bchief justice\b/i, 'cj'],
];

// What can follow an office: "Chancellor of the High Court", "President of the King's Bench Division".
const OFFICE_WORDS = new Set(['of', 'and', 'high', 'court', 'courts', 'appeal', 'division', 'family', "king's", "queen's", "kings'", "queens'",
  'bench', 'protection', 'england', 'wales', 'civil', 'criminal']);

const words = (text: string): string[] => text.replace(/[.,:;()[\]]/g, ' ').split(/\s+/).filter(Boolean);

const capitalise = (text: string): string => text.replace(/(?<![\p{L}’'])\p{Ll}/gu, letter => letter.toUpperCase());

function rankOf(titles: string[]): Rank {
  const has = (...options: string[]) => options.some(option => titles.includes(option));
  if (has('justice')) return has('lord', 'lady') ? 'lord justice' : 'justice';
  if (has('judge', 'hhj', 'master', 'recorder', 'registrar')) return 'judge';
  if (has('lord', 'lady', 'baroness')) return 'lord';
  return has('sir', 'dame') ? 'knight' : 'none';
}

/** Parses text that is nothing but one name. Returns null if there is anything else in it. */
function parsePerson(text: string): Person | null {
  for (const [phrase, office] of OFFICE_PHRASES) {
    if (words(text.replace(phrase, '')).every(word => TITLES.has(word.toLowerCase()) || OFFICE_WORDS.has(word.toLowerCase().replace(/’/g, "'")))) {
      if (phrase.test(text)) return { rank: 'none', surname: '', office };
    }
  }
  const all = words(text);
  let start = 0;
  while (start < all.length && TITLES.has(all[start]!.toLowerCase())) start++;
  const titles = all.slice(0, start).map(word => word.toLowerCase());
  const rest = all.slice(start);

  let rank = rankOf(titles);
  let office: string | null = null;
  while (rest.length > 1) {
    const letters = rest.at(-1)!.toLowerCase();
    if (OFFICE_LETTERS[letters]) office = OFFICE_LETTERS[letters]!;
    else if (RANK_LETTERS[letters]) rank = RANK_LETTERS[letters]!;
    else if (!OTHER_LETTERS.has(letters)) break;
    rest.pop();
  }

  const place = rest.findIndex(word => /^of$/i.test(word));
  const names = place >= 0 ? rest.slice(0, place) : rest;
  const isName = (word: string) => /^\p{Lu}[\p{L}’'-]*$/u.test(word) && !/[’']s$/i.test(word);
  if (names.length === 0 || names.length > 4 || ![...names, ...rest.slice(place >= 0 ? place + 1 : rest.length)].every(isName)) return null;
  if (rank === 'none' && office === null && !titles.some(title => PERSONAL.has(title))) return null;
  return { rank, surname: names.at(-1)!.toLowerCase(), office };
}

/** Parses "Lord Justice Lewison and Lady Justice Asplin:". Returns null if any of it is not a name. */
function parseNames(text: string): Person[] | null {
  const bare = text
    .replace(/\([^)]*\)/g, ' ')
    .replace(/^\s*(judge?ment of|per)\s+/i, '')
    .replace(/,?\s*(with whom|dissenting|concurring)\b.*$/i, '')
    .replace(/[\s:.–-]+$/, '');
  const people = bare.split(/\s*(?:,|&|\band\b)\s*/i).filter(Boolean).map(parsePerson);
  return people.length > 0 && people.every(person => person !== null) ? people : null;
}

/** Reads the judges from the "Before:" part of the header, and from names the document tags as judges. */
export function readCoram(front: string, tagged: string[]): Coram {
  // Header tables can put "Between" on the same line as the judges.
  const lines = front.replace(/\bbetween\b/gi, '\n$&').split('\n');
  const before = /^b\s*e\s*f\s*o\s*r\s*e\b[\s:]*/i;
  const start = lines.findIndex(line => before.test(line));
  const listed: string[] = [];
  if (start !== -1) {
    const after = lines.slice(start);
    const end = after.findIndex((line, i) => i > 0 && /^(b\s*e\s*t\s*w\s*e\s*e\s*n\b|in the matter|on appeal|hearing|date|representation|r\s*e\s*x\b)/i.test(line));
    listed.push(...after.slice(0, end === -1 ? 12 : end).map(line => line.replace(before, '')));
  }

  const people: Person[] = [];
  const offices = new Set<string>();
  for (const line of [...listed, ...tagged]) {
    for (const [phrase, office] of OFFICE_PHRASES) if (phrase.test(line)) offices.add(office);
    // Several judges can share a line with nothing between them, so start a new one at each title.
    const pieces = line.split(/[,|()]|\band\b/i).flatMap(piece => {
      const groups: string[][] = [];
      let inTitle = false;
      for (const word of words(piece)) {
        const isTitle = TITLES.has(word.toLowerCase());
        if (groups.length === 0 || (isTitle && !inTitle && !/^mr$/i.test(word))) groups.push([]);
        else if (/^mr$/i.test(word) && !inTitle && /justice/i.test(piece.slice(piece.indexOf(word)))) groups.push([]);
        groups.at(-1)!.push(word);
        inTitle = isTitle;
      }
      return groups.map(group => group.join(' '));
    });
    for (const piece of pieces) {
      const person = parsePerson(piece);
      if (person?.surname && person.rank !== 'none') people.push(person);
    }
  }
  return { people, offices };
}

function isInCoram(person: Person, coram: Coram): boolean {
  if (person.office !== null && coram.offices.has(person.office)) return true;
  return person.rank !== 'none' && coram.people.some(judge => judge.rank === person.rank && judge.surname === person.surname);
}

// Lower-case words that can appear in a line introducing a judge's words, as opposed to a sentence.
const JOINING = new Set(['of', 'and', 'by', 'in', 'part', 'with', 'whom', 'agree', 'agrees', 'judgment', 'judgement', 'dissenting', 'concurring', 'delivered']);

/** Whether a short line reads like a person's name, so that it might introduce someone else's words. */
function readsLikeName(text: string, coram: Coram): boolean {
  if (parseNames(text)) return true;
  // "(4) The judgment of Lord Leggatt" is a numbered heading about a judge, not by one.
  if (/^\(?[\divxa-z]{1,4}[.)]\s/i.test(text) || /[’']s?\s/i.test(text) || text.length > 150) return false;
  const found = words(text);
  const plain = found.filter(word => /^\p{Ll}/u.test(word) && !TITLES.has(word) && !JOINING.has(word));
  if (plain.length === 0 && found.some(word => coram.people.some(judge => judge.surname === word.toLowerCase()))) return true;
  if (/^the court\s*:?$/i.test(text)) return true;
  return /:$/.test(text) && found.length >= 2 && found.length <= 4 && found.every(word => /^\p{Lu}/u.test(word));
}

/** Sets `judge` on every block, and marks the headings that name a judge. */
export function attributeBlocks(blocks: Block[], coram: Coram): void {
  let judge: string | null = null;
  const speaker = (text: string) =>
    (parseNames(text)?.every(person => isInCoram(person, coram)) ? text.replace(/\s+:$/, ':') : null);

  for (const block of blocks) {
    if (block.kind === 'front' || block.part !== null) {
      judge = null;
      continue;
    }
    // The source's own "author" mark is not proof: it is also put on lines like "Lord Dunedin said:".
    if (block.kind === 'judge' || (block.number === null && block.text.length <= 150 && readsLikeName(block.text, coram))) {
      // The source can leave capitals to its styling, so "lord leggatt" is a name here.
      judge = speaker(block.text) ?? (block.kind === 'judge' && speaker(capitalise(block.text)) ? block.text : null);
      block.kind = judge ? 'judge' : 'heading';
    }
    // "MR JUSTICE JACK: I agree." puts the name at the start of the paragraph itself.
    const inline = /^([^\n:]{3,80}):\s+\S/.exec(block.text)?.[1];
    if (inline && block.kind === 'body' && parseNames(inline)) judge = speaker(inline);
    block.judge = judge;

    // A name can also be left inside the paragraph before it. It speaks for what follows.
    if (block.kind !== 'body') continue;
    const lines = block.text.split('\n');
    lines.forEach((line, i) => {
      if (i === 0 || lines[i + 1]?.startsWith('> ') || !parseNames(line)) return;
      judge = speaker(line);
      if (i < lines.length - 1) block.judge = null;
    });
  }
}
