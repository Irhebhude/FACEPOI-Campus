import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyProviderFailure,
  classifyQuotaVisibility,
  computeBackoffWithJitterMs,
  computeDynamicCooldownMs,
  deriveCapabilityPoolId,
  evaluateUsageThreshold,
  parseRetryAfterMs,
  selectCompatibleFailoverCandidates,
} from './resourceRotation';
import { ServerProviderEngine } from '../../server/providerEngine';
import {
  executeAuthoritativeDbWrite,
  executeWithFailover,
  runBackgroundRecoveryCycle,
} from '../../server/failoverOrchestrator';
import { runProductionStressSuite } from '../../server/stressTestRunner';

function seedVerifiedAiTrio(engine: ServerProviderEngine) {
  const gem = engine.providers.find((p) => p.id === 'gemini-llm')!;
  const groq = engine.providers.find((p) => p.id === 'groq-llm')!;
  const openrouter = engine.providers.find((p) => p.id === 'openrouter-free')!;

  for (const p of [gem, groq, openrouter]) {
    p.verifiedByLiveTest = true;
    p.credentialsPresent = true;
    p.usageSource = 'estimated';
    p.circuitState = 'closed';
    p.recoveryStage = 'healthy';
    p.trafficWeightPct = 100;
    p.used = 0;
    p.quotaLimit = 100;
    p.errorCount = 0;
    p.cooldownUntil = null;
    p.retryAfterAt = null;
  }
  gem.status = 'connected_active';
  gem.resetSchedule = 'daily';
  groq.status = 'connected_standby';
  groq.resetSchedule = 'daily';
  openrouter.status = 'connected_standby';
  openrouter.resetSchedule = 'daily';
  engine.recomputeLifecycleStages();
  return { gem, groq, openrouter };
}

test('Scenario 1: 70/80/85/95/100 proactive thresholds prepare at 80%, switch at 85%, hard-stop at 95%, mark exhausted at 100%, and never fabricate telemetry', () => {
  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'key-1',
    GROQ_API_KEY: 'key-2',
    OPENROUTER_API_KEY: 'key-3',
  });

  // Never invent usage % when unconnected
  const unconnected = engine.providers.find((p) => p.id === 'openrouter-free')!;
  unconnected.usageSource = 'unconnected';
  const unmeasured = evaluateUsageThreshold(unconnected);
  assert.equal(unmeasured.measured, false);
  assert.equal(unmeasured.ratio, null);
  assert.equal(unmeasured.stage, 'unmeasured');

  const { gem, groq } = seedVerifiedAiTrio(engine);

  // 70%: normal monitoring threshold warning
  gem.used = 69;
  engine.markSuccess(gem.id, 60, { isProbe: false, incrementUsage: true });
  assert.equal(evaluateUsageThreshold(gem).stage, 'monitor_70');
  assert.ok(engine.events.some((e) => e.reason.includes('70% threshold')));

  // 80%: prepare alternative provider (stages standby without forcing traffic switch yet)
  gem.used = 79;
  engine.markSuccess(gem.id, 60, { isProbe: false, incrementUsage: true });
  assert.equal(evaluateUsageThreshold(gem).stage, 'prepare_80');
  assert.ok(gem.preparedFallbackId, 'Expected compatible standby staged at 80%');
  assert.equal(gem.recoveryStage, 'preparing');
  assert.ok(engine.events.some((e) => e.outcome === 'prepared'));

  // 85%: prefer switching to healthy alternative
  gem.used = 84;
  engine.markSuccess(gem.id, 65, { isProbe: false, incrementUsage: true });
  assert.equal(evaluateUsageThreshold(gem).stage, 'prefer_switch_85');
  assert.equal(groq.status, 'connected_active');
  assert.equal(gem.status, 'connected_standby');
  assert.ok(engine.failoverMetrics.autoSwitchCount >= 1);

  // 95%: hard-stop routing before 100% spend
  gem.used = 94;
  gem.status = 'connected_active';
  engine.markSuccess(gem.id, 55, { isProbe: false, incrementUsage: true });
  assert.equal(gem.status, 'quota_exhausted');
  assert.ok(!engine.getEligibleAiProviders('ai_llm').some((p) => p.id === gem.id));

  // 100%: marked exhausted
  gem.used = 100;
  assert.equal(evaluateUsageThreshold(gem).stage, 'exhausted_100');
});

test('Scenario 2: Primary HTTP 429 with Retry-After header triggers immediate failover and honors provider cooldown', async () => {
  const nowMs = Date.now();
  assert.equal(parseRetryAfterMs('45', nowMs), 45_000);
  const httpDate = new Date(nowMs + 30_000).toUTCString();
  const parsedDateMs = parseRetryAfterMs(httpDate, nowMs)!;
  assert.ok(parsedDateMs >= 28_000 && parsedDateMs <= 31_000);

  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'key-1',
    GROQ_API_KEY: 'key-2',
    OPENROUTER_API_KEY: 'key-3',
  });
  const { gem, groq } = seedVerifiedAiTrio(engine);

  const outcome = await executeWithFailover(engine, {
    category: 'ai_llm',
    capabilityPool: 'ai_llm',
    idempotent: true,
    idempotencyKey: 'req-429-test',
    preferredProviderId: gem.id,
    operationName: 'chat_assist',
    executor: async (provider) => {
      if (provider.id === gem.id) {
        const err: Error & { statusCode?: number; retryAfterMs?: number } = new Error('HTTP 429 rate limited');
        err.statusCode = 429;
        err.retryAfterMs = 120_000;
        throw err;
      }
      return { result: { reply: `ok from ${provider.id}` }, latencyMs: 42 };
    },
  });

  assert.equal(outcome.ok, true);
  assert.equal(outcome.providerId, groq.id);
  assert.equal(outcome.failoversTriggered, 1);
  assert.equal(gem.status, 'rate_limited');
  assert.equal(gem.circuitState, 'open');
  assert.ok(gem.retryAfterAt && Date.parse(gem.retryAfterAt) > Date.now());
  assert.ok(!engine.getEligibleAiProviders('ai_llm').some((p) => p.id === gem.id));

  // Replaying same idempotencyKey returns cached result without calling any upstream provider again
  const replay = await executeWithFailover(engine, {
    category: 'ai_llm',
    idempotent: true,
    idempotencyKey: 'req-429-test',
    operationName: 'chat_assist',
    executor: async () => {
      throw new Error('Must not re-execute on idempotent replay');
    },
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayedFromIdempotency, true);
  assert.deepEqual(replay.result, { reply: `ok from ${groq.id}` });
});

test('Scenario 3: Primary reporting quota exhaustion switches immediately without waiting for monthly reset', async () => {
  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'key-1',
    GROQ_API_KEY: 'key-2',
    OPENROUTER_API_KEY: 'key-3',
  });
  const { gem, groq } = seedVerifiedAiTrio(engine);
  gem.resetSchedule = 'monthly';
  gem.renewalDate = new Date(Date.now() + 20 * 86_400_000).toISOString();

  const outcome = await executeWithFailover(engine, {
    category: 'ai_llm',
    idempotent: true,
    preferredProviderId: gem.id,
    operationName: 'quota_exhaustion_check',
    executor: async (provider) => {
      if (provider.id === gem.id) {
        throw new Error('insufficient_quota: You exceeded your current quota for this month.');
      }
      return { result: 'fallback-served', latencyMs: 35 };
    },
  });

  assert.equal(outcome.ok, true);
  assert.equal(outcome.providerId, groq.id);
  assert.equal(gem.status, 'quota_exhausted');
  assert.equal(gem.lastFailureClass, 'quota_exhausted');
  assert.equal(gem.recoveryStage, 'exhausted');
});

test('Scenario 4 & 5 & 6: Primary unavailable -> 1st fallback fails -> 2nd fallback succeeds cleanly with jittered backoff', async () => {
  const j1 = computeBackoffWithJitterMs(0, 100, 1000, () => 0);
  const j2 = computeBackoffWithJitterMs(0, 100, 1000, () => 1);
  assert.equal(j1, 50);
  assert.equal(j2, 100);
  assert.equal(classifyProviderFailure({ isTimeout: true, message: 'Request aborted' }), 'timeout');
  assert.equal(classifyProviderFailure({ statusCode: 503, message: 'Model overloaded capacity' }), 'capacity_error');

  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'key-1',
    GROQ_API_KEY: 'key-2',
    OPENROUTER_API_KEY: 'key-3',
  });
  const { gem, groq, openrouter } = seedVerifiedAiTrio(engine);

  const outcome = await executeWithFailover(engine, {
    category: 'ai_llm',
    idempotent: true,
    preferredProviderId: gem.id,
    sleepFn: async () => {},
    operationName: 'multi_hop_cascade',
    executor: async (provider) => {
      if (provider.id === gem.id) {
        const err: Error & { isTimeout?: boolean } = new Error('ETIMEDOUT upstream connection timed out');
        err.isTimeout = true;
        throw err;
      }
      if (provider.id === groq.id) {
        const err: Error & { statusCode?: number } = new Error('HTTP 503 capacity overloaded');
        err.statusCode = 503;
        throw err;
      }
      return { result: { answer: '2nd fallback succeeded', provider: provider.id }, latencyMs: 55 };
    },
  });

  assert.equal(outcome.ok, true);
  assert.equal(outcome.providerId, openrouter.id);
  assert.equal(outcome.attemptsCount, 3);
  assert.equal(outcome.failoversTriggered, 2);
  assert.deepEqual(outcome.triedProviderIds, [gem.id, groq.id, openrouter.id]);
  assert.equal(gem.lastFailureClass, 'timeout');
  assert.equal(groq.lastFailureClass, 'capacity_error');
  assert.equal(openrouter.status, 'connected_active');
});

test('Scenario 7: Recovery lifecycle performs cooldown probe, canary ramp (10% -> 25% -> 50% -> 100%), and anti-flapping escalation', async () => {
  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'key-1',
    GROQ_API_KEY: 'key-2',
    OPENROUTER_API_KEY: 'key-3',
  });
  const { gem } = seedVerifiedAiTrio(engine);

  // Trigger failure & cooldown
  engine.markFailure(gem.id, 'temporarily_unavailable', 'HTTP 503 outage', 'ai_llm', {
    statusCode: 503,
  });
  assert.equal(gem.circuitState, 'open');
  assert.equal(gem.recoveryStage, 'cooldown');
  assert.equal(gem.trafficWeightPct, 0);

  // Cooldown expires -> recovery cycle probes cleanly -> half_open / probing -> canary ramp 10 -> 25 -> 50 -> 100
  const future = new Date(Date.now() + 200_000);
  gem.cooldownUntil = new Date(future.getTime() - 1_000).toISOString();

  const cycle1 = await runBackgroundRecoveryCycle(
    engine,
    async (p) => {
      engine.markSuccess(p.id, 48, { isProbe: true, incrementUsage: false });
      return { ok: true, message: 'Recovered probe passed' };
    },
    { now: future, maxProbes: 5 }
  );

  assert.ok(cycle1.renewedIds.includes(gem.id));
  assert.ok(cycle1.probedIds.includes(gem.id));
  assert.equal(gem.recoveryStage, 'canary_ramp');
  assert.equal(gem.trafficWeightPct, 25); // 10% at half_open -> promoted to 25% on first passing probe

  // Simulate another flap during canary ramp -> flapCount increments & dynamic cooldown escalates
  engine.markFailure(gem.id, 'temporarily_unavailable', 'Canary flap', 'ai_llm', { statusCode: 503 });
  assert.equal(gem.flapCount, 1);
  assert.ok(
    computeDynamicCooldownMs('capacity_error', gem.flapCount) >
      computeDynamicCooldownMs('capacity_error', 0)
  );

  // Recover fully through consecutive canary successes
  gem.cooldownUntil = new Date(Date.now() - 1_000).toISOString();
  engine.checkRenewals(new Date());
  assert.equal(gem.trafficWeightPct, 10);
  engine.markSuccess(gem.id, 40, { isProbe: true, incrementUsage: false }); // 25%
  assert.equal(gem.trafficWeightPct, 25);
  engine.markSuccess(gem.id, 40, { isProbe: true, incrementUsage: false }); // 50%
  assert.equal(gem.trafficWeightPct, 50);
  engine.markSuccess(gem.id, 40, { isProbe: true, incrementUsage: false }); // 100%
  assert.equal(gem.trafficWeightPct, 100);
  assert.equal(gem.recoveryStage, 'healthy');
});

test('Scenario 8: Zero eligible fallback queues dead-letter safely, blocks paid tiers, and strictly enforces capability pool isolation', async () => {
  const engine = new ServerProviderEngine({});
  // Paid SMS and non-commercial Vercel Hobby are never eligible fallbacks
  const sms = engine.providers.find((p) => p.id === 'termii-sms')!;
  const vercel = engine.providers.find((p) => p.id === 'vercel-hobby-fn')!;
  assert.equal(sms.paidOnly, true);
  assert.equal(vercel.socialNetworkPermitted, 'no');

  // Strict capability isolation: Weather APIs must NEVER route into Translation pool or AI LLM pool
  const weatherCandidates = engine.providers.filter((p) => deriveCapabilityPoolId(p) === 'weather');
  const translationCandidates = engine.providers.filter((p) => deriveCapabilityPoolId(p) === 'translation');
  assert.ok(weatherCandidates.length >= 3);
  assert.ok(translationCandidates.length >= 2);
  const selectedWeatherIds = new Set(
    selectCompatibleFailoverCandidates(engine.providers, 'weather', { requireLiveVerified: false }).map((p) => p.id)
  );
  for (const t of translationCandidates) {
    assert.equal(selectedWeatherIds.has(t.id), false, `Translation provider ${t.id} must never enter weather pool`);
  }

  // With zero live-verified AI LLM providers configured, returns honest unavailable message & dead-letter queue
  const outcome = await executeWithFailover(engine, {
    category: 'ai_llm',
    capabilityPool: 'ai_llm',
    idempotent: true,
    operationName: 'no_fallback_test',
    executor: async () => ({ result: 'unreachable' }),
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.deadLetterQueued, true);
  assert.equal(outcome.triedProviderIds.length, 0);
  assert.ok(engine.queue.length >= 1);
  assert.ok(!selectCompatibleFailoverCandidates(engine.providers, 'ai_llm', { requireLiveVerified: false }).some((p) => p.paidOnly));
});

test('Scenario 9: Authoritative database write retry and deterministic duplicate prevention never double-creates records or blind-switches DBs', async () => {
  const engine = new ServerProviderEngine({});
  const committedStudentKeys = new Set<string>();
  let dbAttempts = 0;

  // 1st call fails once transiently before committing, then commits on retry
  const firstWrite = await executeAuthoritativeDbWrite(engine, {
    idempotencyKey: 'aau::FMS/BAF/23/83392',
    sleepFn: async () => {},
    checkAlreadyCommitted: async (key) => committedStudentKeys.has(key),
    commitWrite: async (_attempt, key) => {
      dbAttempts += 1;
      if (dbAttempts === 1) {
        const err: Error & { statusCode?: number } = new Error('HTTP 503 Firestore transient deadline exceeded');
        err.statusCode = 503;
        throw err;
      }
      committedStudentKeys.add(key);
      return { recordId: 'stu_83392', committed: true };
    },
  });

  assert.equal(firstWrite.committed, true);
  assert.equal(firstWrite.deduplicatedDuplicate, false);
  assert.equal(firstWrite.attempts, 2);
  assert.equal(committedStudentKeys.size, 1);

  // Duplicate write with same idempotencyKey is blocked before touching DB again
  let duplicateExecuted = false;
  const duplicateWrite = await executeAuthoritativeDbWrite(engine, {
    idempotencyKey: 'aau::FMS/BAF/23/83392',
    checkAlreadyCommitted: async (key) => committedStudentKeys.has(key),
    commitWrite: async () => {
      duplicateExecuted = true;
      return { recordId: 'dup', committed: true };
    },
  });

  assert.equal(duplicateWrite.committed, true);
  assert.equal(duplicateWrite.deduplicatedDuplicate, true);
  assert.equal(duplicateExecuted, false);

  // Permanent validation error does NOT report committed success and queues safely
  const failedWrite = await executeAuthoritativeDbWrite(engine, {
    idempotencyKey: 'aau::INVALID-999',
    checkAlreadyCommitted: async () => false,
    commitWrite: async () => {
      throw new Error('PERMISSION_DENIED: invalid identity format');
    },
  });
  assert.equal(failedWrite.committed, false);
  assert.equal(failedWrite.deadLetterQueued, true);
});

test('Scenario 10: Application restart preserves failover state, circuit breakers, cooldowns, metrics, and prevents non-idempotent double execution', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-failover-restart-'));
  const statePath = path.join(tmpDir, 'provider-state.json');

  try {
    const engine1 = new ServerProviderEngine(
      { GEMINI_API_KEY: 'key-1', GROQ_API_KEY: 'key-2', OPENROUTER_API_KEY: 'key-3' },
      { stateFilePath: statePath }
    );
    const { gem, groq } = seedVerifiedAiTrio(engine1);

    // Trigger failover on engine1
    await executeWithFailover(engine1, {
      category: 'ai_llm',
      idempotent: true,
      preferredProviderId: gem.id,
      operationName: 'pre_restart_op',
      executor: async (provider) => {
        if (provider.id === gem.id) {
          const err: Error & { statusCode?: number; retryAfterMs?: number } = new Error('HTTP 429 rate limited');
          err.statusCode = 429;
          err.retryAfterMs = 90_000;
          throw err;
        }
        return { result: 'ok', latencyMs: 30 };
      },
    });

    const preRestartSwitches = engine1.failoverMetrics.autoSwitchCount;
    const preRestartSuccessFallbacks = engine1.failoverMetrics.successfulFallbacks;
    assert.ok(preRestartSwitches >= 1);
    assert.ok(preRestartSuccessFallbacks >= 1);

    // Restart: instantiate completely fresh engine2 reading persisted statePath
    const engine2 = new ServerProviderEngine(
      { GEMINI_API_KEY: 'key-1', GROQ_API_KEY: 'key-2', OPENROUTER_API_KEY: 'key-3' },
      { stateFilePath: statePath }
    );

    const gem2 = engine2.providers.find((p) => p.id === 'gemini-llm')!;
    const groq2 = engine2.providers.find((p) => p.id === 'groq-llm')!;

    assert.equal(gem2.circuitState, 'open');
    assert.equal(gem2.status, 'rate_limited');
    assert.ok(gem2.retryAfterAt, 'retryAfterAt should survive server restart');
    assert.ok(gem2.cooldownUntil, 'cooldownUntil should survive server restart');
    assert.ok((gem2.providerHistory?.length ?? 0) > 0, 'providerHistory should survive restart');
    assert.equal(groq2.status, 'connected_active');
    assert.equal(engine2.failoverMetrics.autoSwitchCount, preRestartSwitches);
    assert.equal(engine2.failoverMetrics.successfulFallbacks, preRestartSuccessFallbacks);

    // Non-idempotent operation halts safely after first dispatch failure without blind duplicate retry
    let openRouterCalled = false;
    const nonIdem = await executeWithFailover(engine2, {
      category: 'ai_llm',
      idempotent: false,
      preferredProviderId: groq2.id,
      operationName: 'non_idempotent_charge_or_post',
      executor: async (provider) => {
        if (provider.id === groq2.id) {
          throw new Error('Upstream connection reset mid-write');
        }
        openRouterCalled = true;
        return { result: 'should_not_auto_retry' };
      },
    });
    assert.equal(nonIdem.ok, false);
    assert.equal(nonIdem.deadLetterQueued, true);
    assert.equal(openRouterCalled, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 4: All 12 production stress scenarios pass with <100ms decision latency, malformed response handling, concurrency, DB consistency & restart recovery', async () => {
  const report = await runProductionStressSuite();
  assert.equal(report.mode, 'simulated_fault_injection');
  assert.equal(report.totalScenarios, 12);
  assert.equal(report.passedScenarios, 12, `Failed scenarios: ${JSON.stringify(report.scenarios.filter((s) => !s.passed))}`);
  assert.equal(report.allPassed, true);
  assert.equal(report.allDecisionsUnder100Ms, true);
  assert.ok(report.avgDecisionLatencyMs < 100, `Expected avg decision < 100ms, got ${report.avgDecisionLatencyMs}ms`);
  assert.equal(report.concurrentSuccessRatePct, 100);
  assert.equal(report.dbConsistencyPassed, true);
  assert.equal(report.restartRecoveryPassed, true);
});

test('Phase 4: 927-provider registry audit excludes failed Phase 3 endpoints and undeployed Class C servers, classifies quota visibility, and passes DB backup verification', () => {
  const engine = new ServerProviderEngine(
    { GEMINI_API_KEY: 'audit-gemini' },
    { stateFilePath: null }
  );

  // Mark a Phase 3 endpoint as failed (probe failed)
  const samplePhase3 = engine.providers.find((p) => p.expansionBatch === 'phase3-zero-cred-700-2026' && p.zeroCredClass === 'A_public_service')!;
  samplePhase3.verifiedByLiveTest = false;
  samplePhase3.status = 'temporarily_unavailable';
  samplePhase3.lastProbeError = 'HTTP 502 upstream failed';

  const audit = engine.auditAllProviders();
  assert.equal(audit.totalAudited, 927);
  assert.ok(audit.undeployedSelfHostedTotal >= 43, `Expected >=43 undeployed self-hosted servers, got ${audit.undeployedSelfHostedTotal}`);
  assert.ok(audit.failedPhase3ExcludedCount >= 1);
  assert.equal(audit.withQuotaInfoTotal + audit.withoutQuotaInfoTotal, 927);
  assert.ok(audit.withoutQuotaInfoTotal > 0, 'Expected some endpoints without verified headers/limits to be classified quota_unverified');

  // Verify failed Phase 3 endpoint is excluded from operational routing
  const poolCands = selectCompatibleFailoverCandidates(engine.providers, deriveCapabilityPoolId(samplePhase3), {
    requireLiveVerified: true,
  });
  assert.equal(poolCands.some((c) => c.id === samplePhase3.id), false);

  // Verify undeployed Class C server is never eligible for operational routing
  const classC = engine.providers.find((p) => p.zeroCredClass === 'C_self_hosted_oss')!;
  assert.equal(
    selectCompatibleFailoverCandidates(engine.providers, deriveCapabilityPoolId(classC), { requireLiveVerified: true }).some(
      (c) => c.id === classC.id
    ),
    false
  );

  // Verify quota visibility classification accuracy
  const fakeUnverified = { ...samplePhase3, usageSource: 'unconnected' as const, quotaLabel: 'Varies / Check docs', quotaLimit: 0, rateLimitRemaining: null, rateLimitResetAt: null, monthlyQuotaLabel: undefined, dailyQuotaLabel: undefined, rollingQuotaLabel: undefined };
  assert.equal(classifyQuotaVisibility(fakeUnverified), 'quota_unverified');

  // Verify malformed_response failure classification
  assert.equal(classifyProviderFailure({ message: 'Unexpected token < in JSON at position 0' }), 'malformed_response');

  // Verify Database continuity & atomic SHA-256 backup check
  const dbCheck = engine.runDatabaseContinuityTest();
  assert.equal(dbCheck.passed, true);
  assert.equal(dbCheck.blindCutoverBlocked, true);
  assert.ok(dbCheck.checks.some((c) => c.name.includes('backup') && c.passed));
});

