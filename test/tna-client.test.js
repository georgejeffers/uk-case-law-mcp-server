import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseFeed, takeRequestSlot } from '../dist/tna-client.js';

const fixture = name => readFileSync(new URL(`fixtures/${name}.xml`, import.meta.url), 'utf8');

test('search results carry the citation, public path and the feed\'s own PDF link', () => {
  const { results, lastPage } = parseFeed(fixture('search'));
  assert.equal(results.length, 3);
  assert.equal(lastPage, 2);
  assert.deepEqual(results[0], {
    title: 'Getty Images (US) Inc & Ors v Stability AI Limited',
    citation: '[2025] EWHC 2863 (Ch)',
    uri: 'ewhc/ch/2025/2863',
    court: 'High Court (Intellectual Property List)',
    date: '2025-11-04',
    url: 'https://caselaw.nationalarchives.gov.uk/ewhc/ch/2025/2863',
    pdf_url: 'https://assets.caselaw.nationalarchives.gov.uk/d-7c23da9a-9920-44eb-887b-a70f1174c88c/d-7c23da9a-9920-44eb-887b-a70f1174c88c.pdf',
    full_text: true,
  });
});

test('a decision with no neutral citation and no text is described as such', () => {
  const [result] = parseFeed(fixture('search-pdf-only')).results;
  assert.equal(result.citation, null);
  assert.equal(result.uri, 'tna.9cvw7s87');
  assert.equal(result.full_text, false);
});

test('something other than a feed is an error, not an empty result', () => {
  assert.throws(() => parseFeed('<html><body>Down for maintenance</body></html>'), /other than a search feed/);
});

test('the request limit covers a rolling five minutes', () => {
  const start = Date.now() + 60 * 60 * 1000;
  const minute = 60 * 1000;
  // 900 requests at the end of one five-minute block must still count at the start of the next.
  for (let i = 0; i < 900; i++) takeRequestSlot(start + 4 * minute);
  assert.throws(() => takeRequestSlot(start + 6 * minute), /Try again in 180 seconds/);
  takeRequestSlot(start + 9 * minute);
});
