import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Cpu,
  Database,
  Flame,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Wifi,
  XCircle,
} from 'lucide-react';

interface CapacityOverviewClientPayload {
  generatedAt: string;
  budgetPolicy: string;
  paidServicesActive: false;
  hostHardware: {
    cpuCores: number;
    totalRamMb: number;
    freeRamMb: number;
    ulimitFd: number;
    somaxconn: number;
  };
  storage: {
    driverName: string;
    storageRootExists: boolean;
    filesystemTotalGb: number;
    filesystemTotalTb: number;
    filesystemAvailableGb: number;
    filesystemAvailableTb: number;
    provisionedObjectsCount: number;
    provisionedObjectsBytes: number;
    replicaZonesCount: number;
    integrityVerifiedCount: number;
    integrityFailuresCount: number;
    externalCloudProvisionedGb: number;
    externalPools: Array<{
      id: string;
      name: string;
      advertisedLimitGb: number;
      provisionedGb: number;
      configured: boolean;
      requiredEnvKeys: string[];
      note: string;
    }>;
    writesTotal: number;
    readsTotal: number;
  };
  database: {
    engine: string;
    shardCount: number;
    readReplicasPerShard: number;
    totalPoolConnections: number;
    journalMode: string;
    totalSizeBytes: number;
    totalRows: number;
    readsTotal: number;
    writesTotal: number;
    avgReadLatencyMs: number;
    avgWriteLatencyMs: number;
    shards: Array<{
      shardId: number;
      fileName: string;
      sizeBytes: number;
      accountsCount: number;
      postsCount: number;
      messagesCount: number;
      searchDocsCount: number;
      sandboxRowsCount: number;
      integrityOk: boolean;
    }>;
    latestBackup: {
      backupId: string;
      createdAt: string;
      shardsCount: number;
      totalBytes: number;
      integrityVerified: boolean;
    } | null;
    backupsTotal: number;
    firestoreProjectDatabaseId: string;
    firestoreSparkReadUnitsPerDay: number;
    firestoreSparkWriteUnitsPerDay: number;
    firestoreSparkStorageLimitGb: number;
  };
  realtime: {
    websocketPath: string;
    ssePath: string;
    horizontalBusMode: 'single_node_local_bus' | 'external_pubsub_configured';
    activeWebsocketConnections: number;
    activeSseConnections: number;
    totalActiveConnections: number;
    peakConcurrentConnections: number;
    totalConnectionsAccepted: number;
    messagesBroadcastTotal: number;
    droppedBackpressureCount: number;
    processFdLimit: number;
  };
  gateway: {
    dayKey: string;
    requestsTodayTotal: number;
    requestsTodaySucceeded: number;
    requestsTodayFailed: number;
    currentRps: number;
    peakRpsObserved: number;
    latencySampleCount: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    p99LatencyMs: number;
    cacheEntriesCount: number;
    cacheMaxEntries: number;
    cacheHitsToday: number;
    cacheMissesToday: number;
    cacheHitRatioPct: number;
    workerQueueDepth: number;
    workerProcessedTotal: number;
    workerFailedTotal: number;
    cpuUtilizationPct: number;
    cpuCores: number;
    memoryRssMb: number;
    memoryHeapUsedMb: number;
    systemTotalMemoryMb: number;
    systemFreeMemoryMb: number;
    activeTcpConnections: number;
  };
  auth: {
    primaryProvider: string;
    registeredLocalProfiles: number;
    verifiedStudents: number;
    identityPlatformFreeMauLimit: number;
    firestoreSparkAuthSignupBottleneckNote: string;
  };
  failoverPerformance: {
    autoSwitchCount: number;
    successfulFallbacks: number;
    failedFallbacks: number;
    avgDecisionLatencyMs: number;
    decisionsUnder100MsCount: number;
    avgFallbackResponseLatencyMs: number;
    operationalProvidersCount: number;
    totalRegisteredProviders: number;
  };
  capacityMatrix: Array<{
    category: string;
    theoreticalMultiNode: string;
    providerAdvertised: string;
    actualProvisioned: string;
    measuredProduction: string;
    bottleneckNote: string;
  }>;
  providerQuotas: Array<{
    id: string;
    name: string;
    category: string;
    credentialsConfigured: boolean;
    verifiedLive: boolean;
    quotaLabel: string;
    used: number;
    quotaLimit: number;
    remaining: number | null;
    resetSchedule: string;
    renewalDate: string | null;
    status: string;
  }>;
  lastLoadTestReport: {
    runId: string;
    startedAt: string;
    completedAt: string;
    targetBaseUrl: string;
    sandboxIsolated: boolean;
    thirdPartyTrafficSent: false;
    slaThresholds: {
      maxErrorRatePct: number;
      maxP95LatencyMs: number;
      maxP99LatencyMs: number;
      requestTimeoutMs: number;
    };
    stagesRequested: number[];
    stagesExecuted: number;
    maxPassedConcurrency: number;
    haltedAtConcurrency: number | null;
    haltReason: string | null;
    peakMeasuredRps: number;
    sandboxCleanupDeletedObjects: number;
    sandboxCleanupDeletedDbRows: number;
    sandboxCleanupDeletedNotifications: number;
    stages: Array<{
      concurrency: number;
      status: 'passed' | 'failed' | 'not_run_previous_failed';
      passed: boolean;
      failureReason?: string;
      totalRequests: number;
      succeededRequests: number;
      failedRequests: number;
      errorRatePct: number;
      durationMs: number;
      measuredRps: number;
      p50LatencyMs: number;
      p95LatencyMs: number;
      p99LatencyMs: number;
      maxLatencyMs: number;
      serverCpuPct: number;
      serverMemoryRssMb: number;
      operationBreakdown: Array<{
        operation: string;
        count: number;
        failures: number;
        avgLatencyMs: number;
      }>;
    }>;
  } | null;
}

interface NineSectionReportClient {
  generatedAt: string;
  budgetPolicy: string;
  sections: Array<{
    id: number;
    title: string;
    verifiedStatus: 'measured' | 'provisioned_untested' | 'limited_by_free_tier';
    summary: string;
    metrics: Record<string, string | number | boolean | null>;
    evidence: string;
  }>;
}

interface CapacityScalabilityViewProps {
  isAdmin: boolean;
  getAdminToken: () => Promise<string | null>;
}

const VERIFIED_BADGE: Record<string, { label: string; style: string }> = {
  measured: {
    label: 'Measured',
    style: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900',
  },
  provisioned_untested: {
    label: 'Provisioned (Untested)',
    style: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900',
  },
  limited_by_free_tier: {
    label: 'Limited by ₦0 Tier',
    style: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900',
  },
};

export function CapacityScalabilityView({ isAdmin, getAdminToken }: CapacityScalabilityViewProps) {
  const [overview, setOverview] = useState<CapacityOverviewClientPayload | null>(null);
  const [report, setReport] = useState<NineSectionReportClient | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningLoadTest, setRunningLoadTest] = useState(false);
  const [loadTestActiveStage, setLoadTestActiveStage] = useState<number | null>(null);
  const [maxStageCap, setMaxStageCap] = useState<number>(100000);
  const [backingUp, setBackingUp] = useState(false);
  const [verifyingStorage, setVerifyingStorage] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  const adminFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const token = await getAdminToken();
      if (!token) {
        throw new Error('Administrator authorization token is required.');
      }
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (init.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      return fetch(url, { ...init, headers });
    },
    [getAdminToken]
  );

  const fetchData = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await adminFetch('/api/capacity/report');
      const json = (await res.json()) as {
        overview?: CapacityOverviewClientPayload;
        report?: NineSectionReportClient;
        error?: string;
      };
      if (!res.ok || !json.overview || !json.report) {
        setBanner({ kind: 'warn', text: json.error || `Failed loading capacity telemetry (HTTP ${res.status}).` });
        return;
      }
      setOverview(json.overview);
      setReport(json.report);
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Unable to reach /api/capacity/report.' });
    } finally {
      setLoading(false);
    }
  }, [adminFetch, isAdmin]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!runningLoadTest || !isAdmin) return;
    const timer = setInterval(async () => {
      try {
        const res = await adminFetch('/api/capacity/loadtest/status');
        if (!res.ok) return;
        const json = (await res.json()) as { running?: boolean; activeStageConcurrency?: number | null };
        setLoadTestActiveStage(json.activeStageConcurrency ?? null);
      } catch {
        // ignore transient polling error
      }
    }, 600);
    return () => clearInterval(timer);
  }, [runningLoadTest, isAdmin, adminFetch]);

  const handleRunLoadTest = async () => {
    setRunningLoadTest(true);
    setBanner(null);
    setLoadTestActiveStage(100);
    try {
      const res = await adminFetch('/api/capacity/loadtest/run', {
        method: 'POST',
        body: JSON.stringify({ maxStageConcurrency: maxStageCap }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        report?: CapacityOverviewClientPayload['lastLoadTestReport'];
      };
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Progressive load test failed.' });
        return;
      }
      const lt = json.report;
      setBanner({
        kind: lt && lt.maxPassedConcurrency > 0 ? 'ok' : 'warn',
        text: lt
          ? `Load test ${lt.runId} finished: verified up to ${lt.maxPassedConcurrency.toLocaleString()} concurrent VUs (${lt.peakMeasuredRps.toLocaleString()} RPS peak).${lt.haltedAtConcurrency ? ` Halted at ${lt.haltedAtConcurrency.toLocaleString()} VUs.` : ''}`
          : 'Progressive load test completed.',
      });
      await fetchData();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Load test request error.' });
    } finally {
      setRunningLoadTest(false);
      setLoadTestActiveStage(null);
    }
  };

  const handleBackup = async () => {
    setBackingUp(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/capacity/backup', { method: 'POST' });
      const json = (await res.json()) as {
        ok?: boolean;
        backup?: { backupId: string; shardsCount: number; totalBytes: number };
        error?: string;
      };
      if (!res.ok || !json.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Backup verification failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: `Verified backup ${json.backup?.backupId} created (${json.backup?.shardsCount} shards, ${Math.round((json.backup?.totalBytes || 0) / 1024)} KB, SHA-256 + PRAGMA integrity_check OK).`,
      });
      await fetchData();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Backup error.' });
    } finally {
      setBackingUp(false);
    }
  };

  const handleVerifyStorage = async () => {
    setVerifyingStorage(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/capacity/storage/verify', { method: 'POST' });
      const json = (await res.json()) as {
        ok?: boolean;
        result?: { total: number; verified: number; failed: number };
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Storage integrity scan failed.' });
        return;
      }
      setBanner({
        kind: json.result?.failed === 0 ? 'ok' : 'warn',
        text: `Storage replica integrity scan: ${json.result?.verified ?? 0}/${json.result?.total ?? 0} objects verified (${json.result?.failed ?? 0} mismatches).`,
      });
      await fetchData();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Storage verification error.' });
    } finally {
      setVerifyingStorage(false);
    }
  };

  const handleCopyReport = async () => {
    if (!report) return;
    const text = report.sections
      .map((s) => `${s.id}. ${s.title} [${s.verifiedStatus}]\n${s.summary}\nEvidence: ${s.evidence}\n`)
      .join('\n');
    try {
      await navigator.clipboard.writeText(`FACEPOI CAMPUS — Capacity Report (${report.generatedAt})\n${report.budgetPolicy}\n\n${text}`);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
    } catch {
      // ignore clipboard restriction
    }
  };

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-2.5">
        <ShieldAlert className="w-8 h-8 text-[#1877F2] mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Administrator Sign-In Required
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Infrastructure capacity telemetry, storage integrity verification, database shard backups, and progressive load tests are restricted to verified administrators.
        </p>
      </div>
    );
  }

  if (loading && !overview) {
    return (
      <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-10 flex items-center justify-center gap-2 text-xs text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
        Collecting real host, shard, storage, gateway, and load-test telemetry…
      </div>
    );
  }

  if (!overview || !report) {
    return (
      <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-3">
        <p className="text-xs text-rose-600">{banner?.text || 'Unable to load capacity overview.'}</p>
        <button
          type="button"
          onClick={() => void fetchData()}
          className="px-4 py-2 rounded-xl bg-[#1877F2] text-white text-xs font-semibold whitespace-nowrap shrink-0"
        >
          Retry
        </button>
      </div>
    );
  }

  const lt = overview.lastLoadTestReport;

  return (
    <div className="space-y-5">
      {/* Header & Execution Controls */}
      <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              Real Infrastructure Capacity &amp; Scalability Verification
            </h2>
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900">
              {overview.budgetPolicy}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Strictly measured telemetry separating theoretical targets, provider-advertised limits, provisioned infrastructure, and real load-tested capacity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <span>Max Stage:</span>
            <select
              value={maxStageCap}
              disabled={runningLoadTest}
              onChange={(e) => setMaxStageCap(Number(e.target.value))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0B101B] text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums"
            >
              <option value={1000}>1,000 VUs</option>
              <option value={5000}>5,000 VUs</option>
              <option value={10000}>10,000 VUs</option>
              <option value={50000}>50,000 VUs</option>
              <option value={100000}>100,000 VUs</option>
            </select>
          </label>
          <button
            type="button"
            disabled={runningLoadTest}
            onClick={() => void handleRunLoadTest()}
            className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {runningLoadTest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {runningLoadTest
              ? `Testing ${loadTestActiveStage ? `${loadTestActiveStage.toLocaleString()} VUs…` : '…'}`
              : 'Run Progressive Load Test'}
          </button>
          <button
            type="button"
            disabled={backingUp}
            onClick={() => void handleBackup()}
            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B101B] text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {backingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5 text-emerald-600" />}
            Verified DB Backup
          </button>
          <button
            type="button"
            disabled={verifyingStorage}
            onClick={() => void handleVerifyStorage()}
            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B101B] text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {verifyingStorage ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <HardDrive className="w-3.5 h-3.5 text-[#1877F2]" />}
            Verify Storage
          </button>
          <button
            type="button"
            onClick={() => void fetchData()}
            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B101B] text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {banner && (
        <div
          className={`rounded-xl px-4 py-3 text-xs font-medium border flex items-center gap-2 ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-200'
              : 'bg-amber-50 border-amber-200 text-amber-800 dark:bg-amber-950/30 dark:border-amber-900 dark:text-amber-200'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      {/* 4 Executive KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Provisioned Storage</span>
            <HardDrive className="w-4 h-4 text-[#1877F2]" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {overview.storage.filesystemAvailableGb.toLocaleString()} GB
            <span className="text-xs font-semibold text-slate-500 ml-1.5">
              ({overview.storage.filesystemAvailableTb} TB)
            </span>
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Local 2-zone SHA-256 · External free cloud: {overview.storage.externalCloudProvisionedGb} GB
          </p>
        </div>

        <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Database &amp; Quota Floor</span>
            <Database className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {overview.database.shardCount} Shards · {overview.database.totalPoolConnections} Conns
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Firestore Spark: 1 GiB · 50k reads / 40k writes/day
          </p>
        </div>

        <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>API Latency &amp; RPS</span>
            <Activity className="w-4 h-4 text-violet-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {(lt ? lt.peakMeasuredRps : overview.gateway.peakRpsObserved).toLocaleString()} RPS
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Live p50 {overview.gateway.p50LatencyMs}ms · p95 {overview.gateway.p95LatencyMs}ms · p99 {overview.gateway.p99LatencyMs}ms
          </p>
        </div>

        <div className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Verified Concurrency &amp; Host</span>
            <Cpu className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {lt ? `${lt.maxPassedConcurrency.toLocaleString()} VUs` : 'Untested'}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {overview.hostHardware.cpuCores} vCPU · {overview.hostHardware.totalRamMb} MB RAM · {overview.gateway.cpuUtilizationPct}% CPU
          </p>
        </div>
      </div>

      {/* Live Host, Realtime Sockets, Cache & Failover Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {[
          { label: 'Requests Today', value: overview.gateway.requestsTodayTotal.toLocaleString() },
          { label: 'L1 Cache Hit', value: `${overview.gateway.cacheHitRatioPct}%` },
          { label: 'Worker Queue', value: `${overview.gateway.workerQueueDepth} / ${overview.gateway.workerProcessedTotal} done` },
          { label: 'WS + SSE Active', value: `${overview.realtime.totalActiveConnections} (peak ${overview.realtime.peakConcurrentConnections})` },
          { label: 'TCP Connections', value: overview.gateway.activeTcpConnections.toLocaleString() },
          { label: 'Memory RSS', value: `${overview.gateway.memoryRssMb} MB` },
          { label: 'Failover Decision', value: `${overview.failoverPerformance.avgDecisionLatencyMs}ms avg` },
          { label: 'Operational APIs', value: `${overview.failoverPerformance.operationalProvidersCount} / ${overview.failoverPerformance.totalRegisteredProviders}` },
        ].map((metric) => (
          <div
            key={metric.label}
            className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2.5"
          >
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{metric.label}</p>
            <p className="text-sm font-bold text-slate-900 dark:text-white tabular-nums mt-0.5 truncate">{metric.value}</p>
          </div>
        ))}
      </div>

      {/* 5-Category Honest Capacity Matrix */}
      <section className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Server className="w-4 h-4 text-[#1877F2]" />
            Five-Category Capacity Classification (No Estimated Inflation)
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            ulimit -n {overview.hostHardware.ulimitFd.toLocaleString()} · somaxconn {overview.hostHardware.somaxconn}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0B101B] text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-4">Theoretical Multi-Node</th>
                <th className="py-2.5 px-4">Provider-Advertised</th>
                <th className="py-2.5 px-4">Actual Provisioned</th>
                <th className="py-2.5 px-4">Measured Production</th>
                <th className="py-2.5 px-4">Primary Bottleneck</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {overview.capacityMatrix.map((row) => (
                <tr key={row.category} className="align-top hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">{row.category}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 min-w-[190px]">{row.theoreticalMultiNode}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300 min-w-[200px]">{row.providerAdvertised}</td>
                  <td className="py-3 px-4 font-medium text-slate-800 dark:text-slate-200 min-w-[200px]">{row.actualProvisioned}</td>
                  <td className="py-3 px-4 font-medium text-[#1877F2] dark:text-sky-300 min-w-[200px] tabular-nums">{row.measuredProduction}</td>
                  <td className="py-3 px-4 text-amber-700 dark:text-amber-300 min-w-[210px]">{row.bottleneckNote}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Progressive Load Test Stage Table */}
      <section className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-500" />
              Progressive Load Test Results (Isolated Local Sandbox · Zero 3rd-Party Traffic)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              SLA Gate: Error Rate &le; 1.0%, p95 &le; 1,000ms, p99 &le; 2,500ms. Halts automatically upon threshold failure.
            </p>
          </div>
          {lt && (
            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Run <strong className="text-slate-800 dark:text-slate-200">{lt.runId}</strong> · Cleanup purged {lt.sandboxCleanupDeletedDbRows} rows, {lt.sandboxCleanupDeletedObjects} files, {lt.sandboxCleanupDeletedNotifications} notifs
            </div>
          )}
        </div>

        {!lt ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No progressive load test has been recorded yet. Click <strong>Run Progressive Load Test</strong> above to empirically benchmark stages 100 through 100,000 VUs.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0B101B] text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-2.5 px-4">Concurrency</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Requests</th>
                  <th className="py-2.5 px-4">Error %</th>
                  <th className="py-2.5 px-4">RPS</th>
                  <th className="py-2.5 px-4">p50 ms</th>
                  <th className="py-2.5 px-4">p95 ms</th>
                  <th className="py-2.5 px-4">p99 ms</th>
                  <th className="py-2.5 px-4">CPU %</th>
                  <th className="py-2.5 px-4">RAM MB</th>
                  <th className="py-2.5 px-4">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 tabular-nums">
                {lt.stages.map((s) => (
                  <tr key={s.concurrency} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-bold text-slate-900 dark:text-white">{s.concurrency.toLocaleString()}</td>
                    <td className="py-2.5 px-4">
                      {s.status === 'passed' && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Passed
                        </span>
                      )}
                      {s.status === 'failed' && (
                        <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 font-semibold">
                          <XCircle className="w-3.5 h-3.5" /> Failed
                        </span>
                      )}
                      {s.status === 'not_run_previous_failed' && (
                        <span className="text-slate-400">Skipped (previous failed)</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{s.totalRequests.toLocaleString()}</td>
                    <td className={`py-2.5 px-4 font-semibold ${s.errorRatePct > 1 ? 'text-rose-600' : 'text-slate-700 dark:text-slate-300'}`}>
                      {s.errorRatePct}%
                    </td>
                    <td className="py-2.5 px-4 font-semibold text-[#1877F2] dark:text-sky-300">{s.measuredRps.toLocaleString()}</td>
                    <td className="py-2.5 px-4">{s.p50LatencyMs}</td>
                    <td className="py-2.5 px-4">{s.p95LatencyMs}</td>
                    <td className="py-2.5 px-4">{s.p99LatencyMs}</td>
                    <td className="py-2.5 px-4">{s.serverCpuPct}%</td>
                    <td className="py-2.5 px-4">{s.serverMemoryRssMb}</td>
                    <td className="py-2.5 px-4 text-[11px] text-slate-500 dark:text-slate-400 max-w-[260px]">
                      {s.failureReason || `${s.durationMs}ms wave`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* External Object Pools + Partitioned SQLite Shards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#1877F2]" />
              Zero-Cost Object Storage Pools &amp; Local Replica
            </h3>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {overview.storage.provisionedObjectsCount} local objects · {overview.storage.replicaZonesCount} zones
            </span>
          </div>
          <div className="space-y-2">
            {overview.storage.externalPools.map((pool) => (
              <div
                key={pool.id}
                className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">{pool.name}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{pool.note}</p>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <p className={`font-bold ${pool.configured ? 'text-emerald-600' : 'text-slate-500'}`}>
                    {pool.provisionedGb} GB / {pool.advertisedLimitGb} GB
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {pool.configured ? 'Configured' : 'Awaiting Key'}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-600" />
              Partitioned SQLite WAL Shards &amp; Verified Backups
            </h3>
            <span className="text-[11px] text-slate-500 tabular-nums">
              {overview.database.backupsTotal} snapshot(s)
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="text-[11px] text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-1.5 pr-3">Shard</th>
                  <th className="py-1.5 pr-3">Size</th>
                  <th className="py-1.5 pr-3">Accts</th>
                  <th className="py-1.5 pr-3">Search</th>
                  <th className="py-1.5">Integrity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {overview.database.shards.map((sh) => (
                  <tr key={sh.shardId}>
                    <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{sh.fileName}</td>
                    <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">{Math.round(sh.sizeBytes / 1024)} KB</td>
                    <td className="py-2 pr-3">{sh.accountsCount}</td>
                    <td className="py-2 pr-3">{sh.searchDocsCount}</td>
                    <td className="py-2 text-emerald-600 font-semibold">{sh.integrityOk ? 'OK' : 'Check'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-[#0B101B] border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
            <span>
              Latest Backup:{' '}
              {overview.database.latestBackup ? (
                <strong className="text-slate-900 dark:text-white">
                  {overview.database.latestBackup.backupId} ({overview.database.latestBackup.integrityVerified ? 'SHA-256 Verified' : 'Unverified'})
                </strong>
              ) : (
                'None recorded yet'
              )}
            </span>
            <span className="flex items-center gap-1 text-slate-500">
              <Wifi className="w-3.5 h-3.5" />
              Bus: {overview.realtime.horizontalBusMode === 'external_pubsub_configured' ? 'External PubSub' : 'Single-Node Local Bus'}
            </span>
          </div>
        </section>
      </div>

      {/* Key Infrastructure Provider Quotas & Reset Dates */}
      <section className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1877F2]" />
            Provider Quotas, Remaining Allowances &amp; Reset Dates
          </h3>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Showing {overview.providerQuotas.length} core / active infrastructure pools
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-50 dark:bg-[#0B101B] text-[11px] font-semibold text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <th className="py-2 px-4">Provider</th>
                <th className="py-2 px-4">Status</th>
                <th className="py-2 px-4">Allowance</th>
                <th className="py-2 px-4">Used / Remaining</th>
                <th className="py-2 px-4">Reset Schedule</th>
                <th className="py-2 px-4">Next Renewal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {overview.providerQuotas.map((pq) => (
                <tr key={pq.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                  <td className="py-2 px-4 font-semibold text-slate-900 dark:text-white">{pq.name}</td>
                  <td className="py-2 px-4 text-slate-600 dark:text-slate-300">{pq.status.replace(/_/g, ' ')}</td>
                  <td className="py-2 px-4 text-slate-600 dark:text-slate-300">{pq.quotaLabel}</td>
                  <td className="py-2 px-4">
                    {pq.used.toLocaleString()} / {pq.remaining !== null ? pq.remaining.toLocaleString() : 'Unverified'}
                  </td>
                  <td className="py-2 px-4">{pq.resetSchedule}</td>
                  <td className="py-2 px-4 text-slate-500">
                    {pq.renewalDate ? pq.renewalDate.slice(0, 10) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Final 9-Section Honest Capacity Report */}
      <section className="bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
              Nine-Section Final Capacity Report
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Generated {new Date(report.generatedAt).toLocaleString()} · Every figure reflects real hardware, active ₦0 quotas, or verified load tests.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyReport()}
            className="h-8 inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            {copiedReport ? 'Copied' : 'Copy Report'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {report.sections.map((sec) => {
            const badge = VERIFIED_BADGE[sec.verifiedStatus] || VERIFIED_BADGE.provisioned_untested;
            return (
              <article
                key={sec.id}
                className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white">
                      {sec.id}. {sec.title}
                    </h4>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${badge.style}`}>
                      {badge.label}
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {sec.summary}
                  </p>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 pt-2">
                  <strong>Evidence:</strong> {sec.evidence}
                </p>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
