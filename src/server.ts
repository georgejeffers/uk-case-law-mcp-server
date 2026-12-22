#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import packageJson from '../package.json' with { type: 'json' };
import { citationToPath, parseNeutralCitation } from './citations.js';
import { COURTS, LEGAL_AREA_COURTS, LEGAL_AREAS, selectCourts } from './courts.js';
import { formatJudgment, formatSearch, type SearchOutput } from './format.js';
import { getJudgment, searchJudgments } from './tna-client.js';

const year = z.number().int().min(1800).max(2100).optional();
const searchText = z.string().trim().min(2).optional();

// Unknown arguments are rejected, so a misspelt filter is never silently ignored.
const searchInput = z.strictObject({
  query: searchText.describe(
    'Words to find in the full text. A judgment must contain every word, so use two to four distinctive terms, not a sentence. ' +
    'Put a phrase in double quotes: "loss of a chance". Omit to list judgments by the other filters alone.'
  ),
  party: searchText.describe('Word from the name of a party, for example "Getty".'),
  judge: searchText.describe('Word from the name of a judge, for example "Leggatt".'),
  court: z.enum(COURTS).default('any').describe(
    'Court or group of courts. Groups: supreme_court, privy_council, court_of_appeal, high_court, family_court, court_of_protection, ' +
    'county_court, crown_court, tribunals. Or one court by its code, such as "ewhc/ch" (Chancery), "ewhc/kb" (King\'s and Queen\'s Bench), ' +
    '"ewhc/pat" (Patents) or "eat" (Employment Appeal Tribunal).'
  ),
  legal_area: z.enum(LEGAL_AREAS).default('any').describe(
    'Limits the search to the courts that mainly hear this area, including appeals. It does not check what a judgment is about, ' +
    'so put the subject in query as well.'
  ),
  year_from: year.describe('Earliest year of the decision, inclusive.'),
  year_to: year.describe('Latest year of the decision, inclusive.'),
  sort: z.enum(['newest', 'oldest']).default('newest').describe('Order by decision date. The service has no relevance ranking.'),
  limit: z.number().int().min(1).max(50).default(10).describe('Results per page.'),
  page: z.number().int().min(1).default(1).describe('Page number. Keep limit the same when moving between pages.'),
});

const searchOutput = z.object({
  results: z.array(z.object({
    title: z.string(),
    citation: z.string().nullable().describe('Neutral citation, or null if the decision has none.'),
    uri: z.string().describe('Pass this to uklaw_get_case.'),
    court: z.string(),
    date: z.string().nullable().describe('Decision date, YYYY-MM-DD.'),
    url: z.string(),
    pdf_url: z.string().nullable(),
    full_text: z.boolean().describe('False when only a PDF exists, so uklaw_get_case cannot return the text.'),
  })),
  total_at_most: z.number().nullable().describe('Matches on all pages, rounded up to a multiple of 10. Null if unknown.'),
  page: z.number(),
  next_page: z.number().nullable().describe('Page to request next, or null when there are no more results.'),
  notes: z.array(z.string()),
});

const getCaseInput = z.strictObject({
  citation: z.string().trim().min(1).describe(
    'Neutral citation, such as "[2024] UKSC 1" or "[2023] EWHC 123 (Ch)", or the uri or URL from a uklaw_search result, such as "uksc/2024/1".'
  ),
  paragraphs: z.string().optional().describe('One paragraph number or a range, such as "23" or "23-45". Omit to read from the start.'),
  contains: searchText.describe(
    'Return only the paragraphs that contain this exact wording. Ignores case. Use it to find a passage in a long judgment.'
  ),
  offset: z.number().int().min(0).default(0).describe('Where to continue. Use the value given at the end of an incomplete result.'),
  include_metadata: z.boolean().default(true).describe('Include the title, court, date, judges and links.'),
});

function createServer(): McpServer {
  const server = new McpServer({ name: 'uk-case-law', title: 'UK Case Law', version: packageJson.version });
  const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

  server.registerTool('uklaw_search', {
    title: 'Search UK judgments',
    description:
      'Search court judgments and tribunal decisions on Find Case Law, the National Archives\' official service for England and Wales, ' +
      'the UK Supreme Court and the Privy Council. Use it to find cases by subject, party, judge, court or year. ' +
      'If you already have a neutral citation, call uklaw_get_case instead.\n\n' +
      'Results are in date order, not ranked by relevance, and contain no extracts. Read a judgment with uklaw_get_case before saying what it decided.\n\n' +
      'Coverage starts in a different year for each court (for example Court of Appeal 2001, most of the High Court 2003, Supreme Court 2009, ' +
      'Family Court 2014, Crown Court 2020, Employment Appeal Tribunal 2021) and has gaps, so no result does not mean no case exists. ' +
      'It does not hold House of Lords judgments, legislation, Scottish or Northern Irish court judgments, or European and foreign cases.',
    inputSchema: searchInput,
    outputSchema: searchOutput,
    annotations,
  }, async ({ query, party, judge, court, legal_area, year_from, year_to, sort, limit, page }) => {
    if (year_from !== undefined && year_to !== undefined && year_from > year_to) {
      throw new Error(`year_from (${year_from}) is later than year_to (${year_to}). Swap them.`);
    }
    const { results, totalAtMost } = await searchJudgments({
      query, party, judge, courts: selectCourts(court, legal_area), yearFrom: year_from, yearTo: year_to, sort, limit, page,
    });

    const notes: string[] = [];
    if (legal_area !== 'any' && court === 'any') {
      notes.push(`legal_area "${legal_area}" searched these courts: ${LEGAL_AREA_COURTS[legal_area].join(', ')}.`);
    }
    if (results.length === 0) {
      notes.push(page > 1
        ? 'There are no results on this page. Go back to an earlier page.'
        : 'Every word in query must appear in the judgment, so try fewer or different words, or remove a filter. The service does not hold every judgment.');
    }
    const output: SearchOutput = {
      results,
      total_at_most: totalAtMost,
      page,
      next_page: results.length === limit ? page + 1 : null,
      notes,
    };
    return { content: [{ type: 'text', text: formatSearch(output) }], structuredContent: output };
  });

  server.registerTool('uklaw_get_case', {
    title: 'Read a UK judgment',
    description:
      'Read one judgment or tribunal decision from Find Case Law, with the paragraph numbers printed in the judgment. ' +
      'Use it to check what a case decided, or to quote or cite a paragraph, once you have a neutral citation or a uri from uklaw_search.\n\n' +
      'Cite a paragraph only by a number shown as [n]. Quoted passages can contain numbers of their own, which belong to the quoted source. ' +
      'Where the document makes clear which judge wrote a passage, the output says so. Otherwise do not assume.\n\n' +
      'Long judgments come in parts of about 32,000 characters. To save reading, use contains to find a passage or paragraphs to read a range.',
    inputSchema: getCaseInput,
    annotations,
  }, async ({ citation, paragraphs, contains, offset, include_metadata }) => {
    const judgment = await getJudgment(citation);
    if (!judgment) {
      throw new Error(
        `Find Case Law does not hold "${citation}". The case may still exist: coverage starts in a different year for each court and has gaps. ` +
        'Check the citation, or use uklaw_search with a party name.'
      );
    }
    const text = formatJudgment(judgment, { paragraphs, contains, offset, includeMetadata: include_metadata });
    const requested = parseNeutralCitation(citation);
    const held = judgment.citation && parseNeutralCitation(judgment.citation);
    const corrected = requested && held && citationToPath(requested) !== citationToPath(held)
      ? `Note: you asked for ${citation}. The judgment with that number is ${judgment.citation}, returned here.\n\n`
      : '';
    return { content: [{ type: 'text', text: corrected + text }] };
  });

  return server;
}

serveStdio(createServer);
console.error('UK Case Law MCP server running on stdio');
