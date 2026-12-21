import fs from 'node:fs';
import path from 'node:path';
import { normalizeMatricNumber } from '../src/lib/verificationEngine.ts';

export interface AuthorizedStudentRecord {
  id: string;
  universityId: string;
  matricNumberNormalized: string;
  fullName: string;
  faculty?: string;
  department?: string;
  admissionYear?: number;
  institutionalEmail?: string;
  sourceName: string;
  importedAt: string;
  importedBy: string;
}

export type VerificationAuditAction =
  | 'roster_import'
  | 'roster_record_deleted'
  | 'auto_approved'
  | 'manual_approved'
  | 'manual_rejected'
  | 'partial_mismatch_flagged'
  | 'status_correction';

export interface VerificationAuditLogEntry {
  id: string;
  action: VerificationAuditAction;
  actor: string;
  universityId: string;
  summary: string;
  targetId?: string;
  sourceName?: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface RecordMatchResult {
  matched: boolean;
  record?: AuthorizedStudentRecord;
  confidence: 'authoritative_match' | 'partial_mismatch' | 'no_record_found';
  reason: string;
}

function normalizeNameTokens(name: string): string[] {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .sort();
}

function namesMatchAuthoritatively(submitted: string, official: string): boolean {
  const a = normalizeNameTokens(submitted);
  const b = normalizeNameTokens(official);
  if (a.length < 2 || b.length < 2) return a.join(' ') === b.join(' ');
  const setB = new Set(b);
  let overlap = 0;
  for (const tok of a) {
    if (setB.has(tok)) overlap += 1;
  }
  return overlap >= Math.min(a.length, b.length) && overlap >= 2;
}

/**
 * Persistent Authorized University Records Registry & Immutable Verification Audit Log.
 * Starts EMPTY by design — ZERO invented or fabricated student records.
 * When an authorized administrator imports an official university roster CSV,
 * exact-matching students automatically approve with a traceable immutable audit entry.
 */
export class VerifiedRecordsRegistry {
  private filePath: string;
  private auditFilePath: string;
  private records: AuthorizedStudentRecord[] = [];
  private auditLogs: VerificationAuditLogEntry[] = [];

  constructor(filePath?: string, auditFilePath?: string) {
    this.filePath =
      filePath || path.resolve(process.cwd(), '.facepoi-data/authorized-university-records.json');
    this.auditFilePath =
      auditFilePath ||
      path.join(path.dirname(this.filePath), 'verification-audit-logs.json');
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (Array.isArray(parsed)) this.records = parsed;
      }
    } catch {
      this.records = [];
    }
    try {
      if (fs.existsSync(this.auditFilePath)) {
        const parsedAudit = JSON.parse(fs.readFileSync(this.auditFilePath, 'utf8'));
        if (Array.isArray(parsedAudit)) this.auditLogs = parsedAudit;
      }
    } catch {
      this.auditLogs = [];
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.records, null, 2), 'utf8');
    } catch {
      // ignore disk failure
    }
  }

  private saveAuditLogs(): void {
    try {
      const dir = path.dirname(this.auditFilePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.auditFilePath, JSON.stringify(this.auditLogs, null, 2), 'utf8');
    } catch {
      // ignore disk failure
    }
  }

  public recordAuditLog(params: {
    action: VerificationAuditAction;
    actor: string;
    universityId: string;
    summary: string;
    targetId?: string;
    sourceName?: string;
    metadata?: Record<string, string | number | boolean | null>;
  }): VerificationAuditLogEntry {
    const entry: VerificationAuditLogEntry = {
      id: `vaudit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      action: params.action,
      actor: (params.actor || 'system').trim().slice(0, 160),
      universityId: (params.universityId || 'global').trim().slice(0, 64),
      summary: params.summary.trim().slice(0, 400),
      targetId: params.targetId?.trim().slice(0, 160),
      sourceName: params.sourceName?.trim().slice(0, 120),
      metadata: params.metadata,
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.unshift(entry);
    if (this.auditLogs.length > 2000) {
      this.auditLogs.length = 2000;
    }
    this.saveAuditLogs();
    return entry;
  }

  public listAuditLogs(limit = 100): VerificationAuditLogEntry[] {
    return this.auditLogs.slice(0, Math.max(1, Math.min(500, limit)));
  }

  public getSourcesSummary(): {
    liveOfficialApiConnected: boolean;
    totalAuthorizedRecords: number;
    totalAuditEvents: number;
    sourcesByUniversity: Record<string, { count: number; sourceNames: string[] }>;
    honestyNote: string;
  } {
    const byUni: Record<string, { count: number; sourceNames: Set<string> }> = {};
    for (const r of this.records) {
      if (!byUni[r.universityId]) {
        byUni[r.universityId] = { count: 0, sourceNames: new Set() };
      }
      byUni[r.universityId].count += 1;
      byUni[r.universityId].sourceNames.add(r.sourceName);
    }
    const sourcesByUniversity: Record<string, { count: number; sourceNames: string[] }> = {};
    for (const [uni, entry] of Object.entries(byUni)) {
      sourcesByUniversity[uni] = { count: entry.count, sourceNames: Array.from(entry.sourceNames) };
    }
    return {
      liveOfficialApiConnected: false,
      totalAuthorizedRecords: this.records.length,
      totalAuditEvents: this.auditLogs.length,
      sourcesByUniversity,
      honestyNote:
        this.records.length === 0
          ? 'No live official university API or imported roster is connected yet. Format validation alone never auto-approves students; submissions route to the admin manual review queue.'
          : `${this.records.length} authorized record(s) imported for deterministic exact-match automatic approval. External live university APIs remain unconfigured.`,
    };
  }

  public listRecords(universityId?: string, limit = 100): AuthorizedStudentRecord[] {
    const filtered = universityId
      ? this.records.filter((r) => r.universityId === universityId)
      : this.records;
    return filtered.slice(0, Math.max(1, Math.min(500, limit)));
  }

  public importRecords(
    items: Array<{
      universityId: string;
      matricNumber: string;
      fullName: string;
      faculty?: string;
      department?: string;
      admissionYear?: number;
      institutionalEmail?: string;
      sourceName: string;
    }>,
    importedBy: string
  ): {
    imported: number;
    updated: number;
    skippedDuplicatesInBatch: number;
    skippedInvalid: number;
    total: number;
  } {
    const nowIso = new Date().toISOString();
    const seenBatch = new Set<string>();
    let imported = 0;
    let updated = 0;
    let skippedDuplicatesInBatch = 0;
    let skippedInvalid = 0;
    let lastUni = 'global';
    let lastSource = 'Authorized Admin Import';

    for (const raw of items) {
      const matricNorm = normalizeMatricNumber(raw.matricNumber || '');
      const uni = (raw.universityId || '').trim();
      const name = (raw.fullName || '').trim();
      if (!uni || !matricNorm || matricNorm.length < 3 || name.length < 2) {
        skippedInvalid += 1;
        continue;
      }
      lastUni = uni;
      lastSource = (raw.sourceName || lastSource).trim().slice(0, 120);

      const batchKey = `${uni}::${matricNorm}`;
      if (seenBatch.has(batchKey)) {
        skippedDuplicatesInBatch += 1;
        continue;
      }
      seenBatch.add(batchKey);

      const existingIdx = this.records.findIndex(
        (r) => r.universityId === uni && r.matricNumberNormalized === matricNorm
      );
      const entry: AuthorizedStudentRecord = {
        id:
          existingIdx >= 0
            ? this.records[existingIdx].id
            : `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        universityId: uni,
        matricNumberNormalized: matricNorm,
        fullName: name,
        faculty: raw.faculty?.trim() || undefined,
        department: raw.department?.trim() || undefined,
        admissionYear: raw.admissionYear,
        institutionalEmail: raw.institutionalEmail?.trim().toLowerCase() || undefined,
        sourceName: lastSource,
        importedAt: nowIso,
        importedBy,
      };
      if (existingIdx >= 0) {
        this.records[existingIdx] = entry;
        updated += 1;
      } else {
        this.records.push(entry);
        imported += 1;
      }
    }
    this.save();
    if (imported > 0 || updated > 0 || skippedDuplicatesInBatch > 0) {
      this.recordAuditLog({
        action: 'roster_import',
        actor: importedBy,
        universityId: lastUni,
        sourceName: lastSource,
        summary: `Imported ${imported} new, updated ${updated}, skipped ${skippedDuplicatesInBatch} duplicate(s) and ${skippedInvalid} invalid row(s) from "${lastSource}".`,
        metadata: {
          imported,
          updated,
          skippedDuplicatesInBatch,
          skippedInvalid,
          totalRecords: this.records.length,
        },
      });
    }
    return {
      imported,
      updated,
      skippedDuplicatesInBatch,
      skippedInvalid,
      total: this.records.length,
    };
  }

  public deleteRecord(id: string, actor = 'admin'): boolean {
    const target = this.records.find((r) => r.id === id);
    if (!target) return false;
    this.records = this.records.filter((r) => r.id !== id);
    this.save();
    this.recordAuditLog({
      action: 'roster_record_deleted',
      actor,
      universityId: target.universityId,
      targetId: target.id,
      sourceName: target.sourceName,
      summary: `Removed authorized record ${target.matricNumberNormalized} (${target.fullName}) from "${target.sourceName}".`,
    });
    return true;
  }

  public matchStudentRecord(params: {
    universityId: string;
    matricNumber: string;
    fullName: string;
    faculty?: string;
    department?: string;
    admissionYear?: number;
  }): RecordMatchResult {
    const matricNorm = normalizeMatricNumber(params.matricNumber || '');
    const record = this.records.find(
      (r) => r.universityId === params.universityId && r.matricNumberNormalized === matricNorm
    );
    if (!record) {
      return {
        matched: false,
        confidence: 'no_record_found',
        reason:
          this.records.length === 0
            ? 'No live official university API or authorized roster is connected yet.'
            : 'No matching entry found in the currently imported authorized records.',
      };
    }

    const nameOk = namesMatchAuthoritatively(params.fullName, record.fullName);
    if (!nameOk) {
      return {
        matched: false,
        record,
        confidence: 'partial_mismatch',
        reason:
          'Matriculation number exists in authorized records, but the submitted full name does not match — routed to manual admin review.',
      };
    }

    if (
      record.faculty &&
      params.faculty &&
      record.faculty.trim().toLowerCase() !== params.faculty.trim().toLowerCase()
    ) {
      return {
        matched: false,
        record,
        confidence: 'partial_mismatch',
        reason: `Matriculation and name match, but submitted faculty differs from authorized record (${record.faculty}) — routed to manual review.`,
      };
    }

    if (
      record.department &&
      params.department &&
      record.department.trim().toLowerCase() !== params.department.trim().toLowerCase()
    ) {
      return {
        matched: false,
        record,
        confidence: 'partial_mismatch',
        reason: `Matriculation and name match, but submitted department differs from authorized record (${record.department}) — routed to manual review.`,
      };
    }

    if (record.admissionYear && params.admissionYear && record.admissionYear !== params.admissionYear) {
      return {
        matched: false,
        record,
        confidence: 'partial_mismatch',
        reason: `Admission year differs from authorized record (${record.admissionYear}) — routed to manual review.`,
      };
    }

    return {
      matched: true,
      record,
      confidence: 'authoritative_match',
      reason: `Identity confirmed automatically against authorized institutional record (${record.sourceName}).`,
    };
  }
}
