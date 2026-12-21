import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Database,
  Upload,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  FileSpreadsheet,
  Trash2,
  History,
  AlertTriangle,
} from 'lucide-react';
import { parseRosterCsv } from '../lib/rosterCsvUtils';

interface SourcesSummary {
  liveOfficialApiConnected: boolean;
  totalAuthorizedRecords: number;
  totalAuditEvents?: number;
  pendingManualCount: number;
  sourcesByUniversity: Record<string, { count: number; sourceNames: string[] }>;
  honestyNote: string;
}

interface ImportedRecordItem {
  id: string;
  universityId: string;
  matricNumberNormalized: string;
  fullName: string;
  faculty?: string;
  department?: string;
  admissionYear?: number;
  sourceName: string;
  importedAt: string;
  importedBy: string;
}

interface AuditLogEntry {
  id: string;
  action: string;
  actor: string;
  universityId: string;
  summary: string;
  sourceName?: string;
  createdAt: string;
}

interface OfficialSourcesPanelProps {
  getAdminToken: () => Promise<string | null>;
}

const ACTION_BADGE_LABELS: Record<string, { label: string; tone: string }> = {
  roster_import: { label: 'CSV Import', tone: 'text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/60' },
  roster_record_deleted: { label: 'Record Removed', tone: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60' },
  auto_approved: { label: 'Auto-Approved', tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60' },
  manual_approved: { label: 'Approved', tone: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60' },
  manual_rejected: { label: 'Rejected', tone: 'text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/60' },
  partial_mismatch_flagged: { label: 'Mismatch Flag', tone: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60' },
};

export const OfficialSourcesPanel: React.FC<OfficialSourcesPanelProps> = ({ getAdminToken }) => {
  const [summary, setSummary] = useState<SourcesSummary | null>(null);
  const [records, setRecords] = useState<ImportedRecordItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [activeTab, setActiveTab] = useState<'import' | 'records' | 'audit'>('import');
  const [loading, setLoading] = useState(false);

  const [universityId, setUniversityId] = useState('aau-ekpoma');
  const [sourceName, setSourceName] = useState('');
  const [csvText, setCsvText] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const parsePreview = useMemo(() => parseRosterCsv(csvText, universityId), [csvText, universityId]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const token = await getAdminToken();
      if (!token) return;
      const headers = { Authorization: `Bearer ${token}` };
      const [sumRes, recRes, auditRes] = await Promise.all([
        fetch('/api/admin/verification/sources', { headers }),
        fetch('/api/admin/verification/records', { headers }),
        fetch('/api/admin/verification/audit-logs?limit=100', { headers }),
      ]);
      if (sumRes.ok) setSummary((await sumRes.json()) as SourcesSummary);
      if (recRes.ok) {
        const recData = (await recRes.json()) as { records?: ImportedRecordItem[] };
        setRecords(Array.isArray(recData.records) ? recData.records : []);
      }
      if (auditRes.ok) {
        const auditData = (await auditRes.json()) as { logs?: AuditLogEntry[] };
        setAuditLogs(Array.isArray(auditData.logs) ? auditData.logs : []);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setFeedback(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({ ok: false, text: 'CSV file must be 2 MB or smaller.' });
      return;
    }
    try {
      const text = await file.text();
      setCsvText(text);
      setUploadedFileName(file.name);
      if (!sourceName.trim()) {
        setSourceName(file.name.replace(/\.csv$/i, '').slice(0, 120));
      }
    } catch {
      setFeedback({ ok: false, text: 'Could not read the selected CSV file.' });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!sourceName.trim()) {
      setFeedback({ ok: false, text: 'Enter an official source label before importing.' });
      return;
    }
    if (parsePreview.validRows.length === 0) {
      setFeedback({
        ok: false,
        text: 'No valid rows found. Use columns: MATRIC_NUMBER, Full Name, Faculty, Department, AdmissionYear, Email',
      });
      return;
    }

    setImportBusy(true);
    try {
      const token = await getAdminToken();
      if (!token) {
        setFeedback({ ok: false, text: 'Admin sign-in required to import official records.' });
        return;
      }
      const res = await fetch('/api/admin/verification/records/import', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          universityId,
          sourceName: sourceName.trim(),
          records: parsePreview.validRows.map((r) => ({
            matricNumber: r.matricNumber,
            fullName: r.fullName,
            faculty: r.faculty,
            department: r.department,
            admissionYear: r.admissionYear,
            institutionalEmail: r.institutionalEmail,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Import failed.' });
      } else {
        const dupNote =
          parsePreview.duplicates.length + (data.skippedDuplicatesInBatch || 0) > 0
            ? ` Skipped ${parsePreview.duplicates.length + (data.skippedDuplicatesInBatch || 0)} duplicate(s).`
            : '';
        setFeedback({
          ok: true,
          text: `Imported ${data.imported} new record(s) and updated ${data.updated} (${data.total} total).${dupNote} Exact matches will now auto-approve.`,
        });
        setCsvText('');
        setUploadedFileName(null);
        await loadAll();
      }
    } catch {
      setFeedback({ ok: false, text: 'Network error during roster import.' });
    } finally {
      setImportBusy(false);
    }
  };

  const handleDeleteRecord = async (record: ImportedRecordItem) => {
    setFeedback(null);
    try {
      const token = await getAdminToken();
      if (!token) return;
      const res = await fetch(`/api/admin/verification/records/${encodeURIComponent(record.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setFeedback({ ok: true, text: `Removed ${record.matricNumberNormalized} and recorded audit log entry.` });
        await loadAll();
      } else {
        setFeedback({ ok: false, text: 'Could not delete record.' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Network error deleting record.' });
    }
  };

  return (
    <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-[#2563EB]" />
            Official Verification Sources &amp; Authorized Roster
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Zero invented records. Automatic approval activates only on exact match against an imported authorized record.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {summary && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Live University API</p>
            <p className="font-bold text-amber-600 dark:text-amber-400 mt-0.5">
              {summary.liveOfficialApiConnected ? 'Connected' : 'Not Connected (0 APIs)'}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Authorized Records Imported</p>
            <p className="font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
              {summary.totalAuthorizedRecords}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <p className="text-[11px] text-slate-500">Pending Manual Review</p>
            <p className="font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
              {summary.pendingManualCount}
            </p>
          </div>
        </div>
      )}

      {summary?.honestyNote && (
        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{summary.honestyNote}</p>
      )}

      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('import')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
            activeTab === 'import'
              ? 'bg-[#2563EB] text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          Import CSV
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('records')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
            activeTab === 'records'
              ? 'bg-[#2563EB] text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <FileSpreadsheet className="w-3.5 h-3.5" />
          Records ({records.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
            activeTab === 'audit'
              ? 'bg-[#2563EB] text-white'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          Audit Log ({auditLogs.length})
        </button>
      </div>

      {feedback && (
        <p
          className={`text-xs flex items-center gap-1.5 ${
            feedback.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-600 dark:text-red-400'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </p>
      )}

      {activeTab === 'import' && (
        <form onSubmit={handleImport} className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <select
              aria-label="Target university for authorized roster import"
              value={universityId}
              onChange={(e) => setUniversityId(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            >
              <option value="aau-ekpoma">Ambrose Alli University (AAU)</option>
              <option value="uniben">University of Benin (UNIBEN)</option>
              <option value="unilag">University of Lagos (UNILAG)</option>
              <option value="covenant">Covenant University (CU)</option>
            </select>
            <input
              type="text"
              aria-label="Official source label"
              value={sourceName}
              onChange={(e) => setSourceName(e.target.value)}
              placeholder="Official source label (e.g. AAU Registrar CSV 2026)"
              className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
              aria-label="Upload official CSV roster file"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#2563EB]" />
              Upload .CSV File
            </button>
            {uploadedFileName && (
              <span className="text-[11px] text-slate-600 dark:text-slate-300">
                Loaded: <span className="font-semibold">{uploadedFileName}</span>
              </span>
            )}
          </div>

          <textarea
            rows={4}
            aria-label="Paste CSV roster lines"
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            placeholder="matricNumber,fullName,faculty,department,admissionYear,institutionalEmail"
            className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
          />

          {csvText.trim().length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3 space-y-2 text-[11px]">
              <div className="flex flex-wrap gap-3 font-semibold">
                <span className="text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {parsePreview.validRows.length} valid
                </span>
                <span className="text-amber-700 dark:text-amber-300 tabular-nums">
                  {parsePreview.duplicates.length} duplicate(s)
                </span>
                <span className="text-red-600 dark:text-red-400 tabular-nums">
                  {parsePreview.errors.length} error(s)
                </span>
                {parsePreview.headerDetected && (
                  <span className="text-slate-500 dark:text-slate-400">Header row detected</span>
                )}
              </div>

              {parsePreview.duplicates.length > 0 && (
                <div className="text-amber-700 dark:text-amber-300 space-y-0.5">
                  {parsePreview.duplicates.slice(0, 3).map((d) => (
                    <p key={`${d.lineNumber}-${d.matricNormalized}`}>
                      Line {d.lineNumber}: {d.reason}
                    </p>
                  ))}
                </div>
              )}

              {parsePreview.errors.length > 0 && (
                <div className="text-red-600 dark:text-red-400 space-y-0.5">
                  {parsePreview.errors.slice(0, 3).map((err) => (
                    <p key={err.lineNumber}>
                      Line {err.lineNumber}: {err.reason}
                    </p>
                  ))}
                </div>
              )}

              {parsePreview.validRows.some((r) => r.warnings.length > 0) && (
                <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>
                    Some rows have non-canonical faculty/department labels; exact matching will require submitted student records to match verbatim.
                  </span>
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={importBusy || parsePreview.validRows.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            {importBusy
              ? 'Importing…'
              : `Import ${parsePreview.validRows.length > 0 ? parsePreview.validRows.length : ''} Authorized Record${
                  parsePreview.validRows.length === 1 ? '' : 's'
                }`}
          </button>
        </form>
      )}

      {activeTab === 'records' && (
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {records.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              No authorized university records imported yet.
            </p>
          ) : (
            records.map((rec) => (
              <div
                key={rec.id}
                className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                    {rec.matricNumberNormalized} · {rec.fullName}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {[rec.faculty, rec.department, rec.admissionYear].filter(Boolean).join(' · ')} — {rec.sourceName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDeleteRecord(rec)}
                  aria-label={`Remove authorized record ${rec.matricNumberNormalized}`}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'audit' && (
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {auditLogs.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
              No verification audit events recorded yet.
            </p>
          ) : (
            auditLogs.map((entry) => {
              const badge = ACTION_BADGE_LABELS[entry.action] || {
                label: entry.action,
                tone: 'text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800',
              };
              return (
                <div
                  key={entry.id}
                  className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 text-xs space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${badge.tone}`}>
                      {badge.label}
                    </span>
                    <span className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-slate-800 dark:text-slate-200 leading-snug">{entry.summary}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Actor: {entry.actor} · University: {entry.universityId}
                  </p>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
};
