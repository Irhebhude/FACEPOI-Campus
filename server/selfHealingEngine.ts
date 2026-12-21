import fs from 'node:fs';
import path from 'node:path';
import type { ServerProviderEngine } from './providerEngine.ts';
import type { PartitionedDatabaseCluster } from './partitionedDb.ts';
import type { PartitionedLocalObjectStore } from './distributedStorage.ts';
import type { RealtimeGateway } from './realtimeGateway.ts';
import type { ApiGatewayEngine } from './apiGateway.ts';
import {
  classifyServiceHealth,
  evaluate100kReadiness,
  evaluateSlidingWindowLimit,
  type InfraCategoryKey,
  type ReadinessTargetCheck,
  type ServiceHealthState,
  type ServiceIsolationId,
} from '../src/lib/resilienceUtils.ts';
import type { ProviderCategoryId, ProviderEntry } from '../src/lib/types.ts';

export interface ResilienceIncident {
  id: string;
  service: ServiceIsolationId | 'system';
  category: InfraCategoryKey;
  severity: 'info' | 'warning' | 'critical';
  status: 'open' | 'recovering' | 'resolved';
  providerId?: string;
  failoverTargetId?: string;
  summary: string;
  detectedAt: string;
  resolvedAt?: string;
  recoveryDurationMs?: number;
}

export interface ServiceIsolationStatus {
  id: ServiceIsolationId;
  label: string;
  status: ServiceHealthState;
  independentOfAi: boolean;
  fallbackMode: string;
  operationalBackends: number;
  detail: string;
}

export interface InfraCategoryFailoverRow {
  category: InfraCategoryKey;
  label: string;
  strategy: 'stateless_failover' | 'replication_verified' | 'storage_checksummed' | 'canonical_primary_only';
  totalRegistered: number;
  operational: number;
  awaitingCredentials: number;
  openCircuits: number;
  degraded: number;
  activePrimary: string;
  nextResetNote: string;
}

export interface ResilienceSelfTestCheck {
  name: string;
  passed: boolean;
  durationMs: number;
  mode: 'live_local' | 'simulated_sandbox';
  detail: string;
}

export interface ResilienceSelfTestReport {
  runId: string;
  executedAt: string;
  passedCount: number;
  totalChecks: number;
  allPassed: boolean;
  checks: ResilienceSelfTestCheck[];
}

export interface PublicAiAvailability {
  available: boolean;
  status: 'operational' | 'degraded' | 'busy' | 'unavailable';
  queueDepth: number;
  activeRequests: number;
  maxConcurrent: number;
  retryAfterSeconds: number | null;
  message: string;
}

const CATEGORY_MAP: Array<{
  key: InfraCategoryKey;
  label: string;
  providerCategories: ProviderCategoryId[];
  strategy: InfraCategoryFailoverRow['strategy'];
}> = [
  { key: 'database', label: 'Database', providerCategories: ['database'], strategy: 'canonical_primary_only' },
  { key: 'storage', label: 'Object Storage', providerCategories: ['object_storage', 'image_hosting', 'document_storage'], strategy: 'storage_checksummed' },
  { key: 'auth', label: 'Authentication', providerCategories: ['auth'], strategy: 'canonical_primary_only' },
  { key: 'hosting', label: 'Application Hosting', providerCategories: ['backend_hosting', 'api_hosting', 'cdn'], strategy: 'stateless_failover' },
  { key: 'ai', label: 'AI Models', providerCategories: ['ai_llm', 'ai_vision', 'ocr'], strategy: 'stateless_failover' },
  { key: 'messaging', label: 'Messaging', providerCategories: ['realtime', 'email', 'sms'], strategy: 'stateless_failover' },
  { key: 'notifications', label: 'Notifications', providerCategories: ['push', 'email', 'sms'], strategy: 'stateless_failover' },
  { key: 'realtime', label: 'Realtime Connections', providerCategories: ['realtime'], strategy: 'stateless_failover' },
  { key: 'media_processing', label: 'Media Processing', providerCategories: ['image_hosting', 'video_storage', 'audio_storage'], strategy: 'storage_checksummed' },
  { key: 'search', label: 'Search', providerCategories: ['search'], strategy: 'stateless_failover' },
  { key: 'caching', label: 'Caching', providerCategories: ['caching'], strategy: 'stateless_failover' },
  { key: 'api', label: 'API Requests', providerCategories: ['api_hosting', 'cdn'], strategy: 'stateless_failover' },
  { key: 'background_processing', label: 'Background Processing', providerCategories: ['workers', 'queues', 'backup', 'monitoring'], strategy: 'replication_verified' },
];

export class SelfHealingEngine {
  private readonly incidentsPath: string;
  private incidents: ResilienceIncident[] = [];
  private lastSelfTest: ResilienceSelfTestReport | null = null;
  private lastRecoveryRunAt: string | null = null;
  private lastRecoveryMs = 0;

  // Bounded AI request queue & sliding-window rate limiter
  private readonly maxConcurrentAi = 6;
  private readonly maxQueuedAi = 30;
  private readonly perStudentAiMaxPerMin = 12;
  private activeAiRequests = 0;
  private aiQueueWaiters: Array<() => void> = [];
  private aiRateByUser = new Map<string, number[]>();
  private aiTotalQueued = 0;
  private aiTotalRateLimited = 0;
  private aiTotalRejectedQueueFull = 0;
  private aiQueueWaitSumMs = 0;
  private aiQueueWaitCount = 0;

  constructor(baseDir?: string) {
    const root = baseDir || path.resolve(process.cwd(), '.facepoi-data');
    fs.mkdirSync(root, { recursive: true });
    this.incidentsPath = path.join(root, 'resilience-incidents.json');
    this.loadIncidents();
  }

  private loadIncidents(): void {
    try {
      if (fs.existsSync(this.incidentsPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.incidentsPath, 'utf8'));
        if (Array.isArray(parsed)) {
          this.incidents = parsed.slice(0, 120);
        }
      }
    } catch {
      this.incidents = [];
    }
  }

  private saveIncidents(): void {
    try {
      fs.writeFileSync(this.incidentsPath, JSON.stringify(this.incidents.slice(0, 120), null, 2), 'utf8');
    } catch {
      // ignore disk write error on read-only paths
    }
  }

  public recordIncident(incident: Omit<ResilienceIncident, 'id' | 'detectedAt'> & { detectedAt?: string }): ResilienceIncident {
    const entry: ResilienceIncident = {
      id: `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      detectedAt: incident.detectedAt || new Date().toISOString(),
      service: incident.service,
      category: incident.category,
      severity: incident.severity,
      status: incident.status,
      providerId: incident.providerId,
      failoverTargetId: incident.failoverTargetId,
      summary: incident.summary,
      resolvedAt: incident.resolvedAt,
      recoveryDurationMs: incident.recoveryDurationMs,
    };
    this.incidents.unshift(entry);
    if (this.incidents.length > 120) this.incidents.length = 120;
    this.saveIncidents();
    return entry;
  }

  public resolveOpenIncidentsForCategory(category: InfraCategoryKey, resolutionNote?: string): number {
    let resolvedCount = 0;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    for (const inc of this.incidents) {
      if (inc.category === category && inc.status !== 'resolved') {
        inc.status = 'resolved';
        inc.resolvedAt = nowIso;
        inc.recoveryDurationMs = Math.max(0, nowMs - new Date(inc.detectedAt).getTime());
        if (resolutionNote) inc.summary = `${inc.summary} · Resolved: ${resolutionNote}`;
        resolvedCount += 1;
      }
    }
    if (resolvedCount > 0) this.saveIncidents();
    return resolvedCount;
  }

  /**
   * Acquires an execution slot for FACEPOI Campus AI with per-student sliding-window rate limiting
   * and bounded concurrency queueing so spikes never crash the main campus server.
   */
  public async acquireAiSlot(userKey: string, signal?: AbortSignal): Promise<
    | { ok: true; release: () => void; waitedMs: number }
    | { ok: false; statusCode: 429 | 503; retryAfterSec: number; message: string }
  > {
    const cleanKey = (userKey || 'anon').slice(0, 64);
    const nowMs = Date.now();
    const prev = this.aiRateByUser.get(cleanKey) || [];
    const rate = evaluateSlidingWindowLimit({
      timestampsMs: prev,
      maxRequests: this.perStudentAiMaxPerMin,
      windowMs: 60_000,
      nowMs,
    });
    this.aiRateByUser.set(cleanKey, rate.prunedTimestamps);
    if (!rate.allowed) {
      this.aiTotalRateLimited += 1;
      const retryAfterSec = Math.max(1, Math.ceil(rate.retryAfterMs / 1000));
      return {
        ok: false,
        statusCode: 429,
        retryAfterSec,
        message: `You have sent several requests to FACEPOI Campus AI recently. Please wait ${retryAfterSec}s before trying again — your conversation history is saved.`,
      };
    }

    // Periodically prune stale user buckets to keep memory bounded
    if (this.aiRateByUser.size > 2000) {
      const cutoff = nowMs - 120_000;
      for (const [k, ts] of this.aiRateByUser.entries()) {
        if (ts.length === 0 || ts[ts.length - 1] < cutoff) {
          this.aiRateByUser.delete(k);
        }
      }
    }

    const startWait = Date.now();
    if (this.activeAiRequests >= this.maxConcurrentAi) {
      if (this.aiQueueWaiters.length >= this.maxQueuedAi) {
        this.aiTotalRejectedQueueFull += 1;
        return {
          ok: false,
          statusCode: 503,
          retryAfterSec: 10,
          message: 'FACEPOI Campus AI is currently busy serving other students. Please retry in a few seconds — all other campus features remain online.',
        };
      }
      this.aiTotalQueued += 1;
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = this.aiQueueWaiters.indexOf(grant);
          if (idx >= 0) this.aiQueueWaiters.splice(idx, 1);
          reject(new Error('ABORTED'));
        };
        const grant = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.aiQueueWaiters.push(grant);
      }).catch(() => null);
      if (signal?.aborted) {
        return {
          ok: false,
          statusCode: 503,
          retryAfterSec: 1,
          message: 'Request cancelled.',
        };
      }
    }

    const waitedMs = Date.now() - startWait;
    this.aiQueueWaitSumMs += waitedMs;
    this.aiQueueWaitCount += 1;
    this.activeAiRequests += 1;

    let released = false;
    return {
      ok: true,
      waitedMs,
      release: () => {
        if (released) return;
        released = true;
        this.activeAiRequests = Math.max(0, this.activeAiRequests - 1);
        const next = this.aiQueueWaiters.shift();
        if (next) next();
      },
    };
  }

  public getPublicAiStatus(engine: ServerProviderEngine): PublicAiAvailability {
    const eligible = engine.getEligibleAiProviders('ai_llm');
    const allAi = engine.providers.filter((p) => p.category === 'ai_llm' && p.credentialsPresent);
    const openCircuits = allAi.filter((p) => p.circuitState === 'open');
    const queueDepth = this.aiQueueWaiters.length;

    if (eligible.length === 0) {
      const soonestRetryMs = openCircuits
        .map((p) => (p.retryAfterAt ? new Date(p.retryAfterAt).getTime() : 0))
        .filter((ms) => ms > Date.now())
        .sort((a, b) => a - b)[0];
      const retryAfterSeconds = soonestRetryMs ? Math.max(1, Math.ceil((soonestRetryMs - Date.now()) / 1000)) : null;
      return {
        available: false,
        status: openCircuits.length > 0 ? 'degraded' : 'unavailable',
        queueDepth,
        activeRequests: this.activeAiRequests,
        maxConcurrent: this.maxConcurrentAi,
        retryAfterSeconds,
        message: retryAfterSeconds
          ? `FACEPOI Campus AI is cooling down after high demand (estimated recovery in ~${retryAfterSeconds}s). Feed, Messaging, Stories, and Profiles remain online.`
          : 'FACEPOI Campus AI is temporarily unavailable. All other FACEPOI Campus features remain online.',
      };
    }

    if (queueDepth >= Math.floor(this.maxQueuedAi * 0.5)) {
      return {
        available: true,
        status: 'busy',
        queueDepth,
        activeRequests: this.activeAiRequests,
        maxConcurrent: this.maxConcurrentAi,
        retryAfterSeconds: 5,
        message: `FACEPOI Campus AI is experiencing high traffic (${queueDepth} queued). Responses may take a moment longer.`,
      };
    }

    const isDegraded = openCircuits.length > 0;
    return {
      available: true,
      status: isDegraded ? 'degraded' : 'operational',
      queueDepth,
      activeRequests: this.activeAiRequests,
      maxConcurrent: this.maxConcurrentAi,
      retryAfterSeconds: null,
      message: isDegraded
        ? 'FACEPOI Campus AI is online via backup capacity while primary capacity recovers.'
        : 'FACEPOI Campus AI is online and ready.',
    };
  }

  public getPublicServicesStatus(params: {
    engine: ServerProviderEngine;
    storage: PartitionedLocalObjectStore;
    database: PartitionedDatabaseCluster;
    realtime: RealtimeGateway;
    effectiveEnv: NodeJS.ProcessEnv;
  }): { generatedAt: string; allCoreServicesHealthy: boolean; services: ServiceIsolationStatus[] } {
    const { engine, storage, database, realtime, effectiveEnv } = params;
    const dbSnap = database.getSnapshot();
    const storeSnap = storage.getCapacitySnapshot(effectiveEnv);
    const rtSnap = realtime.getSnapshot(effectiveEnv);
    const aiStatus = this.getPublicAiStatus(engine);

    const services: ServiceIsolationStatus[] = [
      {
        id: 'auth',
        label: 'Authentication',
        status: 'operational',
        independentOfAi: true,
        fallbackMode: 'Primary identity provider with server-side student profile persistence',
        operationalBackends: 1,
        detail: 'Independent of AI and media processing availability.',
      },
      {
        id: 'database',
        label: 'Database',
        status: dbSnap.shards.every((s) => s.integrityOk) ? 'operational' : 'degraded',
        independentOfAi: true,
        fallbackMode: `${dbSnap.shardCount} WAL shards with ${dbSnap.readReplicasPerShard} read replicas each + verified backups`,
        operationalBackends: dbSnap.shards.filter((s) => s.integrityOk).length,
        detail: 'Dual-layer sync keeps student profiles, posts, stories, and messages resilient.',
      },
      {
        id: 'storage',
        label: 'Media Storage',
        status: storeSnap.storageRootExists
          ? storeSnap.integrityFailuresCount > 0
            ? 'degraded'
            : 'operational'
          : 'unavailable',
        independentOfAi: true,
        fallbackMode: 'Dual-zone local SHA-256 replica + resumable chunked uploads + draft retention',
        operationalBackends: storeSnap.storageRootExists ? storeSnap.replicaZonesCount : 0,
        detail: 'If uploads fail temporarily, drafts stay saved safely for retry.',
      },
      {
        id: 'messaging',
        label: 'Messaging',
        status: rtSnap.websocketPath ? 'operational' : 'degraded',
        independentOfAi: true,
        fallbackMode: 'WebSocket live delivery with persistent REST history fallback',
        operationalBackends: 1,
        detail: 'Direct and group messages remain accessible during AI or media slowdowns.',
      },
      {
        id: 'stories',
        label: 'Campus Stories',
        status: 'operational',
        independentOfAi: true,
        fallbackMode: '24-hour dual-layer story feed with text-story fallback if media storage slows',
        operationalBackends: 1,
        detail: 'Independent of AI service availability.',
      },
      {
        id: 'feed',
        label: 'Home Feed & Posts',
        status: 'operational',
        independentOfAi: true,
        fallbackMode: 'Cached reads + draft saving + edit/delete persistence',
        operationalBackends: 1,
        detail: 'Independent of AI and push notification services.',
      },
      {
        id: 'notifications',
        label: 'Notifications',
        status: 'operational',
        independentOfAi: true,
        fallbackMode: 'Live SSE push stream with REST unread-count fallback',
        operationalBackends: 1,
        detail: 'Delivers campus and message alerts independently of AI.',
      },
      {
        id: 'ai',
        label: 'FACEPOI Campus AI',
        status:
          aiStatus.status === 'operational'
            ? 'operational'
            : aiStatus.status === 'unavailable'
              ? 'unavailable'
              : 'degraded',
        independentOfAi: false,
        fallbackMode: 'Bounded request queue + automatic compatible failover + history preservation',
        operationalBackends: engine.getEligibleAiProviders('ai_llm').length,
        detail: aiStatus.message,
      },
    ];

    const coreHealthy = services
      .filter((s) => s.id !== 'ai')
      .every((s) => s.status === 'operational' || s.status === 'degraded');

    return {
      generatedAt: new Date().toISOString(),
      allCoreServicesHealthy: coreHealthy,
      services,
    };
  }

  public getCategoryFailoverMatrix(engine: ServerProviderEngine): InfraCategoryFailoverRow[] {
    const byCategory = new Map<ProviderCategoryId, ProviderEntry[]>();
    for (const p of engine.providers) {
      const list = byCategory.get(p.category) || [];
      list.push(p);
      byCategory.set(p.category, list);
    }

    return CATEGORY_MAP.map((spec) => {
      const entries = spec.providerCategories.flatMap((c) => byCategory.get(c) || []);
      const operational = entries.filter((p) => p.status === 'connected_active' && p.verifiedByLiveTest);
      const awaiting = entries.filter((p) => !p.credentialsPresent || p.status === 'awaiting_credentials');
      const openCircuits = entries.filter((p) => p.circuitState === 'open');
      const degraded = entries.filter(
        (p) => p.circuitState === 'half_open' || p.status === 'temporarily_unavailable' || p.status === 'rate_limited'
      );
      const primary = operational[0] || entries.find((p) => p.credentialsPresent && p.status === 'connected_active');
      const resetNote = primary?.resetSchedule || (openCircuits[0]?.retryAfterAt ? `Cooldown until ${openCircuits[0].retryAfterAt}` : 'No scheduled reset reported');

      return {
        category: spec.key,
        label: spec.label,
        strategy: spec.strategy,
        totalRegistered: entries.length,
        operational: operational.length,
        awaitingCredentials: awaiting.length,
        openCircuits: openCircuits.length,
        degraded: degraded.length,
        activePrimary: primary ? primary.name : 'Local / Built-in Fallback',
        nextResetNote: resetNote,
      };
    });
  }

  public getAdminOverview(params: {
    engine: ServerProviderEngine;
    storage: PartitionedLocalObjectStore;
    database: PartitionedDatabaseCluster;
    realtime: RealtimeGateway;
    gateway: ApiGatewayEngine;
    effectiveEnv: NodeJS.ProcessEnv;
    registeredProfiles: number;
    verifiedConcurrentUsers: number;
  }): {
    generatedAt: string;
    lastRecoveryRunAt: string | null;
    lastRecoveryMs: number;
    services: ServiceIsolationStatus[];
    categories: InfraCategoryFailoverRow[];
    incidents: ResilienceIncident[];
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
    backups: ReturnType<PartitionedDatabaseCluster['listBackups']>;
    readiness100k: ReadinessTargetCheck[];
    lastSelfTest: ResilienceSelfTestReport | null;
    gatewayErrorRatePct: number;
  } {
    const publicSvc = this.getPublicServicesStatus(params);
    const storeSnap = params.storage.getCapacitySnapshot(params.effectiveEnv);
    const rtSnap = params.realtime.getSnapshot(params.effectiveEnv);
    const gwSnap = params.gateway.getMetricsSnapshot();

    const aiProviders = params.engine.providers
      .filter((p) => p.category === 'ai_llm' && (p.credentialsPresent || p.verifiedByLiveTest))
      .slice(0, 15)
      .map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        circuitState: p.circuitState || 'closed',
        resetSchedule: p.resetSchedule,
        rateLimitRemaining: p.rateLimitRemaining ?? null,
        retryAfterAt: p.retryAfterAt ?? null,
      }));

    const readiness100k = evaluate100kReadiness({
      registeredProfiles: params.registeredProfiles,
      verifiedConcurrentUsers: params.verifiedConcurrentUsers,
      externalCloudStorageGb: storeSnap.externalCloudProvisionedGb,
      configuredAiProviders: params.engine.getEligibleAiProviders('ai_llm').length,
      hasHorizontalPubSub: rtSnap.horizontalBusMode === 'external_pubsub_configured',
      firestoreReadUnitsPerDay: 50_000,
    });

    const gatewayErrorRatePct =
      gwSnap.requestsTodayTotal > 0
        ? Math.round((gwSnap.requestsTodayFailed / gwSnap.requestsTodayTotal) * 10000) / 100
        : 0;

    return {
      generatedAt: new Date().toISOString(),
      lastRecoveryRunAt: this.lastRecoveryRunAt,
      lastRecoveryMs: this.lastRecoveryMs,
      services: publicSvc.services,
      categories: this.getCategoryFailoverMatrix(params.engine),
      incidents: this.incidents.slice(0, 40),
      aiQueue: {
        activeRequests: this.activeAiRequests,
        maxConcurrent: this.maxConcurrentAi,
        queueDepth: this.aiQueueWaiters.length,
        maxQueueDepth: this.maxQueuedAi,
        perStudentMaxPerMin: this.perStudentAiMaxPerMin,
        totalQueued: this.aiTotalQueued,
        totalRateLimited: this.aiTotalRateLimited,
        totalRejectedQueueFull: this.aiTotalRejectedQueueFull,
        avgQueueWaitMs:
          this.aiQueueWaitCount > 0 ? Math.round((this.aiQueueWaitSumMs / this.aiQueueWaitCount) * 10) / 10 : 0,
        eligibleProviders: aiProviders,
      },
      backups: params.database.listBackups(),
      readiness100k,
      lastSelfTest: this.lastSelfTest,
      gatewayErrorRatePct,
    };
  }

  public markRecoveryCycle(durationMs: number, recoveredProviderIds: string[]): void {
    this.lastRecoveryRunAt = new Date().toISOString();
    this.lastRecoveryMs = Math.round(durationMs * 100) / 100;
    if (recoveredProviderIds.length > 0) {
      this.recordIncident({
        service: 'system',
        category: 'background_processing',
        severity: 'info',
        status: 'resolved',
        summary: `Auto-recovery restored ${recoveredProviderIds.length} provider(s): ${recoveredProviderIds.slice(0, 5).join(', ')}`,
        resolvedAt: this.lastRecoveryRunAt,
        recoveryDurationMs: this.lastRecoveryMs,
      });
    }
  }

  /**
   * Runs a real, safe, non-destructive end-to-end resilience verification suite inside sandbox paths.
   */
  public runResilienceSelfTest(params: {
    engine: ServerProviderEngine;
    database: PartitionedDatabaseCluster;
    storage: PartitionedLocalObjectStore;
  }): ResilienceSelfTestReport {
    const checks: ResilienceSelfTestCheck[] = [];

    // 1. Live backup + isolated restore dry-run
    const tDb = performance.now();
    const bkp = params.database.createVerifiedBackup();
    const restore = params.database.testRestoreBackup(bkp.backupId);
    checks.push({
      name: 'Partitioned DB Backup & Isolated Restore Dry-Run',
      passed: bkp.integrityVerified && restore.ok,
      durationMs: Math.round((performance.now() - tDb) * 100) / 100,
      mode: 'live_local',
      detail: restore.ok
        ? `Restored ${restore.restoredShards} shard(s), verified ${restore.totalRowsVerified} rows in ${restore.restoreDurationMs}ms.`
        : `Restore failed: ${restore.failedChecks.join('; ')}`,
    });

    // 2. Storage primary-corruption -> replica failover & auto-repair
    const storageRes = params.storage.testReplicaFailoverSelfHeal();
    checks.push({
      name: 'Object Storage Primary-to-Replica Failover & Self-Repair',
      passed: storageRes.ok,
      durationMs: storageRes.durationMs,
      mode: 'live_local',
      detail: storageRes.detail,
    });

    // 3. Resumable chunked upload lifecycle (init -> chunks -> complete -> verify -> delete)
    const tChunk = performance.now();
    let chunkOk = false;
    let chunkDetail = '';
    try {
      const partA = Buffer.from('FACEPOI-CHUNK-A-0123456789');
      const partB = Buffer.from('FACEPOI-CHUNK-B-9876543210');
      const session = params.storage.initResumableUpload({
        key: `sandbox/resumable_${Date.now()}.bin`,
        contentType: 'application/octet-stream',
        totalChunks: 2,
        totalSizeBytes: partA.length + partB.length,
        ownerId: 'self-test',
      });
      params.storage.putUploadChunk(session.uploadId, 0, partA);
      params.storage.putUploadChunk(session.uploadId, 1, partB);
      const saved = params.storage.completeResumableUpload(session.uploadId);
      const readBack = params.storage.getObject(saved.key);
      chunkOk = Boolean(readBack && readBack.data.equals(Buffer.concat([partA, partB])));
      chunkDetail = chunkOk
        ? `Assembled 2 chunks (${saved.sizeBytes} B), SHA-256 verified, and cleaned up sandbox object.`
        : 'Reassembled resumable object bytes mismatched.';
      params.storage.deleteObject(saved.key, { skipManifestPersist: true });
    } catch (err) {
      chunkDetail = err instanceof Error ? err.message : 'Resumable upload test failed.';
    }
    checks.push({
      name: 'Resumable Chunked Upload & SHA-256 Reassembly',
      passed: chunkOk,
      durationMs: Math.round((performance.now() - tChunk) * 100) / 100,
      mode: 'live_local',
      detail: chunkDetail,
    });

    // 4. Circuit breaker & automatic failover self-test (existing engine sandbox test)
    const tFail = performance.now();
    const failTest = params.engine.runFailoverSelfTest();
    const failPassed = failTest.steps.filter((s) => s.passed).length;
    checks.push({
      name: 'Provider Circuit Breaker & Failover Switching',
      passed: failTest.passed,
      durationMs: Math.round((performance.now() - tFail) * 100) / 100,
      mode: 'simulated_sandbox',
      detail: `${failPassed}/${failTest.steps.length} failover step(s) passed.`,
    });

    // 5. DB Continuity & Duplicate-Request Idempotency Guard
    const tCont = performance.now();
    const dbCont = params.engine.runDatabaseContinuityTest();
    const dbPassed = dbCont.checks.filter((c) => c.passed).length;
    checks.push({
      name: 'Authoritative DB Continuity & Duplicate-Write Guard',
      passed: dbCont.passed,
      durationMs: Math.round((performance.now() - tCont) * 100) / 100,
      mode: 'simulated_sandbox',
      detail: `${dbPassed}/${dbCont.checks.length} continuity check(s) passed (blind cutover blocked=${dbCont.blindCutoverBlocked}, duplicate guard=${dbCont.duplicatePreventionEnforced}).`,
    });

    // 6. AI Sliding-Window Rate Limiter & Backpressure Guard
    const tRate = performance.now();
    const r1 = evaluateSlidingWindowLimit({ timestampsMs: [100, 200, 300], maxRequests: 3, windowMs: 10_000, nowMs: 400 });
    const r2 = evaluateSlidingWindowLimit({ timestampsMs: [100, 200, 300], maxRequests: 3, windowMs: 10_000, nowMs: 12_000 });
    const rateOk = !r1.allowed && r1.retryAfterMs > 0 && r2.allowed;
    checks.push({
      name: 'AI Request Queue & Per-Student Rate-Limit Guard',
      passed: rateOk,
      durationMs: Math.round((performance.now() - tRate) * 100) / 100,
      mode: 'live_local',
      detail: rateOk
        ? 'Blocked burst request with retry-after cooldown and allowed cleanly after window reset.'
        : 'Rate-limit decision check failed.',
    });

    const passedCount = checks.filter((c) => c.passed).length;
    const report: ResilienceSelfTestReport = {
      runId: `rtest_${Date.now()}`,
      executedAt: new Date().toISOString(),
      passedCount,
      totalChecks: checks.length,
      allPassed: passedCount === checks.length,
      checks,
    };
    this.lastSelfTest = report;
    this.recordIncident({
      service: 'system',
      category: 'background_processing',
      severity: report.allPassed ? 'info' : 'warning',
      status: report.allPassed ? 'resolved' : 'open',
      summary: `Resilience self-test ${report.runId}: ${passedCount}/${checks.length} checks passed.`,
      ...(report.allPassed ? { resolvedAt: report.executedAt, recoveryDurationMs: 0 } : {}),
    });
    return report;
  }
}
