import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProviderEntry } from './types';
import {
  MAX_PROVIDERS_PER_CATEGORY,
  PROVIDER_CATEGORIES,
  executeSafeRotation,
  isEligibleForRotation,
  reactivateRenewedProviders,
  selectNextEligibleProvider,
} from './resourceRotation';
import { ServerProviderEngine, classifyHostingType } from '../../server/providerEngine';
import { PROVIDER_ADAPTERS, validateSafeHttpsUrl } from '../../server/providerAdapters';
import { ServerCredentialVault } from '../../server/credentialVault';
import { isPrivateOrReservedIp, verifyProviderLive } from '../../server/liveVerifier';
import { PHASE3_30_CATEGORIES, PHASE3_BATCH_ID, PHASE3_REJECTION_STATS } from '../../server/phase3Catalog700';

const baseProviders: ProviderEntry[] = [
  {
    id: 'ai-1',
    name: 'Primary Free AI',
    category: 'ai_llm',
    freeTierEligible: true,
    quotaLabel: '100/day',
    quotaLimit: 100,
    quotaUnit: 'req/day',
    used: 100,
    usageSource: 'estimated',
    resetSchedule: 'daily',
    renewalDate: '2026-12-20T00:00:00.000Z',
    circuitState: 'closed',
    errorCount: 0,
    latencyMs: 300,
    status: 'connected_active',
    envKeysRequired: ['KEY_1'],
    integrationNote: 'Primary',
    docsUrl: 'https://example.com',
    lastCheckedAt: null,
  },
  {
    id: 'ai-2',
    name: 'Standby Free AI',
    category: 'ai_llm',
    freeTierEligible: true,
    quotaLabel: '500/day',
    quotaLimit: 500,
    quotaUnit: 'req/day',
    used: 50,
    usageSource: 'estimated',
    resetSchedule: 'daily',
    renewalDate: '2026-12-20T00:00:00.000Z',
    circuitState: 'closed',
    errorCount: 0,
    latencyMs: 400,
    status: 'connected_standby',
    envKeysRequired: ['KEY_2'],
    integrationNote: 'Standby',
    docsUrl: 'https://example.com',
    lastCheckedAt: null,
  },
  {
    id: 'sms-paid',
    name: 'Paid SMS',
    category: 'sms',
    freeTierEligible: false,
    paidOnly: true,
    quotaLabel: 'Paid only',
    quotaLimit: 0,
    quotaUnit: 'SMS',
    used: 0,
    usageSource: 'unconnected',
    resetSchedule: 'monthly',
    renewalDate: '2027-01-01T00:00:00.000Z',
    circuitState: 'open',
    errorCount: 0,
    latencyMs: null,
    status: 'disabled',
    envKeysRequired: ['TERMII_API_KEY'],
    integrationNote: 'Blocked by ₦0 budget',
    docsUrl: 'https://example.com',
    lastCheckedAt: null,
  },
  {
    id: 'db-1',
    name: 'DB Primary',
    category: 'database',
    freeTierEligible: true,
    quotaLabel: '50k/day',
    quotaLimit: 50000,
    quotaUnit: 'reads/day',
    used: 10,
    usageSource: 'estimated',
    resetSchedule: 'daily',
    renewalDate: '2026-12-20T00:00:00.000Z',
    circuitState: 'closed',
    errorCount: 0,
    latencyMs: 40,
    status: 'connected_active',
    envKeysRequired: [],
    integrationNote: 'Canonical',
    docsUrl: 'https://example.com',
    lastCheckedAt: null,
  },
];

test('covers all 24 infrastructure categories including OCR with 400-provider capacity', () => {
  assert.equal(PROVIDER_CATEGORIES.length, 24);
  assert.equal(MAX_PROVIDERS_PER_CATEGORY, 400);
  assert.ok(PROVIDER_CATEGORIES.some((c) => c.id === 'ocr'));
});

test('blocks paid-only providers under the ₦0 budget policy', () => {
  const paid = baseProviders.find((p) => p.id === 'sms-paid')!;
  assert.equal(isEligibleForRotation(paid, new Date('2026-12-19T12:00:00.000Z')), false);
});

test('rotates stateless AI provider safely when primary exhausts quota', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');
  const next = selectNextEligibleProvider(baseProviders, 'ai_llm', 'ai-1', now);
  assert.equal(next?.id, 'ai-2');

  const { updatedProviders, event } = executeSafeRotation(baseProviders, 'ai_llm', 'Quota exhausted', false, now);
  assert.equal(event.safeToSwitch, true);
  assert.equal(event.toProvider, 'Standby Free AI');
  assert.equal(updatedProviders.find((p) => p.id === 'ai-1')?.status, 'quota_exhausted');
  assert.equal(updatedProviders.find((p) => p.id === 'ai-2')?.status, 'connected_active');
});

test('blocks blind writable database cutover without verified replication', () => {
  const { event } = executeSafeRotation(
    baseProviders,
    'database',
    'Attempted cutover',
    false,
    new Date('2026-12-19T12:00:00.000Z')
  );
  assert.equal(event.safeToSwitch, false);
  assert.equal(event.toProvider, null);
});

test('reactivates exhausted providers only after their actual renewalDate', () => {
  const exhausted = [{ ...baseProviders[0], status: 'quota_exhausted' as const }];
  const before = reactivateRenewedProviders(exhausted, new Date('2026-12-19T23:00:00.000Z'));
  assert.equal(before.reactivatedIds.length, 0);

  const after = reactivateRenewedProviders(exhausted, new Date('2026-12-20T01:00:00.000Z'));
  assert.deepEqual(after.reactivatedIds, ['ai-1']);
  assert.equal(after.updated[0].used, 0);
  assert.equal(after.updated[0].status, 'connected_standby');
});

test('ServerProviderEngine excludes unverified adapters until live probe succeeds, then fails over cleanly', () => {
  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'test-gemini-key',
    GROQ_API_KEY: 'test-groq-key',
  });
  // Before live probe succeeds, credentialsPresent adapters MUST NOT be counted as eligible/connected
  assert.equal(engine.getEligibleAiProviders('ai_llm').length, 0);

  engine.markSuccess('gemini-llm', 120, { isProbe: false, incrementUsage: false });
  engine.markSuccess('groq-llm', 150, { isProbe: true, incrementUsage: false });
  assert.equal(engine.getEligibleAiProviders('ai_llm').length, 2);

  const groqAfterProbe = engine.providers.find((p) => p.id === 'groq-llm');
  assert.equal(groqAfterProbe?.status, 'connected_standby');
  assert.equal(groqAfterProbe?.verifiedByLiveTest, true);
  assert.equal(groqAfterProbe?.used, 0);

  engine.markFailure('gemini-llm', 'rate_limited', 'HTTP 429', 'ai_llm');
  const gemini = engine.providers.find((p) => p.id === 'gemini-llm');
  const groq = engine.providers.find((p) => p.id === 'groq-llm');
  assert.equal(gemini?.circuitState, 'open');
  assert.equal(groq?.status, 'connected_active');
  assert.equal(engine.events.length, 1);
  assert.equal(engine.events[0].toProvider, 'Groq Cloud (Free Developer Tier)');
});

test('ServerProviderEngine tags shared quota groups to avoid double-counting pools', () => {
  const engine = new ServerProviderEngine({});
  const geminiLlm = engine.providers.find((p) => p.id === 'gemini-llm');
  const geminiOcr = engine.providers.find((p) => p.id === 'gemini-vision-ocr');
  const cfLlm = engine.providers.find((p) => p.id === 'cloudflare-workers-ai');
  const cfOcr = engine.providers.find((p) => p.id === 'cloudflare-vision-workers');
  assert.ok(geminiLlm?.sharedQuotaGroup);
  assert.equal(geminiLlm?.sharedQuotaGroup, geminiOcr?.sharedQuotaGroup);
  assert.ok(cfLlm?.sharedQuotaGroup);
  assert.equal(cfLlm?.sharedQuotaGroup, cfOcr?.sharedQuotaGroup);
});

test('ServerProviderEngine deduplication cache stores and retrieves hashed keys', () => {
  const engine = new ServerProviderEngine({});
  const key = engine.dedupKey('hello world');
  engine.setCached(key, { ok: true }, 5_000);
  assert.deepEqual(engine.getCached(key), { ok: true });
});

test('ServerProviderEngine isolated failover self-test passes all checks without mutating live state', () => {
  const engine = new ServerProviderEngine({});
  const beforeEvents = engine.events.length;
  const result = engine.runFailoverSelfTest();
  assert.equal(result.passed, true);
  assert.equal(result.steps.length, 4);
  assert.equal(engine.events.length, beforeEvents);
});

test('ServerProviderEngine database continuity test blocks blind cutover honestly', () => {
  const engine = new ServerProviderEngine({});
  const result = engine.runDatabaseContinuityTest();
  assert.equal(result.passed, true);
  assert.equal(result.blindCutoverBlocked, true);
  assert.equal(result.emptyStorageCutoverBlocked, true);
  assert.equal(result.duplicatePreventionEnforced, true);
});

test('blocks empty media/object storage cutover without verified checksum continuity', () => {
  const storageProviders: ProviderEntry[] = [
    {
      ...baseProviders[0],
      id: 'r2-obj',
      name: 'Cloudflare R2',
      category: 'object_storage',
      used: 9,
      quotaLimit: 10,
      quotaUnit: 'GB',
    },
    {
      ...baseProviders[1],
      id: 'b2-obj',
      name: 'Backblaze B2',
      category: 'object_storage',
      used: 0,
      quotaLimit: 10,
      quotaUnit: 'GB',
    },
  ];
  const { event } = executeSafeRotation(
    storageProviders,
    'object_storage',
    'R2 near capacity',
    false,
    new Date('2026-12-19T12:00:00.000Z'),
    true
  );
  assert.equal(event.safeToSwitch, false);
  assert.equal(event.toProvider, null);
  assert.match(event.reason, /empty destination/i);
});

test('triggers proactive pre-exhaustion failover at 85% usage before hitting hard limit', () => {
  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'test-gemini',
    GROQ_API_KEY: 'test-groq',
  });
  engine.markSuccess('gemini-llm', 100, { isProbe: false, incrementUsage: false });
  engine.markSuccess('groq-llm', 110, { isProbe: true, incrementUsage: false });
  const gem = engine.providers.find((p) => p.id === 'gemini-llm')!;
  const groq = engine.providers.find((p) => p.id === 'groq-llm')!;
  gem.used = Math.floor(gem.quotaLimit * 0.85) - 1;
  engine.markSuccess('gemini-llm', 95, { isProbe: false, incrementUsage: true });
  assert.equal(groq.status, 'connected_active');
  assert.equal(gem.status, 'connected_standby');
  assert.equal(engine.events[0]?.preExhaustion, true);
});

test('worldwide catalog enforces complete metadata and excludes non-commercial, card-gated, closed & trial providers', () => {
  const engine = new ServerProviderEngine({});
  for (const p of engine.providers) {
    assert.ok(p.websiteUrl?.startsWith('http'), `Missing websiteUrl on ${p.id}`);
    assert.ok(p.pricingUrl?.startsWith('http'), `Missing pricingUrl on ${p.id}`);
    assert.ok(Array.isArray(p.regions) && p.regions.length > 0, `Missing regions on ${p.id}`);
    assert.ok(p.socialNetworkPermitted, `Missing socialNetworkPermitted on ${p.id}`);
    assert.equal(typeof p.billingRequired, 'boolean', `Missing billingRequired on ${p.id}`);
    assert.equal(typeof p.isRecurringFree, 'boolean', `Missing isRecurringFree on ${p.id}`);
    assert.equal(typeof p.adapterImplemented, 'boolean', `Missing adapterImplemented on ${p.id}`);
    assert.ok(p.lifecycleStage, `Missing lifecycleStage on ${p.id}`);
  }
  const mustBeExcluded = [
    'vercel-hobby-fn',
    'cerebras-free',
    'cockroachdb-serverless',
    'planetscale-hobby',
    'termii-sms',
    'twilio-sms-trial',
    'bunny-storage-trial',
    'cloudflare-stream-paid',
    'zeptomail-credits',
    'plausible-cloud',
    'northflank-sandbox',
    'deno-deploy',
  ];
  for (const id of mustBeExcluded) {
    const entry = engine.providers.find((p) => p.id === id);
    assert.ok(entry, `Expected excluded candidate ${id} to be documented`);
    assert.ok(entry.exclusionReason, `Missing exclusionReason on ${id}`);
    assert.ok(
      entry.status === 'disabled' || entry.status === 'incompatible',
      `Expected ${id} to be disabled/incompatible, got ${entry.status}`
    );
  }
  const coverage = engine.getCategoryCoverage();
  assert.equal(coverage.length, 24);
  for (const row of coverage) {
    assert.equal(row.discoveredTotal, row.eligibleRecurringTotal + row.excludedTotal);
    assert.equal(row.shortfallFrom100, Math.max(0, 100 - row.eligibleRecurringTotal));
  }
});

test('1-to-1 invariant between catalog adapterImplemented flags and PROVIDER_ADAPTERS plus setup instructions', () => {
  const engine = new ServerProviderEngine({});
  const adapterIds = new Set(Object.keys(PROVIDER_ADAPTERS));
  const catalogAdapterIds = new Set(
    engine.providers.filter((p) => p.adapterImplemented === true).map((p) => p.id)
  );
  assert.deepEqual(catalogAdapterIds, adapterIds);
  assert.ok(adapterIds.size >= 60, `Expected >=60 real adapters, found ${adapterIds.size}`);

  for (const p of engine.providers) {
    if (p.freeTierEligible && !p.paidOnly && p.adapterImplemented && p.envKeysRequired.length > 0) {
      assert.ok(
        p.setupInstructions && p.setupInstructions.length > 15,
        `Missing setupInstructions for eligible adapter ${p.id}`
      );
    }
  }
});

test('prioritizes monthly-reset providers ahead of daily and weekly pools', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');
  const pool: ProviderEntry[] = [
    { ...baseProviders[1], id: 'weekly-ai', name: 'Weekly AI', resetSchedule: 'weekly', used: 0, quotaLimit: 500 },
    { ...baseProviders[1], id: 'daily-ai', name: 'Daily AI', resetSchedule: 'daily', used: 0, quotaLimit: 500 },
    { ...baseProviders[1], id: 'monthly-ai', name: 'Monthly AI', resetSchedule: 'monthly', used: 0, quotaLimit: 500 },
  ];
  const chosen = selectNextEligibleProvider(pool, 'ai_llm', undefined, now);
  assert.equal(chosen?.id, 'monthly-ai');

  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'g-key',
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct',
    CLOUDFLARE_AI_TOKEN: 'cf-tok',
    NVIDIA_API_KEY: 'nv-key',
  });
  // gemini-llm is daily, nvidia-nim-free is monthly — both probed as standby
  engine.markSuccess('gemini-llm', 100, { isProbe: true, incrementUsage: false });
  const gem = engine.providers.find((p) => p.id === 'gemini-llm')!;
  gem.status = 'connected_standby';
  engine.markSuccess('nvidia-nim-free', 120, { isProbe: true, incrementUsage: false });
  const eligible = engine.getEligibleAiProviders('ai_llm');
  assert.equal(eligible[0]?.id, 'nvidia-nim-free');
});

test('persists failover history, usage, and failure cooldown recovery across restarts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-provider-test-'));
  const statePath = path.join(tmpDir, 'provider-state.json');
  try {
    const engine1 = new ServerProviderEngine(
      { GEMINI_API_KEY: 'test-gem', GROQ_API_KEY: 'test-groq' },
      { stateFilePath: statePath }
    );
    engine1.markSuccess('gemini-llm', 90, { isProbe: false, incrementUsage: true });
    engine1.markSuccess('groq-llm', 110, { isProbe: true, incrementUsage: false });
    engine1.markFailure('gemini-llm', 'temporarily_unavailable', 'Timeout test', 'ai_llm');

    assert.equal(engine1.events.length, 1);

    // Reload clean instance from statePath
    const engine2 = new ServerProviderEngine(
      { GEMINI_API_KEY: 'test-gem', GROQ_API_KEY: 'test-groq' },
      { stateFilePath: statePath }
    );
    assert.equal(engine2.events.length, 1);
    const reloadedGem = engine2.providers.find((p) => p.id === 'gemini-llm')!;
    const reloadedGroq = engine2.providers.find((p) => p.id === 'groq-llm')!;
    assert.equal(reloadedGem.used, 1);
    assert.equal(reloadedGem.status, 'temporarily_unavailable');
    assert.equal(reloadedGroq.status, 'connected_active');

    // Failure recovery after cooldown elapses
    reloadedGem.lastCheckedAt = new Date(Date.now() - 240_000).toISOString();
    const recovered = engine2.checkRenewals(new Date(), 180_000);
    assert.ok(recovered.includes('gemini-llm'));
    assert.equal(reloadedGem.circuitState, 'half_open');
    assert.equal(reloadedGem.status, 'connected_standby');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('coalesceRequest deduplicates simultaneous identical AI requests and SSRF validation blocks private hosts', async () => {
  const engine = new ServerProviderEngine({});
  let calls = 0;
  const producer = async () => {
    calls += 1;
    await new Promise((r) => setTimeout(r, 25));
    return { reply: 'ok' };
  };
  const key = engine.dedupKey('concurrent-test');
  const [a, b, c] = await Promise.all([
    engine.coalesceRequest(key, producer),
    engine.coalesceRequest(key, producer),
    engine.coalesceRequest(key, producer),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(a, { reply: 'ok' });
  assert.deepEqual(b, { reply: 'ok' });
  assert.deepEqual(c, { reply: 'ok' });

  assert.throws(() => validateSafeHttpsUrl('http://api.example.com'));
  assert.throws(() => validateSafeHttpsUrl('https://localhost/test'));
  assert.throws(() => validateSafeHttpsUrl('https://127.0.0.1/test'));
  assert.throws(() => validateSafeHttpsUrl('https://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validateSafeHttpsUrl('https://10.0.0.5/internal'));
  assert.equal(validateSafeHttpsUrl('https://api.groq.com/openai/v1/models').hostname, 'api.groq.com');
});

test('global 100-provider expansion plus Phase 3 preserves 127 baseline + 100 Phase 2 + 700 Phase 3 (927 total) across 6 continents and 25+ domains', () => {
  const engine = new ServerProviderEngine({});
  const expansion = engine.providers.filter((p) => p.expansionBatch === 'global-100-2026');
  const phase3 = engine.providers.filter((p) => p.expansionBatch === PHASE3_BATCH_ID);
  const baseline = engine.providers.filter((p) => !p.expansionBatch);

  assert.equal(baseline.length, 127);
  assert.equal(expansion.length, 100);
  assert.equal(phase3.length, 700);
  assert.equal(engine.providers.length, 927);

  // Strict zero duplicate IDs across entire 927 registry
  const uniqueIds = new Set(engine.providers.map((p) => p.id));
  assert.equal(uniqueIds.size, 927);

  // All 6 continents covered
  const continents = new Set(expansion.map((p) => p.hqRegion));
  for (const required of ['Africa', 'North America', 'South America', 'Europe', 'Asia', 'Oceania']) {
    assert.ok(continents.has(required as never), `Missing continent: ${required}`);
  }

  // All 25 functional domains covered
  const domains = new Set(expansion.map((p) => p.domainGroup).filter(Boolean));
  assert.equal(domains.size, 25);

  // Complete metadata & honest non-operational status without live test
  for (const p of expansion) {
    assert.ok(p.websiteUrl?.startsWith('https://'), `Non-HTTPS websiteUrl on ${p.id}`);
    assert.ok(p.docsUrl?.startsWith('https://'), `Non-HTTPS docsUrl on ${p.id}`);
    assert.ok(p.pricingUrl?.startsWith('https://'), `Non-HTTPS pricingUrl on ${p.id}`);
    assert.ok(p.nigeriaSupported, `Missing nigeriaSupported on ${p.id}`);
    assert.ok(p.integrationMethod, `Missing integrationMethod on ${p.id}`);
    assert.ok(p.geographicRestrictions, `Missing geographicRestrictions on ${p.id}`);
    assert.ok(p.freeTierRestrictions, `Missing freeTierRestrictions on ${p.id}`);
    assert.equal(typeof p.commercialUseEligible, 'boolean', `Missing commercialUseEligible on ${p.id}`);
    assert.notEqual(
      p.operationalStatusLabel,
      'Operational',
      `Unprobed expansion provider ${p.id} must never claim Operational`
    );
  }
});

test('emits 70%, 85%, and 95% quota warnings and hard-stops routing at 95% to guarantee zero spend', () => {
  const engine = new ServerProviderEngine({
    GEMINI_API_KEY: 'test-g',
    GROQ_API_KEY: 'test-q',
  });
  const gem = engine.providers.find((p) => p.id === 'gemini-llm')!;
  const groq = engine.providers.find((p) => p.id === 'groq-llm')!;
  gem.verifiedByLiveTest = true;
  gem.status = 'connected_active';
  gem.quotaLimit = 100;
  gem.used = 69;

  groq.verifiedByLiveTest = true;
  groq.status = 'connected_standby';
  groq.quotaLimit = 100;
  groq.used = 0;

  // Cross 70%
  engine.markSuccess('gemini-llm', 80, { isProbe: false, incrementUsage: true });
  assert.ok(engine.events.some((e) => e.reason.includes('70% threshold')));
  assert.equal(gem.operationalStatusLabel, 'Quota Warning');

  // Cross 85% -> triggers warning + pre-exhaustion failover
  gem.used = 84;
  engine.markSuccess('gemini-llm', 80, { isProbe: false, incrementUsage: true });
  assert.ok(engine.events.some((e) => e.reason.includes('85% threshold')));
  assert.equal(groq.status, 'connected_active');

  // Cross 95% -> hard-stop prevents routing to gemini-llm before 100% exhaustion
  gem.used = 94;
  gem.status = 'connected_active';
  engine.markSuccess('gemini-llm', 80, { isProbe: false, incrementUsage: true });
  assert.ok(engine.events.some((e) => e.reason.includes('95% threshold')));
  assert.equal(gem.status, 'quota_exhausted');
  assert.equal(gem.operationalStatusLabel, 'Quota Exhausted');
  const eligible = engine.getEligibleAiProviders('ai_llm');
  assert.ok(!eligible.some((p) => p.id === 'gemini-llm'));
});

test('ServerCredentialVault encrypts secrets, enforces allowlist/HTTPS rules, and redacts status output', () => {
  const vault = new ServerCredentialVault('test-master-key-for-unit-tests-only');
  assert.equal(vault.isVaultPersistent(), true);

  const secret = 'gsk_super_secret_token_987654';
  const saved = vault.setCredential(
    'groq-llm',
    'GROQ_API_KEY',
    secret,
    ['GROQ_API_KEY'],
    'facepoicampus@gmail.com'
  );
  assert.equal(saved.configured, true);
  assert.equal(saved.source, 'vault');
  assert.ok(!JSON.stringify(saved).includes(secret));

  // Status output never exposes plaintext secret
  const statusList = vault.getCredentialStatus('groq-llm', ['GROQ_API_KEY'], {});
  assert.equal(statusList[0].configured, true);
  assert.equal(statusList[0].source, 'vault');
  assert.ok(!JSON.stringify(statusList).includes(secret));

  // Effective env fills missing key, but server env takes precedence
  assert.equal(vault.getEffectiveEnv({}).GROQ_API_KEY, secret);
  assert.equal(vault.getEffectiveEnv({ GROQ_API_KEY: 'env-override' }).GROQ_API_KEY, 'env-override');

  // Strict allowlist blocks unrelated keys
  assert.throws(() =>
    vault.setCredential('groq-llm', 'OPENAI_API_KEY', 'bad', ['GROQ_API_KEY'], 'admin@example.com')
  );
  // Rejects control characters / CRLF
  assert.throws(() =>
    vault.setCredential('groq-llm', 'GROQ_API_KEY', 'bad\r\nkey', ['GROQ_API_KEY'], 'admin@example.com')
  );
  // Rejects insecure HTTP or private URLs for endpoint keys
  assert.throws(() =>
    vault.setCredential('ollama-local-oss', 'OLLAMA_BASE_URL', 'http://example.com', ['OLLAMA_BASE_URL'], 'admin@example.com')
  );
  assert.throws(() =>
    vault.setCredential('ollama-local-oss', 'OLLAMA_BASE_URL', 'https://127.0.0.1:11434', ['OLLAMA_BASE_URL'], 'admin@example.com')
  );
  assert.throws(() =>
    vault.setCredential('ollama-local-oss', 'OLLAMA_BASE_URL', 'https://169.254.169.254', ['OLLAMA_BASE_URL'], 'admin@example.com')
  );

  // Deletion clears slot cleanly
  assert.equal(vault.deleteCredential('groq-llm', 'GROQ_API_KEY'), true);
  assert.equal(vault.getEffectiveEnv({}).GROQ_API_KEY, undefined);
  assert.equal(vault.getCredentialStatus('groq-llm', ['GROQ_API_KEY'], {})[0].source, 'none');
});

test('classifyHostingType and getPhase2ReportSummary separate OSS packages from hosted free cloud services', () => {
  const engine = new ServerProviderEngine({});
  const ollama = engine.providers.find((p) => p.id === 'ollama-local-oss')!;
  const cdnjs = engine.providers.find((p) => p.id === 'cdnjs-oss-cdn')!;
  const groq = engine.providers.find((p) => p.id === 'groq-llm')!;
  const firestore = engine.providers.find((p) => p.id === 'firebase-firestore-live')!;
  const termii = engine.providers.find((p) => p.id === 'termii-sms')!;

  assert.equal(classifyHostingType(ollama), 'self_hosted_oss');
  assert.equal(classifyHostingType(cdnjs), 'public_keyless_service');
  assert.equal(classifyHostingType(groq), 'hosted_free_recurring');
  assert.equal(classifyHostingType(firestore), 'core_runtime');
  assert.equal(classifyHostingType(termii), 'excluded');

  const p2 = engine.getPhase2ReportSummary();
  assert.equal(
    p2.coreRuntimeTotal +
      p2.eligibleRecurringHostedTotal +
      p2.publicKeylessTotal +
      p2.autoInstallableOssTotal +
      p2.eligibleSelfHostedOssTotal +
      p2.paymentRequiredOrExcludedTotal,
    p2.registeredTotal
  );
  assert.equal(p2.registeredTotal, 927);
  assert.equal(p2.autoInstallableOssTotal, 12);
  assert.ok(p2.eligibleSelfHostedOssTotal >= 55);
  assert.ok(p2.publicKeylessTotal >= 650);
});

test('verifyProviderLive blocks private/non-HTTPS endpoints and rejects non-public IPs', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.2.3.4'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.5'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);

  const engine = new ServerProviderEngine({});
  const groq = engine.providers.find((p) => p.id === 'groq-llm')!;
  const missing = await verifyProviderLive(groq, PROVIDER_ADAPTERS['groq-llm'], {});
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 'awaiting_credentials');
  assert.equal(missing.authVerified, false);

  const ollama = engine.providers.find((p) => p.id === 'ollama-local-oss')!;
  const badUrl = await verifyProviderLive(ollama, PROVIDER_ADAPTERS['ollama-local-oss'], {
    OLLAMA_BASE_URL: 'https://127.0.0.1:11434',
  });
  assert.equal(badUrl.ok, false);
  assert.equal(badUrl.dnsResolved, false);
  assert.equal(badUrl.verificationSteps.https, false);
});

test('hydratePersistedState ignores stale probe/verification fields when credentials are missing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-stale-state-'));
  const statePath = path.join(tmpDir, 'provider-state.json');
  try {
    const first = new ServerProviderEngine({ GROQ_API_KEY: 'key-1' }, { stateFilePath: statePath });
    const g1 = first.providers.find((p) => p.id === 'groq-llm')!;
    g1.authVerified = true;
    g1.safeRequestVerified = true;
    g1.responseValidated = true;
    g1.httpStatusCode = 200;
    first.markSuccess('groq-llm', 120, { isProbe: true, incrementUsage: false });

    // Reload without GROQ_API_KEY -> must NOT show Operational, Tested, or Auth Verified
    const second = new ServerProviderEngine({}, { stateFilePath: statePath });
    const g2 = second.providers.find((p) => p.id === 'groq-llm')!;
    assert.equal(g2.credentialsPresent, false);
    assert.equal(g2.verifiedByLiveTest, false);
    assert.equal(g2.authVerified ?? false, false);
    assert.equal(g2.safeRequestVerified ?? false, false);
    assert.equal(g2.operationalStatusLabel, 'Awaiting Credentials');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 3 adds 700 unique zero-credential providers across 30 categories within 400-per-category cap', () => {
  const engine = new ServerProviderEngine({});
  const p3 = engine.getPhase3ReportSummary();

  assert.equal(p3.beforeUpgradeTotal, 227);
  assert.equal(p3.newlyDiscoveredTotal, 700);
  assert.equal(p3.combinedTotal, 927);
  assert.equal(p3.classAPublicServicesTotal, 645);
  assert.equal(p3.classBInstallableOssTotal, 12);
  assert.equal(p3.classCSelfHostedOssTotal, 43);
  assert.equal(
    p3.classAPublicServicesTotal + p3.classBInstallableOssTotal + p3.classCSelfHostedOssTotal,
    700
  );
  assert.equal(p3.adaptersGeneratedTotal, 700);
  assert.equal(p3.combinedAdaptersTotal, Object.keys(PROVIDER_ADAPTERS).length);
  assert.equal(p3.packagesInstalledTotal, 12);
  assert.equal(p3.categories30Count, 30);
  assert.equal(PHASE3_30_CATEGORIES.length, 30);

  // Verify every one of the 30 requested categories is non-empty (>=3 providers)
  for (const row of p3.domain30Coverage) {
    assert.ok(row.total >= 3, `Expected >=3 providers for category "${row.domain}", found ${row.total}`);
  }

  // Verify all 24 core routing categories remain strictly under MAX_PROVIDERS_PER_CATEGORY
  for (const row of engine.getCategoryCoverage()) {
    assert.ok(
      row.discoveredTotal <= MAX_PROVIDERS_PER_CATEGORY,
      `Category ${row.id} exceeded ${MAX_PROVIDERS_PER_CATEGORY} (${row.discoveredTotal})`
    );
  }

  assert.equal(PHASE3_REJECTION_STATS.acceptedZeroCredential, 700);
  assert.ok(PHASE3_REJECTION_STATS.totalCandidatesEvaluated > 6000);
});

test('Phase 3 Class B installable OSS engines run real checks and Class C self-hosted stays Awaiting Deployment until deployed', async () => {
  const engine = new ServerProviderEngine({});
  const classB = engine.providers.filter((p) => p.zeroCredClass === 'B_installable_oss');
  const classC = engine.providers.filter((p) => p.zeroCredClass === 'C_self_hosted_oss');

  assert.equal(classB.length, 12);
  assert.equal(classC.length, 43);

  for (const item of classB) {
    assert.equal(item.operationalStatusLabel, 'Installed');
    assert.equal(classifyHostingType(item), 'auto_installable_oss');
    const adapter = PROVIDER_ADAPTERS[item.id];
    assert.ok(adapter, `Missing adapter for Class B engine ${item.id}`);
    const probe = await verifyProviderLive(item, adapter, {});
    assert.equal(probe.ok, true, `Class B check failed for ${item.id}: ${probe.message}`);
    assert.equal(probe.dnsAddress, 'in-process-npm');
    assert.equal(probe.verificationSteps.response, true);
  }

  for (const item of classC) {
    assert.equal(item.operationalStatusLabel, 'Awaiting Deployment');
    assert.equal(classifyHostingType(item), 'self_hosted_oss');
    assert.ok(item.resourceRequirements?.cpu, `Missing CPU spec on ${item.id}`);
    assert.ok(item.resourceRequirements?.ram, `Missing RAM spec on ${item.id}`);
    assert.ok(item.resourceRequirements?.storage, `Missing storage spec on ${item.id}`);
    assert.ok(item.resourceRequirements?.network, `Missing network spec on ${item.id}`);
    const adapter = PROVIDER_ADAPTERS[item.id];
    const probe = await verifyProviderLive(item, adapter, {});
    assert.equal(probe.ok, false);
    assert.equal(probe.status, 'configuration_required');
  }
});


