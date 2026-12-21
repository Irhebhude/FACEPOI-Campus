import type {
  DepartmentRuleRecord,
  FormatValidationStatus,
  StudentCategory,
  UniversityRecord,
  VerificationStatus,
  YearFormatMode,
} from './types';

export const STUDENT_CATEGORY_LABELS: Record<StudentCategory, string> = {
  current_student: 'Current student',
  graduate_alumni: 'Graduate/Alumnus',
  postgraduate: 'Postgraduate student',
  former_student: 'Former student',
};

export const EARLIEST_SUPPORTED_ADMISSION_YEAR = 1950;
export const FUTURE_ADMISSION_YEAR_BUFFER = 5;

export type AdmissionYearClassification = 'historical' | 'recent' | 'current' | 'future' | 'unknown';

export function getMaxSupportedAdmissionYear(referenceDate: Date = new Date()): number {
  return referenceDate.getUTCFullYear() + FUTURE_ADMISSION_YEAR_BUFFER;
}

/**
 * Generates all supported admission years dynamically from (currentYear + 5)
 * back to 1950 so no manual code update is ever required each January.
 */
export function getSupportedAdmissionYears(referenceDate: Date = new Date()): number[] {
  const maxYear = getMaxSupportedAdmissionYear(referenceDate);
  const years: number[] = [];
  for (let y = maxYear; y >= EARLIEST_SUPPORTED_ADMISSION_YEAR; y -= 1) {
    years.push(y);
  }
  return years;
}

export function normalizeAdmissionYearValue(
  rawYear: number | string | undefined | null,
  referenceDate: Date = new Date()
): number | undefined {
  if (rawYear === undefined || rawYear === null || rawYear === '') return undefined;
  const text = String(rawYear).trim();
  if (!/^\d{2,4}$/.test(text)) return undefined;
  if (text.length === 2) {
    const expanded = Number(expandTwoDigitYear(text, referenceDate));
    return Number.isInteger(expanded) ? expanded : undefined;
  }
  if (text.length === 4) {
    const num = Number(text);
    if (num >= EARLIEST_SUPPORTED_ADMISSION_YEAR && num <= 2199) return num;
  }
  return undefined;
}

export function classifyAdmissionYear(
  rawYear: number | string | undefined | null,
  referenceDate: Date = new Date()
): AdmissionYearClassification {
  const year = normalizeAdmissionYearValue(rawYear, referenceDate);
  if (year === undefined) return 'unknown';
  const currentYear = referenceDate.getUTCFullYear();
  if (year > currentYear) return 'future';
  if (year === currentYear) return 'current';
  if (year >= currentYear - 5) return 'recent';
  return 'historical';
}

export function isHistoricalStudentContext(params: {
  studentCategory?: StudentCategory;
  admissionYear?: number | string | null;
  referenceDate?: Date;
}): boolean {
  if (params.studentCategory === 'graduate_alumni' || params.studentCategory === 'former_student') {
    return true;
  }
  return classifyAdmissionYear(params.admissionYear, params.referenceDate) === 'historical';
}

export interface MatricValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export interface ParsedMatricParts {
  facultyPrefix?: string;
  deptCode?: string;
  admissionYear?: string;
  serialNumber?: string;
}

export interface DepartmentMatricValidationResult {
  formatStatus: FormatValidationStatus;
  formatMatchesRule: boolean;
  normalized: string;
  ruleLabel: string;
  expectedExample?: string;
  reason: string;
  parsed?: ParsedMatricParts;
  /** Always false: format validation NEVER verifies student identity by itself. */
  identityVerified: false;
  crossUniversityBlocked?: boolean;
  isHistoricalContext?: boolean;
  yearClassification?: AdmissionYearClassification;
}

export interface CrossFieldCheckItem {
  field: 'university_isolation' | 'department_status' | 'faculty_prefix' | 'department_code' | 'year_and_serial' | 'identity_disclaimer';
  status: 'pass' | 'pending' | 'warning';
  message: string;
}

export interface UniversityDirectorySummary {
  faculties: number;
  departments: number;
  activeDepartments: number;
  inactiveDepartments: number;
  confirmed: number;
  documentedPrefixes: number;
  documentedHistorical: number;
  alternativeHistorical: number;
  historical: number;
  noIndependentCode: number;
  unconfirmed: number;
}

export function normalizeMatricNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function slugifyDirectoryId(facultyName: string, departmentName: string): string {
  const clean = (s: string) =>
    s
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
  return `${clean(facultyName)}__${clean(departmentName)}`.slice(0, 130);
}

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function expandTwoDigitYear(yy: string, referenceDate: Date = new Date()): string {
  const clean = yy.trim();
  if (clean.length === 4) return clean;
  if (clean.length !== 2) return clean;
  const num = Number(clean);
  if (Number.isNaN(num)) return clean;
  const maxYear = getMaxSupportedAdmissionYear(referenceDate);
  const currentCentury = Math.floor(maxYear / 100) * 100;
  const maxTwoDigit = maxYear % 100;
  // Anything up to (currentYear + 5) maps to the current century; higher two-digit years map to the prior century (e.g. 99 -> 1999)
  return String(num <= maxTwoDigit ? currentCentury + num : currentCentury - 100 + num);
}

export function buildYearRegexSegment(yearFormats: YearFormatMode): string {
  if (yearFormats === '2_digit') return '(\\d{2})';
  if (yearFormats === '4_digit') return '(19\\d{2}|20\\d{2}|21\\d{2})';
  return '(\\d{2}|19\\d{2}|20\\d{2}|21\\d{2})';
}

/**
 * Generates a strict canonical regex from a confirmed faculty prefix,
 * department code, year format, and serial digit length.
 * Example: FMS, BAF, both, 5 -> ^FMS\/BAF\/(\d{2}|19\d{2}|20\d{2})\/(\d{5})$
 */
export function buildCanonicalRulePattern(params: {
  facultyPrefix: string;
  deptCode: string;
  yearFormats: YearFormatMode;
  serialDigits: number;
  serialDigitsMin?: number;
  serialDigitsMax?: number;
}): string | null {
  const fp = params.facultyPrefix.trim().toUpperCase();
  const dc = params.deptCode.trim().toUpperCase();
  const minD = params.serialDigitsMin ?? params.serialDigits;
  const maxD = params.serialDigitsMax ?? params.serialDigits;
  if (!fp || !dc || minD < 1 || maxD > 12 || minD > maxD) return null;
  const yearSeg = buildYearRegexSegment(params.yearFormats);
  const serialSeg = minD === maxD ? `(\\d{${minD}})` : `(\\d{${minD},${maxD}})`;
  return `^${escapeRegexLiteral(fp)}\\/${escapeRegexLiteral(dc)}\\/${yearSeg}\\/${serialSeg}$`;
}

export function buildRuleExample(params: {
  facultyPrefix: string;
  deptCode: string;
  yearFormats: YearFormatMode;
  serialDigits: number;
  sampleYear?: string;
}): string {
  const fp = params.facultyPrefix.trim().toUpperCase();
  const dc = params.deptCode.trim().toUpperCase();
  const yy = params.sampleYear || (params.yearFormats === '4_digit' ? '2023' : '23');
  const serial = '0'.repeat(Math.max(1, params.serialDigits)).slice(0, -1) + '1';
  return `${fp}/${dc}/${yy}/${serial}`;
}

/**
 * Safely tests whether a user-supplied regex compiles without excessive length.
 */
export function isSafeRegexPattern(pattern: string): boolean {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 220) return false;
  try {
    // Reject obvious nested catastrophic quantifier patterns
    if (/\([^)]*[+*][^)]*\)[+*]/.test(trimmed)) return false;
    new RegExp(trimmed, 'i');
    return true;
  } catch {
    return false;
  }
}

/**
 * Legacy institution-level regex validation kept for backward compatibility.
 */
export function validateMatricFormat(
  rawMatric: string,
  university: Pick<UniversityRecord, 'matricPattern' | 'matricExample' | 'shortName'>
): MatricValidationResult {
  const normalized = normalizeMatricNumber(rawMatric);
  if (!normalized) {
    return {
      valid: false,
      normalized,
      reason: 'Enter your matriculation number or student ID.',
    };
  }

  let regex: RegExp;
  try {
    regex = new RegExp(university.matricPattern, 'i');
  } catch {
    return {
      valid: false,
      normalized,
      reason: 'University format adapter pattern is invalid; manual review required.',
    };
  }

  if (!regex.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: `Format does not match ${university.shortName} pattern (example: ${university.matricExample}).`,
    };
  }

  return { valid: true, normalized };
}

/**
 * Validates a student's matriculation number against the selected department's
 * central directory rule (and any officially confirmed historical formats).
 * Clearly separates FORMAT VALIDATION from STUDENT IDENTITY VERIFICATION.
 */
export function validateMatricForDepartment(params: {
  rawMatric: string;
  university: Pick<UniversityRecord, 'matricPattern' | 'matricExample' | 'shortName'> & { id?: string };
  departmentRule?: DepartmentRuleRecord | null;
  studentCategory?: StudentCategory;
  admissionYear?: number | string | null;
  referenceDate?: Date;
}): DepartmentMatricValidationResult {
  const refDate = params.referenceDate ?? new Date();
  const normalized = normalizeMatricNumber(params.rawMatric);
  const declaredYear = normalizeAdmissionYearValue(params.admissionYear, refDate);
  const baseHistorical = isHistoricalStudentContext({
    studentCategory: params.studentCategory,
    admissionYear: declaredYear,
    referenceDate: refDate,
  });

  if (!normalized) {
    return {
      formatStatus: 'missing',
      formatMatchesRule: false,
      normalized,
      ruleLabel: 'No matriculation number entered',
      expectedExample: params.departmentRule?.example || params.university.matricExample,
      reason: 'Enter your matriculation number or student ID.',
      identityVerified: false,
      isHistoricalContext: baseHistorical,
      yearClassification: classifyAdmissionYear(declaredYear, refDate),
    };
  }

  // Strict multi-university isolation: NEVER apply a foreign university's department rule
  const crossUniversityBlocked = Boolean(
    params.departmentRule &&
      params.university.id &&
      params.departmentRule.universityId &&
      params.departmentRule.universityId !== params.university.id
  );
  const rule = crossUniversityBlocked ? null : params.departmentRule;

  const normalizedForMatch = normalized.replace(/-/g, '/').replace(/\/+/g, '/');
  const isHistoricalStatus =
    rule?.codeStatus === 'documented_historical' ||
    rule?.codeStatus === 'alternative_historical';

  // Helper to detect an admission year inside a generic matriculation string when not yet parsed
  const extractFallbackYear = (text: string): string | undefined => {
    const fourDigit = text.match(/(?:^|[/\-])(19[5-9]\d|20\d{2}|21\d{2})(?:$|[/\-])/);
    if (fourDigit) return fourDigit[1];
    const parts = text.split('/');
    if (parts.length >= 3 && /^\d{2}$/.test(parts[parts.length - 2])) {
      return expandTwoDigitYear(parts[parts.length - 2], refDate);
    }
    return undefined;
  };

  // 1. Confirmed OR documented historical / alternative historical department rules
  if (rule && (rule.codeStatus === 'confirmed' || isHistoricalStatus)) {
    const activePattern =
      rule.pattern?.trim() ||
      buildCanonicalRulePattern({
        facultyPrefix: rule.facultyPrefix,
        deptCode: rule.deptCode,
        yearFormats: rule.yearFormats,
        serialDigits: rule.serialDigits || 5,
        ...(isHistoricalStatus ? { serialDigitsMin: 3, serialDigitsMax: 6 } : {}),
      });

    if (activePattern && isSafeRegexPattern(activePattern)) {
      const regex = new RegExp(activePattern, 'i');
      const match = regex.exec(normalizedForMatch);
      if (match) {
        const yearRaw = match[1];
        const serialRaw = match[2];
        const expandedYear = yearRaw ? expandTwoDigitYear(yearRaw, refDate) : undefined;
        const effectiveYearNum = normalizeAdmissionYearValue(expandedYear ?? declaredYear, refDate);
        const yearClassification = classifyAdmissionYear(effectiveYearNum, refDate);
        const parsed: ParsedMatricParts = {
          facultyPrefix: rule.facultyPrefix.toUpperCase() || undefined,
          deptCode: rule.deptCode.toUpperCase() || undefined,
          admissionYear: expandedYear,
          serialNumber: serialRaw || undefined,
        };
        const treatAsHistorical =
          baseHistorical ||
          yearClassification === 'historical' ||
          isHistoricalStatus;

        if (isHistoricalStatus) {
          const histLabel =
            rule.codeStatus === 'alternative_historical'
              ? 'alternative historical prefix'
              : 'documented historical prefix';
          return {
            formatStatus: 'matched_historical_rule',
            formatMatchesRule: true,
            normalized: normalizedForMatch,
            ruleLabel: `${rule.facultyPrefix}/${rule.deptCode} (${histLabel})`,
            expectedExample: rule.example || params.university.matricExample,
            reason: `Historical matriculation format recognized — identity verification required. Matches ${histLabel} for ${rule.departmentName} (${rule.facultyPrefix}/${rule.deptCode})${expandedYear ? ` · Cohort ${expandedYear}` : ''}. Serial number leading zeros are preserved.`,
            parsed,
            identityVerified: false,
            isHistoricalContext: treatAsHistorical,
            yearClassification,
          };
        }

        // Confirmed rule matched — if the admission year is historical or student is alumnus/former,
        // present clearly as a recognized historical format without auto-verifying enrollment.
        if (baseHistorical || yearClassification === 'historical') {
          return {
            formatStatus: 'matched_historical_rule',
            formatMatchesRule: true,
            normalized: normalizedForMatch,
            ruleLabel: `${rule.facultyPrefix}/${rule.deptCode} (Historical cohort format)`,
            expectedExample: rule.example || params.university.matricExample,
            reason: `Historical matriculation format recognized — identity verification required. Matches ${rule.departmentName} structure (${rule.facultyPrefix}/${rule.deptCode})${expandedYear ? ` for admission year ${expandedYear}` : ''}. Earlier cohorts are accepted and serial leading zeros are preserved.`,
            parsed,
            identityVerified: false,
            isHistoricalContext: true,
            yearClassification,
          };
        }

        return {
          formatStatus: 'matched_confirmed_rule',
          formatMatchesRule: true,
          normalized: normalizedForMatch,
          ruleLabel: `${rule.facultyPrefix}/${rule.deptCode} (Confirmed ${params.university.shortName} rule)`,
          expectedExample: rule.example || params.university.matricExample,
          reason: `Department prefix recognized. Matches confirmed ${rule.departmentName} format (${rule.facultyPrefix}/${rule.deptCode})${expandedYear ? ` · Cohort ${expandedYear}` : ''}. Format match only — identity still requires review or official verification.`,
          parsed,
          identityVerified: false,
          isHistoricalContext: false,
          yearClassification,
        };
      }
    }

    // 2. Check documented historical alternative formats for this department (e.g., FNS/* legacy)
    if (rule.historicalPatterns?.length) {
      for (const hist of rule.historicalPatterns) {
        if (!isSafeRegexPattern(hist.pattern)) continue;
        const hRegex = new RegExp(hist.pattern, 'i');
        const hMatch = hRegex.exec(normalizedForMatch);
        if (hMatch) {
          const expandedYear = hMatch[1] ? expandTwoDigitYear(hMatch[1], refDate) : undefined;
          const yearClassification = classifyAdmissionYear(expandedYear ?? declaredYear, refDate);
          const parsed: ParsedMatricParts = {
            admissionYear: expandedYear,
            serialNumber: hMatch[2] || undefined,
          };
          return {
            formatStatus: 'matched_historical_rule',
            formatMatchesRule: true,
            normalized: normalizedForMatch,
            ruleLabel: `${rule.facultyPrefix}/${rule.deptCode} · Historical: ${hist.label}`,
            expectedExample: hist.example,
            reason: `Historical matriculation format recognized — identity verification required. Matches documented historical format "${hist.label}"${expandedYear ? ` (Cohort ${expandedYear})` : ''}.`,
            parsed,
            identityVerified: false,
            isHistoricalContext: true,
            yearClassification,
          };
        }
      }
    }

    // Check whether the user is a historical/alumni/former student or entered a historical year
    const inferredYear = normalizeAdmissionYearValue(extractFallbackYear(normalizedForMatch) ?? declaredYear, refDate);
    const inferredClassification = classifyAdmissionYear(inferredYear, refDate);
    const isLegacyAttempt = baseHistorical || inferredClassification === 'historical';

    if (isLegacyAttempt) {
      return {
        formatStatus: 'historical_verification_required',
        formatMatchesRule: false,
        normalized: normalizedForMatch,
        ruleLabel: `${rule.departmentName} (Historical record)`,
        expectedExample: rule.example || params.university.matricExample,
        reason: `Historical student record — verification required. We never reject older admission years${inferredYear ? ` (${inferredYear})` : ''}. Your original matriculation number will be submitted for authorized verification.`,
        parsed: inferredYear ? { admissionYear: String(inferredYear) } : undefined,
        identityVerified: false,
        isHistoricalContext: true,
        yearClassification: inferredClassification,
      };
    }

    // Department-specific mismatch diagnostic (handles multi-part prefixes like CMS/FBM/ANA)
    const parts = normalizedForMatch.split('/');
    const expectedPrefixParts = `${rule.facultyPrefix}/${rule.deptCode}`.toUpperCase().split('/').filter(Boolean);
    const actualPrefixParts = parts.slice(0, expectedPrefixParts.length);
    const actualFacultyPart = parts.slice(0, Math.max(1, expectedPrefixParts.length - 1)).join('/');
    const actualDeptPart = parts[expectedPrefixParts.length - 1];
    const kindWord = isHistoricalStatus ? 'documented historical' : 'confirmed';
    let hint = `Expected ${kindWord} ${rule.departmentName} format: ${rule.example || `${rule.facultyPrefix}/${rule.deptCode}/YY/${'N'.repeat(rule.serialDigits || 5)}`}.`;
    if (actualPrefixParts.length >= expectedPrefixParts.length && expectedPrefixParts.length >= 2) {
      if (actualFacultyPart !== rule.facultyPrefix.toUpperCase()) {
        hint = `Faculty prefix "${actualFacultyPart}" does not match ${kindWord} prefix "${rule.facultyPrefix.toUpperCase()}" for ${rule.facultyName}. Expected example: ${rule.example}.`;
      } else if (actualDeptPart !== rule.deptCode.toUpperCase()) {
        hint = `Department code "${actualDeptPart}" does not match ${kindWord} code "${rule.deptCode.toUpperCase()}" for ${rule.departmentName}. Expected example: ${rule.example}.`;
      } else if (parts.length === expectedPrefixParts.length + 2) {
        const serialPart = parts[parts.length - 1];
        if (!isHistoricalStatus && rule.serialDigits > 0 && serialPart.length !== rule.serialDigits) {
          hint = `Serial number "${serialPart}" has ${serialPart.length} digit(s); confirmed ${rule.departmentName} format requires ${rule.serialDigits} digits (example: ${rule.example}).`;
        } else if (isHistoricalStatus && (serialPart.length < 3 || serialPart.length > 6)) {
          hint = `Serial number "${serialPart}" has ${serialPart.length} digit(s); documented historical ${rule.departmentName} formats use 3–6 digits (example: ${rule.example}).`;
        }
      }
    }
    return {
      formatStatus: 'mismatch',
      formatMatchesRule: false,
      normalized: normalizedForMatch,
      ruleLabel: `${rule.facultyPrefix}/${rule.deptCode} (${isHistoricalStatus ? 'Documented historical' : 'Confirmed'} ${params.university.shortName} rule)`,
      expectedExample: rule.example || params.university.matricExample,
      reason: `${hint} You can still submit your original matriculation number for authorized manual review — it will not be declared invalid.`,
      identityVerified: false,
      isHistoricalContext: false,
      yearClassification: inferredClassification,
    };
  }

  // 3. Historical-only department rule
  if (rule && rule.codeStatus === 'historical_only' && rule.historicalPatterns?.length) {
    for (const hist of rule.historicalPatterns) {
      if (!isSafeRegexPattern(hist.pattern)) continue;
      const hMatch = new RegExp(hist.pattern, 'i').exec(normalizedForMatch);
      if (hMatch) {
        const expandedYear = hMatch[1] ? expandTwoDigitYear(hMatch[1], refDate) : undefined;
        return {
          formatStatus: 'matched_historical_rule',
          formatMatchesRule: true,
          normalized: normalizedForMatch,
          ruleLabel: `Historical: ${hist.label}`,
          expectedExample: hist.example,
          reason: `Historical matriculation format recognized — identity verification required. Matches documented historical format "${hist.label}".`,
          parsed: expandedYear ? { admissionYear: expandedYear } : undefined,
          identityVerified: false,
          isHistoricalContext: true,
          yearClassification: classifyAdmissionYear(expandedYear ?? declaredYear, refDate),
        };
      }
    }
  }

  const fallbackYear = normalizeAdmissionYearValue(extractFallbackYear(normalizedForMatch) ?? declaredYear, refDate);
  const fallbackClassification = classifyAdmissionYear(fallbackYear, refDate);
  const fallbackHistorical = baseHistorical || fallbackClassification === 'historical';

  // 4. Department with no independently assigned code
  if (rule && (rule.codeStatus === 'no_independent_code' || rule.hasIndependentCode === false)) {
    const prefixHint = rule.facultyPrefix
      ? ` Uses shared/faculty prefix "${rule.facultyPrefix}" where applicable.`
      : '';
    return {
      formatStatus: fallbackHistorical ? 'historical_verification_required' : 'no_independent_code',
      formatMatchesRule: false,
      normalized,
      ruleLabel: `${rule.departmentName} (No independent department code)`,
      expectedExample: rule.example || params.university.matricExample,
      reason: fallbackHistorical
        ? `Historical student record — verification required. ${rule.departmentName} has no independently assigned matriculation code; your original matriculation number is accepted for authorized review.`
        : `${rule.departmentName} has no independently assigned matriculation code in the ${params.university.shortName} directory.${prefixHint} Registration continues safely and identity verification is marked pending manual review.`,
      identityVerified: false,
      isHistoricalContext: fallbackHistorical,
      yearClassification: fallbackClassification,
    };
  }

  // 5. Unconfirmed department code — NEVER fabricate department prefixes!
  if (rule && rule.codeStatus === 'unconfirmed') {
    if (fallbackHistorical) {
      return {
        formatStatus: 'historical_verification_required',
        formatMatchesRule: false,
        normalized,
        ruleLabel: `${rule.departmentName} (Historical record — verification required)`,
        expectedExample: rule.example || params.university.matricExample,
        reason: `Historical student record — verification required. Older admission years are never rejected. ${rule.departmentName} awaits official prefix confirmation, so your original matriculation number proceeds directly to authorized review.`,
        parsed: fallbackYear ? { admissionYear: String(fallbackYear) } : undefined,
        identityVerified: false,
        isHistoricalContext: true,
        yearClassification: fallbackClassification,
      };
    }
    const prefixNote = rule.facultyPrefix
      ? `Faculty prefix "${rule.facultyPrefix}" is documented, but the department code for ${rule.departmentName} awaits official verification.`
      : `Prefix and department code for ${rule.departmentName} have not been confirmed yet in the ${params.university.shortName} directory.`;
    return {
      formatStatus: 'unconfirmed_department_code',
      formatMatchesRule: false,
      normalized,
      ruleLabel: `${rule.departmentName} (Official Code Pending Verification.)`,
      expectedExample: rule.example || params.university.matricExample,
      reason: `Official Code Pending Verification. ${prefixNote} Your registration is allowed to continue and is marked pending manual verification — never misclassified as invalid.`,
      identityVerified: false,
      isHistoricalContext: false,
      yearClassification: fallbackClassification,
    };
  }

  // 6. Fallback for universities without granular department rules configured yet
  const legacy = validateMatricFormat(normalized, params.university);
  const isolationNote = crossUniversityBlocked
    ? ' Cross-university isolation safeguard ignored a foreign department rule.'
    : '';
  if (legacy.valid) {
    if (fallbackHistorical) {
      return {
        formatStatus: 'matched_historical_rule',
        formatMatchesRule: true,
        normalized,
        ruleLabel: `${params.university.shortName} Historical Institution Pattern`,
        expectedExample: params.university.matricExample,
        reason: `Historical matriculation format recognized — identity verification required. Matches ${params.university.shortName} pattern${fallbackYear ? ` (Cohort ${fallbackYear})` : ''}.${isolationNote}`,
        parsed: fallbackYear ? { admissionYear: String(fallbackYear) } : undefined,
        identityVerified: false,
        crossUniversityBlocked,
        isHistoricalContext: true,
        yearClassification: fallbackClassification,
      };
    }
    return {
      formatStatus: 'matched_confirmed_rule',
      formatMatchesRule: true,
      normalized,
      ruleLabel: `${params.university.shortName} Institution Pattern`,
      expectedExample: params.university.matricExample,
      reason: `Matches ${params.university.shortName} general format.${isolationNote} Format match only — identity still requires review or official verification.`,
      parsed: fallbackYear ? { admissionYear: String(fallbackYear) } : undefined,
      identityVerified: false,
      crossUniversityBlocked,
      isHistoricalContext: false,
      yearClassification: fallbackClassification,
    };
  }
  if (fallbackHistorical) {
    return {
      formatStatus: 'historical_verification_required',
      formatMatchesRule: false,
      normalized,
      ruleLabel: `${params.university.shortName} Historical Record`,
      expectedExample: params.university.matricExample,
      reason: `Historical student record — verification required. Older admission years are accepted across every university.${isolationNote} Your original matriculation number will be routed for authorized manual verification.`,
      parsed: fallbackYear ? { admissionYear: String(fallbackYear) } : undefined,
      identityVerified: false,
      crossUniversityBlocked,
      isHistoricalContext: true,
      yearClassification: fallbackClassification,
    };
  }
  return {
    formatStatus: 'mismatch',
    formatMatchesRule: false,
    normalized,
    ruleLabel: `${params.university.shortName} Institution Pattern`,
    expectedExample: params.university.matricExample,
    reason: `${legacy.reason || `Does not match current ${params.university.shortName} pattern.`}${isolationNote} You can still submit your original matriculation number for authorized manual review — it will not be declared invalid.`,
    identityVerified: false,
    crossUniversityBlocked,
    isHistoricalContext: false,
    yearClassification: fallbackClassification,
  };
}

/**
 * Checks university, faculty, department, and matriculation number together
 * to flag inconsistencies for human administrator review.
 */
export function buildCrossFieldConsistencyCheck(params: {
  university: Pick<UniversityRecord, 'id' | 'shortName' | 'matricPattern' | 'matricExample'>;
  faculty: string;
  department: string;
  matricNumber: string;
  departmentRule?: DepartmentRuleRecord | null;
}): CrossFieldCheckItem[] {
  const items: CrossFieldCheckItem[] = [];
  const rule = params.departmentRule || null;
  const normalized = normalizeMatricNumber(params.matricNumber);

  // 1. Multi-university isolation
  if (rule && rule.universityId !== params.university.id) {
    items.push({
      field: 'university_isolation',
      status: 'warning',
      message: `Isolation safeguard blocked a rule belonging to "${rule.universityId}" from validating "${params.university.shortName}".`,
    });
  } else {
    items.push({
      field: 'university_isolation',
      status: 'pass',
      message: `Scoped strictly to ${params.university.shortName} registry (${params.university.id}).`,
    });
  }

  // 2. Department status check
  if (!rule || rule.universityId !== params.university.id) {
    items.push({
      field: 'department_status',
      status: 'pending',
      message: `No department-specific rule registered for ${params.department || params.faculty}; using ${params.university.shortName} institution-level check.`,
    });
  } else if (rule.codeStatus === 'confirmed') {
    items.push({
      field: 'department_status',
      status: 'pass',
      message: `Confirmed rule active: ${rule.facultyPrefix}/${rule.deptCode}${rule.verifiedAt ? ` (verified ${rule.verifiedAt})` : ''}.`,
    });
  } else if (rule.codeStatus === 'documented_historical' || rule.codeStatus === 'alternative_historical') {
    const kindLabel =
      rule.codeStatus === 'alternative_historical' ? 'Alternative historical prefix' : 'Documented historical prefix';
    items.push({
      field: 'department_status',
      status: 'pass',
      message: `Department prefix recognized. ${kindLabel}: ${rule.facultyPrefix}/${rule.deptCode}${rule.applicableYears ? ` (${rule.applicableYears})` : ''}.`,
    });
  } else if (rule.codeStatus === 'no_independent_code') {
    items.push({
      field: 'department_status',
      status: 'pending',
      message: `${rule.departmentName} has no independent department code; queued safely for manual verification.`,
    });
  } else if (rule.codeStatus === 'historical_only') {
    items.push({
      field: 'department_status',
      status: 'pending',
      message: `${rule.departmentName} uses historical pattern rules only; queued for authorized review.`,
    });
  } else {
    items.push({
      field: 'department_status',
      status: 'pending',
      message: `Official Code Pending Verification. Student registration is permitted and marked pending manual review.`,
    });
  }

  // 3. Cross-check prefix / dept code / year / serial when matric entered (supports multi-part prefixes like CMS/FBM/ANA)
  const normalizedForCheck = normalized.replace(/-/g, '/').replace(/\/+/g, '/');
  if (
    normalizedForCheck &&
    rule &&
    rule.universityId === params.university.id &&
    (rule.codeStatus === 'confirmed' ||
      rule.codeStatus === 'documented_historical' ||
      rule.codeStatus === 'alternative_historical')
  ) {
    const isHist = rule.codeStatus !== 'confirmed';
    const parts = normalizedForCheck.split('/');
    const fpParts = rule.facultyPrefix.toUpperCase().split('/').filter(Boolean);
    const actualFp = parts.slice(0, fpParts.length).join('/');
    const actualDc = parts[fpParts.length];

    if (parts.length >= fpParts.length + 1 && rule.facultyPrefix) {
      const fpMatch = actualFp === rule.facultyPrefix.toUpperCase();
      items.push({
        field: 'faculty_prefix',
        status: fpMatch ? 'pass' : 'warning',
        message: fpMatch
          ? `Faculty prefix "${actualFp}" matches ${rule.facultyName}.`
          : `Faculty prefix mismatch: got "${actualFp}", expected "${rule.facultyPrefix}" for ${rule.facultyName}.`,
      });
    }
    if (parts.length >= fpParts.length + 1 && rule.deptCode && actualDc) {
      const dcMatch = actualDc === rule.deptCode.toUpperCase();
      items.push({
        field: 'department_code',
        status: dcMatch ? 'pass' : 'warning',
        message: dcMatch
          ? `Department code "${actualDc}" matches ${rule.departmentName}.`
          : `Department code mismatch: got "${actualDc}", expected "${rule.deptCode}" for ${rule.departmentName}.`,
      });
    }
    if (parts.length === fpParts.length + 3) {
      const yearPart = parts[fpParts.length + 1];
      const serialPart = parts[fpParts.length + 2];
      const yearOk = /^(\d{2}|19\d{2}|20\d{2}|21\d{2})$/.test(yearPart);
      const serialOk = isHist
        ? /^\d{3,6}$/.test(serialPart)
        : new RegExp(`^\\d{${rule.serialDigits || 5}}$`).test(serialPart);
      items.push({
        field: 'year_and_serial',
        status: yearOk && serialOk ? 'pass' : 'warning',
        message:
          yearOk && serialOk
            ? `Admission year "${yearPart}" and serial "${serialPart}" match ${isHist ? 'documented historical' : `${rule.serialDigits}-digit confirmed`} structure.`
            : `Check admission year "${yearPart}" or serial "${serialPart}" (expected ${isHist ? '3–6' : rule.serialDigits} digits).`,
      });
    }
  } else if (normalizedForCheck && rule && rule.universityId === params.university.id && rule.facultyPrefix) {
    const fpParts = rule.facultyPrefix.toUpperCase().split('/').filter(Boolean);
    const actualFp = normalizedForCheck.split('/').slice(0, fpParts.length).join('/');
    if (actualFp && actualFp !== rule.facultyPrefix.toUpperCase()) {
      items.push({
        field: 'faculty_prefix',
        status: 'warning',
        message: `Submitted prefix "${actualFp}" differs from documented faculty prefix "${rule.facultyPrefix}" for ${rule.facultyName}. Flagged for admin review.`,
      });
    } else if (actualFp) {
      items.push({
        field: 'faculty_prefix',
        status: 'pass',
        message: `Faculty prefix "${actualFp}" matches ${rule.facultyName}.`,
      });
    }
  }

  items.push({
    field: 'identity_disclaimer',
    status: 'pending',
    message: 'Format check does NOT confirm enrollment. Identity verification requires authorized record match or admin review.',
  });
  return items;
}

/**
 * Merges static baseline department rules with live Firestore overrides by rule ID.
 * Never lets a partial Firestore edit wipe out the remaining baseline departments.
 */
export function mergeDirectoryRulesById(
  baseline: DepartmentRuleRecord[],
  overrides: DepartmentRuleRecord[]
): DepartmentRuleRecord[] {
  const map = new Map<string, DepartmentRuleRecord>();
  for (const r of baseline) {
    map.set(r.id, r);
  }
  for (const r of overrides) {
    map.set(r.id, r);
  }
  return Array.from(map.values()).sort(
    (a, b) => a.facultyName.localeCompare(b.facultyName) || a.departmentName.localeCompare(b.departmentName)
  );
}

/**
 * Computes exact factual directory counts for a university's department registry.
 */
export function summarizeUniversityDirectory(
  rules: DepartmentRuleRecord[],
  universityId?: string
): UniversityDirectorySummary {
  const scoped = universityId ? rules.filter((r) => r.universityId === universityId) : rules;
  const faculties = new Set(scoped.filter((r) => r.active !== false).map((r) => r.facultyName)).size;
  const confirmed = scoped.filter((r) => r.codeStatus === 'confirmed').length;
  const documentedHistorical = scoped.filter((r) => r.codeStatus === 'documented_historical').length;
  const alternativeHistorical = scoped.filter((r) => r.codeStatus === 'alternative_historical').length;
  const historical = scoped.filter((r) => r.codeStatus === 'historical_only').length;
  return {
    faculties,
    departments: scoped.length,
    activeDepartments: scoped.filter((r) => r.active !== false).length,
    inactiveDepartments: scoped.filter((r) => r.active === false).length,
    confirmed,
    documentedPrefixes: confirmed + documentedHistorical + alternativeHistorical + historical,
    documentedHistorical,
    alternativeHistorical,
    historical,
    noIndependentCode: scoped.filter((r) => r.codeStatus === 'no_independent_code').length,
    unconfirmed: scoped.filter((r) => r.codeStatus === 'unconfirmed').length,
  };
}

/**
 * Builds a deterministic unique university + student identity key to prevent
 * duplicate registrations across the same institution regardless of case, spaces,
 * or slash/hyphen formatting.
 */
export function buildIdentityKey(universityId: string, rawMatric: string): string {
  const cleanUniv = universityId.trim().toLowerCase().replace(/[^a-z0-9-]/g, '');
  const cleanMatric = normalizeMatricNumber(rawMatric).replace(/[^A-Z0-9]/g, '_');
  return `${cleanUniv}__${cleanMatric}`;
}

/**
 * Checks whether an email matches the institution's official domain.
 */
export function matchesInstitutionalDomain(email: string, universityDomain: string): boolean {
  const trimmedEmail = email.trim().toLowerCase();
  const trimmedDomain = universityDomain.trim().toLowerCase();
  if (!trimmedEmail.includes('@') || !trimmedDomain) return false;
  const emailDomain = trimmedEmail.split('@')[1];
  return emailDomain === trimmedDomain || emailDomain.endsWith(`.${trimmedDomain}`);
}

export interface InitialVerificationDecision {
  status: Exclude<VerificationStatus, 'unverified'>;
  rationale: string;
}

/**
 * Determines the honest initial verification state for a student submission.
 * Never fabricates a "verified" status without an authoritative source or manual approval.
 * Never rejects a student simply because their admission year is historical.
 */
export function determineInitialVerificationStatus(params: {
  university: Pick<UniversityRecord, 'verificationMode' | 'domain' | 'shortName'>;
  matricValid: boolean;
  formatStatus?: FormatValidationStatus;
  institutionalEmail?: string;
  hasDuplicateIdentity: boolean;
  studentCategory?: StudentCategory;
  admissionYear?: number | string | null;
  authoritativeRecordMatched?: boolean;
  authoritativeSourceName?: string;
}): InitialVerificationDecision {
  if (params.hasDuplicateIdentity) {
    return {
      status: 'rejected',
      rationale: 'An account with this university and matriculation number is already registered or under review.',
    };
  }

  if (params.authoritativeRecordMatched) {
    return {
      status: 'verified',
      rationale: `Identity confirmed automatically against authorized university records${
        params.authoritativeSourceName ? ` (${params.authoritativeSourceName})` : ''
      }.`,
    };
  }

  if (params.formatStatus === 'historical_verification_required') {
    const yearNote = params.admissionYear ? ` (admission year ${params.admissionYear})` : '';
    return {
      status: 'manual_review',
      rationale: `Historical student record — verification required${yearNote}. Older admission years are welcome across ${params.university.shortName}; queued for authorized administrator review.`,
    };
  }

  if (params.formatStatus === 'unconfirmed_department_code') {
    return {
      status: 'manual_review',
      rationale: `Department code pending official confirmation for ${params.university.shortName}. Your registration is saved and queued for authorized administrator review.`,
    };
  }

  if (params.formatStatus === 'no_independent_code') {
    return {
      status: 'manual_review',
      rationale: `Department has no independently assigned matriculation code for ${params.university.shortName}. Your registration is saved and queued for authorized administrator review.`,
    };
  }

  if (!params.matricValid) {
    return {
      status: 'manual_review',
      rationale: `Matriculation format could not be matched automatically for ${params.university.shortName}. Your submission is saved for authorized administrator review.`,
    };
  }

  if (params.university.verificationMode === 'authorized_api') {
    return {
      status: 'source_unavailable',
      rationale: 'Format, faculty, department, and duplicate checks passed, but no live authorized university record API is connected yet. Queued for official source sync or administrator approval.',
    };
  }

  const emailMatches =
    params.institutionalEmail
      ? matchesInstitutionalDomain(params.institutionalEmail, params.university.domain)
      : false;

  if (emailMatches) {
    return {
      status: 'pending',
      rationale:
        params.formatStatus === 'matched_historical_rule'
          ? `Automatic checks passed (format, department, duplicate check) and institutional email (@${params.university.domain}) matches as supporting evidence. Sent to administrator review for final identity approval.`
          : `Automatic checks passed (format, department, duplicate check) and institutional email (@${params.university.domain}) matches as supporting evidence. Awaiting administrator confirmation.`,
    };
  }

  if (params.formatStatus === 'matched_historical_rule') {
    return {
      status: 'manual_review',
      rationale: 'Automatic format, department, and duplicate checks passed (historical rule recognized). Because no live official university record API is connected yet, your profile is queued for administrator approval — you will be notified as soon as it is reviewed.',
    };
  }

  return {
    status: 'manual_review',
    rationale: 'Automatic format, faculty/department, admission-year, and duplicate checks passed. Because no official university student record API is connected yet, format validation alone cannot confirm enrollment — your request is in the administrator approval queue and you will receive a notification once reviewed.',
  };
}

/**
 * Masks a matriculation number for safe display in directories or logs.
 */
export function maskMatricNumber(raw: string): string {
  const clean = normalizeMatricNumber(raw);
  if (clean.length <= 4) return '••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-3)}`;
}

export const ALLOWED_STATUS_TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  unverified: ['pending', 'manual_review', 'source_unavailable'],
  pending: ['verified', 'manual_review', 'rejected', 'expired'],
  manual_review: ['verified', 'rejected', 'pending'],
  source_unavailable: ['pending', 'manual_review', 'verified', 'rejected'],
  verified: ['expired', 'rejected'],
  rejected: ['manual_review', 'pending'],
  expired: ['pending', 'manual_review'],
};

export function canTransitionVerificationStatus(
  from: VerificationStatus,
  to: VerificationStatus
): boolean {
  return ALLOWED_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}
