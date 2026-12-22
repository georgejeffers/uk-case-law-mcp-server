// Opt-in checks against the real service: npm run test:live. Makes about a dozen requests.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COURT_GROUPS, LEGAL_AREA_COURTS, selectCourts } from '../../dist/courts.js';
import { getJudgment, searchJudgments } from '../../dist/tna-client.js';

const search = params => searchJudgments({ courts: [], sort: 'newest', limit: 10, page: 1, ...params });

test('the service accepts every court code', async () => {
  const courts = [...new Set([...Object.values(COURT_GROUPS), ...Object.values(LEGAL_AREA_COURTS)].flat())];
  const { results } = await search({ courts: [...courts, 'ewfc/b'], limit: 1 });
  assert.equal(results.length, 1);
});

test('court and year filters apply', async () => {
  const { results, totalAtMost } = await search({
    query: 'patent', courts: selectCourts('high_court', 'intellectual_property'), yearFrom: 2019, yearTo: 2020,
  });
  assert.equal(results.length, 10);
  assert.ok(totalAtMost >= 10);
  for (const { uri, date } of results) {
    assert.match(uri, /^ewhc\/(ch|ipec|pat)\//);
    assert.ok(date >= '2019-01-01' && date <= '2020-12-31', date);
  }
});

test('judgments from different courts and years parse', async () => {
  for (const [citation, count] of [['[2012] UKSC 1', 36], ['[2007] EWCA Civ 588', 84], ['[2003] EWHC 624 (Patents)', 40], ['[2009] UKFTT 35 (TC)', 11]]) {
    const judgment = await getJudgment(citation);
    const numbers = judgment.blocks.filter(b => b.number && b.kind === 'body').map(b => b.number);
    assert.deepEqual(numbers, Array.from({ length: count }, (_, i) => String(i + 1)), citation);
  }
});

test('a citation without its division is found by searching', async () => {
  assert.equal((await getJudgment('[2025] EWHC 2863')).path, 'ewhc/ch/2025/2863');
});
