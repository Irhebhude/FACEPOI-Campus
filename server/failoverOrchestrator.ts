import type {
  FailureClassification,
  ProviderCategoryId,
  ProviderEntry,
} from '../src/lib/types';
import {
  classifyProviderFailure,
  computeBackoffWithJitterMs,
  deriveCapabilityPoolId,
  isStatefulContinuityCategory,
  selectCompatibleFailoverCandidates,
  STATEFUL_CAPABILITY_POOLS,
} from '../src/lib/resourceRotation.ts';
import type { ServerProviderEngine } from './providerEngine.ts';

export interface FailoverExecutionOptions<T> {
  category: ProviderCategoryId;
  capabilityPool?: string;
  idempotent: boolean;
  idempotencyKey?: string;
  preferredProviderId?: string;
  filterCandidate?: (provider: ProviderEntry) => boolean;
  operationName: string;
  payloadHash?: string;
  maxFallbackHops?: number;
  now?: () => Date;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  executor: (
    provider: ProviderEntry,
    ctx: { attemptIndex: number; idempotencyKey?: string }
  ) => Promise<{
    result: T;
    latencyMs?: number;
    rateLimitRemaining?: number | null;
    rateLimitResetAt?: string | null;
  }>;
}

export interface FailoverExecutionOutcome<T> {
  ok: boolean;
  result?: T;
  replayedFromIdempotency?: boolean;
  providerId?: string;
  providerName?: string;
  attemptsCount: number;
  failoversTriggered: number;
  decisionLatencyMs: number;
  fallbackResponseLatencyMs: number;
  switchingTimeMs: number;
  triedProviderIds: string[];
  failureClass?: FailureClassification;
  error?: string;
  deadLetterQueued?: boolean;
}

export interface AuthoritativeDbWriteOptions<T> {
  idempotencyKey: string;
  primaryDbId?: string;
  maxAttempts?: number;
  sleepFn?: (ms: number) => Promise<void>;
  randomFn?: () => number;
  checkAlreadyCommitted: (idempotencyKey: string) => Promise<boolean>;
  commitWrite: (attempt: number, idempotencyKey: string) => Promise<T>;
}

export interface AuthoritativeDbWriteOutcome<T> {
  committed: boolean;
  deduplicatedDuplicate: boolean;
  attempts: number;
  result?: T;
  error?: string;
  deadLetterQueued?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Selects candidates ordered by compatibility + capacity, while applying controlled
 * canary traffic shifting when a recovering provider has trafficWeightPct < 100
 * and at least one 100%-healthy peer is available in the same capability pool.
 */
function orderCandidatesWithCanaryShifting(
  candidates: ProviderEntry[],
  randomFn: () => number
): ProviderEntry[] {
  if (candidates.length <= 1) return candidates;
  const fullHealthy = candidates.filter((c) => (c.trafficWeightPct ?? 100) >= 100);
  const canaryPeers = candidates.filter((c) => {
    const w = c.trafficWeightPct ?? 100;
    return w > 0 && w < 100;
  });

  if (canaryPeers.length === 0 || fullHealthy.length === 0) {
    return candidates;
  }

  // Only route to a recovering canary peer in proportion to its trafficWeightPct
  const chosenCanary = canaryPeers[0];
  const weight = (chosenCanary.trafficWeightPct ?? 10) / 100;
  if (randomFn() < weight) {
    return [chosenCanary, ...fullHealthy, ...canaryPeers.slice(1)];
  }
  return [...fullHealthy, ...canaryPeers];
}

export async function executeWithFailover<T>(
  engine: ServerProviderEngine,
  options: FailoverExecutionOptions<T>
): Promise<FailoverExecutionOutcome<T>> {
  const startedAt = Date.now();
  const nowFn = options.now ?? (() => new Date());
  const randomFn = options.randomFn ?? Math.random;
  const sleepFn = options.sleepFn ?? defaultSleep;

  if (options.idempotencyKey) {
    const replay = engine.getIdempotentResult<T>(options.idempotencyKey);
    if (replay.hit) {
      return {
        ok: true,
        result: replay.value,
        replayedFromIdempotency: true,
        providerId: replay.providerId,
        providerName: engine.providers.find((p) => p.id === replay.providerId)?.name,
        attemptsCount: 0,
        failoversTriggered: 0,
        decisionLatencyMs: 0,
        fallbackResponseLatencyMs: 0,
        switchingTimeMs: 0,
        triedProviderIds: [],
      };
    }
  }

  engine.checkRenewals(nowFn());
  const poolId = options.capabilityPool ?? options.category;
  const isStatefulPool = options.capabilityPool
    ? STATEFUL_CAPABILITY_POOLS.has(poolId)
    : isStatefulContinuityCategory(options.category);

  if (isStatefulPool) {
    const primaryDb =
      engine.providers.find((p) => p.id === options.preferredProviderId) ??
      engine.providers.find(
        (p) =>
          (p.category === options.category || deriveCapabilityPoolId(p) === poolId) &&
          p.status === 'connected_active' &&
          !p.paidOnly &&
          p.freeTierEligible
      );
    if (!primaryDb) {
      return {
        ok: false,
        attemptsCount: 0,
        failoversTriggered: 0,
        decisionLatencyMs: 0,
        fallbackResponseLatencyMs: 0,
        switchingTimeMs: Date.now() - startedAt,
        triedProviderIds: [],
        error: `No verified canonical ${options.category} primary active; blind cutover blocked.`,
      };
    }
    try {
      const t0 = Date.now();
      const out = await options.executor(primaryDb, {
        attemptIndex: 0,
        idempotencyKey: options.idempotencyKey,
      });
      engine.markSuccess(primaryDb.id, out.latencyMs ?? Date.now() - t0, {
        isProbe: false,
        rateLimitRemaining: out.rateLimitRemaining,
        rateLimitResetAt: out.rateLimitResetAt,
      });
      if (options.idempotencyKey) {
        engine.setIdempotentResult(options.idempotencyKey, out.result, primaryDb.id);
      }
      return {
        ok: true,
        result: out.result,
        providerId: primaryDb.id,
        providerName: primaryDb.name,
        attemptsCount: 1,
        failoversTriggered: 0,
        decisionLatencyMs: 0,
        fallbackResponseLatencyMs: 0,
        switchingTimeMs: 0,
        triedProviderIds: [primaryDb.id],
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authoritative stateful operation failed';
      return {
        ok: false,
        attemptsCount: 1,
        failoversTriggered: 0,
        decisionLatencyMs: 0,
        fallbackResponseLatencyMs: 0,
        switchingTimeMs: Date.now() - startedAt,
        triedProviderIds: [primaryDb.id],
        failureClass: classifyProviderFailure({
          statusCode: (err as { statusCode?: number }).statusCode ?? null,
          message: msg,
        }),
        error: msg,
      };
    }
  }

  let candidates = selectCompatibleFailoverCandidates(engine.providers, poolId, {
    requireLiveVerified: true,
    now: nowFn(),
  });
  if (options.filterCandidate) {
    candidates = candidates.filter(options.filterCandidate);
  }
  if (options.preferredProviderId) {
    const prefIdx = candidates.findIndex((c) => c.id === options.preferredProviderId);
    if (prefIdx > 0) {
      const [pref] = candidates.splice(prefIdx, 1);
      candidates.unshift(pref);
    }
  }
  candidates = orderCandidatesWithCanaryShifting(candidates, randomFn);

  candidates = candidates.filter((c) => engine.consumeConservativeThrottle(c.id, nowFn().getTime()));

  if (candidates.length === 0) {
    const reason = `No eligible ₦0 live-verified provider available (or unverified conservative throttle reached) for pool "${poolId}" (${options.operationName}).`;
    engine.enqueueFallback(
      options.category,
      options.payloadHash || engine.dedupKey(`${poolId}:${options.operationName}`),
      reason
    );
    return {
      ok: false,
      attemptsCount: 0,
      failoversTriggered: 0,
      decisionLatencyMs: 0,
      fallbackResponseLatencyMs: 0,
      switchingTimeMs: Date.now() - startedAt,
      triedProviderIds: [],
      deadLetterQueued: true,
      error: reason,
    };
  }

  const maxHops = Math.min(candidates.length, options.maxFallbackHops ?? candidates.length);
  const triedProviderIds: string[] = [];
  const errors: string[] = [];
  let lastFailureClass: FailureClassification = 'unknown_error';
  let failoversTriggered = 0;
  let lastDecisionStartNs: bigint | null = null;
  let accumulatedDecisionMs = 0;

  for (let i = 0; i < maxHops; i++) {
    const candidate = candidates[i];
    triedProviderIds.push(candidate.id);
    if (lastDecisionStartNs !== null) {
      const stepDecisionMs = Number(process.hrtime.bigint() - lastDecisionStartNs) / 1_000_000;
      accumulatedDecisionMs += stepDecisionMs;
      lastDecisionStartNs = null;
    }
    const attemptStart = Date.now();

    try {
      const out = await options.executor(candidate, {
        attemptIndex: i,
        idempotencyKey: options.idempotencyKey,
      });
      const latency = out.latencyMs ?? Date.now() - attemptStart;
      engine.markSuccess(candidate.id, latency, {
        isProbe: false,
        rateLimitRemaining: out.rateLimitRemaining,
        rateLimitResetAt: out.rateLimitResetAt,
      });

      const decisionMs = i > 0 ? Math.round(accumulatedDecisionMs * 100) / 100 : 0;
      const fallbackResponseMs = i > 0 ? latency : 0;
      const totalSwitchMs = i > 0 ? Date.now() - startedAt : 0;
      if (i > 0) {
        engine.recordSwitchLatency(totalSwitchMs, true, {
          decisionLatencyMs: decisionMs,
          fallbackResponseLatencyMs: fallbackResponseMs,
        });
        engine.recordEvent({
          category: candidate.category,
          capabilityPool: poolId,
          fromProvider: candidates[i - 1].name,
          toProvider: candidate.name,
          reason: `Automatic failover completed for ${options.operationName} on hop ${i + 1} (decision ${decisionMs}ms, fallback response ${fallbackResponseMs}ms).`,
          safeToSwitch: true,
          decisionLatencyMs: decisionMs,
          fallbackResponseLatencyMs: fallbackResponseMs,
          switchingTimeMs: totalSwitchMs,
          outcome: 'switched',
        });
      }
      if (options.idempotencyKey) {
        engine.setIdempotentResult(options.idempotencyKey, out.result, candidate.id);
      }
      return {
        ok: true,
        result: out.result,
        providerId: candidate.id,
        providerName: candidate.name,
        attemptsCount: i + 1,
        failoversTriggered,
        decisionLatencyMs: decisionMs,
        fallbackResponseLatencyMs: fallbackResponseMs,
        switchingTimeMs: totalSwitchMs,
        triedProviderIds,
      };
    } catch (err) {
      lastDecisionStartNs = process.hrtime.bigint();
      const statusCode = (err as { statusCode?: number }).statusCode ?? null;
      const retryAfterMs = (err as { retryAfterMs?: number | null }).retryAfterMs ?? null;
      const isTimeout = Boolean((err as { isTimeout?: boolean }).isTimeout);
      const msg = err instanceof Error ? err.message : 'Upstream execution failed';
      lastFailureClass = classifyProviderFailure({ statusCode, message: msg, isTimeout });
      errors.push(`${candidate.name}: ${msg}`);

      const nextStatus =
        lastFailureClass === 'quota_exhausted'
          ? 'quota_exhausted'
          : lastFailureClass === 'rate_limited'
            ? 'rate_limited'
            : 'temporarily_unavailable';

      engine.markFailure(candidate.id, nextStatus, msg, candidate.category, {
        statusCode,
        retryAfterMs,
        isTimeout,
        failureClass: lastFailureClass,
      });

      // Strictly prevent duplicate side effects if the request is NOT guaranteed idempotent
      // once an upstream call has been dispatched
      if (!options.idempotent) {
        const decisionMs = Math.round((Number(process.hrtime.bigint() - lastDecisionStartNs) / 1_000_000) * 100) / 100;
        const reason = `Non-idempotent operation "${options.operationName}" halted after dispatch failure on ${candidate.name} to prevent duplicate writes.`;
        engine.enqueueFallback(
          options.category,
          options.payloadHash || engine.dedupKey(`${poolId}:${options.operationName}`),
          reason
        );
        return {
          ok: false,
          attemptsCount: i + 1,
          failoversTriggered,
          decisionLatencyMs: decisionMs,
          fallbackResponseLatencyMs: 0,
          switchingTimeMs: Date.now() - startedAt,
          triedProviderIds,
          failureClass: lastFailureClass,
          deadLetterQueued: true,
          error: `${reason} (${msg})`,
        };
      }

      if (i + 1 < maxHops) {
        failoversTriggered += 1;
        // Immediate switch to next distinct healthy standby without inter-provider sleep
      }
    }
  }

  const finalDecisionMs =
    lastDecisionStartNs !== null
      ? Math.round((accumulatedDecisionMs + Number(process.hrtime.bigint() - lastDecisionStartNs) / 1_000_000) * 100) / 100
      : Math.round(accumulatedDecisionMs * 100) / 100;
  engine.recordSwitchLatency(Date.now() - startedAt, false, {
    decisionLatencyMs: finalDecisionMs,
  });

  const deadReason = `All ${triedProviderIds.length} compatible ₦0 provider(s) in pool "${poolId}" failed: ${errors.join(' | ').slice(0, 180)}`;
  engine.enqueueFallback(
    options.category,
    options.payloadHash || engine.dedupKey(`${poolId}:${options.operationName}`),
    deadReason
  );

  return {
    ok: false,
    attemptsCount: maxHops,
    failoversTriggered,
    decisionLatencyMs: finalDecisionMs,
    fallbackResponseLatencyMs: 0,
    switchingTimeMs: Date.now() - startedAt,
    triedProviderIds,
    failureClass: lastFailureClass,
    deadLetterQueued: true,
    error: deadReason,
  };
}

/**
 * Authoritative database write continuity helper:
 * - Never fails over writes to an unrelated database solely on quota/transient error.
 * - Verifies idempotency / existing committed record before any retry to prevent duplicate student/account rows.
 * - Reports success ONLY after the authoritative database write commits cleanly.
 */
export async function executeAuthoritativeDbWrite<T>(
  engine: ServerProviderEngine,
  options: AuthoritativeDbWriteOptions<T>
): Promise<AuthoritativeDbWriteOutcome<T>> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const sleepFn = options.sleepFn ?? defaultSleep;
  const randomFn = options.randomFn ?? Math.random;
  const dbId = options.primaryDbId || 'firebase-firestore-live';

  const replay = engine.getIdempotentResult<T>(`dbwrite:${options.idempotencyKey}`);
  if (replay.hit) {
    return {
      committed: true,
      deduplicatedDuplicate: true,
      attempts: 0,
      result: replay.value,
    };
  }

  const alreadyExists = await options.checkAlreadyCommitted(options.idempotencyKey);
  if (alreadyExists) {
    return {
      committed: true,
      deduplicatedDuplicate: true,
      attempts: 0,
    };
  }

  let lastError = 'Database write failed';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (attempt > 1) {
        const committedOnPriorAttempt = await options.checkAlreadyCommitted(options.idempotencyKey);
        if (committedOnPriorAttempt) {
          return {
            committed: true,
            deduplicatedDuplicate: true,
            attempts: attempt - 1,
          };
        }
      }
      const t0 = Date.now();
      const result = await options.commitWrite(attempt, options.idempotencyKey);
      engine.markSuccess(dbId, Date.now() - t0, { isProbe: false, incrementUsage: true });
      engine.setIdempotentResult(`dbwrite:${options.idempotencyKey}`, result, dbId, 600_000);
      return {
        committed: true,
        deduplicatedDuplicate: false,
        attempts: attempt,
        result,
      };
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Authoritative DB write error';
      const statusCode = (err as { statusCode?: number }).statusCode ?? null;
      const cls = classifyProviderFailure({ statusCode, message: lastError });
      const retryable =
        cls === 'timeout' ||
        cls === 'capacity_error' ||
        cls === 'connectivity_error' ||
        cls === 'upstream_5xx' ||
        cls === 'rate_limited';
      if (!retryable || attempt >= maxAttempts) {
        engine.enqueueFallback('database', engine.dedupKey(options.idempotencyKey), lastError);
        return {
          committed: false,
          deduplicatedDuplicate: false,
          attempts: attempt,
          deadLetterQueued: true,
          error: lastError,
        };
      }
      await sleepFn(computeBackoffWithJitterMs(attempt - 1, 80, 1000, randomFn));
    }
  }

  return {
    committed: false,
    deduplicatedDuplicate: false,
    attempts: maxAttempts,
    deadLetterQueued: true,
    error: lastError,
  };
}

export async function runBackgroundRecoveryCycle(
  engine: ServerProviderEngine,
  probeProvider: (provider: ProviderEntry) => Promise<{ ok: boolean; message: string }>,
  options?: { maxProbes?: number; now?: Date }
): Promise<{
  checkedAt: string;
  renewedIds: string[];
  probedIds: string[];
  restoredIds: string[];
  failedRecoveryIds: string[];
}> {
  const now = options?.now ?? new Date();
  const renewedIds = engine.checkRenewals(now);
  const maxProbes = options?.maxProbes ?? 8;

  // Pick only providers in 'probing' (cooldown elapsed) or 'canary_ramp' that have safe probe adapters
  // Never spam exhausted providers or waste quota on healthy standby pools
  const recoveryCandidates = engine.providers
    .filter((p) => {
      if (p.paidOnly || !p.freeTierEligible || p.isRecurringFree === false) return false;
      if (p.adapterImplemented !== true) return false;
      if (p.status === 'quota_exhausted' || p.status === 'disabled' || p.status === 'awaiting_credentials') {
        return false;
      }
      if (p.cooldownUntil && Date.parse(p.cooldownUntil) > now.getTime()) return false;
      if (p.retryAfterAt && Date.parse(p.retryAfterAt) > now.getTime()) return false;
      return (
        p.recoveryStage === 'probing' ||
        p.recoveryStage === 'canary_ramp' ||
        p.circuitState === 'half_open'
      );
    })
    .slice(0, maxProbes);

  const probedIds: string[] = [];
  const restoredIds: string[] = [];
  const failedRecoveryIds: string[] = [];

  for (const cand of recoveryCandidates) {
    probedIds.push(cand.id);
    try {
      const outcome = await probeProvider(cand);
      if (outcome.ok) {
        if (cand.recoveryStage === 'healthy') {
          restoredIds.push(cand.id);
        }
      } else {
        failedRecoveryIds.push(cand.id);
      }
    } catch {
      failedRecoveryIds.push(cand.id);
    }
  }

  engine.failoverMetrics.lastRecoveryCycleAt = now.toISOString();
  engine.persistState();

  return {
    checkedAt: now.toISOString(),
    renewedIds,
    probedIds,
    restoredIds,
    failedRecoveryIds,
  };
}
