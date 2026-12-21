import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBackoffMs,
  evaluateCircuitTransition,
  createResumableChunkPlan,
  classifyServiceHealth,
  evaluateSlidingWindowLimit,
  evaluate100kReadiness,
} from './resilienceUtils';

test('computeBackoffMs scales exponentially, applies bounded jitter, and respects maxMs cap', () => {
  assert.equal(computeBackoffMs(0, { baseMs: 500, maxMs: 10_000, jitterRatio: 0 }), 500);
  assert.equal(computeBackoffMs(1, { baseMs: 500, maxMs: 10_000, jitterRatio: 0 }), 1000);
  assert.equal(computeBackoffMs(3, { baseMs: 500, maxMs: 10_000, jitterRatio: 0 }), 4000);
  assert.equal(computeBackoffMs(10, { baseMs: 500, maxMs: 10_000, jitterRatio: 0 }), 10_000);

  const highJitter = computeBackoffMs(1, { baseMs: 1000, maxMs: 10_000, jitterRatio: 0.2, randomFn: () => 1 });
  assert.equal(highJitter, 2400);
  const lowJitter = computeBackoffMs(1, { baseMs: 1000, maxMs: 10_000, jitterRatio: 0.2, randomFn: () => 0 });
  assert.equal(lowJitter, 1600);
});

test('evaluateCircuitTransition trips open on threshold, transitions to half_open after cooldown, and closes on successful probe', () => {
  assert.equal(
    evaluateCircuitTransition({ state: 'closed', consecutiveFailures: 2, failureThreshold: 3 }),
    'closed'
  );
  assert.equal(
    evaluateCircuitTransition({ state: 'closed', consecutiveFailures: 3, failureThreshold: 3 }),
    'open'
  );
  assert.equal(
    evaluateCircuitTransition({ state: 'open', consecutiveFailures: 3, openedAtMs: 1000, cooldownMs: 5000, nowMs: 4000 }),
    'open'
  );
  assert.equal(
    evaluateCircuitTransition({ state: 'open', consecutiveFailures: 3, openedAtMs: 1000, cooldownMs: 5000, nowMs: 6500 }),
    'half_open'
  );
  assert.equal(
    evaluateCircuitTransition({ state: 'half_open', consecutiveFailures: 0, probeSucceeded: true }),
    'closed'
  );
  assert.equal(
    evaluateCircuitTransition({ state: 'half_open', consecutiveFailures: 1, probeSucceeded: false }),
    'open'
  );
});

test('createResumableChunkPlan partitions file byte ranges accurately without gaps or overlaps', () => {
  const empty = createResumableChunkPlan(0, 64 * 1024);
  assert.equal(empty.totalChunks, 0);
  assert.deepEqual(empty.chunks, []);

  const plan = createResumableChunkPlan(150_000, 64 * 1024);
  assert.equal(plan.totalChunks, 3);
  assert.equal(plan.chunks[0].start, 0);
  assert.equal(plan.chunks[0].end, 65_536);
  assert.equal(plan.chunks[1].start, 65_536);
  assert.equal(plan.chunks[2].end, 150_000);
  assert.equal(
    plan.chunks.reduce((sum, c) => sum + c.size, 0),
    150_000
  );
});

test('classifyServiceHealth distinguishes operational, degraded fallback, recovering, and unavailable states', () => {
  assert.equal(classifyServiceHealth({ operationalBackends: 2 }), 'operational');
  assert.equal(classifyServiceHealth({ operationalBackends: 1, degradedBackends: 1 }), 'degraded');
  assert.equal(classifyServiceHealth({ operationalBackends: 0, recoveringBackends: 1 }), 'recovering');
  assert.equal(classifyServiceHealth({ operationalBackends: 0, localFallbackReady: true }), 'degraded');
  assert.equal(classifyServiceHealth({ operationalBackends: 0, localFallbackReady: false }), 'unavailable');
});

test('evaluateSlidingWindowLimit enforces per-window request cap and computes retryAfterMs', () => {
  const r1 = evaluateSlidingWindowLimit({ timestampsMs: [1000, 2000], maxRequests: 3, windowMs: 10_000, nowMs: 3000 });
  assert.equal(r1.allowed, true);
  assert.equal(r1.remaining, 0);
  assert.deepEqual(r1.prunedTimestamps, [1000, 2000, 3000]);

  const r2 = evaluateSlidingWindowLimit({ timestampsMs: r1.prunedTimestamps, maxRequests: 3, windowMs: 10_000, nowMs: 4000 });
  assert.equal(r2.allowed, false);
  assert.equal(r2.retryAfterMs, 7000);

  // Expired window allows again cleanly
  const r3 = evaluateSlidingWindowLimit({ timestampsMs: r1.prunedTimestamps, maxRequests: 3, windowMs: 10_000, nowMs: 12_500 });
  assert.equal(r3.allowed, true);
  assert.equal(r3.prunedTimestamps.length, 2);
});

test('evaluate100kReadiness never inflates 100K achieved status and surfaces real free-tier bottlenecks', () => {
  const checks = evaluate100kReadiness({
    registeredProfiles: 12,
    verifiedConcurrentUsers: 500,
    externalCloudStorageGb: 0,
    configuredAiProviders: 1,
    hasHorizontalPubSub: false,
    firestoreReadUnitsPerDay: 50_000,
  });
  assert.equal(checks.length, 4);
  assert.equal(checks[0].achieved, false);
  assert.equal(checks[1].achieved, false);
  assert.equal(checks[2].achieved, false);
  assert.equal(checks[3].achieved, false);
  assert.match(checks[0].bottleneck, /50k reads/i);
  assert.match(checks[3].bottleneck, /0 GB external/i);
});
