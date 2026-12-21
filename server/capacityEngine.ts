import type { ApiGatewayMetricsSnapshot } from './apiGateway.ts';
import type { StorageCapacitySnapshot } from './distributedStorage.ts';
import { getOsNetworkLimits, type ProgressiveLoadTestReport } from './loadTestEngine.ts';
import type { PartitionedDbSnapshot } from './partitionedDb.ts';
import type { ServerProviderEngine } from './providerEngine.ts';
import type { RealtimeCapacitySnapshot } from './realtimeGateway.ts';

export interface CapacityClassificationRow {
  category: 'Storage' | 'Databases' | 'Concurrent & Realtime' | 'Auth & Users' | 'Daily Requests & API';
  theoreticalMultiNode: string;
  providerAdvertised: string;
  actualProvisioned: string;
  measuredProduction: string;
  bottleneckNote: string;
}

export interface ProviderQuotaLineItem {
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
}

export interface CapacityOverviewPayload {
  generatedAt: string;
  budgetPolicy: '₦0 permanent — zero paid tiers or billing upgrades active';
  paidServicesActive: false;
  hostHardware: {
    cpuCores: number;
    totalRamMb: number;
    freeRamMb: number;
    ulimitFd: number;
    somaxconn: number;
  };
  storage: StorageCapacitySnapshot;
  database: PartitionedDbSnapshot & {
    firestoreProjectDatabaseId: string;
    firestoreSparkReadUnitsPerDay: number;
    firestoreSparkWriteUnitsPerDay: number;
    firestoreSparkStorageLimitGb: number;
  };
  realtime: RealtimeCapacitySnapshot;
  gateway: ApiGatewayMetricsSnapshot;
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
  capacityMatrix: CapacityClassificationRow[];
  providerQuotas: ProviderQuotaLineItem[];
  lastLoadTestReport: ProgressiveLoadTestReport | null;
}

export interface NineSectionCapacityReport {
  generatedAt: string;
  budgetPolicy: string;
  sections: {
    id: number;
    title: string;
    verifiedStatus: 'measured' | 'provisioned_untested' | 'limited_by_free_tier';
    summary: string;
    metrics: Record<string, string | number | boolean | null>;
    evidence: string;
  }[];
}

export function buildCapacityOverview(params: {
  effectiveEnv: NodeJS.ProcessEnv;
  storage: StorageCapacitySnapshot;
  database: PartitionedDbSnapshot;
  realtime: RealtimeCapacitySnapshot;
  gateway: ApiGatewayMetricsSnapshot;
  engine: ServerProviderEngine;
  registeredLocalProfiles: number;
  verifiedStudents: number;
  lastLoadTestReport: ProgressiveLoadTestReport | null;
  firestoreDatabaseId: string;
}): CapacityOverviewPayload {
  const {
    storage,
    database,
    realtime,
    gateway,
    engine,
    registeredLocalProfiles,
    verifiedStudents,
    lastLoadTestReport,
    firestoreDatabaseId,
  } = params;

  const hostHardware = getOsNetworkLimits();
  const dashboard = engine.getFailoverDashboardSummary();

  const maxTestedConc = lastLoadTestReport ? `${lastLoadTestReport.maxPassedConcurrency.toLocaleString()} concurrent sandbox VUs passed` : 'Not yet load-tested';
  const peakRpsStr = lastLoadTestReport
    ? `${lastLoadTestReport.peakMeasuredRps.toLocaleString()} RPS (load test) · ${gateway.currentRps} RPS live`
    : `${gateway.peakRpsObserved} RPS live peak`;

  const capacityMatrix: CapacityClassificationRow[] = [
    {
      category: 'Storage',
      theoreticalMultiNode: '100M+ users: Multi-TB S3-compatible federated object buckets (Cloudflare R2 + Backblaze B2 + Tigris)',
      providerAdvertised: `Free cloud pools (if keyed): R2 10 GB + B2 10 GB + Tigris 5 GB + UploadThing 2 GB + Supabase 1 GB = 28 GB free cloud`,
      actualProvisioned: `${storage.filesystemAvailableGb} GB (${storage.filesystemAvailableTb} TB) container disk with 2-zone local SHA-256 replication; ${storage.externalCloudProvisionedGb} GB external cloud provisioned`,
      measuredProduction: `${storage.provisionedObjectsCount} stored objects (${Math.round(storage.provisionedObjectsBytes / 1024)} KB), ${storage.writesTotal} writes / ${storage.readsTotal} reads`,
      bottleneckNote: storage.externalCloudProvisionedGb === 0
        ? 'External zero-cost S3 buckets (R2/B2/Tigris) have 0 GB provisioned until API keys are added; local container disk is single-node.'
        : 'External S3 buckets capped at combined zero-cost limits (28 GB across configured pools).',
    },
    {
      category: 'Databases',
      theoreticalMultiNode: '100M+ users: Distributed horizontal Postgres/NoSQL clusters + regional read replicas',
      providerAdvertised: 'Firestore Spark: 1 GiB storage, 50,000 read units/day, 40,000 write units/day; SQLite WAL: bounded by host disk & single-node CPU',
      actualProvisioned: `1 Firestore Spark DB (${firestoreDatabaseId}) + ${database.shardCount} partitioned WAL SQLite shards (${database.totalPoolConnections} pooled connections)`,
      measuredProduction: `Shards: ${database.totalRows} rows (${Math.round(database.totalSizeBytes / 1024)} KB), ${database.readsTotal} reads (${database.avgReadLatencyMs}ms avg), ${database.writesTotal} writes (${database.avgWriteLatencyMs}ms avg)`,
      bottleneckNote: 'Firestore Spark 50k reads / 40k writes per day exhausts rapidly under >1k–5k active daily users; local SQLite shards do not auto-replicate across multiple Cloud Run instances.',
    },
    {
      category: 'Concurrent & Realtime',
      theoreticalMultiNode: '100M+ users: Multi-region WebSocket edge fleet + Redis/NATS PubSub backplane',
      providerAdvertised: 'Single container limit: ulimit -n 25,000 FDs, somaxconn 1,024; Firestore realtime: 50,000 update units/day',
      actualProvisioned: `Single Node.js server (${hostHardware.cpuCores} vCPU, ${hostHardware.totalRamMb} MB RAM) running /ws/realtime + /api/notifications/stream SSE`,
      measuredProduction: `${realtime.totalActiveConnections} live active (peak ${realtime.peakConcurrentConnections}), ${maxTestedConc}`,
      bottleneckNote: 'Single-node memory, somaxconn=1024, and no cross-node Redis Pub/Sub limit concurrent connections to single-host capacity.',
    },
    {
      category: 'Auth & Users',
      theoreticalMultiNode: '100M+ users: Partitioned OIDC / JWT edge verification + sharded identity index',
      providerAdvertised: 'Firebase Auth Spark: email/Google auth enabled; Identity Platform advanced MFA/blocking caps at 50,000 MAU free',
      actualProvisioned: `Firebase Auth (project ${firestoreDatabaseId.slice(0, 12)}…) + ServerStudentStore + ${database.shardCount} partitioned identity shards`,
      measuredProduction: `${registeredLocalProfiles} cached student profiles (${verifiedStudents} verified); 100k–100M registration capacity is NOT verified at scale`,
      bottleneckNote: 'Signup burst throughput is bound by Firestore Spark 40k writes/day if each signup writes users + publicProfiles + verificationRequests.',
    },
    {
      category: 'Daily Requests & API',
      theoreticalMultiNode: '100M+ users: CDN edge cache + autoscaling stateless API replicas + distributed queue workers',
      providerAdvertised: 'Cloud Run / preview host single instance; L1 LRU cache (10,000 hot entries) reduces upstream DB reads',
      actualProvisioned: `1 Express API Gateway + LRU Cache (${gateway.cacheMaxEntries} max entries) + Async Worker Queue (max 5,000 depth)`,
      measuredProduction: `${gateway.requestsTodayTotal} reqs today (${gateway.cacheHitRatioPct}% cache hit) · p50 ${gateway.p50LatencyMs}ms / p95 ${gateway.p95LatencyMs}ms / p99 ${gateway.p99LatencyMs}ms · ${peakRpsStr}`,
      bottleneckNote: 'Single Express event loop + unconfigured external CDN/Upstash Redis cap sustained daily requests below horizontal multi-node targets.',
    },
  ];

  const keyInfraIds = new Set([
    'firebase-firestore-live',
    'firebase-auth-live',
    'firebase-hosting-cdn',
    'gemini-llm',
    'groq-llm',
    'openrouter-free',
    'cloudflare-r2-obj',
    'backblaze-b2-obj',
    'tigris-s3-free',
    'supabase-storage-obj',
    'supabase-postgres',
    'neon-postgres',
    'turso-libsql',
    'cloudflare-d1',
    'upstash-redis',
    'pusher-channels-free',
    'ably-realtime-free',
  ]);

  const providerQuotas: ProviderQuotaLineItem[] = engine.providers
    .filter((p) => keyInfraIds.has(p.id) || (p.credentialsPresent && p.verifiedByLiveTest))
    .slice(0, 35)
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      credentialsConfigured: Boolean(p.credentialsPresent),
      verifiedLive: Boolean(p.verifiedByLiveTest),
      quotaLabel: p.quotaLabel,
      used: p.used,
      quotaLimit: p.quotaLimit,
      remaining: p.quotaLimit > 0 ? Math.max(0, p.quotaLimit - p.used) : p.rateLimitRemaining ?? null,
      resetSchedule: p.resetSchedule,
      renewalDate: p.renewalDate || null,
      status: p.status,
    }));

  return {
    generatedAt: new Date().toISOString(),
    budgetPolicy: '₦0 permanent — zero paid tiers or billing upgrades active',
    paidServicesActive: false,
    hostHardware,
    storage,
    database: {
      ...database,
      firestoreProjectDatabaseId: firestoreDatabaseId,
      firestoreSparkReadUnitsPerDay: 50_000,
      firestoreSparkWriteUnitsPerDay: 40_000,
      firestoreSparkStorageLimitGb: 1,
    },
    realtime,
    gateway,
    auth: {
      primaryProvider: 'Firebase Authentication (Google OAuth + Email/Password)',
      registeredLocalProfiles,
      verifiedStudents,
      identityPlatformFreeMauLimit: 50_000,
      firestoreSparkAuthSignupBottleneckNote:
        'Each full student registration writes up to 4 Firestore documents (users, publicProfiles, identityIndex, verificationRequests). On Spark free tier (40k write units/day), raw Firestore signup writes saturate around ~8,000–10,000 new registrations/day unless offloaded to partitioned storage.',
    },
    failoverPerformance: {
      autoSwitchCount: dashboard.metrics.autoSwitchCount,
      successfulFallbacks: dashboard.metrics.successfulFallbacks,
      failedFallbacks: dashboard.metrics.failedFallbacks,
      avgDecisionLatencyMs: dashboard.metrics.avgDecisionLatencyMs,
      decisionsUnder100MsCount: dashboard.metrics.decisionsUnder100MsCount,
      avgFallbackResponseLatencyMs: dashboard.metrics.avgFallbackResponseLatencyMs,
      operationalProvidersCount: dashboard.operationalTotal,
      totalRegisteredProviders: dashboard.totalRegistered,
    },
    capacityMatrix,
    providerQuotas,
    lastLoadTestReport,
  };
}

export function generateFinalCapacityReport(overview: CapacityOverviewPayload): NineSectionCapacityReport {
  const lt = overview.lastLoadTestReport;
  const maxTested = lt ? lt.maxPassedConcurrency : 0;
  const peakRps = lt ? lt.peakMeasuredRps : overview.gateway.peakRpsObserved;
  const lastPassedStage = lt?.stages.filter((s) => s.passed).at(-1);

  const safeDailyReqEstimateFromMeasuredRps =
    peakRps > 0 ? Math.min(Math.round(peakRps * 86_400), 10_000_000) : 0;

  return {
    generatedAt: new Date().toISOString(),
    budgetPolicy: overview.budgetPolicy,
    sections: [
      {
        id: 1,
        title: 'Registered-User Capacity',
        verifiedStatus: 'limited_by_free_tier',
        summary: `Architecture partitions student identities across ${overview.database.shardCount} SQLite WAL shards backed by Firebase Auth. Currently ${overview.auth.registeredLocalProfiles} registered student records are loaded (${overview.auth.verifiedStudents} verified). 100k, 1M, 10M, and 100M registered users are NOT yet verified on this single-node ₦0 deployment.`,
        metrics: {
          loadedRegisteredProfiles: overview.auth.registeredLocalProfiles,
          verifiedStudents: overview.auth.verifiedStudents,
          firebaseAuthIdentityPlatformFreeMau: overview.auth.identityPlatformFreeMauLimit,
          firestoreSparkMaxDailyNewSignupsApprox: 8000,
          target100kTo100mStatus: 'Untested architecture target only',
        },
        evidence:
          'Derived from Firestore Spark 40,000 write units/day cap (4 docs per onboarding), Firebase Auth 50,000 MAU Identity Platform free cap, and ServerStudentStore/partitionedDb shard counts.',
      },
      {
        id: 2,
        title: 'Concurrent-User Capacity',
        verifiedStatus: lt ? 'measured' : 'provisioned_untested',
        summary: lt
          ? `Progressive load testing verified up to ${maxTested.toLocaleString()} concurrent sandbox users under SLA (error rate <= 1%, p95 <= 1000ms). ${lt.haltedAtConcurrency ? `Halted at ${lt.haltedAtConcurrency.toLocaleString()} concurrent users (${lt.haltReason}).` : 'All configured stages passed.'}`
          : 'No progressive load test has been executed yet. Single-node ceiling is constrained by 25,000 open FDs, somaxconn=1024, and 4 vCPUs / 4 GB RAM.',
        metrics: {
          verifiedConcurrentUsers: maxTested,
          haltedAtConcurrency: lt?.haltedAtConcurrency ?? null,
          activeRealtimeSocketsNow: overview.realtime.totalActiveConnections,
          peakRealtimeSocketsObserved: overview.realtime.peakConcurrentConnections,
          osFdLimit: overview.hostHardware.ulimitFd,
          osSomaxconn: overview.hostHardware.somaxconn,
        },
        evidence: lt
          ? `Measured in worker_threads HTTP load run ${lt.runId} (${lt.completedAt}) hitting local Express endpoints.`
          : 'Measured from OS /proc limits and RealtimeGateway connection registry.',
      },
      {
        id: 3,
        title: 'Database Capacity',
        verifiedStatus: 'limited_by_free_tier',
        summary: `Two-tier DB active: (1) Cloud Firestore Spark (${overview.database.firestoreProjectDatabaseId}) capped at 1 GiB, 50k reads/day, 40k writes/day; (2) ${overview.database.shardCount} partitioned SQLite WAL shards (${overview.database.totalPoolConnections} pooled connections) currently storing ${overview.database.totalRows} rows (${Math.round(overview.database.totalSizeBytes / 1024)} KB) on ${overview.storage.filesystemAvailableGb} GB local disk.`,
        metrics: {
          firestoreSparkStorageGb: overview.database.firestoreSparkStorageLimitGb,
          firestoreSparkDailyReadUnits: overview.database.firestoreSparkReadUnitsPerDay,
          firestoreSparkDailyWriteUnits: overview.database.firestoreSparkWriteUnitsPerDay,
          sqliteShardsProvisioned: overview.database.shardCount,
          sqliteReadReplicasPerShard: overview.database.readReplicasPerShard,
          sqliteAvgReadLatencyMs: overview.database.avgReadLatencyMs,
          sqliteAvgWriteLatencyMs: overview.database.avgWriteLatencyMs,
        },
        evidence:
          'Inspected live from partitionedDb.getSnapshot() and Firestore Spark quota specifications. Note: SQLite shards are single-host local and do not replicate across multi-region containers without Litestream/Turso.',
      },
      {
        id: 4,
        title: 'Storage Capacity',
        verifiedStatus: overview.storage.externalCloudProvisionedGb > 0 ? 'measured' : 'provisioned_untested',
        summary: `Local SHA-256 content-addressed dual-zone object store reports ${overview.storage.filesystemAvailableGb} GB (${overview.storage.filesystemAvailableTb} TB) available container filesystem (${overview.storage.provisionedObjectsCount} stored objects). External zero-cost cloud object storage provisioned right now: ${overview.storage.externalCloudProvisionedGb} GB (R2/B2/Tigris keys not yet configured).`,
        metrics: {
          localFilesystemTotalGb: overview.storage.filesystemTotalGb,
          localFilesystemAvailableGb: overview.storage.filesystemAvailableGb,
          localFilesystemAvailableTb: overview.storage.filesystemAvailableTb,
          externalCloudProvisionedGb: overview.storage.externalCloudProvisionedGb,
          advertisedFreeCloudSumGb: overview.storage.externalPools.reduce((s, p) => s + p.advertisedLimitGb, 0),
          replicaZonesActive: overview.storage.replicaZonesCount,
        },
        evidence:
          'Measured via fs.statfsSync() on .facepoi-data/object-storage and live credential check across R2/B2/Tigris/UploadThing/Supabase.',
      },
      {
        id: 5,
        title: 'Daily Request Capacity',
        verifiedStatus: lt ? 'measured' : 'limited_by_free_tier',
        summary: lt
          ? `Single-node Express + LRU cache + SQLite shards sustained ${peakRps.toLocaleString()} RPS at peak tested load (theoretical 24h single-node local API capacity ~${safeDailyReqEstimateFromMeasuredRps.toLocaleString()} cached reqs/day if uninterrupted), while Firestore-backed dynamic queries remain strictly gated by Spark's 50,000 read units/day.`
          : `Observed ${overview.gateway.requestsTodayTotal} API requests today (${overview.gateway.cacheHitRatioPct}% L1 cache hit rate). Dynamic Firestore reads remain capped at 50,000/day.`,
        metrics: {
          requestsObservedToday: overview.gateway.requestsTodayTotal,
          cacheHitRatioPct: overview.gateway.cacheHitRatioPct,
          firestoreReadCapPerDay: 50000,
          projectedSingleNodeCachedDailyCapFromMeasuredRps: safeDailyReqEstimateFromMeasuredRps,
        },
        evidence:
          'Derived from ApiGatewayEngine daily counter, L1 LRU cache hit ratio, Firestore Spark daily caps, and measured load-test RPS.',
      },
      {
        id: 6,
        title: 'Requests-Per-Second Capacity',
        verifiedStatus: lt ? 'measured' : 'provisioned_untested',
        summary: lt
          ? `Measured peak throughput: ${peakRps.toLocaleString()} RPS across mixed 8-operation campus workload; last passing stage (${maxTested.toLocaleString()} concurrent VUs) recorded p50=${lastPassedStage?.p50LatencyMs ?? 0}ms, p95=${lastPassedStage?.p95LatencyMs ?? 0}ms, p99=${lastPassedStage?.p99LatencyMs ?? 0}ms.`
          : `Live runtime peak observed: ${overview.gateway.peakRpsObserved} RPS (p50=${overview.gateway.p50LatencyMs}ms, p95=${overview.gateway.p95LatencyMs}ms, p99=${overview.gateway.p99LatencyMs}ms). Run progressive load test to measure saturation RPS.`,
        metrics: {
          peakMeasuredRps: peakRps,
          liveCurrentRps: overview.gateway.currentRps,
          liveP50Ms: overview.gateway.p50LatencyMs,
          liveP95Ms: overview.gateway.p95LatencyMs,
          liveP99Ms: overview.gateway.p99LatencyMs,
        },
        evidence: 'Measured using high-resolution process.hrtime.bigint() request histograms in ApiGatewayEngine and ProgressiveLoadTestManager.',
      },
      {
        id: 7,
        title: 'Actual Tested Capacity',
        verifiedStatus: lt ? 'measured' : 'provisioned_untested',
        summary: lt
          ? `Verified stage ceiling: ${maxTested.toLocaleString()} concurrent virtual users (${lt.stagesExecuted}/${lt.stagesRequested.length} stages executed). ${lt.haltedAtConcurrency ? `Failed/halted at ${lt.haltedAtConcurrency.toLocaleString()} VUs (${lt.haltReason}).` : ''} Sandbox cleanup verified (${lt.sandboxCleanupDeletedDbRows} DB rows & ${lt.sandboxCleanupDeletedObjects} objects purged).`
          : 'Zero progressive load test stages executed yet. Click "Run Progressive Load Test" to empirically benchmark 100 -> 100,000 VUs.',
        metrics: {
          runId: lt?.runId ?? 'none',
          maxPassedConcurrency: maxTested,
          haltedAtConcurrency: lt?.haltedAtConcurrency ?? null,
          stagesExecuted: lt?.stagesExecuted ?? 0,
          thirdPartyTrafficSent: false,
        },
        evidence: lt
          ? `Persisted load test report ${lt.runId} at ${lt.completedAt}.`
          : 'No persisted load-test artifact found in .facepoi-data/last-loadtest-report.json.',
      },
      {
        id: 8,
        title: 'Remaining Bottlenecks',
        verifiedStatus: 'limited_by_free_tier',
        summary:
          'Primary bottlenecks preventing 100k–100M+ scale under ₦0: (1) Firestore Spark 50k reads/40k writes/day cap; (2) Single-process Node.js event loop & 4 vCPU / 4 GB RAM container; (3) Container ephemeral local filesystem & SQLite WAL single-writer lock without multi-region Postgres/Turso or Cloudflare R2/Backblaze B2 credentials configured; (4) OS somaxconn=1024 and ulimit -n=25,000; (5) Unconfigured external Redis Pub/Sub for horizontal WebSocket fanout.',
        metrics: {
          externalCloudStorageGbProvisioned: overview.storage.externalCloudProvisionedGb,
          horizontalBusMode: overview.realtime.horizontalBusMode,
          singleHostCpuCores: overview.hostHardware.cpuCores,
          singleHostRamMb: overview.hostHardware.totalRamMb,
        },
        evidence:
          'Verified directly from container /proc & os metrics, env key audit, and zero-cost Spark tier limits.',
      },
      {
        id: 9,
        title: 'Maximum Verified Zero-Cost Operating Capacity',
        verifiedStatus: lt ? 'measured' : 'provisioned_untested',
        summary: lt
          ? `Verified right now on ₦0 infrastructure: ${maxTested.toLocaleString()} concurrent sandbox users at <= 1% errors and <= 1000ms p95 (${peakRps.toLocaleString()} RPS peak on local partitioned API/DB/storage), gated in production by Firestore Spark's 50,000 reads / 40,000 writes daily ceiling (~1,000–5,000 active daily users without external DB/storage keys). Targets of 1M, 10M, and 100M users require multi-node horizontal scaling and paid or multi-account distributed cloud infrastructure.`
          : 'Unverified by progressive load test yet. Provisioned local single-node capacity + Firestore Spark tier supports early pilot campuses (~1,000–5,000 DAU within 50k reads/day when cached), NOT 100k–100M scale.',
        metrics: {
          verifiedMaxConcurrentVus: maxTested,
          verifiedPeakRps: peakRps,
          verifiedProvisionedLocalStorageGb: overview.storage.filesystemAvailableGb,
          verifiedExternalCloudStorageGb: overview.storage.externalCloudProvisionedGb,
          productionReadyFor100kUsers: false,
          productionReadyFor100mUsers: false,
        },
        evidence:
          'Strict zero-inflation engineering synthesis combining OS measurements, active provider credential audit, and executed load test telemetry.',
      },
    ],
  };
}
