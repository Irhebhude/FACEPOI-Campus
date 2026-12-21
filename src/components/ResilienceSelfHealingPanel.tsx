import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  FlaskConical,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';

interface ResilienceOverviewPayload {
  generatedAt: string;
  lastRecoveryRunAt: string | null;
  lastRecoveryMs: number;
  gatewayErrorRatePct: number;
  services: Array<{
    id: string;
    label: string;
    status: 'operational' | 'degraded' | 'recovering' | 'unavailable';
    independentOfAi: boolean;
    fallbackMode: string;
    operationalBackends: number;
    detail: string;
  }>;
  categories: Array<{
    category: string;
    label: string;
    strategy: string;
    totalRegistered: number;
    operational: number;
    awaitingCredentials: number;
    openCircuits: number;
    degraded: number;
    activePrimary: string;
    nextResetNote: string;
  }>;
  incidents: Array<{
    id: string;
    service: string;
    category: string;
    severity: 'info' | 'warning' | 'critical';
    status: 'open' | 'recovering' | 'resolved';
    summary: string;
    detectedAt: string;
    resolvedAt?: string;
    recoveryDurationMs?: number;
  }>;
  aiQueue: {
    activeRequests: number;
    maxConcurrent: number;
    queueDepth: number;
    maxQueueDepth: number;
    perStudentMaxPerMin: number;
    totalQueued: number;
    totalRateLimited: number;
    totalRejectedQueueFull: number;
    avgQueueWaitMs: number;
    eligibleProviders: Array<{
      id: string;
      name: string;
      status: string;
      circuitState: string;
      resetSchedule: string;
      rateLimitRemaining: number | null;
      retryAfterAt: string | null;
    }>;
  };
  backups: Array<{
    backupId: string;
    createdAt: string;
    shardsCount: number;
    totalBytes: number;
    integrityVerified: boolean;
  }>;
  readiness100k: Array<{
    target: string;
    currentMeasured: number;
    requiredTarget: number;
    gapRatio: number;
    achieved: boolean;
    bottleneck: string;
  }>;
  lastSelfTest: {
    runId: string;
    executedAt: string;
    passedCount: number;
    totalChecks: number;
    allPassed: boolean;
    checks: Array<{
      name: string;
      passed: boolean;
      durationMs: number;
      mode: 'live_local' | 'simulated_sandbox';
      detail: string;
    }>;
  } | null;
}

interface ResilienceSelfHealingPanelProps {
  isAdmin: boolean;
  getAdminToken: () => Promise<string | null>;
}

const STATUS_DOT: Record<string, string> = {
  operational: 'text-emerald-600 dark:text-emerald-400',
  degraded: 'text-amber-600 dark:text-amber-400',
  recovering: 'text-[#1877F2] dark:text-[#60A5FA]',
  unavailable: 'text-rose-600 dark:text-rose-400',
};

export function ResilienceSelfHealingPanel({ isAdmin, getAdminToken }: ResilienceSelfHealingPanelProps) {
  const [data, setData] = useState<ResilienceOverviewPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [actionBanner, setActionBanner] = useState('');

  const authHeaders = useCallback(async () => {
    const token = await getAdminToken();
    return {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }, [getAdminToken]);

  const loadOverview = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/admin/resilience/overview', { headers: await authHeaders() });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Could not load resilience telemetry.');
      setData(json as ResilienceOverviewPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed loading resilience status.');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, authHeaders]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRecover = async () => {
    setBusyAction('recover');
    setError('');
    setActionBanner('');
    try {
      const res = await fetch('/api/admin/resilience/recover', {
        method: 'POST',
        headers: await authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Recovery cycle failed.');
      if (json.overview) setData(json.overview as ResilienceOverviewPayload);
      setActionBanner('Self-healing recovery cycle finished.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery cycle error.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelfTest = async () => {
    setBusyAction('selftest');
    setError('');
    setActionBanner('');
    try {
      const res = await fetch('/api/admin/resilience/self-test', {
        method: 'POST',
        headers: await authHeaders(),
      });
      const json = await res.json();
      if (!res.ok && !json.report) throw new Error(json.error || 'Self-test failed.');
      setActionBanner(
        json.report
          ? `Resilience self-test complete: ${json.report.passedCount}/${json.report.totalChecks} checks passed.`
          : 'Self-test completed.'
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Self-test error.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateBackup = async () => {
    setBusyAction('backup');
    setError('');
    setActionBanner('');
    try {
      const res = await fetch('/api/admin/resilience/backup', {
        method: 'POST',
        headers: await authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Backup creation failed.');
      setActionBanner(
        `Verified backup ${json.backup?.backupId || ''} created (${json.backup?.shardsCount || 0} shards).`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup error.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestRestore = async (backupId: string) => {
    setBusyAction(`restore:${backupId}`);
    setError('');
    setActionBanner('');
    try {
      const res = await fetch(`/api/admin/resilience/backup/${encodeURIComponent(backupId)}/test-restore`, {
        method: 'POST',
        headers: await authHeaders(),
      });
      const json = await res.json();
      setActionBanner(
        json.ok
          ? `Isolated restore test passed for ${backupId} (${json.restoredShards} shards, ${json.totalRowsVerified} rows in ${json.restoreDurationMs}ms).`
          : `Restore test failed for ${backupId}: ${(json.failedChecks || []).join(', ')}`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Restore test failed.');
    } finally {
      setBusyAction(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="fb-card rounded-2xl p-6 text-center space-y-2">
        <ShieldAlert className="w-8 h-8 text-amber-500 mx-auto" />
        <p className="text-sm font-bold text-slate-900 dark:text-white">Administrator Access Required</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Self-healing, failover, and backup restore controls are restricted to authorized administrators.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="fb-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#1877F2]" />
            <span>Self-Healing &amp; High-Availability Control Plane</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Zero-cost (₦0) fault isolation, circuit breakers, AI request queueing, verified backup restores, and honest 100K readiness tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadOverview()}
            className="h-9 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={handleRecover}
            className="h-9 px-3 rounded-xl bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busyAction === 'recover' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Run Recovery Cycle
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={handleCreateBackup}
            className="h-9 px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busyAction === 'backup' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
            Create Backup
          </button>
          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={handleSelfTest}
            className="h-9 px-3 rounded-xl bg-violet-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {busyAction === 'selftest' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
            Run Resilience Self-Test
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-xs font-medium text-red-700 dark:text-red-300">
          {error}
        </div>
      )}
      {actionBanner && (
        <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 text-xs font-medium text-emerald-700 dark:text-emerald-300">
          {actionBanner}
        </div>
      )}

      {!data && loading && (
        <div className="fb-card rounded-2xl p-8 flex items-center justify-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
          Loading live resilience telemetry…
        </div>
      )}

      {data && (
        <>
          {/* 1. Honest 100K Users & 100K AI Target Readiness */}
          <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#1877F2]" />
                100K Target Readiness &amp; Bottleneck Audit (Zero-Inflation)
              </h3>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                API error rate today: {data.gatewayErrorRatePct}% · Last recovery: {data.lastRecoveryMs}ms
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.readiness100k.map((item) => (
                <div
                  key={item.target}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{item.target}</span>
                    <span
                      className={`text-[11px] font-bold ${
                        item.achieved ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {item.achieved ? 'Achieved' : 'Not yet verified'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                    Measured: <strong>{item.currentMeasured.toLocaleString()}</strong> / Target:{' '}
                    <strong>{item.requiredTarget.toLocaleString()}</strong> ({item.gapRatio}%)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{item.bottleneck}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 2. Independently Recoverable Services (8) */}
          <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Independently Recoverable Platform Services ({data.services.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {data.services.map((svc) => (
                <div
                  key={svc.id}
                  className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">{svc.label}</span>
                    <span className={`text-[11px] font-bold capitalize shrink-0 ${STATUS_DOT[svc.status] || ''}`}>
                      {svc.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{svc.fallbackMode}</p>
                  <p className="text-[10px] text-slate-400">
                    {svc.independentOfAi ? 'Isolated from AI outages' : 'Queued with auto-failover'}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* 3. AI Orchestration Queue & Provider Health */}
          <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#7C3AED]" />
                FACEPOI Campus AI Orchestration &amp; Request Queue (Admin Internal)
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Active: {data.aiQueue.activeRequests}/{data.aiQueue.maxConcurrent} · Queued: {data.aiQueue.queueDepth}/
                {data.aiQueue.maxQueueDepth} · Limit: {data.aiQueue.perStudentMaxPerMin}/min/student
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Total Queued</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">{data.aiQueue.totalQueued}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Rate-Limited (429)</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">{data.aiQueue.totalRateLimited}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Queue-Full Shed (503)</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">{data.aiQueue.totalRejectedQueueFull}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800">
                <p className="text-[10px] text-slate-500">Avg Queue Wait</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">{data.aiQueue.avgQueueWaitMs} ms</p>
              </div>
            </div>
            {data.aiQueue.eligibleProviders.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                      <th className="py-2 pr-3 font-semibold">Provider</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 pr-3 font-semibold">Circuit</th>
                      <th className="py-2 pr-3 font-semibold">Remaining</th>
                      <th className="py-2 font-semibold">Reset Schedule</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.aiQueue.eligibleProviders.map((p) => (
                      <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/60">
                        <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{p.name}</td>
                        <td className="py-2 pr-3 capitalize text-slate-600 dark:text-slate-300">{p.status.replace(/_/g, ' ')}</td>
                        <td className="py-2 pr-3 font-mono text-[11px]">{p.circuitState}</td>
                        <td className="py-2 pr-3 tabular-nums">{p.rateLimitRemaining ?? 'Not reported'}</td>
                        <td className="py-2 text-slate-500 dark:text-slate-400">{p.resetSchedule}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 4. 13-Category Failover & Circuit Matrix */}
          <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Automatic Failover Matrix (All 13 Infrastructure Categories)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2 pr-3 font-semibold">Category</th>
                    <th className="py-2 pr-3 font-semibold">Strategy</th>
                    <th className="py-2 pr-3 font-semibold">Operational</th>
                    <th className="py-2 pr-3 font-semibold">Awaiting Keys</th>
                    <th className="py-2 pr-3 font-semibold">Open Circuits</th>
                    <th className="py-2 font-semibold">Active Primary</th>
                  </tr>
                </thead>
                <tbody>
                  {data.categories.map((cat) => (
                    <tr key={cat.category} className="border-b border-slate-100 dark:border-slate-800/60">
                      <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{cat.label}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">{cat.strategy}</td>
                      <td className="py-2 pr-3 tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                        {cat.operational} / {cat.totalRegistered}
                      </td>
                      <td className="py-2 pr-3 tabular-nums text-slate-500">{cat.awaitingCredentials}</td>
                      <td className={`py-2 pr-3 tabular-nums font-semibold ${cat.openCircuits > 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                        {cat.openCircuits}
                      </td>
                      <td className="py-2 text-slate-600 dark:text-slate-300 truncate max-w-[200px]">{cat.activePrimary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* 5. Verified Backups & Isolated Restore Dry-Runs */}
          <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              Database Backups &amp; Tested Restoration ({data.backups.length})
            </h3>
            {data.backups.length === 0 ? (
              <p className="text-xs text-slate-500">No backups recorded yet. Click “Create Backup” to snapshot and verify all SQLite WAL shards.</p>
            ) : (
              <div className="space-y-2">
                {data.backups.slice(0, 6).map((bkp) => (
                  <div
                    key={bkp.backupId}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="space-y-0.5">
                      <p className="font-mono font-bold text-slate-900 dark:text-white">{bkp.backupId}</p>
                      <p className="text-[11px] text-slate-500">
                        {new Date(bkp.createdAt).toLocaleString()} · {bkp.shardsCount} shards ·{' '}
                        {Math.round(bkp.totalBytes / 1024)} KB ·{' '}
                        {bkp.integrityVerified ? 'Integrity verified' : 'Check failed'}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleTestRestore(bkp.backupId)}
                      className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[#1877F2] font-semibold text-xs whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
                    >
                      {busyAction === `restore:${bkp.backupId}` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      Test Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 6. Latest Resilience Self-Test Report */}
          {data.lastSelfTest && (
            <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Latest Resilience Self-Test ({data.lastSelfTest.passedCount}/{data.lastSelfTest.totalChecks} Passed)
                </h3>
                <span className="text-[11px] text-slate-500 font-mono">{data.lastSelfTest.runId}</span>
              </div>
              <div className="space-y-2">
                {data.lastSelfTest.checks.map((chk) => (
                  <div
                    key={chk.name}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 flex items-start gap-2.5 text-xs"
                  >
                    {chk.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-slate-900 dark:text-white">{chk.name}</strong>
                        <span className="text-[10px] font-mono text-slate-500">
                          {chk.mode === 'live_local' ? 'LIVE LOCAL' : 'SIMULATED SANDBOX'} · {chk.durationMs}ms
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300">{chk.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 7. Incident & Recovery Timeline */}
          <section className="fb-card rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Incident &amp; Recovery Timeline ({data.incidents.length})
            </h3>
            {data.incidents.length === 0 ? (
              <p className="text-xs text-slate-500">No resilience incidents recorded.</p>
            ) : (
              <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                {data.incidents.map((inc) => (
                  <div
                    key={inc.id}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 flex items-start gap-2 text-xs"
                  >
                    {inc.severity === 'critical' ? (
                      <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                    ) : inc.severity === 'warning' ? (
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-slate-800 dark:text-slate-200">{inc.summary}</p>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {new Date(inc.detectedAt).toLocaleString()} · {inc.category} · {inc.status}
                        {typeof inc.recoveryDurationMs === 'number' ? ` · ${inc.recoveryDurationMs}ms recovery` : ''}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
