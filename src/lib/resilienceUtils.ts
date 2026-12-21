export type ServiceIsolationId =
  | 'auth'
  | 'database'
  | 'storage'
  | 'messaging'
  | 'stories'
  | 'feed'
  | 'notifications'
  | 'ai';

export type InfraCategoryKey =
  | 'database'
  | 'storage'
  | 'auth'
  | 'hosting'
  | 'ai'
  | 'messaging'
  | 'notifications'
  | 'realtime'
  | 'media_processing'
  | 'search'
  | 'caching'
  | 'api'
  | 'background_processing';

export type ServiceHealthState = 'operational' | 'degraded' | 'recovering' | 'unavailable';

export interface ReadinessTargetCheck {
  target: string;
  currentMeasured: number;
  requiredTarget: number;
  gapRatio: number;
  achieved: boolean;
  bottleneck: string;
}

export interface ResumableChunkPlan {
  chunkSizeBytes: number;
  totalChunks: number;
  chunks: Array<{ index: number; start: number; end: number; size: number }>;
}

/**
 * Exponential backoff with bounded cap and deterministic jitter option for unit tests.
 */
export function computeBackoffMs(
  attempt: number,
  options?: { baseMs?: number; maxMs?: number; jitterRatio?: number; randomFn?: () => number }
): number {
  const baseMs = Math.max(50, options?.baseMs ?? 400);
  const maxMs = Math.max(baseMs, options?.maxMs ?? 30_000);
  const jitterRatio = Math.max(0, Math.min(0.5, options?.jitterRatio ?? 0.2));
  const randomFn = options?.randomFn ?? Math.random;

  const safeAttempt = Math.max(0, Math.min(12, Math.floor(attempt)));
  const exp = Math.min(maxMs, baseMs * 2 ** safeAttempt);
  const jitterSpan = exp * jitterRatio;
  const offset = (randomFn() * 2 - 1) * jitterSpan;
  return Math.max(0, Math.min(maxMs, Math.round(exp + offset)));
}

/**
 * Evaluates circuit breaker transition state from consecutive failures and cooldown window.
 */
export function evaluateCircuitTransition(params: {
  state: 'closed' | 'open' | 'half_open';
  consecutiveFailures: number;
  failureThreshold?: number;
  openedAtMs?: number | null;
  cooldownMs?: number;
  nowMs?: number;
  probeSucceeded?: boolean;
}): 'closed' | 'open' | 'half_open' {
  const threshold = Math.max(1, params.failureThreshold ?? 3);
  const cooldownMs = Math.max(1_000, params.cooldownMs ?? 60_000);
  const nowMs = params.nowMs ?? Date.now();

  if (params.state === 'closed') {
    return params.consecutiveFailures >= threshold ? 'open' : 'closed';
  }
  if (params.state === 'open') {
    if (params.openedAtMs && nowMs - params.openedAtMs >= cooldownMs) {
      return 'half_open';
    }
    return 'open';
  }
  // half_open
  if (params.probeSucceeded === true) return 'closed';
  if (params.probeSucceeded === false) return 'open';
  return 'half_open';
}

/**
 * Splits a file size into safe resumable byte chunks for interrupted upload recovery.
 */
export function createResumableChunkPlan(
  totalSizeBytes: number,
  chunkSizeBytes = 512 * 1024
): ResumableChunkPlan {
  const safeTotal = Math.max(0, Math.floor(totalSizeBytes));
  const safeChunk = Math.max(16 * 1024, Math.min(4 * 1024 * 1024, Math.floor(chunkSizeBytes)));
  if (safeTotal === 0) {
    return { chunkSizeBytes: safeChunk, totalChunks: 0, chunks: [] };
  }
  const totalChunks = Math.ceil(safeTotal / safeChunk);
  const chunks: ResumableChunkPlan['chunks'] = [];
  for (let i = 0; i < totalChunks; i += 1) {
    const start = i * safeChunk;
    const end = Math.min(safeTotal, start + safeChunk);
    chunks.push({ index: i, start, end, size: end - start });
  }
  return { chunkSizeBytes: safeChunk, totalChunks, chunks };
}

/**
 * Computes honest health status for an independently recoverable service.
 */
export function classifyServiceHealth(params: {
  operationalBackends: number;
  degradedBackends?: number;
  recoveringBackends?: number;
  localFallbackReady?: boolean;
  requiresRemoteKey?: boolean;
}): ServiceHealthState {
  if (params.operationalBackends > 0) {
    return params.degradedBackends && params.degradedBackends > 0 ? 'degraded' : 'operational';
  }
  if (params.recoveringBackends && params.recoveringBackends > 0) {
    return 'recovering';
  }
  if (params.localFallbackReady) {
    return 'degraded';
  }
  return params.requiresRemoteKey ? 'unavailable' : 'unavailable';
}

/**
 * Computes sliding-window rate limit decision without allocating unbounded arrays.
 */
export function evaluateSlidingWindowLimit(params: {
  timestampsMs: number[];
  maxRequests: number;
  windowMs: number;
  nowMs?: number;
}): { allowed: boolean; remaining: number; retryAfterMs: number; prunedTimestamps: number[] } {
  const nowMs = params.nowMs ?? Date.now();
  const cutoff = nowMs - params.windowMs;
  const pruned = params.timestampsMs.filter((t) => t > cutoff);
  if (pruned.length >= params.maxRequests) {
    const oldest = pruned[0] ?? nowMs;
    return {
      allowed: false,
      remaining: 0,
      retryAfterMs: Math.max(250, oldest + params.windowMs - nowMs),
      prunedTimestamps: pruned,
    };
  }
  return {
    allowed: true,
    remaining: Math.max(0, params.maxRequests - pruned.length - 1),
    retryAfterMs: 0,
    prunedTimestamps: [...pruned, nowMs],
  };
}

/**
 * Honest zero-inflation readiness scorecard for 100,000 registered users and 100,000 AI access targets.
 */
export function evaluate100kReadiness(params: {
  registeredProfiles: number;
  verifiedConcurrentUsers: number;
  externalCloudStorageGb: number;
  configuredAiProviders: number;
  hasHorizontalPubSub: boolean;
  firestoreReadUnitsPerDay: number;
}): ReadinessTargetCheck[] {
  const ratio = (current: number, target: number) =>
    target > 0 ? Math.round((current / target) * 10000) / 100 : 0;

  return [
    {
      target: '100,000 Registered Users',
      currentMeasured: params.registeredProfiles,
      requiredTarget: 100_000,
      gapRatio: ratio(params.registeredProfiles, 100_000),
      achieved: false,
      bottleneck:
        params.firestoreReadUnitsPerDay <= 50_000
          ? 'Firestore Spark daily cap (50k reads / 40k writes) limits unsharded daily growth unless partitioned DB handles hot reads/writes.'
          : 'Requires multi-region identity verification load test before claiming 100k scale.',
    },
    {
      target: '100,000 Users Accessing FACEPOI Campus AI',
      currentMeasured: params.configuredAiProviders,
      requiredTarget: 100_000,
      gapRatio: params.configuredAiProviders > 0 ? Math.min(100, params.configuredAiProviders * 20) : 0,
      achieved: false,
      bottleneck:
        params.configuredAiProviders <= 1
          ? 'Only 1 active AI provider key configured; free-tier RPM/RPD caps cannot serve 100k simultaneous AI users without queueing and additional authorized provider keys.'
          : 'Multiple AI keys help failover, but free-tier daily quotas still prevent unlimited 100k concurrent AI access.',
    },
    {
      target: 'Sustained Concurrent Connections (10K+ Target)',
      currentMeasured: params.verifiedConcurrentUsers,
      requiredTarget: 10_000,
      gapRatio: ratio(params.verifiedConcurrentUsers, 10_000),
      achieved: params.verifiedConcurrentUsers >= 10_000,
      bottleneck: params.hasHorizontalPubSub
        ? 'Single-container CPU/RAM and OS socket limits still constrain total simultaneous sockets.'
        : 'Single-node realtime bus active; external Redis/PubSub is required for horizontal multi-instance fanout.',
    },
    {
      target: 'External Zero-Cost Media Storage (28 GB Pool Target)',
      currentMeasured: params.externalCloudStorageGb,
      requiredTarget: 28,
      gapRatio: ratio(params.externalCloudStorageGb, 28),
      achieved: params.externalCloudStorageGb >= 28,
      bottleneck:
        params.externalCloudStorageGb === 0
          ? 'R2/B2/Tigris/UploadThing/Supabase keys are not configured (0 GB external cloud provisioned; local replicated container disk is active).'
          : 'External zero-cost object storage is still bounded by combined free-tier caps.',
    },
  ];
}
