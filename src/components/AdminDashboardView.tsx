import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  Building2,
  CheckCircle2,
  Database,
  Flag,
  FlaskConical,
  LifeBuoy,
  Server,
  ShieldCheck,
  TrendingUp,
  Users,
  XCircle,
} from 'lucide-react';
import FounderMonetisationAdmin from './FounderMonetisationAdmin';
import type {
  AdminAuditLogRecord,
  DepartmentRuleRecord,
  FacultyDirectoryRecord,
  ProviderEntry,
  ReportRecord,
  RotationEvent,
  SupportRequest,
  UniversityRecord,
  VerificationSubmission,
} from '../lib/types';
import { UniversityDirectoryAdmin } from './UniversityDirectoryAdmin';
import { CapacityScalabilityView } from './CapacityScalabilityView';
import { ResilienceSelfHealingPanel } from './ResilienceSelfHealingPanel';
import { OfficialSourcesPanel } from './OfficialSourcesPanel';

interface AdminUserRow {
  ownerId: string;
  verificationStatus: string;
  createdAt: string;
  updatedAt: string;
}

interface AdminDashboardViewProps {
  isAdmin: boolean;
  adminEmail: string | null;
  getAdminToken: () => Promise<string | null>;
  universities: UniversityRecord[];
  liveCounts: {
    posts: number;
    stories: number;
    resources: number;
    listings: number;
    events: number;
    usersTotal: number | null;
    postsTotal: number | null;
  };
  liveStorageBytes: number;
  adminUsers: AdminUserRow[];
  verificationQueue: VerificationSubmission[];
  reports: ReportRecord[];
  supportRequests: SupportRequest[];
  onReviewVerification: (
    req: VerificationSubmission,
    decision: 'verified' | 'rejected',
    note: string,
    correction?: { faculty?: string; department?: string }
  ) => Promise<void>;
  onUpdateReportStatus: (reportId: string, status: ReportRecord['status']) => Promise<void>;
  onUpdateSupportStatus: (requestId: string, status: SupportRequest['status']) => Promise<void>;
  onAddUniversity: (u: UniversityRecord) => Promise<void>;
  departmentRulesByUniversity: Record<string, DepartmentRuleRecord[]>;
  facultiesByUniversity: Record<string, FacultyDirectoryRecord[]>;
  auditLogs: AdminAuditLogRecord[];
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

interface ProviderStatusApi {
  summary: {
    categoriesTotal: number;
    maxPerCategory: number;
    discoveredTotal: number;
    eligibleRecurringTotal: number;
    excludedTotal: number;
    implementedAdaptersTotal: number;
    liveConnectionsTotal: number;
    failoverReadyTotal: number;
    registeredTotal: number;
    connectedTotal: number;
    standbyTotal: number;
    connectedEligibleTotal: number;
    uniqueConnectedQuotaPools: number;
    verifiedLiveTotal: number;
    credentialsPresentUnverifiedTotal: number;
    exhaustedTotal: number;
    failedTotal: number;
    awaitingTotal: number;
    configRequiredTotal: number;
    disabledTotal: number;
    queuedOps: number;
  };
  providers: ProviderEntry[];
  events: RotationEvent[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminDashboardView({
  isAdmin,
  adminEmail,
  getAdminToken,
  universities,
  liveCounts,
  liveStorageBytes,
  adminUsers,
  verificationQueue,
  reports,
  supportRequests,
  onReviewVerification,
  onUpdateReportStatus,
  onUpdateSupportStatus,
  onAddUniversity,
  departmentRulesByUniversity,
  facultiesByUniversity,
  auditLogs,
  onSelectDirectoryUniversity,
  onSaveDepartmentRule,
  onToggleDepartmentActive,
  onVerifyDepartmentRule,
  onSaveFacultyRecord,
  onDeleteDepartmentRule,
  onBulkImportRules,
  onSeedAauBaseline,
  onUpdateUniversity,
}: AdminDashboardViewProps) {
  const [health, setHealth] = useState<{
    uptimeSeconds: number;
    memoryRssMb: number;
    memoryHeapMb?: number;
    aiConfigured?: boolean;
    providersSummary?: {
      connectedAndEligible: number;
      totalRegistered: number;
      categoriesCount: number;
      maxPerCategory?: number;
      uniqueConnectedQuotaPools?: number;
      verifiedLiveTotal?: number;
      credentialsPresentUnverifiedTotal?: number;
    };
  } | null>(null);
  const [providerData, setProviderData] = useState<ProviderStatusApi | null>(null);
  const [adminTab, setAdminTab] = useState<'operations' | 'capacity' | 'resilience' | 'monetisation'>('operations');
  const [failoverTestNote, setFailoverTestNote] = useState<string>('');
  const [dbTestNote, setDbTestNote] = useState<string>('');

  const [uniName, setUniName] = useState('');
  const [uniShort, setUniShort] = useState('');
  const [uniCountry, setUniCountry] = useState('Nigeria');
  const [uniCity, setUniCity] = useState('');
  const [uniDomain, setUniDomain] = useState('');
  const [uniPattern, setUniPattern] = useState('^[A-Z0-9\\/\\-]{5,20}$');
  const [uniExample, setUniExample] = useState('UNI/CSC/2025/001');
  const [editingReqId, setEditingReqId] = useState<string | null>(null);
  const [correctionFaculty, setCorrectionFaculty] = useState('');
  const [correctionDept, setCorrectionDept] = useState('');

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    (async () => {
      const token = await getAdminToken();
      if (!token || !active) return;
      const headers = { Authorization: `Bearer ${token}` };
      fetch('/api/admin/health', { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d) setHealth(d);
        })
        .catch(() => {});
      fetch('/api/providers/status', { headers })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && d) setProviderData(d as ProviderStatusApi);
        })
        .catch(() => {});
    })();
    return () => {
      active = false;
    };
  }, [isAdmin, getAdminToken]);

  const facultyDeptTotals = useMemo(() => {
    let faculties = 0;
    let departments = 0;
    for (const u of universities) {
      faculties += u.faculties?.length || 0;
      if (u.facultyDepartments?.length) {
        for (const fd of u.facultyDepartments) {
          departments += fd.departments.length;
        }
      }
    }
    return { faculties, departments };
  }, [universities]);

  const studentStats = useMemo(() => {
    const verified = adminUsers.filter((u) => u.verificationStatus === 'verified').length;
    const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const activeRecent = adminUsers.filter((u) => {
      const ts = new Date(u.updatedAt || u.createdAt).getTime();
      return !Number.isNaN(ts) && ts >= thirtyDaysAgo;
    }).length;
    return {
      loadedSample: adminUsers.length,
      verified,
      activeRecent,
    };
  }, [adminUsers]);

  const monthlyGrowth = useMemo(() => {
    const counts = new Map<string, number>();
    for (const u of adminUsers) {
      const d = new Date(u.createdAt);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-6);
    const maxVal = sorted.reduce((m, [, v]) => Math.max(m, v), 1);
    return { rows: sorted, maxVal };
  }, [adminUsers]);

  const handleRunFailover = async () => {
    setFailoverTestNote('Running…');
    try {
      const token = await getAdminToken();
      if (!token) throw new Error('Missing admin token');
      const res = await fetch('/api/providers/test-failover', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { passed: boolean; steps: { name: string; passed: boolean }[] };
      setFailoverTestNote(
        `${json.passed ? 'PASSED' : 'FAILED'} (${json.steps.filter((s) => s.passed).length}/${json.steps.length} checks passed)`
      );
    } catch {
      setFailoverTestNote('Failed to run authorized failover test.');
    }
  };

  const handleRunDbCheck = async () => {
    setDbTestNote('Running…');
    try {
      const token = await getAdminToken();
      if (!token) throw new Error('Missing admin token');
      const res = await fetch('/api/providers/test-db-continuity', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { passed: boolean; checks: { name: string; passed: boolean }[] };
      setDbTestNote(
        `${json.passed ? 'PASSED' : 'FAILED'} (${json.checks.filter((c) => c.passed).length}/${json.checks.length} checks passed)`
      );
    } catch {
      setDbTestNote('Failed to run authorized DB continuity check.');
    }
  };

  const handleAddUni = async (e: FormEvent) => {
    e.preventDefault();
    const id = uniShort.trim().toLowerCase().replace(/[^a-z0-9]/g, '-') || `uni-${Date.now()}`;
    await onAddUniversity({
      id,
      name: uniName.trim(),
      shortName: uniShort.trim().toUpperCase(),
      country: uniCountry.trim(),
      region: uniCity.trim(),
      city: uniCity.trim(),
      domain: uniDomain.trim(),
      matricPattern: uniPattern.trim(),
      matricExample: uniExample.trim(),
      verificationMode: 'manual_review',
      partnershipStatus: 'independent_community',
      active: true,
      faculties: ['Arts', 'Sciences', 'Social Sciences', 'Engineering'],
    });
    setUniName('');
    setUniShort('');
    setUniCity('');
    setUniDomain('');
  };

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-2.5">
        <ShieldCheck className="w-8 h-8 text-[#2563EB] mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Founder &amp; Admin Console
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Restricted strictly to Firebase-verified administrator accounts (<code className="font-mono">email_verified == true</code>):{' '}
          <strong className="text-slate-700 dark:text-slate-200">facepoicampus@gmail.com</strong> (primary). Form-entered emails never grant admin access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Founder Administration Dashboard
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Authenticated as verified admin <strong className="text-[#2563EB]">{adminEmail}</strong> · Live Cloud Firestore &amp; backend counts — zero fabricated metrics.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleRunFailover}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs font-semibold text-[#2563EB] dark:text-[#00C2FF]"
          >
            <FlaskConical className="w-3.5 h-3.5" /> Test Failover
          </button>
          <button
            type="button"
            onClick={handleRunDbCheck}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
          >
            <Database className="w-3.5 h-3.5" /> Test DB Continuity
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setAdminTab('operations')}
          className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            adminTab === 'operations'
              ? 'bg-[#1877F2] text-white'
              : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Operations &amp; Verification Queues
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('capacity')}
          className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            adminTab === 'capacity'
              ? 'bg-[#1877F2] text-white'
              : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Real Capacity &amp; Scalability
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('resilience')}
          className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            adminTab === 'resilience'
              ? 'bg-[#1877F2] text-white'
              : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Self-Healing &amp; HA (100K)
        </button>
        <button
          type="button"
          onClick={() => setAdminTab('monetisation')}
          className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            adminTab === 'monetisation'
              ? 'bg-[#1877F2] text-white'
              : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Monetisation (20 Channels)
        </button>
      </div>

      {adminTab === 'capacity' ? (
        <CapacityScalabilityView isAdmin={isAdmin} getAdminToken={getAdminToken} />
      ) : adminTab === 'resilience' ? (
        <ResilienceSelfHealingPanel isAdmin={isAdmin} getAdminToken={getAdminToken} />
      ) : adminTab === 'monetisation' ? (
        <FounderMonetisationAdmin getAdminToken={getAdminToken} universities={universities} />
      ) : (
        <>
          {(failoverTestNote || dbTestNote) && (
        <div className="flex flex-wrap gap-3 text-xs p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          {failoverTestNote && <span><strong>Failover Test:</strong> {failoverTestNote}</span>}
          {dbTestNote && <span><strong>DB Continuity:</strong> {dbTestNote}</span>}
        </div>
      )}

      {/* Primary Live Student & Campus Metrics */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: 'Registered Students', value: liveCounts.usersTotal ?? studentStats.loadedSample },
          { label: 'Verified Students', value: studentStats.verified },
          { label: 'Active (30d)', value: studentStats.activeRecent },
          { label: 'Universities', value: universities.length },
          { label: 'Faculties / Depts', value: `${facultyDeptTotals.faculties} / ${facultyDeptTotals.departments}` },
          { label: 'Posts (total/loaded)', value: liveCounts.postsTotal ?? liveCounts.posts },
        ].map((stat) => (
          <div key={stat.label} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5">
            <p className="text-[11px] text-slate-500">{stat.label}</p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">{stat.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Stories Loaded', value: liveCounts.stories },
          { label: 'Academic Hub Files', value: liveCounts.resources },
          { label: 'Marketplace / Events', value: `${liveCounts.listings} / ${liveCounts.events}` },
          { label: 'Embedded Media Size', value: formatBytes(liveStorageBytes) },
        ].map((stat) => (
          <div key={stat.label} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-3">
            <p className="text-[11px] text-slate-500">{stat.label}</p>
            <p className="text-lg font-extrabold text-slate-900 dark:text-white">{stat.value}</p>
          </div>
        ))}
      </div>

      {/* Backend Health & Monthly Growth */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Server className="w-4 h-4 text-emerald-600" />
            Live Server Health &amp; Scalability Note
          </h2>
          {health ? (
            <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
              <span>Uptime: <strong>{health.uptimeSeconds}s</strong></span>
              <span>Memory RSS: <strong>{health.memoryRssMb} MB</strong></span>
              <span>Heap Used: <strong>{health.memoryHeapMb ?? '—'} MB</strong></span>
              <span>AI Ready: <strong>{health.aiConfigured ? 'Yes' : 'No'}</strong></span>
            </div>
          ) : (
            <p className="text-xs text-slate-500">Loading /api/admin/health…</p>
          )}
          <p className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-xl p-2.5">
            <strong>400k+ Student Honesty Audit:</strong> Current Firestore Spark free tier (50k read units / 40k write units per day) cannot serve 400,000+ concurrent students without CDN caching, external media buckets (Cloudflare R2 / Backblaze B2), database sharding/tiering, and formal load testing.
          </p>
        </section>

        <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-[#2563EB]" />
            Monthly Student Growth (Real Firestore Signups)
          </h2>
          {monthlyGrowth.rows.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 flex items-center gap-2">
              <Users className="w-4 h-4" />
              No student profile records loaded yet — growth bars appear automatically as real students register.
            </p>
          ) : (
            <div className="space-y-2 pt-1">
              {monthlyGrowth.rows.map(([month, count]) => (
                <div key={month} className="flex items-center gap-3 text-xs">
                  <span className="w-16 font-mono text-slate-500">{month}</span>
                  <div className="flex-1 h-4 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#2563EB] rounded-full"
                      style={{ width: `${Math.max(8, Math.round((count / monthlyGrowth.maxVal) * 100))}%` }}
                    />
                  </div>
                  <span className="w-8 text-right font-bold text-slate-900 dark:text-white">{count}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Infrastructure Provider Snapshot */}
      {providerData && (
        <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#2563EB]" />
            Provider Infrastructure Health ({providerData.summary.categoriesTotal} Categories · Up to {providerData.summary.maxPerCategory}/category)
          </h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="p-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
              <span className="block text-[10px] uppercase tracking-wide text-slate-500">1. Discovered Providers</span>
              <strong className="text-xl">{providerData.summary.discoveredTotal}</strong>
              <span className="block text-[10px] text-slate-500">
                {providerData.summary.eligibleRecurringTotal} eligible · {providerData.summary.excludedTotal} excluded
              </span>
            </div>
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-200">
              <span className="block text-[10px] uppercase tracking-wide text-blue-600">2. Registered Adapters</span>
              <strong className="text-xl">{providerData.summary.implementedAdaptersTotal}</strong>
              <span className="block text-[10px] text-blue-700/80 dark:text-blue-300/80">
                Awaiting creds: {providerData.summary.awaitingTotal} · Unverified: {providerData.summary.credentialsPresentUnverifiedTotal}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200">
              <span className="block text-[10px] uppercase tracking-wide text-emerald-600">3. Live Connections</span>
              <strong className="text-xl">{providerData.summary.liveConnectionsTotal}</strong>
              <span className="block text-[10px] text-emerald-700/80 dark:text-emerald-300/80">
                Active: {providerData.summary.connectedTotal} · Standby: {providerData.summary.standbyTotal} · Pools: {providerData.summary.uniqueConnectedQuotaPools}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-violet-50 dark:bg-violet-950/30 text-violet-900 dark:text-violet-200">
              <span className="block text-[10px] uppercase tracking-wide text-violet-600">4. Failover-Eligible</span>
              <strong className="text-xl">{providerData.summary.failoverReadyTotal}</strong>
              <span className="block text-[10px] text-violet-700/80 dark:text-violet-300/80">
                Exhausted: {providerData.summary.exhaustedTotal} · Failed: {providerData.summary.failedTotal}
              </span>
            </div>
          </div>
          <div className="overflow-x-auto max-h-60 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
            <table className="w-full text-left text-[11px]">
              <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 text-slate-500">
                <tr>
                  <th className="p-2">Provider</th>
                  <th className="p-2">Category</th>
                  <th className="p-2">Pool</th>
                  <th className="p-2">Status</th>
                  <th className="p-2">Usage / Limit</th>
                  <th className="p-2">Renewal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {providerData.providers.map((p) => (
                  <tr key={p.id}>
                    <td className="p-2 font-semibold text-slate-900 dark:text-white">{p.name}</td>
                    <td className="p-2 text-slate-500">{p.category}</td>
                    <td className="p-2 font-mono text-slate-500">{p.sharedQuotaGroup || '—'}</td>
                    <td className="p-2 capitalize">{p.status.replace(/_/g, ' ')}{p.verifiedByLiveTest ? ' ✓' : ''}</td>
                    <td className="p-2 font-mono">{p.used}/{p.quotaLimit} {p.quotaUnit}</td>
                    <td className="p-2 font-mono">{p.renewalDate ? p.renewalDate.slice(0, 10) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {providerData.events.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Recent Failover Events</p>
              {providerData.events.slice(0, 5).map((ev) => (
                <div key={ev.id} className="text-[11px] p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {ev.fromProvider} → <strong>{ev.toProvider || 'Queue'}</strong> · {ev.reason}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Support & Account Deletion Requests */}
      <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <LifeBuoy className="w-4 h-4 text-[#2563EB]" />
          Support &amp; Account Deletion Requests ({supportRequests.length})
        </h2>
        {supportRequests.length === 0 ? (
          <p className="text-xs text-slate-500">No authenticated support or deletion tickets in Firestore yet.</p>
        ) : (
          <div className="space-y-2">
            {supportRequests.map((req) => (
              <div key={req.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5">
                  <p className="font-bold text-slate-900 dark:text-white">
                    [{req.topic.toUpperCase()}] {req.subject}
                  </p>
                  <p className="text-slate-500">{req.contactEmail} · {req.message.slice(0, 140)}</p>
                </div>
                <select
                  value={req.status}
                  onChange={(e) => onUpdateSupportStatus(req.id, e.target.value as SupportRequest['status'])}
                  className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="open">Open</option>
                  <option value="reviewing">Reviewing</option>
                  <option value="resolved">Resolved</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Official Verification Sources & Authorized Roster */}
      <OfficialSourcesPanel getAdminToken={getAdminToken} />

      {/* Verification Queue */}
      <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
          Student Verification Queue ({verificationQueue.length})
        </h2>
        {verificationQueue.length === 0 ? (
          <p className="text-xs text-slate-500">No pending student verification requests in Firestore.</p>
        ) : (
          <div className="space-y-3">
            {verificationQueue.map((req) => {
              const uniRules = (departmentRulesByUniversity[req.universityId] || []).filter(
                (r) => r.universityId === req.universityId && r.active !== false
              );
              const facList = Array.from(new Set(uniRules.map((r) => r.facultyName))).sort();
              const isEditingThis = editingReqId === req.id;
              const activeCorrFac = isEditingThis ? correctionFaculty : req.faculty;
              const deptList = uniRules
                .filter((r) => r.facultyName === activeCorrFac)
                .map((r) => r.departmentName)
                .sort();
              return (
                <div key={req.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs space-y-1">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {req.fullName} · <span className="font-mono text-[#2563EB]">{req.matricNumber}</span>
                      </p>
                      <p className="text-slate-500">
                        {req.universityId} · {req.faculty} / {req.department} ({req.level})
                        {req.studentCategory ? ` · ${req.studentCategory.replace(/_/g, ' ')}` : ''}
                        {req.admissionYear ? ` · Admitted ${req.admissionYear}` : ''}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            req.status === 'verified'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : req.status === 'rejected'
                                ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                          }`}
                        >
                          Identity Status: {req.status.replace(/_/g, ' ')}
                        </span>
                        {req.formatValidationStatus && (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                              req.formatValidationStatus === 'matched_confirmed_rule'
                                ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-300'
                                : req.formatValidationStatus === 'matched_historical_rule' ||
                                    req.formatValidationStatus === 'historical_verification_required'
                                  ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300'
                                  : req.formatValidationStatus === 'mismatch'
                                    ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            Format: {req.formatValidationStatus.replace(/_/g, ' ')}
                          </span>
                        )}
                        {req.matchedRuleLabel && (
                          <span className="text-[10px] text-slate-500 font-mono">
                            ({req.matchedRuleLabel})
                          </span>
                        )}
                      </div>
                      {req.aiAdvisoryNote && (
                        <p className="text-[11px] text-slate-600 dark:text-slate-300">AI Advisory: {req.aiAdvisoryNote}</p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          if (isEditingThis) {
                            setEditingReqId(null);
                          } else {
                            setEditingReqId(req.id);
                            setCorrectionFaculty(req.faculty);
                            setCorrectionDept(req.department);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                      >
                        {isEditingThis ? 'Cancel Edit' : 'Correct Faculty/Dept'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const correction = isEditingThis
                            ? { faculty: correctionFaculty, department: correctionDept }
                            : undefined;
                          onReviewVerification(req, 'verified', 'Approved by authorized administrator.', correction);
                          setEditingReqId(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const correction = isEditingThis
                            ? { faculty: correctionFaculty, department: correctionDept }
                            : undefined;
                          onReviewVerification(req, 'rejected', 'Could not confirm submitted student details.', correction);
                          setEditingReqId(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-semibold"
                      >
                        <XCircle className="w-3.5 h-3.5" /> Reject
                      </button>
                    </div>
                  </div>
                  {isEditingThis && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Corrected Faculty</span>
                        {facList.length > 0 ? (
                          <select
                            value={correctionFaculty}
                            onChange={(e) => {
                              const nf = e.target.value;
                              setCorrectionFaculty(nf);
                              const firstDept = uniRules.find((r) => r.facultyName === nf)?.departmentName || '';
                              setCorrectionDept(firstDept);
                            }}
                            className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          >
                            {facList.map((f) => (
                              <option key={f} value={f}>{f}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            value={correctionFaculty}
                            onChange={(e) => setCorrectionFaculty(e.target.value)}
                            className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                        )}
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Corrected Department</span>
                        {deptList.length > 0 ? (
                          <select
                            value={correctionDept}
                            onChange={(e) => setCorrectionDept(e.target.value)}
                            className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          >
                            {deptList.map((d) => (
                              <option key={d} value={d}>{d}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            value={correctionDept}
                            onChange={(e) => setCorrectionDept(e.target.value)}
                            className="w-full min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                          />
                        )}
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Moderation Reports */}
      <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Flag className="w-4 h-4 text-amber-600" />
          Moderation &amp; Fraud Reports ({reports.length})
        </h2>
        {reports.length === 0 ? (
          <p className="text-xs text-slate-500">No open moderation or copyright reports.</p>
        ) : (
          <div className="space-y-2">
            {reports.map((rep) => (
              <div key={rep.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">{rep.targetType}</span> · {rep.targetTitle || rep.targetId}
                  <p className="text-slate-500">{rep.reason}</p>
                </div>
                <select
                  value={rep.status}
                  onChange={(e) => onUpdateReportStatus(rep.id, e.target.value as ReportRecord['status'])}
                  className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="open">Open</option>
                  <option value="reviewing">Reviewing</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Central University Faculty, Department & Matriculation Directory */}
      <UniversityDirectoryAdmin
        universities={universities}
        departmentRulesByUniversity={departmentRulesByUniversity}
        facultiesByUniversity={facultiesByUniversity}
        auditLogs={auditLogs}
        getAdminToken={getAdminToken}
        onSelectDirectoryUniversity={onSelectDirectoryUniversity}
        onSaveDepartmentRule={onSaveDepartmentRule}
        onToggleDepartmentActive={onToggleDepartmentActive}
        onVerifyDepartmentRule={onVerifyDepartmentRule}
        onSaveFacultyRecord={onSaveFacultyRecord}
        onDeleteDepartmentRule={onDeleteDepartmentRule}
        onBulkImportRules={onBulkImportRules}
        onSeedAauBaseline={onSeedAauBaseline}
        onUpdateUniversity={onUpdateUniversity}
      />

      {/* Add University to Registry */}
      <form onSubmit={handleAddUni} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#2563EB]" />
          Add Institution to Multi-University Registry
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input required placeholder="Full University Name" value={uniName} onChange={(e) => setUniName(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
          <input required placeholder="Short Name (e.g. OAU)" value={uniShort} onChange={(e) => setUniShort(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
          <input required placeholder="City" value={uniCity} onChange={(e) => setUniCity(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input required placeholder="Country" value={uniCountry} onChange={(e) => setUniCountry(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
          <input required placeholder="Domain (e.g. oauife.edu.ng)" value={uniDomain} onChange={(e) => setUniDomain(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
          <input required placeholder="Matric Regex Pattern" value={uniPattern} onChange={(e) => setUniPattern(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white" />
          <input required placeholder="Example Matric" value={uniExample} onChange={(e) => setUniExample(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white" />
        </div>
        <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
          Add University
        </button>
      </form>
        </>
      )}
    </div>
  );
}
