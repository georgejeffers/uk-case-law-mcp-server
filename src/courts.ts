// Court codes accepted by the Find Case Law `court` parameter.
// Source: https://caselaw.nationalarchives.gov.uk/courts-and-tribunals (checked 22 December 2026).

const TRIBUNALS = [
  'eat',
  'ukut/aac', 'ukut/iac', 'ukut/lc', 'ukut/tcc',
  'ukftt/tc', 'ukftt/grc', 'ukftt/iac', 'ukftt/hesc', 'ftt/pc', 'ftt/phl',
  'siac', 'poac', 'ukiptrib',
  // Closed tribunals
  'ftt/claims', 'ftt/transport', 'ukftt/credit', 'ukftt/estate',
  'ukfsmt', 'ukist', 'ukit', 'ukprt', 'ukspc', 'ukvat',
] as const;

const HIGH_COURT_DIVISIONS = [
  'ewhc/admin', 'ewhc/admlty', 'ewhc/bp', 'ewhc/ch', 'ewhc/comm', 'ewhc/fam', 'ewhc/ipec',
  'ewhc/kb', 'ewhc/mercantile', 'ewhc/pat', 'ewhc/scco', 'ewhc/tcc',
] as const;

export const COURT_GROUPS = {
  supreme_court: ['uksc'],
  privy_council: ['ukpc'],
  court_of_appeal: ['ewca/civ', 'ewca/crim'],
  high_court: HIGH_COURT_DIVISIONS,
  family_court: ['ewfc'],
  court_of_protection: ['ewcop'],
  county_court: ['ewcc'],
  crown_court: ['ewcr'],
  tribunals: TRIBUNALS,
} as const satisfies Record<string, readonly string[]>;

export const COURTS = [
  'any',
  ...(Object.keys(COURT_GROUPS) as (keyof typeof COURT_GROUPS)[]),
  'ewca/civ', 'ewca/crim', ...HIGH_COURT_DIVISIONS, 'ewfc/b', ...TRIBUNALS,
] as const;

// The API has no subject filter. Each area stands for the courts that mainly
// hear it at first instance, plus the courts that hear its appeals.
const CIVIL_APPEALS = ['ewca/civ', 'uksc', 'ukpc'] as const;

export const LEGAL_AREA_COURTS = {
  intellectual_property: ['ewhc/pat', 'ewhc/ipec', 'ewhc/ch', ...CIVIL_APPEALS],
  commercial: ['ewhc/comm', 'ewhc/ch', 'ewhc/bp', 'ewhc/tcc', 'ewhc/admlty', 'ewhc/mercantile', ...CIVIL_APPEALS],
  company: ['ewhc/ch', 'ewhc/bp', ...CIVIL_APPEALS],
  employment: ['eat', 'ewhc/kb', ...CIVIL_APPEALS],
  property: ['ukut/lc', 'ftt/pc', 'ewcc', 'ewhc/ch', 'ewhc/bp', ...CIVIL_APPEALS],
  family: ['ewfc', 'ewhc/fam', ...CIVIL_APPEALS],
  criminal: ['ewcr', 'ewca/crim', 'ewhc/admin', 'uksc', 'ukpc'],
  public_law: ['ewhc/admin', ...CIVIL_APPEALS],
  immigration: ['ukftt/iac', 'ukut/iac', 'siac', 'ewhc/admin', ...CIVIL_APPEALS],
  personal_injury: ['ewhc/kb', 'ewcc', ...CIVIL_APPEALS],
} as const satisfies Record<string, readonly string[]>;

export const LEGAL_AREAS = [
  'any',
  ...(Object.keys(LEGAL_AREA_COURTS) as (keyof typeof LEGAL_AREA_COURTS)[]),
] as const;

export type Court = (typeof COURTS)[number];
export type LegalArea = (typeof LEGAL_AREAS)[number];

/** Resolves the two filters to API court codes. An empty list means no court filter. */
export function selectCourts(court: Court, area: LegalArea): string[] {
  const byCourt: readonly string[] =
    court === 'any' ? [] : court in COURT_GROUPS ? COURT_GROUPS[court as keyof typeof COURT_GROUPS] : [court];
  if (area === 'any') return [...byCourt];

  const byArea: readonly string[] = LEGAL_AREA_COURTS[area];
  if (court === 'any') return [...byArea];

  const both = byCourt.filter(c => byArea.some(a => a === c || c.startsWith(`${a}/`)));
  if (both.length === 0) {
    throw new Error(
      `legal_area "${area}" only covers these courts: ${byArea.join(', ')}. None of them is in court "${court}". ` +
      'Remove legal_area and put the subject in the query instead.'
    );
  }
  return both;
}
