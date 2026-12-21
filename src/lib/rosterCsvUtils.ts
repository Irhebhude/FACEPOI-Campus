import { INITIAL_UNIVERSITIES } from '../data/universities';
import { normalizeMatricNumber } from './verificationEngine';

export interface ParsedRosterRow {
  lineNumber: number;
  matricNumber: string;
  matricNormalized: string;
  fullName: string;
  faculty?: string;
  department?: string;
  admissionYear?: number;
  institutionalEmail?: string;
  facultyMatched: boolean;
  departmentMatched: boolean;
  warnings: string[];
}

export interface RosterRowError {
  lineNumber: number;
  rawLine: string;
  reason: string;
}

export interface RosterDuplicateEntry {
  lineNumber: number;
  matricNormalized: string;
  firstSeenLine: number;
  reason: string;
}

export interface RosterCsvParseResult {
  headerDetected: boolean;
  totalDataLines: number;
  validRows: ParsedRosterRow[];
  duplicates: RosterDuplicateEntry[];
  errors: RosterRowError[];
}

/**
 * RFC-4180 compliant single-line CSV field splitter supporting quoted commas & escaped quotes ("").
 */
export function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

const HEADER_TOKENS = new Set([
  'matric',
  'matricnumber',
  'matric_number',
  'matricno',
  'matriculationnumber',
  'regno',
  'registrationnumber',
]);

function looksLikeHeader(fields: string[]): boolean {
  if (fields.length === 0) return false;
  const first = fields[0].toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (HEADER_TOKENS.has(first)) return true;
  const second = (fields[1] || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return first.includes('matric') && (second.includes('name') || second.includes('student'));
}

function buildColumnMap(headerFields: string[]): {
  matricIdx: number;
  nameIdx: number;
  facultyIdx: number;
  departmentIdx: number;
  yearIdx: number;
  emailIdx: number;
} {
  const norm = headerFields.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const findIdx = (patterns: string[], fallback: number): number => {
    const found = norm.findIndex((col) => patterns.some((p) => col.includes(p)));
    return found >= 0 ? found : fallback;
  };
  return {
    matricIdx: findIdx(['matric', 'regno', 'registration'], 0),
    nameIdx: findIdx(['fullname', 'studentname', 'name'], 1),
    facultyIdx: findIdx(['faculty', 'college', 'school'], 2),
    departmentIdx: findIdx(['department', 'dept', 'programme', 'program'], 3),
    yearIdx: findIdx(['admissionyear', 'entryyear', 'year', 'session'], 4),
    emailIdx: findIdx(['email', 'mail'], 5),
  };
}

function resolveCanonicalFacultyDept(
  universityId: string,
  facultyInput?: string,
  departmentInput?: string
): {
  faculty?: string;
  department?: string;
  facultyMatched: boolean;
  departmentMatched: boolean;
  warnings: string[];
} {
  const warnings: string[] = [];
  const uni = INITIAL_UNIVERSITIES.find((u) => u.id === universityId);
  const facTrim = facultyInput?.trim();
  const deptTrim = departmentInput?.trim();

  if (!uni || !uni.facultyDepartments || uni.facultyDepartments.length === 0) {
    return {
      faculty: facTrim || undefined,
      department: deptTrim || undefined,
      facultyMatched: Boolean(facTrim),
      departmentMatched: Boolean(deptTrim),
      warnings,
    };
  }

  let matchedFac = facTrim
    ? uni.facultyDepartments.find((f) => f.name.toLowerCase() === facTrim.toLowerCase())
    : undefined;
  let matchedDept: string | undefined;

  if (deptTrim) {
    const searchPool = matchedFac ? [matchedFac] : uni.facultyDepartments;
    for (const f of searchPool) {
      const hit = f.departments.find((d) => d.toLowerCase() === deptTrim.toLowerCase());
      if (hit) {
        matchedDept = hit;
        if (!matchedFac) matchedFac = f;
        break;
      }
    }
  }

  if (facTrim && !matchedFac) {
    warnings.push(`Faculty "${facTrim}" does not match a standard ${uni.shortName} faculty name.`);
  }
  if (deptTrim && !matchedDept) {
    warnings.push(`Department "${deptTrim}" does not match a standard ${uni.shortName} department name.`);
  }

  return {
    faculty: matchedFac?.name || facTrim || undefined,
    department: matchedDept || deptTrim || undefined,
    facultyMatched: Boolean(matchedFac),
    departmentMatched: Boolean(matchedDept),
    warnings,
  };
}

/**
 * Parses and validates an authorized university student roster CSV (file upload or pasted text).
 * Detects header rows, quoted commas, intra-file duplicate matriculation numbers, invalid years,
 * malformed emails, and maps faculty/department names canonically where possible.
 */
export function parseRosterCsv(csvText: string, universityId: string): RosterCsvParseResult {
  const stripped = csvText.replace(/^\uFEFF/, '');
  const rawLines = stripped.split(/\r?\n/);

  const nonEmpty: Array<{ lineNumber: number; text: string }> = [];
  rawLines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.length > 0) nonEmpty.push({ lineNumber: idx + 1, text: trimmed });
  });

  if (nonEmpty.length === 0) {
    return { headerDetected: false, totalDataLines: 0, validRows: [], duplicates: [], errors: [] };
  }

  const firstFields = splitCsvLine(nonEmpty[0].text);
  const headerDetected = looksLikeHeader(firstFields);
  const colMap = headerDetected
    ? buildColumnMap(firstFields)
    : { matricIdx: 0, nameIdx: 1, facultyIdx: 2, departmentIdx: 3, yearIdx: 4, emailIdx: 5 };

  const dataLines = headerDetected ? nonEmpty.slice(1) : nonEmpty;
  const seenMatricLine = new Map<string, number>();

  const validRows: ParsedRosterRow[] = [];
  const duplicates: RosterDuplicateEntry[] = [];
  const errors: RosterRowError[] = [];

  for (const item of dataLines) {
    const fields = splitCsvLine(item.text);
    const matricNumber = (fields[colMap.matricIdx] || '').trim();
    const fullName = (fields[colMap.nameIdx] || '').trim();
    const facultyRaw = colMap.facultyIdx < fields.length ? fields[colMap.facultyIdx] : '';
    const deptRaw = colMap.departmentIdx < fields.length ? fields[colMap.departmentIdx] : '';
    const yearRaw = colMap.yearIdx < fields.length ? fields[colMap.yearIdx] : '';
    const emailRaw = colMap.emailIdx < fields.length ? fields[colMap.emailIdx] : '';

    if (!matricNumber || matricNumber.length < 3 || matricNumber.length > 64) {
      errors.push({
        lineNumber: item.lineNumber,
        rawLine: item.text.slice(0, 140),
        reason: 'Missing or invalid matriculation number (must be 3–64 characters).',
      });
      continue;
    }

    if (!fullName || fullName.length < 2 || fullName.length > 120) {
      errors.push({
        lineNumber: item.lineNumber,
        rawLine: item.text.slice(0, 140),
        reason: 'Missing or invalid student full name (must be 2–120 characters).',
      });
      continue;
    }

    const matricNormalized = normalizeMatricNumber(matricNumber);
    const prevLine = seenMatricLine.get(matricNormalized);
    if (prevLine !== undefined) {
      duplicates.push({
        lineNumber: item.lineNumber,
        matricNormalized,
        firstSeenLine: prevLine,
        reason: `Duplicate matriculation number "${matricNormalized}" already appears on line ${prevLine}.`,
      });
      continue;
    }
    seenMatricLine.set(matricNormalized, item.lineNumber);

    const warnings: string[] = [];
    let admissionYear: number | undefined;
    if (yearRaw && yearRaw.trim().length > 0) {
      const yearMatch = yearRaw.match(/(19\d{2}|20\d{2}|2100)/);
      const parsedYear = yearMatch ? Number.parseInt(yearMatch[1], 10) : Number.parseInt(yearRaw, 10);
      if (!Number.isFinite(parsedYear) || parsedYear < 1950 || parsedYear > 2100) {
        errors.push({
          lineNumber: item.lineNumber,
          rawLine: item.text.slice(0, 140),
          reason: `Invalid admission year "${yearRaw}" (expected 1950–2100).`,
        });
        continue;
      }
      admissionYear = parsedYear;
    }

    let institutionalEmail: string | undefined;
    if (emailRaw && emailRaw.trim().length > 0) {
      const lower = emailRaw.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lower)) {
        warnings.push(`Ignored malformed email "${emailRaw}".`);
      } else {
        institutionalEmail = lower;
      }
    }

    const mapped = resolveCanonicalFacultyDept(universityId, facultyRaw, deptRaw);
    warnings.push(...mapped.warnings);

    validRows.push({
      lineNumber: item.lineNumber,
      matricNumber,
      matricNormalized,
      fullName,
      faculty: mapped.faculty,
      department: mapped.department,
      admissionYear,
      institutionalEmail,
      facultyMatched: mapped.facultyMatched,
      departmentMatched: mapped.departmentMatched,
      warnings,
    });
  }

  return {
    headerDetected,
    totalDataLines: dataLines.length,
    validRows,
    duplicates,
    errors,
  };
}
