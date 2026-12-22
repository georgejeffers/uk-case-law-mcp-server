// Turns whatever the caller has (neutral citation, Find Case Law path or URL)
// into something the service can look up.

export interface NeutralCitation {
  year: string;
  court: string;
  division: string | null;
  number: string;
}

export type CaseReference =
  | { kind: 'citation'; citation: NeutralCitation }
  | { kind: 'path'; path: string }
  | { kind: 'uuid'; uuid: string };

const DIVISION_ALIASES: Record<string, string> = { patents: 'pat' };

// [2023] EWHC 123 (Pat) | [2007] EWCA Civ 588 | [2022] EAT 36 | 2012 UKUT 00163 (IAC)
const CITATION = /^[[(]?(\d{4})[\])]?\s*([a-z]+)\s+(?:\(?([a-z][a-z0-9]*)\)?\.?\s+)?(\d+)(?:\s*\(([a-z][a-z0-9]*)\))?\.?$/i;

export function parseNeutralCitation(text: string): NeutralCitation | null {
  const match = CITATION.exec(text.trim());
  if (!match) return null;
  const [, year, court, before, number, after] = match;
  const division = (before ?? after)?.toLowerCase() ?? null;
  return {
    year: year!,
    court: court!.toLowerCase(),
    division: division && (DIVISION_ALIASES[division] ?? division),
    number: number!.replace(/^0+(?=\d)/, ''),
  };
}

/** "ewhc/2023/123" names a court whose paths always include a division. */
function parsePathWithoutDivision(text: string): NeutralCitation | null {
  const [, court, year, number] = /^(ewca|ewhc|ukut|ukftt)\/(\d{4})\/(\d+)$/i.exec(text) ?? [];
  return court ? { court: court.toLowerCase(), year: year!, division: null, number: number! } : null;
}

export function citationToPath({ court, division, year, number }: NeutralCitation): string {
  return [court, division, year, number].filter(Boolean).join('/');
}

export function parseCaseReference(input: string): CaseReference {
  const text = input
    .trim()
    .replace(/^https?:\/\/[^/]+/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/data\.(xml|pdf)$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const citation = parseNeutralCitation(text) ?? parsePathWithoutDivision(text);
  if (citation?.court === 'ewca' && !citation.division) {
    const { year, number } = citation;
    throw new Error(
      `"${input}" does not say which division of the Court of Appeal. "[${year}] EWCA Civ ${number}" (civil) and ` +
      `"[${year}] EWCA Crim ${number}" (criminal) are different cases, so give one of those.`
    );
  }
  if (citation) return { kind: 'citation', citation };

  const uuid = /^(?:id\/)?(d-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(text)?.[1];
  if (uuid) return { kind: 'uuid', uuid: uuid.toLowerCase() };

  const path = text.toLowerCase().replace(/^id\//, '').replace(/^ewhc\/patents\//, 'ewhc/pat/');
  if (/^[a-z]+(\/[a-z0-9]+)?\/\d{4}\/\d+$/.test(path) || /^tna\.[a-z0-9]+$/.test(path)) {
    return { kind: 'path', path };
  }

  if (/UKEAT|^EA-\d{4}/i.test(text)) {
    throw new Error(
      `"${input}" is an Employment Appeal Tribunal appeal number, not a neutral citation. Find Case Law lists EAT decisions ` +
      'from 2021 onwards as "[2022] EAT 36". Use uklaw_search with court "eat" and the party names instead.'
    );
  }
  throw new Error(
    `"${input}" is not a neutral citation or Find Case Law path. Use a form like "[2024] UKSC 1", "[2023] EWHC 123 (Ch)", ` +
    '"uksc/2024/1" or "tna.vr2xc8np". Law report references such as "[1990] 2 AC 605" cannot be looked up: use uklaw_search with the party names.'
  );
}
