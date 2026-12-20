import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  History,
  Loader2,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AdminAuditLogRecord,
  DepartmentCodeStatus,
  DepartmentRuleRecord,
  FacultyDirectoryRecord,
  UniversityRecord,
  YearFormatMode,
} from '../lib/types';
import {
  buildCanonicalRulePattern,
  buildRuleExample,
  isSafeRegexPattern,
  slugifyDirectoryId,
  summarizeUniversityDirectory,
  validateMatricForDepartment,
} from '../lib/verificationEngine';
import {
  buildDirectoryCsvTemplate,
  validateDirectoryImportRows,
  type DirectoryImportResult,
} from '../lib/directoryImport';

interface UniversityDirectoryAdminProps {
  universities: UniversityRecord[];
  departmentRulesByUniversity: Record<string, DepartmentRuleRecord[]>;
  facultiesByUniversity: Record<string, FacultyDirectoryRecord[]>;
  auditLogs: AdminAuditLogRecord[];
  getAdminToken: () => Promise<string | null>;
  onSelectDirectoryUniversity: (uniId: string) => void;
  onSaveDepartmentRule: (rule: DepartmentRuleRecord) => Promise<void>;
  onToggleDepartmentActive: (rule: DepartmentRuleRecord, nextActive: boolean) => Promise<void>;
  onVerifyDepartmentRule: (rule: DepartmentRuleRecord, sourceUrl?: string) => Promise<void>;
  onSaveFacultyRecord: (faculty: FacultyDirectoryRecord) => Promise<void>;
  onDeleteDepartmentRule: (uniId: string, deptId: string) => Promise<void>;
  onBulkImportRules: (rules: DepartmentRuleRecord[]) => Promise<number>;
  onSeedAauBaseline: () => Promise<number>;
  onUpdateUniversity: (u: UniversityRecord) => Promise<void>;
}

const MAX_IMPORT_BYTES = 1_500_000;
const MAX_IMPORT_ROWS = 500;

export function UniversityDirectoryAdmin({
  universities,
  departmentRulesByUniversity,
  facultiesByUniversity,
  auditLogs,
  getAdminToken,
  onSelectDirectoryUniversity,
  onSaveDepartmentRule,
  onToggleDepartmentActive,
  onVerifyDepartmentRule,
  onSaveFacultyRecord,
  onDeleteDepartmentRule,
  onBulkImportRules,
  onSeedAauBaseline,
  onUpdateUniversity,
}: UniversityDirectoryAdminProps) {
  const [selectedUniId, setSelectedUniId] = useState<string>('aau-ekpoma');
  const [subTab, setSubTab] = useState<'departments' | 'faculties' | 'audit'>('departments');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'inactive' | DepartmentCodeStatus>('all');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Add / Edit Rule Form
  const [showForm, setShowForm] = useState(false);
  const [facultyName, setFacultyName] = useState('');
  const [facultyPrefix, setFacultyPrefix] = useState('');
  const [departmentName, setDepartmentName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [codeStatus, setCodeStatus] = useState<DepartmentCodeStatus>('unconfirmed');
  const [yearFormats, setYearFormats] = useState<YearFormatMode>('both');
  const [serialDigits, setSerialDigits] = useState('5');
  const [customPattern, setCustomPattern] = useState('');
  const [example, setExample] = useState('');
  const [historicalRaw, setHistoricalRaw] = useState('');
  const [sourceNote, setSourceNote] = useState('');
  const [applicableYears, setApplicableYears] = useState('');
  const [verificationSourceUrl, setVerificationSourceUrl] = useState('');
  const [verifiedAt, setVerifiedAt] = useState('');
  const [editingActive, setEditingActive] = useState(true);
  const [testMatric, setTestMatric] = useState('FMS/BAF/23/87899');

  // Faculty editor state
  const [editingFacultyId, setEditingFacultyId] = useState<string | null>(null);
  const [facPrefixDraft, setFacPrefixDraft] = useState('');
  const [facStatusDraft, setFacStatusDraft] = useState<'confirmed' | 'documented_historical' | 'unconfirmed'>('unconfirmed');
  const [facSourceUrlDraft, setFacSourceUrlDraft] = useState('');

  // AI Directory Audit & Historical Research state
  const [auditReport, setAuditReport] = useState<{
    findings: string[];
    recommendations: string[];
    disclaimer: string;
  } | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);
  const [showHistoricalResearch, setShowHistoricalResearch] = useState(false);
  const [researchFaculty, setResearchFaculty] = useState('');
  const [researchDepartment, setResearchDepartment] = useState('');
  const [researchYearHint, setResearchYearHint] = useState('1999–present');
  const [researchBusy, setResearchBusy] = useState(false);
  const [researchResult, setResearchResult] = useState<{
    summary: string;
    sources: Array<{ url: string; title: string }>;
    disclaimer: string;
  } | null>(null);

  // Import state
  const [importPreview, setImportPreview] = useState<DirectoryImportResult | null>(null);
  const [importFileName, setImportFileName] = useState('');

  // Edit university defaults
  const [showUniEdit, setShowUniEdit] = useState(false);
  const activeUni = universities.find((u) => u.id === selectedUniId) || universities[0];
  const [uniDomain, setUniDomain] = useState(activeUni?.domain || '');
  const [uniPattern, setUniPattern] = useState(activeUni?.matricPattern || '');
  const [uniExample, setUniExample] = useState(activeUni?.matricExample || '');
  const [uniMode, setUniMode] = useState<UniversityRecord['verificationMode']>(
    activeUni?.verificationMode || 'manual_review'
  );

  const rules = useMemo(
    () => (departmentRulesByUniversity[selectedUniId] || []).filter((r) => r.universityId === selectedUniId),
    [departmentRulesByUniversity, selectedUniId]
  );

  const facultiesList = useMemo(
    () => (facultiesByUniversity[selectedUniId] || []).filter((f) => f.universityId === selectedUniId),
    [facultiesByUniversity, selectedUniId]
  );

  const scopedAuditLogs = useMemo(
    () => auditLogs.filter((l) => l.universityId === selectedUniId || !l.universityId),
    [auditLogs, selectedUniId]
  );

  const stats = useMemo(() => summarizeUniversityDirectory(rules, selectedUniId), [rules, selectedUniId]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules
      .filter((r) => {
        if (statusFilter === 'inactive') {
          if (r.active !== false) return false;
        } else if (statusFilter !== 'all' && r.codeStatus !== statusFilter) {
          return false;
        }
        if (!q) return true;
        return (
          r.facultyName.toLowerCase().includes(q) ||
          r.departmentName.toLowerCase().includes(q) ||
          r.facultyPrefix.toLowerCase().includes(q) ||
          r.deptCode.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.facultyName.localeCompare(b.facultyName) || a.departmentName.localeCompare(b.departmentName));
  }, [rules, search, statusFilter]);

  const handleUniSwitch = (nextId: string) => {
    setSelectedUniId(nextId);
    onSelectDirectoryUniversity(nextId);
    setImportPreview(null);
    const u = universities.find((item) => item.id === nextId);
    if (u) {
      setUniDomain(u.domain);
      setUniPattern(u.matricPattern);
      setUniExample(u.matricExample);
      setUniMode(u.verificationMode);
    }
  };

  const openEditRule = (rule: DepartmentRuleRecord) => {
    setFacultyName(rule.facultyName);
    setFacultyPrefix(rule.facultyPrefix);
    setDepartmentName(rule.departmentName);
    setDeptCode(rule.deptCode);
    setCodeStatus(rule.codeStatus);
    setYearFormats(rule.yearFormats);
    setSerialDigits(String(rule.serialDigits));
    setCustomPattern(rule.pattern || '');
    setExample(rule.example || '');
    setHistoricalRaw(
      (rule.historicalPatterns || []).map((h) => `${h.label}|${h.pattern}|${h.example}`).join('\n')
    );
    setSourceNote(rule.sourceNote || '');
    setApplicableYears(rule.applicableYears || '');
    setVerificationSourceUrl(rule.verificationSourceUrl || '');
    setVerifiedAt(rule.verifiedAt || '');
    setEditingActive(rule.active !== false);
    setTestMatric(rule.example || 'FMS/BAF/23/87899');
    setSubTab('departments');
    setShowForm(true);
  };

  const resetForm = () => {
    setFacultyName('');
    setFacultyPrefix('');
    setDepartmentName('');
    setDeptCode('');
    setCodeStatus('unconfirmed');
    setYearFormats('both');
    setSerialDigits('5');
    setCustomPattern('');
    setExample('');
    setHistoricalRaw('');
    setSourceNote('');
    setApplicableYears('');
    setVerificationSourceUrl('');
    setVerifiedAt('');
    setEditingActive(true);
  };

  const draftRule = useMemo<DepartmentRuleRecord>(() => {
    const digits = Math.max(0, Math.min(12, Number(serialDigits) || 0));
    const isDocPrefix =
      codeStatus === 'confirmed' ||
      codeStatus === 'documented_historical' ||
      codeStatus === 'alternative_historical';
    const autoPattern =
      isDocPrefix && facultyPrefix.trim() && deptCode.trim()
        ? buildCanonicalRulePattern({
            facultyPrefix,
            deptCode,
            yearFormats,
            serialDigits: digits || 5,
            ...(codeStatus !== 'confirmed' ? { serialDigitsMin: 3, serialDigitsMax: 6 } : {}),
          }) || ''
        : '';
    const autoExample =
      isDocPrefix && facultyPrefix.trim() && deptCode.trim()
        ? buildRuleExample({ facultyPrefix, deptCode, yearFormats, serialDigits: digits || 5, sampleYear: '23' })
        : '';
    const historicalPatterns = historicalRaw
      .split(/\n|;/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [label, pattern, ex] = line.split('|').map((p) => (p || '').trim());
        return { label, pattern, example: ex || '' };
      })
      .filter((h) => h.label && h.pattern && isSafeRegexPattern(h.pattern));

    return {
      id: slugifyDirectoryId(facultyName || 'faculty', departmentName || 'dept'),
      universityId: selectedUniId,
      facultyName: facultyName.trim(),
      facultyPrefix: facultyPrefix.trim().toUpperCase(),
      departmentName: departmentName.trim(),
      deptCode: deptCode.trim().toUpperCase(),
      codeStatus,
      hasIndependentCode: codeStatus !== 'no_independent_code',
      applicableYears: applicableYears.trim() || undefined,
      pattern: customPattern.trim() || autoPattern || undefined,
      example: example.trim() || autoExample || undefined,
      ...(historicalPatterns.length ? { historicalPatterns } : {}),
      yearFormats,
      serialDigits: digits,
      sourceNote: sourceNote.trim() || undefined,
      verificationSourceUrl: verificationSourceUrl.trim() || undefined,
      verifiedAt: verifiedAt.trim() || undefined,
      active: editingActive,
    };
  }, [
    facultyName,
    facultyPrefix,
    departmentName,
    deptCode,
    codeStatus,
    yearFormats,
    serialDigits,
    customPattern,
    example,
    historicalRaw,
    sourceNote,
    applicableYears,
    verificationSourceUrl,
    verifiedAt,
    editingActive,
    selectedUniId,
  ]);

  const liveTestResult = useMemo(
    () =>
      activeUni
        ? validateMatricForDepartment({
            rawMatric: testMatric,
            university: activeUni,
            departmentRule: draftRule,
          })
        : null,
    [testMatric, activeUni, draftRule]
  );

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    if (!facultyName.trim() || !departmentName.trim()) {
      setBanner({ kind: 'warn', text: 'Faculty and Department names are required.' });
      return;
    }
    if (draftRule.codeStatus === 'confirmed' && !draftRule.pattern) {
      setBanner({
        kind: 'warn',
        text: 'Confirmed rules require both faculty prefix + department code (or a verified custom regex). Otherwise set status to "unconfirmed".',
      });
      return;
    }
    if (draftRule.pattern && !isSafeRegexPattern(draftRule.pattern)) {
      setBanner({ kind: 'warn', text: 'Regex pattern is invalid or unsafe.' });
      return;
    }
    setBusy(true);
    try {
      await onSaveDepartmentRule(draftRule);
      setBanner({
        kind: 'ok',
        text: `Saved ${draftRule.facultyName} → ${draftRule.departmentName} (${draftRule.codeStatus}) to Firestore.`,
      });
      setShowForm(false);
      resetForm();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Failed to save rule.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRunDirectoryAudit = async () => {
    if (!activeUni) return;
    setAuditBusy(true);
    setBanner(null);
    setAuditReport(null);
    try {
      const token = await getAdminToken();
      if (!token) throw new Error('Missing admin authentication token.');
      const res = await fetch('/api/ai/directory-assist', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          universityId: activeUni.id,
          universityName: activeUni.name,
          universityDomain: activeUni.domain,
          records: rules.map((r) => ({
            facultyName: r.facultyName,
            facultyPrefix: r.facultyPrefix,
            departmentName: r.departmentName,
            deptCode: r.deptCode,
            codeStatus: r.codeStatus,
            hasSourceUrl: Boolean(r.verificationSourceUrl),
            verifiedAt: r.verifiedAt,
            active: r.active !== false,
          })),
        }),
      });
      const data = (await res.json()) as {
        findings?: string[];
        recommendations?: string[];
        disclaimer?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setAuditReport({
        findings: data.findings || [],
        recommendations: data.recommendations || [],
        disclaimer: data.disclaimer || '',
      });
    } catch (err) {
      setBanner({
        kind: 'warn',
        text: err instanceof Error ? err.message : 'FACEPOI Campus AI directory audit failed.',
      });
    } finally {
      setAuditBusy(false);
    }
  };

  const handleRunHistoricalResearch = async () => {
    if (!activeUni) return;
    setResearchBusy(true);
    setBanner(null);
    setResearchResult(null);
    try {
      const token = await getAdminToken();
      if (!token) throw new Error('Missing admin authentication token.');
      const res = await fetch('/api/ai/historical-research', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          universityId: activeUni.id,
          universityName: activeUni.name,
          universityDomain: activeUni.domain,
          ...(researchFaculty.trim() ? { faculty: researchFaculty.trim() } : {}),
          ...(researchDepartment.trim() ? { department: researchDepartment.trim() } : {}),
          ...(researchYearHint.trim() ? { yearHint: researchYearHint.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        summary?: string;
        sources?: Array<{ url: string; title: string }>;
        disclaimer?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setResearchResult({
        summary: data.summary || '',
        sources: Array.isArray(data.sources) ? data.sources : [],
        disclaimer: data.disclaimer || '',
      });
    } catch (err) {
      setBanner({
        kind: 'warn',
        text: err instanceof Error ? err.message : 'FACEPOI Campus AI historical research failed.',
      });
    } finally {
      setResearchBusy(false);
    }
  };

  const handleSeedAau = async () => {
    setBusy(true);
    setBanner(null);
    try {
      const count = await onSeedAauBaseline();
      setBanner({
        kind: 'ok',
        text: `Seeded ${count} AAU department record(s) and faculty registry into Firestore (including confirmed FMS/BAF and publicly documented historical prefixes; remaining unconfirmed departments await official research).`,
      });
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Failed to seed AAU baseline.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadTemplate = () => {
    const csv = buildDirectoryCsvTemplate(selectedUniId);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedUniId}-department-codes-template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSpreadsheetChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBanner(null);
    setImportPreview(null);
    if (file.size > MAX_IMPORT_BYTES) {
      setBanner({ kind: 'warn', text: 'Spreadsheet too large (max 1.5 MB).' });
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!firstSheet) throw new Error('No sheet found in uploaded file.');
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
      if (rawRows.length === 0) throw new Error('Uploaded file has no data rows.');
      if (rawRows.length > MAX_IMPORT_ROWS) {
        throw new Error(`Maximum ${MAX_IMPORT_ROWS} rows per import batch (received ${rawRows.length}).`);
      }
      const result = validateDirectoryImportRows(rawRows, selectedUniId);
      setImportFileName(file.name);
      setImportPreview(result);
    } catch (err) {
      setBanner({
        kind: 'warn',
        text: err instanceof Error ? err.message : 'Could not parse CSV/Excel file.',
      });
    }
  };

  const handleCommitImport = async () => {
    if (!importPreview || importPreview.validRecords.length === 0) return;
    setBusy(true);
    setBanner(null);
    try {
      const count = await onBulkImportRules(importPreview.validRecords);
      setBanner({
        kind: 'ok',
        text: `Imported ${count} validated department rule(s) from ${importFileName} into Firestore.`,
      });
      setImportPreview(null);
      setImportFileName('');
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Bulk import failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveUniversityDefaults = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeUni) return;
    if (!isSafeRegexPattern(uniPattern)) {
      setBanner({ kind: 'warn', text: 'Fallback regex pattern is invalid or unsafe.' });
      return;
    }
    setBusy(true);
    try {
      await onUpdateUniversity({
        ...activeUni,
        domain: uniDomain.trim(),
        matricPattern: uniPattern.trim(),
        matricExample: uniExample.trim(),
        verificationMode: uniMode,
      });
      setBanner({ kind: 'ok', text: `Updated ${activeUni.shortName} fallback validation settings in Firestore.` });
      setShowUniEdit(false);
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Could not update university.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Database className="w-4 h-4 text-[#2563EB]" />
            Central University &amp; Matriculation Rule Directory
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Firestore-backed directory (<code className="font-mono">universities/&#123;id&#125;/departments</code>) · Scales to 100+ universities without changing registration code. Only confirmed records are marked confirmed.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="Select university directory"
            value={selectedUniId}
            onChange={(e) => handleUniSwitch(e.target.value)}
            className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
          >
            {universities.map((u) => (
              <option key={u.id} value={u.id}>
                {u.shortName} — {u.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowUniEdit((v) => !v)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            <Edit3 className="w-3.5 h-3.5" />
            University Rules
          </button>
          {selectedUniId === 'aau-ekpoma' && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSeedAau}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-semibold text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
              Seed AAU Baseline
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              resetForm();
              setShowForm((v) => !v);
            }}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            Add / Edit Rule
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 text-xs">
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-slate-500 block">Faculties</span>
          <strong className="text-lg text-slate-900 dark:text-white">{stats.faculties}</strong>
        </div>
        <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <span className="text-slate-500 block">Departments</span>
          <strong className="text-lg text-slate-900 dark:text-white">
            {stats.departments}
            {stats.inactiveDepartments > 0 && (
              <span className="text-[10px] text-slate-500 font-normal"> ({stats.inactiveDepartments} inactive)</span>
            )}
          </strong>
        </div>
        <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900">
          <span className="text-blue-700 dark:text-blue-300 block font-semibold">Documented</span>
          <strong className="text-lg text-blue-700 dark:text-blue-300">{stats.documentedPrefixes}</strong>
        </div>
        <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900">
          <span className="text-emerald-700 dark:text-emerald-300 block font-semibold">Current Verified</span>
          <strong className="text-lg text-emerald-700 dark:text-emerald-300">{stats.confirmed}</strong>
        </div>
        <div className="p-2.5 rounded-xl bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-900">
          <span className="text-violet-700 dark:text-violet-300 block font-semibold">Historical</span>
          <strong className="text-lg text-violet-700 dark:text-violet-300">
            {stats.documentedHistorical + stats.alternativeHistorical + stats.historical}
          </strong>
        </div>
        <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900">
          <span className="text-amber-700 dark:text-amber-300 block font-semibold">Needs Research</span>
          <strong className="text-lg text-amber-700 dark:text-amber-300">{stats.unconfirmed}</strong>
        </div>
      </div>

      {/* Sub-tabs & AI Directory Audit */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2.5">
        <div className="flex flex-wrap gap-1.5">
          {([
            { id: 'departments', label: `Departments (${stats.departments})` },
            { id: 'faculties', label: `Faculties (${facultiesList.length || stats.faculties})` },
            { id: 'audit', label: `Audit History (${scopedAuditLogs.length})` },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                subTab === tab.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setShowHistoricalResearch((v) => !v)}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 text-xs font-semibold text-violet-700 dark:text-violet-300"
          >
            <History className="w-3.5 h-3.5" />
            Research Historical Prefixes
          </button>
          <button
            type="button"
            disabled={auditBusy}
            onClick={handleRunDirectoryAudit}
            className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-xs font-semibold text-indigo-700 dark:text-indigo-300 disabled:opacity-50"
          >
            {auditBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            FACEPOI Campus AI Audit
          </button>
        </div>
      </div>

      {showHistoricalResearch && activeUni && (
        <div className="p-3.5 rounded-xl bg-violet-50/70 dark:bg-violet-950/25 border border-violet-200 dark:border-violet-900 space-y-3 text-xs">
          <div className="space-y-0.5">
            <p className="font-bold text-violet-950 dark:text-violet-200">
              FACEPOI Campus AI — Historical Record Research ({activeUni.shortName})
            </p>
            <p className="text-[11px] text-slate-600 dark:text-slate-300">
              Searches publicly available matriculation lists, university publications, handbooks, and historical faculty-code changes. Nothing saves automatically — review every source before updating the directory.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              value={researchFaculty}
              onChange={(e) => setResearchFaculty(e.target.value)}
              placeholder="Faculty (optional, e.g. Natural Sciences)"
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
            <input
              value={researchDepartment}
              onChange={(e) => setResearchDepartment(e.target.value)}
              placeholder="Department (optional, e.g. Biochemistry)"
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
            <input
              value={researchYearHint}
              onChange={(e) => setResearchYearHint(e.target.value)}
              placeholder="Applicable years (e.g. 1999–2020)"
              className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={researchBusy}
              onClick={handleRunHistoricalResearch}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white font-semibold disabled:opacity-50"
            >
              {researchBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              {researchBusy ? 'Researching Public Records…' : 'Research Public Records'}
            </button>
          </div>
          {researchResult && (
            <div className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="whitespace-pre-wrap text-[11px] text-slate-700 dark:text-slate-200 leading-relaxed">
                {researchResult.summary}
              </div>
              {researchResult.sources.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Retrieved Public Sources</p>
                  <ul className="space-y-1">
                    {researchResult.sources.map((src) => (
                      <li key={src.url} className="flex items-center gap-1.5 text-[11px]">
                        <ExternalLink className="w-3 h-3 text-[#2563EB] shrink-0" />
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[#2563EB] hover:underline truncate"
                        >
                          {src.title}
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setVerificationSourceUrl(src.url);
                            setApplicableYears(researchYearHint);
                            setCodeStatus('documented_historical');
                            setShowForm(true);
                          }}
                          className="ml-auto shrink-0 px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[10px] font-semibold hover:bg-slate-200"
                        >
                          Use Source in Rule Form
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-[10px] text-slate-500">{researchResult.disclaimer}</p>
            </div>
          )}
        </div>
      )}

      {auditReport && (
        <div className="p-3.5 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 space-y-2 text-xs">
          <p className="font-bold text-indigo-900 dark:text-indigo-200">FACEPOI Campus AI Directory Consistency Report</p>
          {auditReport.findings.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 text-slate-700 dark:text-slate-200">
              {auditReport.findings.map((f, idx) => <li key={idx}>{f}</li>)}
            </ul>
          )}
          {auditReport.recommendations.length > 0 && (
            <ul className="list-disc pl-4 space-y-0.5 text-indigo-900 dark:text-indigo-200">
              {auditReport.recommendations.map((r, idx) => <li key={idx}>{r}</li>)}
            </ul>
          )}
          <p className="text-[11px] text-slate-500">{auditReport.disclaimer}</p>
        </div>
      )}

      {banner && (
        <div
          className={`flex items-start gap-2 p-3 rounded-xl text-xs border ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* CSV / Excel Official Importer */}
      <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs space-y-0.5">
          <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <FileSpreadsheet className="w-4 h-4 text-[#2563EB]" />
            Import Official Department Codes (CSV / Excel .xlsx)
          </p>
          <p className="text-slate-600 dark:text-slate-300">
            Blank codes are automatically marked <code className="font-mono">unconfirmed</code> — unsafe regexes are blocked and nothing writes until you confirm the preview.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1D33] text-xs font-semibold text-slate-700 dark:text-slate-200"
          >
            <Download className="w-3.5 h-3.5" />
            CSV Template
          </button>
          <label className="min-h-[36px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-[#07152E] dark:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            Upload CSV / XLSX
            <input
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleSpreadsheetChange}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {/* Import Preview Table */}
      {importPreview && (
        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-bold text-slate-900 dark:text-white">
              Import Preview: {importFileName} ({importPreview.validRecords.length} valid · {importPreview.errorCount} rejected · {importPreview.warningCount} warnings)
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setImportPreview(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || importPreview.validRecords.length === 0}
                onClick={handleCommitImport}
                className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white font-semibold disabled:opacity-50"
              >
                Import {importPreview.validRecords.length} Row(s)
              </button>
            </div>
          </div>
          <div className="max-h-48 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-white dark:bg-slate-950 sticky top-0 text-slate-500">
                <tr>
                  <th className="p-2">Row</th>
                  <th className="p-2">Faculty / Dept</th>
                  <th className="p-2">Prefix / Code</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {importPreview.rows.slice(0, 60).map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="p-2 font-mono">{r.rowNumber}</td>
                    <td className="p-2">{r.record ? `${r.record.facultyName} / ${r.record.departmentName}` : '—'}</td>
                    <td className="p-2 font-mono">{r.record ? `${r.record.facultyPrefix || '—'} / ${r.record.deptCode || '—'}` : '—'}</td>
                    <td className="p-2">{r.valid ? r.record?.codeStatus : 'REJECTED'}</td>
                    <td className="p-2 text-slate-500">
                      {[...r.errors, ...r.warnings].join(' ') || 'OK'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Edit University Fallback Defaults */}
      {showUniEdit && activeUni && (
        <form onSubmit={handleSaveUniversityDefaults} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <p className="font-bold text-slate-900 dark:text-white">Edit {activeUni.name} Fallback Settings</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input value={uniDomain} onChange={(e) => setUniDomain(e.target.value)} placeholder="Domain" className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
            <select value={uniMode} onChange={(e) => setUniMode(e.target.value as UniversityRecord['verificationMode'])} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white">
              <option value="manual_review">Manual Review</option>
              <option value="institutional_email">Institutional Email</option>
              <option value="authorized_api">Authorized API</option>
              <option value="portal_check">Portal Check</option>
            </select>
            <input value={uniPattern} onChange={(e) => setUniPattern(e.target.value)} placeholder="Fallback regex" className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
            <input value={uniExample} onChange={(e) => setUniExample(e.target.value)} placeholder="Example matric" className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
          </div>
          <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold disabled:opacity-50">
            Save University Settings
          </button>
        </form>
      )}

      {/* Add / Edit Department Rule Form + Live Tester */}
      {showForm && (
        <form onSubmit={handleSaveRule} className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-blue-200 dark:border-blue-900 space-y-3 text-xs">
          <p className="font-bold text-slate-900 dark:text-white">Add or Update Department Matriculation Rule</p>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input required placeholder="Faculty name" value={facultyName} onChange={(e) => setFacultyName(e.target.value)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
            <input placeholder="Faculty prefix (e.g. FMS)" value={facultyPrefix} onChange={(e) => setFacultyPrefix(e.target.value.toUpperCase())} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
            <input required placeholder="Department name" value={departmentName} onChange={(e) => setDepartmentName(e.target.value)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
            <input placeholder="Dept code (e.g. BAF)" value={deptCode} onChange={(e) => setDeptCode(e.target.value.toUpperCase())} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select value={codeStatus} onChange={(e) => setCodeStatus(e.target.value as DepartmentCodeStatus)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white">
              <option value="unconfirmed">Prefix awaiting confirmation</option>
              <option value="confirmed">Confirmed current prefix</option>
              <option value="documented_historical">Documented historical prefix</option>
              <option value="alternative_historical">Alternative historical prefix</option>
              <option value="no_independent_code">No independent department code</option>
              <option value="historical_only">Historical formats only</option>
            </select>
            <select value={yearFormats} onChange={(e) => setYearFormats(e.target.value as YearFormatMode)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white">
              <option value="both">Year: 2-digit &amp; 4-digit (23 / 2023)</option>
              <option value="2_digit">Year: 2-digit only (23, 24, 25…)</option>
              <option value="4_digit">Year: 4-digit only (2023, 2024…)</option>
            </select>
            <input type="number" min={0} max={12} value={serialDigits} onChange={(e) => setSerialDigits(e.target.value)} placeholder="Serial digits (e.g. 5)" className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
            <input placeholder="Example (e.g. FMS/BAF/23/87899)" value={example} onChange={(e) => setExample(e.target.value)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
          </div>
          <input placeholder="Optional custom regex (auto-built from prefix/code/year/serial when blank)" value={customPattern} onChange={(e) => setCustomPattern(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
          <textarea rows={2} placeholder="Optional verified historical variations (one per line: Label|Regex|Example)" value={historicalRaw} onChange={(e) => setHistoricalRaw(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-white" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input placeholder="Official source URL (e.g. https://aauekpoma.edu.ng/...)" value={verificationSourceUrl} onChange={(e) => setVerificationSourceUrl(e.target.value)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
            <input placeholder="Applicable years (e.g. 2023–present)" value={applicableYears} onChange={(e) => setApplicableYears(e.target.value)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
            <input type="date" aria-label="Verification date" value={verifiedAt} onChange={(e) => setVerifiedAt(e.target.value)} className="min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
          </div>
          <input placeholder="Official source note (e.g. Documented from reinstatement notice / registrar circular)" value={sourceNote} onChange={(e) => setSourceNote(e.target.value)} className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white" />
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input type="checkbox" checked={editingActive} onChange={(e) => setEditingActive(e.target.checked)} />
            Active in student registration dropdown
          </label>

          {/* Live Rule Tester */}
          <div className="p-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-300">Live Pattern Tester:</span>
              <input value={testMatric} onChange={(e) => setTestMatric(e.target.value)} className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-white" />
              {liveTestResult && (
                <span className={`font-semibold ${liveTestResult.formatMatchesRule ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {liveTestResult.formatStatus.replace(/_/g, ' ')}
                </span>
              )}
            </div>
            {liveTestResult && <p className="text-[11px] text-slate-500">{liveTestResult.reason}</p>}
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-3 py-2 text-slate-500">Cancel</button>
            <button type="submit" disabled={busy} className="px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold disabled:opacity-50">
              Save Rule to Firestore
            </button>
          </div>
        </form>
      )}

      {subTab === 'departments' && (
        <>
          {/* Search & Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search faculty, department, prefix, or code…"
                className="w-full min-h-[36px] pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              />
            </div>
            {(['all', 'confirmed', 'documented_historical', 'alternative_historical', 'unconfirmed', 'no_independent_code', 'inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border capitalize ${
                  statusFilter === st
                    ? 'bg-[#07152E] dark:bg-[#2563EB] border-[#07152E] dark:border-[#2563EB] text-white'
                    : 'bg-white dark:bg-[#0F1D33] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {st.replace(/_/g, ' ')}
              </button>
            ))}
          </div>

          {/* Directory Table */}
          <div className="overflow-x-auto max-h-96 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 text-slate-500">
                <tr>
                  <th className="p-2.5">Faculty</th>
                  <th className="p-2.5">Department</th>
                  <th className="p-2.5">Prefix / Code</th>
                  <th className="p-2.5">Status</th>
                  <th className="p-2.5">Source / Verified</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredRules.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-500">
                      No department rules match this filter for {activeUni?.shortName}.
                    </td>
                  </tr>
                ) : (
                  filteredRules.map((r) => (
                    <tr key={r.id} className={r.active === false ? 'opacity-55 bg-slate-50/50 dark:bg-slate-900/40' : ''}>
                      <td className="p-2.5 font-medium text-slate-800 dark:text-slate-200">{r.facultyName}</td>
                      <td className="p-2.5 text-slate-700 dark:text-slate-300">
                        {r.departmentName}
                        {r.active === false && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[9px] font-bold">INACTIVE</span>
                        )}
                      </td>
                      <td className="p-2.5 font-mono font-semibold text-[#2563EB]">
                        {r.facultyPrefix || '—'} / {r.deptCode || '—'}
                      </td>
                      <td className="p-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                            r.codeStatus === 'confirmed'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : r.codeStatus === 'documented_historical'
                                ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                : r.codeStatus === 'alternative_historical' || r.codeStatus === 'historical_only'
                                  ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                                  : r.codeStatus === 'no_independent_code'
                                    ? 'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          }`}
                        >
                          {r.codeStatus.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="p-2.5 text-slate-500">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono">{r.example || 'Pending'}</span>
                          {r.verificationSourceUrl && (
                            <a
                              href={r.verificationSourceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#2563EB] hover:underline"
                              aria-label="Open official verification source"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                        {r.verifiedAt && (
                          <span className="block text-[10px] text-emerald-600">
                            Verified {r.verifiedAt}{r.verifiedBy ? ` · ${r.verifiedBy}` : ''}
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap">
                        {r.codeStatus !== 'confirmed' && r.facultyPrefix && r.deptCode && r.pattern && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              try {
                                await onVerifyDepartmentRule(r);
                                setBanner({ kind: 'ok', text: `Verified ${r.facultyPrefix}/${r.deptCode} for ${r.departmentName}.` });
                              } catch (err) {
                                setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Verification failed.' });
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="p-1.5 text-emerald-600 hover:text-emerald-700"
                            title="Verify Official Code"
                            aria-label={`Verify ${r.departmentName}`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditRule(r)}
                          className="p-1.5 text-slate-500 hover:text-[#2563EB]"
                          title="Edit"
                          aria-label={`Edit ${r.departmentName}`}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await onToggleDepartmentActive(r, r.active === false);
                              setBanner({
                                kind: 'ok',
                                text: `${r.active === false ? 'Reactivated' : 'Deactivated'} ${r.departmentName}.`,
                              });
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className={`p-1.5 ${r.active === false ? 'text-emerald-600' : 'text-amber-600 hover:text-amber-700'}`}
                          title={r.active === false ? 'Reactivate' : 'Deactivate (preserve record)'}
                          aria-label={`${r.active === false ? 'Reactivate' : 'Deactivate'} ${r.departmentName}`}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await onDeleteDepartmentRule(r.universityId, r.id);
                              setBanner({ kind: 'ok', text: `Removed rule for ${r.departmentName}.` });
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="p-1.5 text-slate-400 hover:text-red-600"
                          title="Delete permanently"
                          aria-label={`Delete ${r.departmentName}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {subTab === 'faculties' && (
        <div className="overflow-x-auto max-h-80 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 text-slate-500">
              <tr>
                <th className="p-2.5">Faculty</th>
                <th className="p-2.5">Departments</th>
                <th className="p-2.5">Official Prefix</th>
                <th className="p-2.5">Status</th>
                <th className="p-2.5 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {facultiesList.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-slate-500">
                    No structured faculty records seeded for {activeUni?.shortName} yet.
                  </td>
                </tr>
              ) : (
                facultiesList.map((fac) => {
                  const deptCount = rules.filter((r) => r.facultyName === fac.name).length;
                  const isEditing = editingFacultyId === fac.id;
                  return (
                    <tr key={fac.id}>
                      <td className="p-2.5 font-medium text-slate-800 dark:text-slate-200">
                        {fac.name}
                        {fac.verificationSourceUrl && (
                          <a href={fac.verificationSourceUrl} target="_blank" rel="noopener noreferrer" className="ml-1.5 inline-flex text-[#2563EB]">
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </td>
                      <td className="p-2.5">{deptCount}</td>
                      <td className="p-2.5 font-mono">
                        {isEditing ? (
                          <input
                            value={facPrefixDraft}
                            onChange={(e) => setFacPrefixDraft(e.target.value.toUpperCase())}
                            placeholder="e.g. FMS"
                            className="w-24 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[11px]"
                          />
                        ) : (
                          fac.officialPrefix || '—'
                        )}
                      </td>
                      <td className="p-2.5">
                        {isEditing ? (
                          <div className="flex flex-wrap gap-1.5">
                            <select
                              value={facStatusDraft}
                              onChange={(e) => setFacStatusDraft(e.target.value as 'confirmed' | 'documented_historical' | 'unconfirmed')}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                            >
                              <option value="unconfirmed">unconfirmed</option>
                              <option value="documented_historical">documented historical</option>
                              <option value="confirmed">confirmed</option>
                            </select>
                            <input
                              value={facSourceUrlDraft}
                              onChange={(e) => setFacSourceUrlDraft(e.target.value)}
                              placeholder="Source URL"
                              className="w-36 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-[11px]"
                            />
                          </div>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${
                              fac.prefixStatus === 'confirmed'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : fac.prefixStatus === 'documented_historical'
                                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                            }`}
                          >
                            {fac.prefixStatus.replace(/_/g, ' ')}
                          </span>
                        )}
                      </td>
                      <td className="p-2.5 text-right whitespace-nowrap">
                        {isEditing ? (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingFacultyId(null)}
                              className="px-2 py-1 text-slate-500"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                try {
                                  await onSaveFacultyRecord({
                                    ...fac,
                                    officialPrefix: facPrefixDraft.trim().toUpperCase(),
                                    prefixStatus: facStatusDraft,
                                    verificationSourceUrl: facSourceUrlDraft.trim() || fac.verificationSourceUrl,
                                    verifiedAt: facStatusDraft === 'confirmed' ? new Date().toISOString().slice(0, 10) : fac.verifiedAt,
                                  });
                                  setEditingFacultyId(null);
                                  setBanner({ kind: 'ok', text: `Saved faculty prefix for ${fac.name}.` });
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="px-2.5 py-1 rounded bg-[#2563EB] text-white font-semibold"
                            >
                              Save
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFacultyId(fac.id);
                              setFacPrefixDraft(fac.officialPrefix);
                              setFacStatusDraft(fac.prefixStatus);
                              setFacSourceUrlDraft(fac.verificationSourceUrl || '');
                            }}
                            className="p-1.5 text-slate-500 hover:text-[#2563EB]"
                            aria-label={`Edit faculty ${fac.name}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'audit' && (
        <div className="space-y-2 max-h-80 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl p-3">
          {scopedAuditLogs.length === 0 ? (
            <p className="text-xs text-slate-500 flex items-center gap-2 py-4 justify-center">
              <History className="w-4 h-4" />
              No administrator audit entries logged for {activeUni?.shortName} yet. Every save, verification, deactivation, import, and reassignment is recorded here.
            </p>
          ) : (
            scopedAuditLogs.map((log) => (
              <div key={log.id} className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-[11px] space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 dark:text-white uppercase tracking-wide text-[10px]">
                    {log.action.replace(/_/g, ' ')} · {log.entityType.replace(/_/g, ' ')}
                  </span>
                  <span className="font-mono text-[10px] text-slate-500">{log.createdAt.slice(0, 19).replace('T', ' ')}</span>
                </div>
                <p className="text-slate-700 dark:text-slate-300">{log.summary}</p>
                <p className="text-[10px] text-slate-500">
                  By {log.actorEmail}
                  {log.beforeSummary ? ` · Before: ${log.beforeSummary}` : ''}
                  {log.afterSummary ? ` · After: ${log.afterSummary}` : ''}
                </p>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
