import assert from 'node:assert/strict';
import { test } from 'node:test';
import { citationToPath, parseCaseReference, parseNeutralCitation } from '../dist/citations.js';
import { COURTS, LEGAL_AREAS, selectCourts } from '../dist/courts.js';

test('neutral citations map to the path Find Case Law uses', () => {
  const cases = {
    '[2024] UKSC 1': 'uksc/2024/1',
    '[2026] UKPC 50': 'ukpc/2026/50',
    '[2007] EWCA Civ 588': 'ewca/civ/2007/588',
    '[2015] ewca crim 177': 'ewca/crim/2015/177',
    '[2025] EWHC 2863 (Ch)': 'ewhc/ch/2025/2863',
    '[2003] EWHC 624 (Pat)': 'ewhc/pat/2003/624',
    '[2023] EWHC 123 (Patents)': 'ewhc/pat/2023/123',
    '[2003] EWHC 137 (QB)': 'ewhc/qb/2003/137',
    '[2022] EAT 36': 'eat/2022/36',
    '[2026] EWFC 374 (B)': 'ewfc/b/2026/374',
    '[2026] EWCOP 80 (T3)': 'ewcop/t3/2026/80',
    '[2026] UKUT 480 (IAC)': 'ukut/iac/2026/480',
    '[2008] UKAIT 00065': 'ukait/2008/65',
    '[2009] UKFTT 35 (TC)': 'ukftt/tc/2009/35',
    '2024 uksc 1': 'uksc/2024/1',
  };
  for (const [citation, path] of Object.entries(cases)) {
    assert.equal(citationToPath(parseNeutralCitation(citation)), path, citation);
  }
});

test('paths, URLs and document UUIDs are recognised', () => {
  assert.deepEqual(parseCaseReference('/uksc/2024/1/'), { kind: 'path', path: 'uksc/2024/1' });
  assert.deepEqual(parseCaseReference('ewhc/patents/2003/624'), { kind: 'path', path: 'ewhc/pat/2003/624' });
  assert.deepEqual(parseCaseReference('tna.vr2xc8np'), { kind: 'path', path: 'tna.vr2xc8np' });
  assert.deepEqual(
    parseCaseReference('https://caselaw.nationalarchives.gov.uk/uksc/2024/1/data.xml#para_3'),
    { kind: 'path', path: 'uksc/2024/1' },
  );
  assert.deepEqual(
    parseCaseReference('d-7c23da9a-9920-44eb-887b-a70f1174c88c'),
    { kind: 'uuid', uuid: 'd-7c23da9a-9920-44eb-887b-a70f1174c88c' },
  );
});

test('references that cannot be looked up explain what to do', () => {
  assert.throws(() => parseCaseReference('[1990] 2 AC 605'), /not a neutral citation.*uklaw_search/);
  assert.throws(() => parseCaseReference('UKEAT/0123/20/BA'), /appeal number/);
  for (const text of ['[2007] EWCA 588', 'ewca/2007/588']) {
    assert.throws(() => parseCaseReference(text), /"\[2007\] EWCA Civ 588".*"\[2007\] EWCA Crim 588"/);
  }
  assert.throws(() => parseCaseReference('[2024] UKSC 1 at [23]'), /not a neutral citation/);
  assert.throws(() => parseCaseReference('../../admin'), /not a neutral citation/);
});

test('every court and legal area option applies a filter', () => {
  for (const court of COURTS) {
    if (court !== 'any') assert.ok(selectCourts(court, 'any').length > 0, court);
  }
  for (const area of LEGAL_AREAS) {
    if (area !== 'any') assert.ok(selectCourts('any', area).length > 0, area);
  }
  assert.deepEqual(selectCourts('any', 'any'), []);
});

test('court and legal area combine, and a combination with no courts is an error', () => {
  assert.deepEqual(selectCourts('high_court', 'intellectual_property'), ['ewhc/ch', 'ewhc/ipec', 'ewhc/pat']);
  assert.deepEqual(selectCourts('ewfc/b', 'family'), ['ewfc/b']);
  assert.throws(() => selectCourts('crown_court', 'employment'), /None of them is in court "crown_court"/);
});
