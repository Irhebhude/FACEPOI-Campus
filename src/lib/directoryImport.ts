import type {
  DepartmentCodeStatus,
  DepartmentRuleRecord,
  HistoricalMatricPattern,
  YearFormatMode,
} from './types';
import {
  buildCanonicalRulePattern,
  buildRuleExample,
  isSafeRegexPattern,
  slugifyDirectoryId,
} from './verificationEngine';

export interface ParsedImportRow {
  rowNumber: number;
  valid: boolean;
  record?: DepartmentRuleRecord;
  errors: string[];
  warnings: string[];
}

export interface DirectoryImportResult {
  rows: ParsedImportRow[];
  validRecords: DepartmentRuleRecord[];
  errorCount: number;
  warningCount: number;
}

const VALID_STATUSES: DepartmentCodeStatus[] = [
  'confirmed',
  'documented_historical',
  'alternative_historical',
  'unconfirmed',
  'historical_only',
  'no_independent_code',
];
const VALID_YEAR_MODES: YearFormatMode[] = ['2_digit', '4_digit', 'both'];

function getField(row: Record<string, unknown>, keys: string[]): string {
  const lowerMap = new Map<string, unknown>();
  for (const [k, v] of Object.entries(row)) {
    lowerMap.set(k.trim().toLowerCase().replace(/[\s\-_]+/g, ''), v);
  }
  for (const k of keys) {
    const val = lowerMap.get(k.toLowerCase().replace(/[\s\-_]+/g, ''));
    if (val !== undefined && val !== null) return String(val).trim();
  }
  return '';
}

function parseHistoricalPatterns(raw: string): { items: HistoricalMatricPattern[]; warnings: string[] } {
  const warnings: string[] = [];
  if (!raw.trim()) return { items: [], warnings };
  const items: HistoricalMatricPattern[] = [];
  for (const chunk of raw.split(';')) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const [label, pattern, example] = trimmed.split('|').map((s) => (s || '').trim());
    if (!label || !pattern) {
      warnings.push(`Skipped malformed historical pattern "${trimmed.slice(0, 40)}" (use Label|Regex|Example).`);
      continue;
    }
    if (!isSafeRegexPattern(pattern)) {
      warnings.push(`Skipped invalid or unsafe historical regex for "${label}".`);
      continue;
    }
    items.push({ label: label.slice(0, 80), pattern, example: (example || '').slice(0, 60) });
  }
  return { items, warnings };
}

/**
 * Validates raw spreadsheet / CSV row objects into central DepartmentRuleRecord items.
 * Never invents missing department codes: blank codes automatically become 'unconfirmed'.
 */
export function validateDirectoryImportRows(
  rawRows: Record<string, unknown>[],
  defaultUniversityId: string
): DirectoryImportResult {
  const rows: ParsedImportRow[] = [];
  const validRecords: DepartmentRuleRecord[] = [];
  const seenIds = new Set<string>();
  let errorCount = 0;
  let warningCount = 0;

  rawRows.forEach((raw, index) => {
    const rowNumber = index + 2; // 1-indexed + header row
    const errors: string[] = [];
    const warnings: string[] = [];

    const universityId = (
      getField(raw, ['universityId', 'university_id', 'uniId', 'institutionId']) || defaultUniversityId
    )
      .toLowerCase()
      .replace(/[^a-z0-9\-]/g, '');
    const facultyName = getField(raw, ['facultyName', 'faculty', 'school', 'college']);
    const departmentName = getField(raw, ['departmentName', 'department', 'dept', 'programme', 'program']);
    const facultyPrefix = getField(raw, ['facultyPrefix', 'facultyCode', 'prefix']).toUpperCase();
    const deptCode = getField(raw, ['deptCode', 'departmentCode', 'code']).toUpperCase();
    const statusRaw = (getField(raw, ['codeStatus', 'status']) || '').toLowerCase();
    const yearRaw = (getField(raw, ['yearFormats', 'yearFormat', 'yearMode']) || 'both').toLowerCase();
    const serialRaw = getField(raw, ['serialDigits', 'serialLength', 'digits']);
    const customPattern = getField(raw, ['pattern', 'regex', 'matricPattern']);
    const exampleRaw = getField(raw, ['example', 'sample', 'matricExample']);
    const sourceNote = getField(raw, ['sourceNote', 'source', 'notes']);
    const verificationSourceUrl = getField(raw, ['verificationSourceUrl', 'sourceUrl', 'url']);
    const verifiedAt = getField(raw, ['verifiedAt', 'verificationDate', 'confirmedDate']);
    const verifiedBy = getField(raw, ['verifiedBy', 'approvedBy']);
    const applicableYears = getField(raw, ['applicableYears', 'years', 'cohortYears']);
    const activeRaw = getField(raw, ['active', 'enabled']).toLowerCase();
    const historicalRaw = getField(raw, ['historicalPatterns', 'historical']);

    if (!universityId) errors.push('Missing universityId.');
    if (!facultyName || facultyName.length < 2) errors.push('Missing facultyName.');
    if (!departmentName || departmentName.length < 2) errors.push('Missing departmentName.');

    let codeStatus: DepartmentCodeStatus = VALID_STATUSES.includes(statusRaw as DepartmentCodeStatus)
      ? (statusRaw as DepartmentCodeStatus)
      : facultyPrefix && deptCode
        ? 'confirmed'
        : 'unconfirmed';

    if (codeStatus === 'confirmed' && (!facultyPrefix || !deptCode) && !customPattern) {
      codeStatus = 'unconfirmed';
      warnings.push('Marked "unconfirmed" because facultyPrefix/deptCode or custom regex pattern is missing.');
    }

    const yearFormats: YearFormatMode = VALID_YEAR_MODES.includes(yearRaw as YearFormatMode)
      ? (yearRaw as YearFormatMode)
      : 'both';

    const serialDigitsNum = serialRaw ? Number(serialRaw) : codeStatus === 'confirmed' ? 5 : 0;
    const serialDigits = Number.isInteger(serialDigitsNum) && serialDigitsNum >= 0 && serialDigitsNum <= 12
      ? serialDigitsNum
      : 0;
    if (serialRaw && (Number.isNaN(serialDigitsNum) || serialDigitsNum < 0 || serialDigitsNum > 12)) {
      warnings.push(`Invalid serialDigits "${serialRaw}"; reset to ${serialDigits}.`);
    }

    const isDocPrefix =
      codeStatus === 'confirmed' ||
      codeStatus === 'documented_historical' ||
      codeStatus === 'alternative_historical';
    let pattern = customPattern;
    if (pattern && !isSafeRegexPattern(pattern)) {
      errors.push('Invalid or unsafe regex pattern.');
      pattern = '';
    } else if (!pattern && isDocPrefix && facultyPrefix && deptCode) {
      pattern =
        buildCanonicalRulePattern({
          facultyPrefix,
          deptCode,
          yearFormats,
          serialDigits: serialDigits || 5,
          ...(codeStatus !== 'confirmed' ? { serialDigitsMin: 3, serialDigitsMax: 6 } : {}),
        }) || '';
    }

    let example = exampleRaw;
    if (!example && isDocPrefix && facultyPrefix && deptCode) {
      example = buildRuleExample({
        facultyPrefix,
        deptCode,
        yearFormats,
        serialDigits: serialDigits || 5,
        sampleYear: '23',
      });
    }

    const { items: historicalPatterns, warnings: histWarnings } = parseHistoricalPatterns(historicalRaw);
    warnings.push(...histWarnings);

    const id = slugifyDirectoryId(facultyName || 'unknown', departmentName || `row-${rowNumber}`);
    if (facultyName && departmentName && seenIds.has(id)) {
      errors.push(`Duplicate faculty/department row in import batch (${id}).`);
    }
    seenIds.add(id);

    if (errors.length > 0) {
      errorCount += 1;
      warningCount += warnings.length;
      rows.push({ rowNumber, valid: false, errors, warnings });
      return;
    }

    const isActive = activeRaw === 'false' || activeRaw === '0' || activeRaw === 'no' ? false : true;
    const hasIndependentCode = codeStatus !== 'no_independent_code';
    const record: DepartmentRuleRecord = {
      id,
      universityId,
      facultyName: facultyName.slice(0, 140),
      facultyPrefix: facultyPrefix.slice(0, 24),
      departmentName: departmentName.slice(0, 140),
      deptCode: deptCode.slice(0, 24),
      codeStatus,
      hasIndependentCode,
      ...(applicableYears ? { applicableYears: applicableYears.slice(0, 80) } : {}),
      ...(pattern ? { pattern: pattern.slice(0, 220) } : {}),
      ...(example ? { example: example.slice(0, 80) } : {}),
      ...(historicalPatterns.length ? { historicalPatterns } : {}),
      yearFormats,
      serialDigits,
      ...(sourceNote ? { sourceNote: sourceNote.slice(0, 400) } : {}),
      ...(verificationSourceUrl && /^https?:\/\//i.test(verificationSourceUrl)
        ? { verificationSourceUrl: verificationSourceUrl.slice(0, 300) }
        : {}),
      ...(verifiedAt ? { verifiedAt: verifiedAt.slice(0, 40) } : {}),
      ...(verifiedBy ? { verifiedBy: verifiedBy.slice(0, 160) } : {}),
      active: isActive,
    };

    warningCount += warnings.length;
    validRecords.push(record);
    rows.push({ rowNumber, valid: true, record, errors: [], warnings });
  });

  return { rows, validRecords, errorCount, warningCount };
}

/**
 * Generates an official CSV import template anchored on the confirmed AAU FMS/BAF reference.
 */
export function buildDirectoryCsvTemplate(universityId = 'aau-ekpoma'): string {
  const header =
    'universityId,facultyName,facultyPrefix,departmentName,deptCode,codeStatus,applicableYears,yearFormats,serialDigits,example,pattern,historicalPatterns,sourceNote,verificationSourceUrl,verifiedAt';
  const confirmedRow = `${universityId},"Management Sciences",FMS,"Banking and Finance",BAF,confirmed,"2023–present",both,5,"FMS/BAF/23/87899","^FMS\\/BAF\\/(\\d{2}|19\\d{2}|20\\d{2})\\/(\\d{5})$","","Confirmed current AAU reference format supplied by founder.","https://aauekpoma.edu.ng/reinstatement-of-studentship/","2026-12-20"`;
  const documentedRow = `${universityId},"Social Sciences",FSS,"Political Science",POL,documented_historical,"Historical & active cohorts",both,5,"FSS/POL/23/12345","","","Documented historical prefix from official AAU notices.","https://aauekpoma.edu.ng/reinstatement-of-studentship/","2026-12-20"`;
  return [header, confirmedRow, documentedRow].join('\n');
}
