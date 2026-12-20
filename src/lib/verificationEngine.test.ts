import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalRulePattern,
  buildCrossFieldConsistencyCheck,
  buildIdentityKey,
  canTransitionVerificationStatus,
  classifyAdmissionYear,
  determineInitialVerificationStatus,
  expandTwoDigitYear,
  getSupportedAdmissionYears,
  isSafeRegexPattern,
  maskMatricNumber,
  matchesInstitutionalDomain,
  mergeDirectoryRulesById,
  summarizeUniversityDirectory,
  validateMatricForDepartment,
  validateMatricFormat,
} from './verificationEngine';
import { validateDirectoryImportRows } from './directoryImport';
import {
  INITIAL_AAU_DEPARTMENT_RULES,
  INITIAL_AAU_FACULTIES,
  INITIAL_UNIVERSITIES,
} from '../data/universities';

const AAU = {
  shortName: 'AAU',
  domain: 'aauekpoma.edu.ng',
  matricPattern: '^(AAU|F[A-Z]{2})[\\/\\-]?[A-Z]{2,5}[\\/\\-]?(19\\d{2}|20\\d{2}|\\d{2})[\\/\\-]?\\d{3,6}$',
  matricExample: 'FMS/BAF/23/87899',
  verificationMode: 'manual_review' as const,
};

const BAF_RULE = INITIAL_AAU_DEPARTMENT_RULES.find(
  (r) => r.facultyName === 'Management Sciences' && r.departmentName === 'Banking and Finance'
)!;

const ACC_RULE = INITIAL_AAU_DEPARTMENT_RULES.find(
  (r) => r.facultyName === 'Management Sciences' && r.departmentName === 'Accounting'
)!;

test('seeds confirmed FMS/BAF plus 37 documented historical / alternative historical AAU prefixes without inventing missing codes', () => {
  assert.ok(BAF_RULE);
  assert.equal(BAF_RULE.facultyPrefix, 'FMS');
  assert.equal(BAF_RULE.deptCode, 'BAF');
  assert.equal(BAF_RULE.codeStatus, 'confirmed');
  assert.equal(BAF_RULE.serialDigits, 5);
  assert.equal(BAF_RULE.example, 'FMS/BAF/23/87899');

  const summary = summarizeUniversityDirectory(INITIAL_AAU_DEPARTMENT_RULES, 'aau-ekpoma');
  assert.equal(summary.confirmed, 1);
  assert.equal(summary.documentedHistorical, 34);
  assert.equal(summary.alternativeHistorical, 3);
  assert.equal(summary.documentedPrefixes, 38);

  assert.equal(ACC_RULE.facultyPrefix, 'FMS');
  assert.equal(ACC_RULE.deptCode, 'ACC');
  assert.equal(ACC_RULE.codeStatus, 'documented_historical');

  const unconfirmed = INITIAL_AAU_DEPARTMENT_RULES.filter((r) => r.codeStatus === 'unconfirmed');
  assert.ok(unconfirmed.length > 20);
  assert.ok(unconfirmed.every((r) => r.deptCode === ''));
});

test('validates confirmed AAU FMS/BAF reference format across admission years 23, 24, 25, 26, future, and 4-digit years', () => {
  const r23 = validateMatricForDepartment({
    rawMatric: 'fms/baf/23/87899',
    university: AAU,
    departmentRule: BAF_RULE,
  });
  assert.equal(r23.formatStatus, 'matched_confirmed_rule');
  assert.equal(r23.formatMatchesRule, true);
  assert.equal(r23.normalized, 'FMS/BAF/23/87899');
  assert.equal(r23.parsed?.facultyPrefix, 'FMS');
  assert.equal(r23.parsed?.deptCode, 'BAF');
  assert.equal(r23.parsed?.admissionYear, '2023');
  assert.equal(r23.parsed?.serialNumber, '87899');
  assert.equal(r23.identityVerified, false);

  for (const sample of ['FMS/BAF/24/00123', 'FMS/BAF/25/12345', 'FMS/BAF/26/99999', 'FMS/BAF/29/54321', 'FMS/BAF/2023/87899']) {
    const res = validateMatricForDepartment({ rawMatric: sample, university: AAU, departmentRule: BAF_RULE });
    assert.equal(res.formatStatus, 'matched_confirmed_rule', `Expected valid for ${sample}`);
    assert.equal(res.identityVerified, false);
  }
});

test('rejects wrong prefix, wrong dept code, and wrong serial length for confirmed FMS/BAF rule', () => {
  const wrongDept = validateMatricForDepartment({
    rawMatric: 'FMS/ACC/23/87899',
    university: AAU,
    departmentRule: BAF_RULE,
  });
  assert.equal(wrongDept.formatStatus, 'mismatch');
  assert.match(wrongDept.reason, /BAF/);

  const wrongPrefix = validateMatricForDepartment({
    rawMatric: 'ENG/BAF/23/87899',
    university: AAU,
    departmentRule: BAF_RULE,
  });
  assert.equal(wrongPrefix.formatStatus, 'mismatch');
  assert.match(wrongPrefix.reason, /FMS/);

  const shortSerial = validateMatricForDepartment({
    rawMatric: 'FMS/BAF/23/123',
    university: AAU,
    departmentRule: BAF_RULE,
  });
  assert.equal(shortSerial.formatStatus, 'mismatch');
  assert.match(shortSerial.reason, /5 digits/);
});

test('keeps unconfirmed departments honest and routes documented historical prefixes to manual review', () => {
  const accMatch = validateMatricForDepartment({
    rawMatric: 'FMS/ACC/23/12345',
    university: AAU,
    departmentRule: ACC_RULE,
  });
  assert.equal(accMatch.formatStatus, 'matched_historical_rule');
  assert.equal(accMatch.formatMatchesRule, true);
  assert.equal(accMatch.identityVerified, false);
  assert.match(accMatch.reason, /Historical matriculation format recognized — identity verification required\./);

  const histDecision = determineInitialVerificationStatus({
    university: AAU,
    matricValid: accMatch.formatMatchesRule,
    formatStatus: accMatch.formatStatus,
    hasDuplicateIdentity: false,
  });
  assert.equal(histDecision.status, 'manual_review');

  const unconfirmedRule = INITIAL_AAU_DEPARTMENT_RULES.find((r) => r.codeStatus === 'unconfirmed')!;
  const unconfirmed = validateMatricForDepartment({
    rawMatric: 'SAMPLE/23/10001',
    university: AAU,
    departmentRule: unconfirmedRule,
  });
  assert.equal(unconfirmed.formatStatus, 'unconfirmed_department_code');
  assert.equal(unconfirmed.formatMatchesRule, false);
  assert.equal(unconfirmed.identityVerified, false);

  const decision = determineInitialVerificationStatus({
    university: AAU,
    matricValid: false,
    formatStatus: unconfirmed.formatStatus,
    hasDuplicateIdentity: false,
  });
  assert.equal(decision.status, 'manual_review');
});

test('supports officially verified historical format variations per department', () => {
  const withHistorical = {
    ...BAF_RULE,
    historicalPatterns: [
      {
        label: 'Pre-2019 Legacy Sample',
        pattern: '^AAU\\/BAF\\/(19\\d{2}|20[01]\\d)\\/\\d{4}$',
        example: 'AAU/BAF/2017/1024',
      },
    ],
  };
  const res = validateMatricForDepartment({
    rawMatric: 'AAU/BAF/2017/1024',
    university: AAU,
    departmentRule: withHistorical,
  });
  assert.equal(res.formatStatus, 'matched_historical_rule');
  assert.equal(res.formatMatchesRule, true);
  assert.equal(res.identityVerified, false);
});

test('prevents duplicate identity collisions across formatting variations', () => {
  const k1 = buildIdentityKey('aau-ekpoma', 'FMS/BAF/23/87899');
  const k2 = buildIdentityKey('aau-ekpoma', '  fms-baf-23-87899 ');
  assert.equal(k1, k2);
});

test('CSV/Excel import validator accepts confirmed rules, demotes blank codes to unconfirmed, and blocks unsafe regexes', () => {
  const result = validateDirectoryImportRows(
    [
      {
        universityId: 'aau-ekpoma',
        facultyName: 'Management Sciences',
        facultyPrefix: 'fms',
        departmentName: 'Banking and Finance',
        deptCode: 'baf',
        codeStatus: 'confirmed',
        yearFormats: 'both',
        serialDigits: '5',
        example: 'FMS/BAF/23/87899',
      },
      {
        universityId: 'aau-ekpoma',
        facultyName: 'Management Sciences',
        facultyPrefix: 'FMS',
        departmentName: 'Accounting',
        deptCode: '',
        codeStatus: 'confirmed', // must auto-demote to unconfirmed!
      },
      {
        universityId: 'aau-ekpoma',
        facultyName: 'Physical Sciences',
        departmentName: 'Computer Science',
        pattern: '([a-z]+)+$', // catastrophic backtracking regex must fail!
      },
    ],
    'aau-ekpoma'
  );
  assert.equal(result.validRecords.length, 2);
  assert.equal(result.errorCount, 1);
  assert.equal(result.validRecords[0].codeStatus, 'confirmed');
  assert.equal(result.validRecords[0].facultyPrefix, 'FMS');
  assert.equal(result.validRecords[1].codeStatus, 'unconfirmed');
  assert.equal(isSafeRegexPattern('([a-z]+)+$'), false);
  assert.ok(buildCanonicalRulePattern({ facultyPrefix: 'FMS', deptCode: 'BAF', yearFormats: 'both', serialDigits: 5 }));
});

test('never auto-verifies submissions even when confirmed format matches', () => {
  const decision = determineInitialVerificationStatus({
    university: AAU,
    matricValid: true,
    formatStatus: 'matched_confirmed_rule',
    institutionalEmail: 'student@aauekpoma.edu.ng',
    hasDuplicateIdentity: false,
  });
  assert.equal(decision.status, 'pending');

  const noEmail = determineInitialVerificationStatus({
    university: AAU,
    matricValid: true,
    formatStatus: 'matched_confirmed_rule',
    hasDuplicateIdentity: false,
  });
  assert.equal(noEmail.status, 'manual_review');

  const dup = determineInitialVerificationStatus({
    university: AAU,
    matricValid: true,
    formatStatus: 'matched_confirmed_rule',
    hasDuplicateIdentity: true,
  });
  assert.equal(dup.status, 'rejected');
});

test('legacy helper checks remain valid', () => {
  assert.equal(validateMatricFormat('FMS/BAF/23/87899', AAU).valid, true);
  assert.equal(matchesInstitutionalDomain('student@aauekpoma.edu.ng', 'aauekpoma.edu.ng'), true);
  assert.equal(matchesInstitutionalDomain('student@gmail.com', 'aauekpoma.edu.ng'), false);
  assert.equal(maskMatricNumber('FMS/BAF/23/87899'), 'FMS/••••899');
  assert.equal(canTransitionVerificationStatus('manual_review', 'verified'), true);
  assert.equal(canTransitionVerificationStatus('verified', 'unverified'), false);
});

test('tests EVERY single AAU faculty and department for selection, prefix recognition, safe pending routing, and honest labelling', () => {
  const aauUni = INITIAL_UNIVERSITIES.find((u) => u.id === 'aau-ekpoma')!;
  const summary = summarizeUniversityDirectory(INITIAL_AAU_DEPARTMENT_RULES, 'aau-ekpoma');
  assert.equal(summary.faculties, INITIAL_AAU_FACULTIES.length);
  assert.equal(summary.departments, INITIAL_AAU_DEPARTMENT_RULES.length);
  assert.equal(summary.confirmed, 1);
  assert.equal(summary.documentedPrefixes, 38);
  assert.equal(summary.inactiveDepartments, 0);

  for (const rule of INITIAL_AAU_DEPARTMENT_RULES) {
    assert.equal(rule.universityId, 'aau-ekpoma');
    assert.equal(rule.active, true);
    assert.ok(rule.facultyName.length >= 2);
    assert.ok(rule.departmentName.length >= 2);
    assert.ok(rule.verificationSourceUrl?.startsWith('https://'));

    const sampleMatric = rule.example || 'SAMPLE/24/00001';
    const check = validateMatricForDepartment({
      rawMatric: sampleMatric,
      university: aauUni,
      departmentRule: rule,
    });
    assert.equal(check.identityVerified, false, `Must never auto-verify ${rule.departmentName}`);

    if (rule.codeStatus === 'confirmed') {
      assert.equal(check.formatStatus, 'matched_confirmed_rule');
      assert.equal(check.formatMatchesRule, true);
      assert.ok(rule.verifiedAt, 'Confirmed rule must carry verification date');
      assert.match(check.reason, /Department prefix recognized\./);
    } else if (rule.codeStatus === 'documented_historical' || rule.codeStatus === 'alternative_historical') {
      assert.equal(check.formatStatus, 'matched_historical_rule', `Expected historical match for ${rule.departmentName} (${sampleMatric})`);
      assert.equal(check.formatMatchesRule, true);
      assert.match(check.reason, /Historical matriculation format recognized — identity verification required\./);
      assert.doesNotMatch(check.reason, /Official Code Pending Verification/);
      const decision = determineInitialVerificationStatus({
        university: aauUni,
        matricValid: check.formatMatchesRule,
        formatStatus: check.formatStatus,
        hasDuplicateIdentity: false,
      });
      assert.equal(decision.status, 'manual_review', `${rule.departmentName} must queue safely for manual_review`);
    } else {
      assert.equal(check.formatStatus, 'unconfirmed_department_code');
      assert.match(check.reason, /Official Code Pending Verification\./);
      const decision = determineInitialVerificationStatus({
        university: aauUni,
        matricValid: check.formatMatchesRule,
        formatStatus: check.formatStatus,
        hasDuplicateIdentity: false,
      });
      assert.equal(decision.status, 'manual_review', `${rule.departmentName} must route safely to manual_review`);
    }
  }
});

test('validates all Section D example formats including multi-part CMS prefixes, variable serial lengths, case normalization, and legacy FNS alternates', () => {
  const aauUni = INITIAL_UNIVERSITIES.find((u) => u.id === 'aau-ekpoma')!;
  const cases: { dept: string; input: string; expectedStatus: 'matched_confirmed_rule' | 'matched_historical_rule'; expectedFp: string; expectedDc: string }[] = [
    { dept: 'Banking and Finance', input: 'FMS/BAF/23/83392', expectedStatus: 'matched_confirmed_rule', expectedFp: 'FMS', expectedDc: 'BAF' },
    { dept: 'Accounting', input: 'fms/acc/23/12345', expectedStatus: 'matched_historical_rule', expectedFp: 'FMS', expectedDc: 'ACC' },
    { dept: 'Business Administration', input: 'FMS-BUS-23-12345', expectedStatus: 'matched_historical_rule', expectedFp: 'FMS', expectedDc: 'BUS' },
    { dept: 'Political Science', input: 'fss/pol/23/12345', expectedStatus: 'matched_historical_rule', expectedFp: 'FSS', expectedDc: 'POL' },
    { dept: 'Computer Science', input: 'FPS/CSC/23/1234', expectedStatus: 'matched_historical_rule', expectedFp: 'FPS', expectedDc: 'CSC' },
    { dept: 'Agricultural Economics and Extension', input: 'FAG/EES/23/123456', expectedStatus: 'matched_historical_rule', expectedFp: 'FAG', expectedDc: 'EES' },
    { dept: 'Electrical and Electronics Engineering', input: 'FET/ELE/23/12345', expectedStatus: 'matched_historical_rule', expectedFp: 'FET', expectedDc: 'ELE' },
    { dept: 'Anatomy', input: 'cms/fbm/ana/23/12345', expectedStatus: 'matched_historical_rule', expectedFp: 'CMS/FBM', expectedDc: 'ANA' },
    { dept: 'Medicine and Surgery (MBBS)', input: 'CMS/FCS/MED/23/12345', expectedStatus: 'matched_historical_rule', expectedFp: 'CMS/FCS', expectedDc: 'MED' },
    { dept: 'Medical Laboratory Science', input: 'CMS/FBM/MLS/24/9876', expectedStatus: 'matched_historical_rule', expectedFp: 'CMS/FBM', expectedDc: 'MLS' },
    { dept: 'Nursing Science', input: 'CMS/FBM/NSG/2023/12345', expectedStatus: 'matched_historical_rule', expectedFp: 'CMS/FBM', expectedDc: 'NSG' },
  ];

  for (const c of cases) {
    const rule = INITIAL_AAU_DEPARTMENT_RULES.find((r) => r.departmentName === c.dept)!;
    assert.ok(rule, `Missing rule for ${c.dept}`);
    const res = validateMatricForDepartment({ rawMatric: c.input, university: aauUni, departmentRule: rule });
    assert.equal(res.formatStatus, c.expectedStatus, `Failed for ${c.dept} with ${c.input}`);
    assert.equal(res.parsed?.facultyPrefix, c.expectedFp);
    assert.equal(res.parsed?.deptCode, c.expectedDc);
    assert.equal(res.identityVerified, false);

    const crossChecks = buildCrossFieldConsistencyCheck({
      university: aauUni,
      faculty: rule.facultyName,
      department: rule.departmentName,
      matricNumber: c.input,
      departmentRule: rule,
    });
    assert.ok(crossChecks.every((ch) => ch.status !== 'warning'), `Unexpected warning for ${c.dept}: ${JSON.stringify(crossChecks)}`);
  }

  // Legacy FNS alternatives
  const mathRule = INITIAL_AAU_DEPARTMENT_RULES.find((r) => r.departmentName === 'Mathematics')!;
  const mthLegacy = validateMatricForDepartment({ rawMatric: 'FNS/MTH/19/12345', university: aauUni, departmentRule: mathRule });
  assert.equal(mthLegacy.formatStatus, 'matched_historical_rule');
  const mcbRule = INITIAL_AAU_DEPARTMENT_RULES.find((r) => r.departmentName === 'Microbiology')!;
  const mcbLegacy = validateMatricForDepartment({ rawMatric: 'FNS/MCB/19/12345', university: aauUni, departmentRule: mcbRule });
  assert.equal(mcbLegacy.formatStatus, 'matched_historical_rule');
});

test('mergeDirectoryRulesById preserves all baseline departments when Firestore has partial overrides', () => {
  const override = {
    ...INITIAL_AAU_DEPARTMENT_RULES[0],
    codeStatus: 'no_independent_code' as const,
    hasIndependentCode: false,
    active: false,
  };
  const merged = mergeDirectoryRulesById(INITIAL_AAU_DEPARTMENT_RULES, [override]);
  assert.equal(merged.length, INITIAL_AAU_DEPARTMENT_RULES.length);
  const updated = merged.find((r) => r.id === override.id)!;
  assert.equal(updated.codeStatus, 'no_independent_code');
  assert.equal(updated.active, false);

  const summary = summarizeUniversityDirectory(merged, 'aau-ekpoma');
  assert.equal(summary.inactiveDepartments, 1);
  assert.equal(summary.noIndependentCode, 1);
});

test('enforces strict multi-university isolation for rules and duplicate identity keys', () => {
  const uniben = INITIAL_UNIVERSITIES.find((u) => u.id === 'uniben')!;
  const unilag = INITIAL_UNIVERSITIES.find((u) => u.id === 'unilag')!;

  // AAU FMS/BAF rule must NEVER validate UNIBEN
  const crossCheck = validateMatricForDepartment({
    rawMatric: 'FMS/BAF/23/87899',
    university: uniben,
    departmentRule: BAF_RULE,
  });
  assert.equal(crossCheck.crossUniversityBlocked, true);
  assert.equal(crossCheck.formatStatus, 'mismatch');

  const fields = buildCrossFieldConsistencyCheck({
    university: uniben,
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    matricNumber: 'FMS/BAF/23/87899',
    departmentRule: BAF_RULE,
  });
  assert.ok(fields.some((f) => f.field === 'university_isolation' && f.status === 'warning'));

  // Same matric string across two universities must produce DISTINCT identity keys
  assert.notEqual(buildIdentityKey('aau-ekpoma', '123456789'), buildIdentityKey(unilag.id, '123456789'));
  // Same matric string within same university must collide (duplicate protection)
  assert.equal(buildIdentityKey('aau-ekpoma', 'FMS/BAF/23/87899'), buildIdentityKey('aau-ekpoma', 'fms - baf / 23 / 87899'));
});

test('handles no_independent_code cleanly in validation and CSV import', () => {
  const aauUni = INITIAL_UNIVERSITIES.find((u) => u.id === 'aau-ekpoma')!;
  const noCodeRule = {
    ...ACC_RULE,
    codeStatus: 'no_independent_code' as const,
    hasIndependentCode: false,
  };
  const res = validateMatricForDepartment({
    rawMatric: 'FMS/24/12345',
    university: aauUni,
    departmentRule: noCodeRule,
  });
  assert.equal(res.formatStatus, 'no_independent_code');
  assert.equal(res.identityVerified, false);

  const decision = determineInitialVerificationStatus({
    university: aauUni,
    matricValid: false,
    formatStatus: res.formatStatus,
    hasDuplicateIdentity: false,
  });
  assert.equal(decision.status, 'manual_review');

  const imported = validateDirectoryImportRows(
    [
      {
        universityId: 'aau-ekpoma',
        facultyName: 'Management Sciences',
        facultyPrefix: 'FMS',
        departmentName: 'General Management',
        codeStatus: 'no_independent_code',
        verificationSourceUrl: 'https://aauekpoma.edu.ng',
        verifiedAt: '2026-12-20',
      },
    ],
    'aau-ekpoma'
  );
  assert.equal(imported.validRecords.length, 1);
  assert.equal(imported.validRecords[0].codeStatus, 'no_independent_code');
  assert.equal(imported.validRecords[0].hasIndependentCode, false);
  assert.equal(imported.validRecords[0].verificationSourceUrl, 'https://aauekpoma.edu.ng');
  assert.equal(imported.validRecords[0].verifiedAt, '2026-12-20');
});

test('supports universal dynamic admission years (1999, 2000-2030, and automatic future rollover) without code edits', () => {
  const ref2026 = new Date('2026-12-20T00:00:00Z');
  const years2026 = getSupportedAdmissionYears(ref2026);
  assert.ok(years2026.includes(1999));
  assert.ok(years2026.includes(2005));
  assert.ok(years2026.includes(2011));
  assert.ok(years2026.includes(2015));
  assert.ok(years2026.includes(2020));
  assert.ok(years2026.includes(2023));
  assert.ok(years2026.includes(2026));
  assert.ok(years2026.includes(2030));
  assert.equal(years2026[0], 2031);

  // Automatic rollover simulation in January 2035 — zero manual edits required
  const ref2035 = new Date('2035-01-02T00:00:00Z');
  const years2035 = getSupportedAdmissionYears(ref2035);
  assert.equal(years2035[0], 2040);
  assert.equal(expandTwoDigitYear('39', ref2035), '2039');
  assert.equal(expandTwoDigitYear('99', ref2026), '1999');
  assert.equal(expandTwoDigitYear('11', ref2026), '2011');
  assert.equal(expandTwoDigitYear('26', ref2026), '2026');
  assert.equal(classifyAdmissionYear(2011, ref2026), 'historical');
  assert.equal(classifyAdmissionYear(2023, ref2026), 'recent');
  assert.equal(classifyAdmissionYear(2026, ref2026), 'current');
  assert.equal(classifyAdmissionYear(2030, ref2026), 'future');
});

test('recognizes historical and recent AAU FMS/BAF cohorts (2011, 2015, 2020, 2023, 2026) and never auto-verifies or rejects older students', () => {
  const ref2026 = new Date('2026-12-20T00:00:00Z');

  for (const sample of ['FMS/BAF/11/12345', 'FMS/BAF/15/12345', 'FMS/BAF/20/12345', 'FMS/BAF/1999/12345']) {
    const res = validateMatricForDepartment({
      rawMatric: sample,
      university: AAU,
      departmentRule: BAF_RULE,
      studentCategory: 'graduate_alumni',
      referenceDate: ref2026,
    });
    assert.equal(res.formatStatus, 'matched_historical_rule', `Expected historical match for ${sample}`);
    assert.equal(res.formatMatchesRule, true);
    assert.equal(res.identityVerified, false);
    assert.match(res.reason, /Historical matriculation format recognized — identity verification required\./);

    const decision = determineInitialVerificationStatus({
      university: AAU,
      matricValid: res.formatMatchesRule,
      formatStatus: res.formatStatus,
      hasDuplicateIdentity: false,
      studentCategory: 'graduate_alumni',
      admissionYear: res.parsed?.admissionYear,
    });
    assert.equal(decision.status, 'manual_review');
    assert.notEqual(decision.status, 'rejected');
    assert.notEqual(decision.status, 'verified');
  }

  // Recent cohorts 2023 and 2026 remain recognized without auto-verifying
  for (const sample of ['FMS/BAF/23/83392', 'FMS/BAF/24/12345', 'FMS/BAF/26/54321']) {
    const res = validateMatricForDepartment({
      rawMatric: sample,
      university: AAU,
      departmentRule: BAF_RULE,
      studentCategory: 'current_student',
      referenceDate: ref2026,
    });
    assert.equal(res.formatStatus, 'matched_confirmed_rule', `Expected confirmed match for ${sample}`);
    assert.equal(res.identityVerified, false);
  }

  // Unconfirmed historical format routes to manual review with exact required copy
  const legacyUnconfirmed = validateMatricForDepartment({
    rawMatric: 'OLD-AAU/99/412',
    university: AAU,
    departmentRule: BAF_RULE,
    studentCategory: 'former_student',
    admissionYear: 1999,
    referenceDate: ref2026,
  });
  assert.equal(legacyUnconfirmed.formatStatus, 'historical_verification_required');
  assert.match(legacyUnconfirmed.reason, /Historical student record — verification required\./);
  assert.equal(legacyUnconfirmed.identityVerified, false);

  const legacyDecision = determineInitialVerificationStatus({
    university: AAU,
    matricValid: false,
    formatStatus: legacyUnconfirmed.formatStatus,
    hasDuplicateIdentity: false,
    studentCategory: 'former_student',
    admissionYear: 1999,
  });
  assert.equal(legacyDecision.status, 'manual_review');
  assert.match(legacyDecision.rationale, /Historical student record — verification required/);
});

test('never rejects older admission years across every registered university', () => {
  const ref2026 = new Date('2026-12-20T00:00:00Z');
  for (const uni of INITIAL_UNIVERSITIES) {
    const res = validateMatricForDepartment({
      rawMatric: 'LEGACY-ID-2004-99',
      university: uni,
      studentCategory: 'graduate_alumni',
      admissionYear: 2004,
      referenceDate: ref2026,
    });
    assert.equal(res.formatStatus, 'historical_verification_required', `Failed for ${uni.shortName}`);
    assert.match(res.reason, /Historical student record — verification required\./);
    assert.equal(res.identityVerified, false);

    const decision = determineInitialVerificationStatus({
      university: uni,
      matricValid: false,
      formatStatus: res.formatStatus,
      hasDuplicateIdentity: false,
      studentCategory: 'graduate_alumni',
      admissionYear: 2004,
    });
    assert.equal(decision.status, 'manual_review');
  }
});

test('registers Law, Engineering, Education, Clinical Sciences, and distinct College of Medicine prefixes with leading-zero serial preservation and official source URLs', () => {
  const aauUni = INITIAL_UNIVERSITIES.find((u) => u.id === 'aau-ekpoma')!;
  const ref2026 = new Date('2026-12-20T00:00:00Z');
  const expectedRules = [
    { faculty: 'Law', dept: 'Law', fp: 'FLW', dc: 'LAW', sample: 'FLW/LAW/11/00412', year: '2011', serial: '00412' },
    { faculty: 'Engineering and Technology', dept: 'Civil Engineering', fp: 'FET', dc: 'CIE', sample: 'FET/CIE/15/00123', year: '2015', serial: '00123' },
    { faculty: 'Engineering and Technology', dept: 'Electrical and Electronics Engineering', fp: 'FET', dc: 'ELE', sample: 'FET/ELE/23/00567', year: '2023', serial: '00567' },
    { faculty: 'Engineering and Technology', dept: 'Mechanical Engineering', fp: 'FET', dc: 'MEE', sample: 'FET/MEE/26/00890', year: '2026', serial: '00890' },
    { faculty: 'Engineering and Technology', dept: 'Materials and Production Engineering', fp: 'FET', dc: 'MPE', sample: 'FET/MPE/30/00045', year: '2030', serial: '00045' },
    { faculty: 'Education', dept: 'Educational Foundations and Management', fp: 'FED', dc: 'EFM', sample: 'FED/EFM/11/00234', year: '2011', serial: '00234' },
    { faculty: 'Education', dept: 'Guidance and Counselling', fp: 'FED', dc: 'GAC', sample: 'FED/GAC/15/00345', year: '2015', serial: '00345' },
    { faculty: 'Education', dept: 'Curriculum and Instruction', fp: 'FED', dc: 'CAI', sample: 'FED/CAI/23/00456', year: '2023', serial: '00456' },
    { faculty: 'Education', dept: 'Vocational and Technical Education', fp: 'FED', dc: 'VTE', sample: 'FED/VTE/26/00567', year: '2026', serial: '00567' },
    { faculty: 'Clinical Sciences', dept: 'Medicine and Surgery (MBBS)', fp: 'CMS/FCS', dc: 'MED', sample: 'CMS/FCS/MED/15/00111', year: '2015', serial: '00111' },
    { faculty: 'Basic Medical Sciences', dept: 'Anatomy', fp: 'CMS/FBM', dc: 'ANA', sample: 'CMS/FBM/ANA/11/00222', year: '2011', serial: '00222' },
    { faculty: 'Basic Medical Sciences', dept: 'Physiology', fp: 'CMS/FBM', dc: 'PYS', sample: 'CMS/FBM/PYS/15/00089', year: '2015', serial: '00089' },
    { faculty: 'Medical Laboratory Science', dept: 'Medical Laboratory Science', fp: 'CMS/FBM', dc: 'MLS', sample: 'CMS/FBM/MLS/23/00333', year: '2023', serial: '00333' },
    { faculty: 'Clinical Sciences', dept: 'Nursing Science', fp: 'CMS/FBM', dc: 'NSG', sample: 'CMS/FBM/NSG/26/00444', year: '2026', serial: '00444' },
  ];

  const allowedSources = new Set([
    'https://aauekpoma.edu.ng/reinstatement-of-studentship/',
    'https://aauekpoma.edu.ng/approved-list-of-students-for-transfer-2020/',
    'https://aauekpoma.edu.ng/faculty-of-law/',
    'https://aauekpoma.edu.ng/faculty-of-engineering-and-technology/',
  ]);

  for (const item of expectedRules) {
    const rule = INITIAL_AAU_DEPARTMENT_RULES.find(
      (r) => r.facultyName === item.faculty && r.departmentName === item.dept
    );
    assert.ok(rule, `Missing rule for ${item.faculty} -> ${item.dept}`);
    assert.equal(rule.codeStatus, 'documented_historical');
    assert.equal(rule.facultyPrefix, item.fp);
    assert.equal(rule.deptCode, item.dc);
    assert.ok(
      rule.verificationSourceUrl && allowedSources.has(rule.verificationSourceUrl),
      `Unexpected source URL for ${item.dept}: ${rule.verificationSourceUrl}`
    );

    const check = validateMatricForDepartment({
      rawMatric: item.sample,
      university: aauUni,
      departmentRule: rule,
      referenceDate: ref2026,
    });
    assert.equal(check.formatStatus, 'matched_historical_rule', `Failed status for ${item.dept}`);
    assert.equal(check.formatMatchesRule, true);
    assert.equal(check.identityVerified, false);
    assert.equal(check.parsed?.facultyPrefix, item.fp);
    assert.equal(check.parsed?.deptCode, item.dc);
    assert.equal(check.parsed?.admissionYear, item.year);
    assert.equal(check.parsed?.serialNumber, item.serial, `Leading zeros lost for ${item.dept}`);
    assert.match(check.reason, /Historical matriculation format recognized — identity verification required\./);

    const decision = determineInitialVerificationStatus({
      university: aauUni,
      matricValid: check.formatMatchesRule,
      formatStatus: check.formatStatus,
      hasDuplicateIdentity: false,
      admissionYear: check.parsed?.admissionYear,
    });
    assert.equal(decision.status, 'manual_review');
  }

  // Physiology reinstatement notice variant CMS/FMB/PHS with leading zeros
  const pysRule = INITIAL_AAU_DEPARTMENT_RULES.find(
    (r) => r.facultyName === 'Basic Medical Sciences' && r.departmentName === 'Physiology'
  )!;
  const phsVariant = validateMatricForDepartment({
    rawMatric: 'CMS/FMB/PHS/15/00123',
    university: aauUni,
    departmentRule: pysRule,
    referenceDate: ref2026,
  });
  assert.equal(phsVariant.formatStatus, 'matched_historical_rule');
  assert.equal(phsVariant.parsed?.serialNumber, '00123');
  assert.match(phsVariant.reason, /Historical matriculation format recognized — identity verification required\./);

  // Anatomy, Physiology, MLS, and Nursing must NOT accept CMS/FCS/MED
  for (const deptName of ['Anatomy', 'Physiology', 'Medical Laboratory Science', 'Nursing Science']) {
    const r = INITIAL_AAU_DEPARTMENT_RULES.find((item) => item.departmentName === deptName)!;
    const mismatch = validateMatricForDepartment({
      rawMatric: 'CMS/FCS/MED/23/00123',
      university: aauUni,
      departmentRule: r,
      referenceDate: ref2026,
    });
    assert.equal(mismatch.formatStatus, 'mismatch', `${deptName} must not accept CMS/FCS/MED`);
    assert.match(mismatch.reason, /submit.*manual review/i);
  }
});


