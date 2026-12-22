// Client for the National Archives' Find Case Law public API.
// Spec: https://nationalarchives.github.io/ds-find-caselaw-docs/public

import { XMLParser } from 'fast-xml-parser';
import { citationToPath, parseCaseReference, parseNeutralCitation, type NeutralCitation } from './citations.js';
import { parseJudgment, type Judgment } from './judgment.js';

export const BASE_URL = 'https://caselaw.nationalarchives.gov.uk';
// Tests point this at a local stub. Links in results always use BASE_URL.
const API_URL = process.env.FIND_CASE_LAW_API_URL ?? BASE_URL;
const USER_AGENT = 'uk-case-law-mcp-server';
const TIMEOUT_MS = 30_000;

// The service allows 1,000 requests per IP address in any rolling five minutes.
const WINDOW_MS = 5 * 60 * 1000;
const MAX_REQUESTS = 900;
const requestTimes: number[] = [];

/** Records a request, or throws if it would exceed the rolling limit. */
export function takeRequestSlot(now = Date.now()): void {
  while (requestTimes[0] !== undefined && requestTimes[0] <= now - WINDOW_MS) requestTimes.shift();
  if (requestTimes.length >= MAX_REQUESTS) {
    const seconds = Math.ceil((requestTimes[0]! + WINDOW_MS - now) / 1000);
    throw new Error(`This server has reached its limit of ${MAX_REQUESTS} requests in five minutes. Try again in ${seconds} seconds.`);
  }
  requestTimes.push(now);
}

/** Fetches from Find Case Law. Returns null for 404 and throws a readable error for anything else unexpected. */
async function request(path: string, redirect: 'follow' | 'manual' = 'follow'): Promise<Response | null> {
  takeRequestSlot();
  let response: Response;
  try {
    response = await fetch(`${API_URL}/${path}`, {
      headers: { 'User-Agent': USER_AGENT },
      redirect,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError'
      ? `did not answer within ${TIMEOUT_MS / 1000} seconds`
      : 'could not be reached';
    throw new Error(`Find Case Law ${reason}. Check the network connection and try again.`, { cause: error });
  }

  if (response.status === 404) return null;
  if (response.status === 429) {
    throw new Error('Find Case Law refused the request because this IP address made too many (1,000 in five minutes). Wait five minutes, then try again.');
  }
  if (response.status === 400) {
    throw new Error(`Find Case Law rejected the search: ${(await response.text()).slice(0, 300)}`);
  }
  if (response.status >= 400) {
    throw new Error(`Find Case Law returned HTTP ${response.status}. This is a fault at the service, so try again later.`);
  }
  return response;
}

export interface SearchParams {
  query?: string;
  party?: string;
  judge?: string;
  courts: string[];
  yearFrom?: number;
  yearTo?: number;
  sort: 'newest' | 'oldest';
  limit: number;
  page: number;
}

export interface SearchResult {
  title: string;
  citation: string | null;
  uri: string;
  court: string;
  date: string | null;
  url: string;
  pdf_url: string | null;
  full_text: boolean;
}

export interface SearchPage {
  results: SearchResult[];
  /** Matches across all pages, rounded up to a multiple of 10. Null when the feed does not say. */
  totalAtMost: number | null;
}

export async function searchJudgments(params: SearchParams): Promise<SearchPage> {
  const search = new URLSearchParams();
  if (params.query) search.set('query', params.query);
  if (params.party) search.set('party', params.party);
  if (params.judge) search.set('judge', params.judge);
  for (const court of params.courts) search.append('court', court);
  if (params.yearFrom !== undefined) setDate(search, 'from_date', 1, 1, params.yearFrom);
  if (params.yearTo !== undefined) setDate(search, 'to_date', 31, 12, params.yearTo);
  search.set('order', params.sort === 'oldest' ? 'date' : '-date');
  search.set('per_page', String(params.limit));
  search.set('page', String(params.page));
  // Without this the service hides decisions it only holds as a PDF.
  search.set('minimum_availability', 'document');

  const response = await request(`atom.xml?${search}`);
  const { results, lastPage } = parseFeed(response ? await response.text() : '');
  return {
    results,
    // The feed gives no total. Its "last" page number is counted in tens
    // whatever per_page is, so it is only certain to mean that when limit is 10.
    totalAtMost: params.limit === 10 && lastPage !== null ? lastPage * 10 : null,
  };
}

function setDate(search: URLSearchParams, name: string, day: number, month: number, year: number): void {
  search.set(`${name}_0`, String(day));
  search.set(`${name}_1`, String(month));
  search.set(`${name}_2`, String(year));
}

interface FeedLink { '@_href': string; '@_rel': string; '@_type'?: string }
interface FeedIdentifier { '#text': string; '@_slug': string; '@_type': string }
interface FeedEntry {
  title?: string;
  published?: string;
  author?: { name?: string };
  link: FeedLink[];
  'tna:identifier'?: FeedIdentifier[];
  'tna:contenthash'?: string;
}

const feedParser = new XMLParser({
  ignoreAttributes: false,
  htmlEntities: true,
  parseTagValue: false,
  isArray: name => name === 'entry' || name === 'link' || name === 'tna:identifier',
});

export function parseFeed(xml: string): { results: SearchResult[]; lastPage: number | null } {
  const feed = feedParser.parse(xml).feed as { entry?: FeedEntry[]; link?: FeedLink[] } | undefined;
  if (!feed) throw new Error('Find Case Law returned something other than a search feed. Try again later.');

  const last = feed.link?.find(l => l['@_rel'] === 'last')?.['@_href'];
  return {
    results: (feed.entry ?? []).map(toSearchResult),
    lastPage: last ? Number(new URL(last).searchParams.get('page')) : null,
  };
}

function toSearchResult(entry: FeedEntry): SearchResult {
  const alternates = entry.link.filter(l => l['@_rel'] === 'alternate');
  const url = alternates.find(l => !l['@_type'])?.['@_href'];
  if (!url) throw new Error('Find Case Law returned a search result without a link. Try again later.');
  const uri = new URL(url).pathname.slice(1);

  const citations = (entry['tna:identifier'] ?? []).filter(i => i['@_type'] === 'ukncn');
  const citation = citations.find(i => i['@_slug'] === uri) ?? citations[0];
  return {
    title: entry.title || 'Untitled',
    citation: citation?.['#text'] ?? null,
    uri,
    court: entry.author?.name ?? 'Unknown court',
    date: entry.published?.slice(0, 10) ?? null,
    url,
    pdf_url: alternates.find(l => l['@_type'] === 'application/pdf')?.['@_href'] ?? null,
    // The feed only hashes documents that have text. The rest are PDF only.
    full_text: entry['tna:contenthash'] !== undefined,
  };
}

// Reading a long judgment takes several calls, so keep the last few for a short time.
const CACHE_MS = 5 * 60 * 1000;
const CACHE_SIZE = 5;
const cache = new Map<string, { judgment: Judgment; expires: number }>();

/** Fetches a judgment by neutral citation, Find Case Law path, URL or document UUID. Returns null if it is not held. */
export async function getJudgment(input: string): Promise<Judgment | null> {
  const cached = cache.get(input);
  if (cached && cached.expires > Date.now()) return cached.judgment;

  const judgment = await lookUp(input);
  if (judgment) {
    cache.delete(input);
    cache.set(input, { judgment, expires: Date.now() + CACHE_MS });
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  }
  return judgment;
}

async function lookUp(input: string): Promise<Judgment | null> {
  const reference = parseCaseReference(input);
  switch (reference.kind) {
    case 'path':
      return fetchJudgment(reference.path);
    case 'uuid': {
      // Documents are only served at their public path, which /id/<uuid> redirects to.
      const location = (await request(`id/${reference.uuid}`, 'manual'))?.headers.get('location');
      return location ? fetchJudgment(new URL(location, BASE_URL).pathname.slice(1)) : null;
    }
    case 'citation': {
      const direct = reference.citation.court === 'ewhc' && !reference.citation.division
        ? null
        : await fetchJudgment(citationToPath(reference.citation));
      if (direct) return direct;
      const path = await findPathByCitation(reference.citation);
      return path ? fetchJudgment(path) : null;
    }
  }
}

async function fetchJudgment(path: string): Promise<Judgment | null> {
  const response = await request(`${path}/data.xml`);
  return response && parseJudgment(await response.text(), path);
}

/** Paths usually mirror the citation, but not always, so fall back to searching for the citation itself. */
async function findPathByCitation(citation: NeutralCitation): Promise<string | null> {
  const court = citation.court === 'ewca' ? `ewca ${citation.division ?? ''}` : citation.court;
  const { results } = await searchJudgments({
    query: `"[${citation.year}] ${court} ${citation.number}"`,
    courts: [],
    // A judgment is older than the ones that cite it.
    sort: 'oldest',
    limit: 50,
    page: 1,
  });
  const matches = results.filter(result => {
    const held = result.citation && parseNeutralCitation(result.citation);
    return held
      && held.year === citation.year
      && held.court === citation.court
      && held.number === citation.number
      // High Court numbers run across all divisions, and the division is often cited wrongly.
      && (citation.division === null || citation.court === 'ewhc' || held.division === citation.division);
  });
  if (matches.length > 1) {
    throw new Error(`That citation matches more than one judgment: ${matches.map(m => `${m.citation} (${m.title})`).join('; ')}. Give the full citation.`);
  }
  return matches[0]?.uri ?? null;
}
