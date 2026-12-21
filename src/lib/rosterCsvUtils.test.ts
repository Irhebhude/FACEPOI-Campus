import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRosterCsv, splitCsvLine } from './rosterCsvUtils';

test('splitCsvLine handles RFC-4180 quoted commas and escaped quotes', () => {
  const row = splitCsvLine('FMS/BAF/23/12345,"Ada, ""Grace"" Okafor",Management Sciences,Banking and Finance,2023');
  assert.deepEqual(row, [
    'FMS/BAF/23/12345',
    'Ada, "Grace" Okafor',
    'Management Sciences',
    'Banking and Finance',
    '2023',
  ]);
});

test('parseRosterCsv detects headers, maps canonical AAU faculty/dept, and validates emails', () => {
  const csv = [
    'matricNumber,fullName,faculty,department,admissionYear,institutionalEmail',
    'FAG/EES/23/54321,Chidi Bello,agriculture,agricultural economics and extension,2023,CHIDI@aauekpoma.edu.ng',
    'FMS/BAF/23/12345,Efe Osagie,Management Sciences,Banking and Finance,2023,not-an-email',
  ].join('\n');

  const res = parseRosterCsv(csv, 'aau-ekpoma');
  assert.equal(res.headerDetected, true);
  assert.equal(res.totalDataLines, 2);
  assert.equal(res.errors.length, 0);
  assert.equal(res.duplicates.length, 0);
  assert.equal(res.validRows.length, 2);

  assert.equal(res.validRows[0].faculty, 'Agriculture');
  assert.equal(res.validRows[0].department, 'Agricultural Economics and Extension');
  assert.equal(res.validRows[0].facultyMatched, true);
  assert.equal(res.validRows[0].departmentMatched, true);
  assert.equal(res.validRows[0].institutionalEmail, 'chidi@aauekpoma.edu.ng');

  assert.equal(res.validRows[1].institutionalEmail, undefined);
  assert.ok(res.validRows[1].warnings.some((w) => w.includes('malformed email')));
});

test('parseRosterCsv flags intra-file duplicates and invalid rows cleanly', () => {
  const csv = [
    'FMS/BAF/23/11111,Student One,Management Sciences,Banking and Finance,2023',
    'fms/baf/23/11111,Student One Dup,Management Sciences,Banking and Finance,2023',
    'AB,Too Short Matric,Management Sciences,Banking and Finance,2023',
    'FMS/ACC/23/22222,Bad Year Student,Management Sciences,Accounting,1890',
    'FMS/BUS/23/33333,A,Management Sciences,Business Administration,2023',
  ].join('\n');

  const res = parseRosterCsv(csv, 'aau-ekpoma');
  assert.equal(res.headerDetected, false);
  assert.equal(res.validRows.length, 1);
  assert.equal(res.duplicates.length, 1);
  assert.equal(res.duplicates[0].firstSeenLine, 1);
  assert.equal(res.duplicates[0].lineNumber, 2);
  assert.equal(res.errors.length, 3);
});

test('parseRosterCsv warns on non-canonical faculty/department without inventing replacements', () => {
  const csv = 'FMS/XYZ/22/99999,Ngozi Eze,Unknown Faculty,Custom Dept,2022';
  const res = parseRosterCsv(csv, 'aau-ekpoma');
  assert.equal(res.validRows.length, 1);
  assert.equal(res.validRows[0].facultyMatched, false);
  assert.equal(res.validRows[0].departmentMatched, false);
  assert.equal(res.validRows[0].warnings.length, 2);
});
