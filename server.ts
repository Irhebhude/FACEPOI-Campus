import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  ALL_24_CATEGORIES,
  MAX_PROVIDERS_PER_CATEGORY,
  ServerProviderEngine,
} from './server/providerEngine.ts';
import { executeWithFailover, runBackgroundRecoveryCycle } from './server/failoverOrchestrator.ts';
import { runProductionStressSuite } from './server/stressTestRunner.ts';
import { PROVIDER_ADAPTERS, getGeminiClientFromEnv } from './server/providerAdapters.ts';
import { ServerCredentialVault } from './server/credentialVault.ts';
import { CORE_RUNTIME_IDS, PUBLIC_KEYLESS_IDS, verifyProviderLive } from './server/liveVerifier.ts';
import { verifyFirebaseAdminBearer } from './server/adminAuth.ts';
import type { ProviderCategoryId, ProviderEntry } from './src/lib/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const vault = new ServerCredentialVault();
const engine = new ServerProviderEngine(vault.getEffectiveEnv(process.env), {
  stateFilePath: path.resolve(__dirname, '.facepoi-data/provider-state.json'),
});

function getEffectiveEnv(): NodeJS.ProcessEnv {
  return vault.getEffectiveEnv(process.env);
}

function buildRedactedCredentialMap() {
  const map: Record<string, ReturnType<ServerCredentialVault['getCredentialStatus']>> = {};
  for (const p of engine.providers) {
    if (p.envKeysRequired.length > 0) {
      map[p.id] = vault.getCredentialStatus(p.id, p.envKeysRequired, process.env);
    }
    p.credentialSource = vault.getProviderCredentialSource(p.id, p.envKeysRequired, process.env);
  }
  return map;
}

const runtimeStats = {
  startedAt: new Date().toISOString(),
  aiRequestsTotal: 0,
  aiRequestsSucceeded: 0,
  aiRequestsFailed: 0,
  lastAiLatencyMs: null as number | null,
  lastAiError: null as string | null,
  lastProviderUsed: null as string | null,
  publicSupportTicketsReceived: 0,
};

// Lightweight in-memory sliding-window rate limiter per IP
const rateBuckets = new Map<string, number[]>();
function checkRateLimit(ip: string, maxPerMinute = 30): boolean {
  const now = Date.now();
  const cutoff = now - 60_000;
  const recent = (rateBuckets.get(ip) ?? []).filter((t) => t > cutoff);
  if (recent.length >= maxPerMinute) {
    rateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  return true;
}

async function callAiProvider(
  provider: ProviderEntry,
  prompt: string,
  systemInstruction: string
): Promise<{
  text: string;
  latencyMs: number;
  rateLimitRemaining?: number | null;
  rateLimitResetAt?: string | null;
}> {
  const adapter = PROVIDER_ADAPTERS[provider.id];
  if (!adapter?.executeAi) {
    throw new Error(`No live AI execution adapter implemented for ${provider.id}`);
  }
  return adapter.executeAi(getEffectiveEnv(), prompt, systemInstruction);
}

const AssistSchema = z.object({
  prompt: z.string().trim().min(2).max(2000),
  mode: z
    .enum([
      'study',
      'tutor',
      'past_questions',
      'plan',
      'campus',
      'summarize',
      'opportunities',
      'business',
      'community',
      'research',
    ])
    .optional()
    .default('study'),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().max(1600),
      })
    )
    .max(12)
    .optional()
    .default([]),
  universityName: z.string().trim().max(160).optional().default('Ambrose Alli University, Ekpoma'),
  faculty: z.string().trim().max(120).optional().default('General Studies'),
});

const VerifyDocSchema = z.object({
  universityName: z.string().trim().min(2).max(160),
  matricNumber: z.string().trim().min(2).max(64),
  matricPattern: z.string().trim().min(1).max(220),
  fullName: z.string().trim().min(2).max(120),
  faculty: z.string().trim().max(140).optional(),
  department: z.string().trim().max(140).optional(),
  departmentCodeStatus: z.enum(['confirmed', 'documented_historical', 'alternative_historical', 'unconfirmed', 'historical_only', 'no_independent_code']).optional(),
  departmentRulePattern: z.string().trim().max(220).optional(),
  facultyPrefix: z.string().trim().max(24).optional(),
  deptCode: z.string().trim().max(24).optional(),
  studentCategory: z.enum(['current_student', 'graduate_alumni', 'postgraduate', 'former_student']).optional(),
  admissionYear: z.number().int().min(1950).max(2199).optional(),
  sourceNote: z.string().trim().max(400).optional(),
  institutionalEmail: z.string().trim().max(160).optional(),
  imageBase64: z.string().max(5_500_000).optional(),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
});

const HistoricalResearchSchema = z.object({
  universityId: z.string().trim().min(2).max(64),
  universityName: z.string().trim().min(2).max(160),
  universityDomain: z.string().trim().max(120).optional(),
  faculty: z.string().trim().max(140).optional(),
  department: z.string().trim().max(140).optional(),
  yearHint: z.string().trim().max(80).optional(),
});

const DirectoryAssistSchema = z.object({
  universityId: z.string().trim().min(2).max(64),
  universityName: z.string().trim().min(2).max(160),
  universityDomain: z.string().trim().max(120).optional(),
  records: z
    .array(
      z.object({
        facultyName: z.string().trim().max(140),
        facultyPrefix: z.string().trim().max(24),
        departmentName: z.string().trim().max(140),
        deptCode: z.string().trim().max(24),
        codeStatus: z.enum(['confirmed', 'documented_historical', 'alternative_historical', 'unconfirmed', 'historical_only', 'no_independent_code']),
        hasSourceUrl: z.boolean().optional(),
        verifiedAt: z.string().trim().max(40).optional(),
        active: z.boolean().optional(),
      })
    )
    .max(250),
});

const ProbeSchema = z.object({
  providerId: z.string().trim().min(2).max(80),
});

const ToggleSchema = z.object({
  providerId: z.string().trim().min(2).max(80),
  enabled: z.boolean(),
});

const CredentialUpdateSchema = z.object({
  providerId: z.string().trim().min(2).max(80),
  envKey: z.string().trim().min(2).max(80).regex(/^[A-Z0-9_]+$/),
  value: z.string().trim().min(1).max(4096),
});

const CATEGORY_IDS = ALL_24_CATEGORIES.map((c) => c.id) as [ProviderCategoryId, ...ProviderCategoryId[]];

const RegisterProviderSchema = z.object({
  id: z.string().trim().min(2).max(64).regex(/^[a-z0-9\-]+$/),
  name: z.string().trim().min(2).max(120),
  category: z.enum(CATEGORY_IDS),
  freeTierEligible: z.boolean(),
  paidOnly: z.boolean().optional().default(false),
  quotaLabel: z.string().trim().min(2).max(120),
  quotaLimit: z.number().int().min(0).max(1_000_000_000),
  quotaUnit: z.string().trim().min(1).max(40),
  resetSchedule: z.enum(['daily', 'weekly', 'monthly', 'annual']),
  docsUrl: z.string().trim().url().max(240),
  websiteUrl: z.string().trim().url().max(240).optional(),
  pricingUrl: z.string().trim().url().max(240).optional(),
  regions: z.array(z.string().trim().max(60)).max(12).optional(),
  socialNetworkPermitted: z.enum(['yes', 'conditional', 'no', 'unknown']).optional().default('conditional'),
  billingRequired: z.boolean().optional().default(false),
  overagesCanBeDisabled: z.enum(['yes', 'hard_cap', 'no', 'unknown']).optional().default('unknown'),
  isRecurringFree: z.boolean().optional().default(true),
  sharedQuotaGroup: z.string().trim().max(64).optional(),
  exclusionReason: z.string().trim().max(260).optional(),
  envKeysRequired: z.array(z.string().trim().max(64)).max(8).optional().default([]),
  integrationNote: z.string().trim().min(4).max(300),
});

const BulkRegisterSchema = z.object({
  providers: z.array(RegisterProviderSchema).min(1).max(100),
});

const SupportRequestSchema = z.object({
  contactEmail: z.string().trim().email().max(160),
  topic: z.enum(['account', 'verification', 'technical', 'report', 'deletion', 'other']),
  subject: z.string().trim().min(3).max(160),
  message: z.string().trim().min(5).max(2000),
});

function computeSummary() {
  engine.recomputeLifecycleStages();
  const providers = engine.providers;
  const connectedEligible = providers.filter(
    (p) => (p.status === 'connected_active' || p.status === 'connected_standby') && p.verifiedByLiveTest === true
  );
  const eligibleRecurring = providers.filter(
    (p) =>
      p.freeTierEligible &&
      !p.paidOnly &&
      p.isRecurringFree !== false &&
      p.socialNetworkPermitted !== 'no'
  );
  const uniquePools = new Set(connectedEligible.map((p) => p.sharedQuotaGroup || p.id));
  const implementedCount = providers.filter((p) => p.adapterImplemented === true).length;
  return {
    categoriesTotal: ALL_24_CATEGORIES.length,
    targetMinPerCategory: 100,
    maxPerCategory: MAX_PROVIDERS_PER_CATEGORY,
    // Clear, honest operational counts:
    discoveredTotal: providers.length,
    eligibleRecurringTotal: eligibleRecurring.length,
    excludedTotal: providers.length - eligibleRecurring.length,
    implementedAdaptersTotal: implementedCount,
    registeredAdaptersTotal: implementedCount,
    liveConnectionsTotal: connectedEligible.length,
    failoverReadyTotal: providers.filter((p) => p.lifecycleStage === 'failover_ready').length,
    registeredTotal: providers.length,
    connectedTotal: providers.filter((p) => p.status === 'connected_active' && p.verifiedByLiveTest === true).length,
    standbyTotal: providers.filter((p) => p.status === 'connected_standby' && p.verifiedByLiveTest === true).length,
    connectedEligibleTotal: connectedEligible.length,
    uniqueConnectedQuotaPools: uniquePools.size,
    verifiedLiveTotal: providers.filter((p) => p.verifiedByLiveTest === true).length,
    credentialsPresentUnverifiedTotal: providers.filter(
      (p) => p.credentialsPresent === true && p.verifiedByLiveTest !== true && p.status !== 'temporarily_unavailable'
    ).length,
    exhaustedTotal: providers.filter(
      (p) => p.status === 'quota_exhausted' || p.status === 'rate_limited'
    ).length,
    failedTotal: providers.filter((p) => p.status === 'temporarily_unavailable').length,
    awaitingTotal: providers.filter((p) => p.status === 'awaiting_credentials').length,
    configRequiredTotal: providers.filter((p) => p.status === 'configuration_required').length,
    disabledTotal: providers.filter((p) => p.status === 'disabled' || p.status === 'incompatible').length,
    queuedOps: engine.queue.length,
  };
}

async function runLiveProbe(provider: ProviderEntry): Promise<{
  ok: boolean;
  statusCode: number;
  status: ProviderEntry['status'];
  latencyMs: number | null;
  message: string;
}> {
  if (provider.paidOnly || !provider.freeTierEligible) {
    return {
      ok: false,
      statusCode: 403,
      status: 'disabled',
      latencyMs: null,
      message: 'Blocked under the permanent ₦0 budget rule. Paid-only providers are never probed or billed.',
    };
  }

  const adapter = PROVIDER_ADAPTERS[provider.id];
  if (!adapter) {
    provider.lastCheckedAt = new Date().toISOString();
    return {
      ok: false,
      statusCode: 200,
      status: provider.status,
      latencyMs: null,
      message: provider.envKeysRequired.length
        ? `Adapter not yet implemented. Requires (${provider.envKeysRequired.join(', ')}) once wired.`
        : 'Adapter not yet implemented for this discovered catalog candidate.',
    };
  }

  const effectiveEnv = getEffectiveEnv();
  const result = await verifyProviderLive(provider, adapter, effectiveEnv);

  provider.lastCheckedAt = new Date().toISOString();
  provider.credentialsPresent =
    PUBLIC_KEYLESS_IDS.has(provider.id) ||
    provider.zeroCredClass === 'A_public_service' ||
    provider.zeroCredClass === 'B_installable_oss'
      ? true
      : adapter.hasCredentials(effectiveEnv);
  provider.credentialSource =
    provider.zeroCredClass === 'A_public_service' || provider.zeroCredClass === 'B_installable_oss'
      ? 'not_required'
      : vault.getProviderCredentialSource(provider.id, provider.envKeysRequired, process.env);
  provider.dnsResolved = result.dnsResolved;
  provider.dnsAddress = result.dnsAddress;
  provider.httpStatusCode = result.httpStatusCode;
  provider.authVerified = result.authVerified;
  provider.safeRequestVerified = result.safeRequestVerified;
  provider.responseValidated = result.responseValidated;
  provider.rateLimitRemaining = result.rateLimitRemaining;
  provider.rateLimitResetAt = result.rateLimitResetAt;
  provider.quotaRemainingReported = result.quotaRemainingReported;
  provider.verificationSteps = result.verificationSteps;

  if (result.ok) {
    provider.lastConnectionTestResult = result.message;
    engine.markSuccess(provider.id, result.latencyMs, {
      isProbe: result.status === 'connected_standby',
      incrementUsage: false,
      rateLimitRemaining: result.rateLimitRemaining,
      rateLimitResetAt: result.rateLimitResetAt,
    });
    // Synchronize shared Gemini quota pool vision partner when primary Gemini probe succeeds
    if (provider.id === 'gemini-llm') {
      const visionPartner = engine.providers.find((p) => p.id === 'gemini-vision-ocr');
      if (visionPartner && visionPartner.status !== 'disabled') {
        visionPartner.verifiedByLiveTest = true;
        visionPartner.credentialsPresent = true;
        visionPartner.credentialSource = provider.credentialSource;
        visionPartner.dnsResolved = result.dnsResolved;
        visionPartner.dnsAddress = result.dnsAddress;
        visionPartner.httpStatusCode = result.httpStatusCode;
        visionPartner.authVerified = true;
        visionPartner.safeRequestVerified = true;
        visionPartner.responseValidated = true;
        visionPartner.verificationSteps = result.verificationSteps;
        visionPartner.status = 'connected_active';
        visionPartner.latencyMs = result.latencyMs;
        visionPartner.lastProbeError = null;
        visionPartner.lastConnectionTestResult = `Synchronized with live Gemini API probe (${result.latencyMs}ms).`;
        visionPartner.lastCheckedAt = new Date().toISOString();
        engine.recomputeLifecycleStages();
        engine.persistState();
      }
    }
    return {
      ok: true,
      statusCode: 200,
      status: provider.status,
      latencyMs: result.latencyMs,
      message: result.message,
    };
  }

  provider.verifiedByLiveTest = false;
  if (result.status === 'awaiting_credentials' || result.status === 'configuration_required') {
    provider.status = result.status;
    provider.lastConnectionTestResult = result.message;
    engine.recomputeLifecycleStages();
    engine.persistState();
    return {
      ok: false,
      statusCode: 200,
      status: provider.status,
      latencyMs: null,
      message: result.message,
    };
  }

  provider.lastConnectionTestResult = result.message;
  engine.markFailure(provider.id, result.status, `Probe failed: ${result.message}`, provider.category, {
    statusCode: result.statusCode,
    isProbe: true,
  });
  return {
    ok: false,
    statusCode: result.statusCode,
    status: result.status,
    latencyMs: null,
    message: result.message,
  };
}

async function runStartupProbes(options?: { onlyZeroCredential?: boolean }): Promise<{
  probedCount: number;
  succeededCount: number;
  failedCount: number;
}> {
  const effectiveEnv = getEffectiveEnv();
  const candidates = engine.providers.filter((p) => {
    if (p.adapterImplemented !== true || p.paidOnly || !p.freeTierEligible) return false;
    if (CORE_RUNTIME_IDS.has(p.id)) return false;
    if (p.zeroCredClass === 'B_installable_oss' || p.zeroCredClass === 'A_public_service') {
      return true;
    }
    if (options?.onlyZeroCredential) {
      return PUBLIC_KEYLESS_IDS.has(p.id);
    }
    if (PUBLIC_KEYLESS_IDS.has(p.id)) return true;
    const adapter = PROVIDER_ADAPTERS[p.id];
    return Boolean(adapter && adapter.hasCredentials(effectiveEnv));
  });

  const CONCURRENCY = 25;
  let nextIdx = 0;
  let succeededCount = 0;
  let failedCount = 0;

  engine.setBatchPersistence(true);
  try {
    const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, candidates.length)) }, async () => {
      while (true) {
        const current = nextIdx++;
        if (current >= candidates.length) break;
        const candidate = candidates[current];
        try {
          const outcome = await runLiveProbe(candidate);
          if (outcome.ok) succeededCount += 1;
          else failedCount += 1;
        } catch {
          failedCount += 1;
        }
      }
    });
    await Promise.all(workers);
  } finally {
    engine.setBatchPersistence(false);
  }

  return { probedCount: candidates.length, succeededCount, failedCount };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '6mb' }));

  const requireAdmin: express.RequestHandler = async (req, res, next) => {
    const check = await verifyFirebaseAdminBearer(req.headers.authorization);
    if (!check.ok) {
      return res.status(check.status).json({ error: check.error });
    }
    (req as express.Request & { adminEmail?: string }).adminEmail = check.user.email;
    next();
  };

  // Public minimal health check — ZERO provider names, quotas, failover details, or secrets
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'FACEPOI CAMPUS API',
      aiAvailable: engine.getEligibleAiProviders('ai_llm').length > 0,
    });
  });

  // Admin-only detailed runtime health check
  app.get('/api/admin/health', requireAdmin, (_req, res) => {
    const mem = process.memoryUsage();
    engine.checkRenewals();
    const s = computeSummary();

    res.json({
      status: 'ok',
      service: 'FACEPOI CAMPUS API',
      adminContact: 'facepoicampus@gmail.com',
      budgetPolicy: '₦0 permanent',
      startedAt: runtimeStats.startedAt,
      uptimeSeconds: Math.round(process.uptime()),
      memoryRssMb: Math.round(mem.rss / (1024 * 1024)),
      memoryHeapMb: Math.round(mem.heapUsed / (1024 * 1024)),
      aiConfigured: engine.getEligibleAiProviders('ai_llm').length > 0,
      eligibleAiProviders: engine.getEligibleAiProviders('ai_llm').map((p) => p.name),
      providersSummary: {
        categoriesCount: s.categoriesTotal,
        targetMinPerCategory: s.targetMinPerCategory,
        maxPerCategory: s.maxPerCategory,
        discoveredTotal: s.discoveredTotal,
        eligibleRecurringTotal: s.eligibleRecurringTotal,
        excludedTotal: s.excludedTotal,
        implementedAdaptersTotal: s.implementedAdaptersTotal,
        liveConnectionsTotal: s.liveConnectionsTotal,
        failoverReadyTotal: s.failoverReadyTotal,
        totalRegistered: s.registeredTotal,
        connectedAndEligible: s.connectedEligibleTotal,
        uniqueConnectedQuotaPools: s.uniqueConnectedQuotaPools,
        verifiedLiveTotal: s.verifiedLiveTotal,
        credentialsPresentUnverifiedTotal: s.credentialsPresentUnverifiedTotal,
        failedTotal: s.failedTotal,
        awaitingSetup: s.awaitingTotal + s.configRequiredTotal,
        queuedOps: s.queuedOps,
      },
      aiStats: {
        requestsTotal: runtimeStats.aiRequestsTotal,
        requestsSucceeded: runtimeStats.aiRequestsSucceeded,
        requestsFailed: runtimeStats.aiRequestsFailed,
        lastLatencyMs: runtimeStats.lastAiLatencyMs,
        lastProviderUsed: runtimeStats.lastProviderUsed,
        lastError: runtimeStats.lastAiError,
      },
    });
  });

  // Admin-only 24-category / 400-per-category provider status & failover telemetry
  app.get('/api/providers/status', requireAdmin, (_req, res) => {
    engine.checkRenewals();
    const credentialStatus = buildRedactedCredentialMap();
    res.json({
      budgetPolicy: '₦0 permanent — recurring free tiers only; paid/non-commercial/card-gated candidates excluded',
      vaultPersistent: vault.isVaultPersistent(),
      categories: ALL_24_CATEGORIES,
      summary: computeSummary(),
      phase2Summary: engine.getPhase2ReportSummary(),
      phase3Summary: engine.getPhase3ReportSummary(),
      expansionSummary: engine.getExpansionSummary(),
      failoverDashboard: engine.getFailoverDashboardSummary(),
      auditSummary: engine.auditAllProviders(),
      regionCoverage: engine.getRegionCoverage(),
      categoryCoverage: engine.getCategoryCoverage(),
      credentialStatus,
      providers: engine.providers,
      events: engine.events.slice(0, 100),
      queue: engine.queue.slice(0, 40),
    });
  });

  // Admin-only live global failover & recovery dashboard endpoint
  app.get('/api/providers/failover-dashboard', requireAdmin, (_req, res) => {
    engine.checkRenewals();
    res.json(engine.getFailoverDashboardSummary());
  });

  // Admin-only full 927-provider audit report
  app.post('/api/providers/audit', requireAdmin, (_req, res) => {
    engine.checkRenewals();
    res.json({
      auditSummary: engine.auditAllProviders(),
      failoverDashboard: engine.getFailoverDashboardSummary(),
    });
  });

  // Admin-only 12-scenario simulated stress test suite (isolated from live state)
  app.post('/api/providers/run-stress-suite', requireAdmin, async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 6)) {
      return res.status(429).json({ error: 'Stress suite rate limit reached. Try again shortly.' });
    }
    const report = await runProductionStressSuite();
    return res.json(report);
  });

  // Admin-only trigger for a quota-safe background recovery & canary probe sweep
  app.post('/api/providers/run-recovery-cycle', requireAdmin, async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 10)) {
      return res.status(429).json({ error: 'Recovery sweep rate limit reached. Try again shortly.' });
    }
    const cycle = await runBackgroundRecoveryCycle(engine, runLiveProbe, { maxProbes: 12 });
    return res.json({
      cycle,
      failoverDashboard: engine.getFailoverDashboardSummary(),
    });
  });

  // Admin-only encrypted credential onboarding endpoints (never return secret values)
  app.get('/api/providers/credentials/status', requireAdmin, (_req, res) => {
    res.json({
      vaultPersistent: vault.isVaultPersistent(),
      credentials: buildRedactedCredentialMap(),
    });
  });

  app.post('/api/providers/credentials', requireAdmin, async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 20)) {
      return res.status(429).json({ error: 'Too many credential updates. Try again shortly.' });
    }
    const parsed = CredentialUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid credential payload. Use uppercase key names and non-empty values.' });
    }
    const provider = engine.providers.find((p) => p.id === parsed.data.providerId);
    if (!provider) {
      return res.status(404).json({ error: 'Provider not found.' });
    }
    if (provider.paidOnly || !provider.freeTierEligible) {
      return res.status(403).json({ error: 'Paid or excluded providers cannot receive credentials under the ₦0 budget policy.' });
    }
    const actorEmail = (req as express.Request & { adminEmail?: string }).adminEmail || 'admin';
    try {
      const redacted = vault.setCredential(
        provider.id,
        parsed.data.envKey,
        parsed.data.value,
        provider.envKeysRequired,
        actorEmail
      );
      const effectiveEnv = getEffectiveEnv();
      const adapter = PROVIDER_ADAPTERS[provider.id];
      provider.credentialsPresent = adapter
        ? adapter.hasCredentials(effectiveEnv)
        : provider.envKeysRequired.every((k) => Boolean(effectiveEnv[k]?.trim()));
      provider.credentialSource = vault.getProviderCredentialSource(
        provider.id,
        provider.envKeysRequired,
        process.env
      );
      if (provider.credentialsPresent && provider.status === 'awaiting_credentials') {
        provider.status = 'configuration_required';
      }
      engine.recomputeLifecycleStages();
      // Redacted audit entry — NEVER records secret value
      engine.recordEvent({
        category: provider.category,
        fromProvider: `Admin (${actorEmail})`,
        toProvider: provider.name,
        reason: `Encrypted credential stored for ${redacted.envKey} (value redacted; awaiting live probe verification).`,
        safeToSwitch: false,
      });
      return res.status(200).json({
        saved: true,
        vaultPersistent: vault.isVaultPersistent(),
        status: redacted,
        providerStatus: provider.status,
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to save credential.' });
    }
  });

  app.delete('/api/providers/credentials/:providerId/:envKey', requireAdmin, (req, res) => {
    const providerId = String(req.params.providerId || '').trim();
    const envKey = String(req.params.envKey || '').trim();
    const provider = engine.providers.find((p) => p.id === providerId);
    if (!provider) {
      return res.status(404).json({ error: 'Provider not found.' });
    }
    if (!provider.envKeysRequired.includes(envKey)) {
      return res.status(400).json({ error: `Key "${envKey}" does not belong to provider "${providerId}".` });
    }
    const removed = vault.deleteCredential(providerId, envKey);
    const effectiveEnv = getEffectiveEnv();
    const adapter = PROVIDER_ADAPTERS[provider.id];
    provider.credentialsPresent = adapter
      ? adapter.hasCredentials(effectiveEnv)
      : provider.envKeysRequired.every((k) => Boolean(effectiveEnv[k]?.trim()));
    provider.credentialSource = vault.getProviderCredentialSource(
      provider.id,
      provider.envKeysRequired,
      process.env
    );
    if (!provider.credentialsPresent && !PUBLIC_KEYLESS_IDS.has(provider.id)) {
      provider.verifiedByLiveTest = false;
      provider.authVerified = false;
      provider.status = 'awaiting_credentials';
    }
    const actorEmail = (req as express.Request & { adminEmail?: string }).adminEmail || 'admin';
    engine.recomputeLifecycleStages();
    engine.recordEvent({
      category: provider.category,
      fromProvider: `Admin (${actorEmail})`,
      toProvider: provider.name,
      reason: `Removed stored vault credential ${envKey} (value redacted).`,
      safeToSwitch: false,
    });
    return res.json({
      removed,
      credentialStatus: vault.getCredentialStatus(provider.id, provider.envKeysRequired, process.env),
    });
  });

  // Admin-only isolated non-destructive failover test
  app.post('/api/providers/test-failover', requireAdmin, (_req, res) => {
    const result = engine.runFailoverSelfTest();
    res.json(result);
  });

  // Admin-only honest database continuity verification
  app.post('/api/providers/test-db-continuity', requireAdmin, (_req, res) => {
    const result = engine.runDatabaseContinuityTest();
    res.json(result);
  });

  // Admin-only SSRF-safe live capability probe strictly targeting known registered adapters
  app.post('/api/providers/probe', requireAdmin, async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 20)) {
      return res.status(429).json({ error: 'Probe rate limit reached. Try again shortly.' });
    }
    const parsed = ProbeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid providerId.' });
    }
    const provider = engine.providers.find((p) => p.id === parsed.data.providerId);
    if (!provider) {
      return res.status(404).json({ error: 'Provider adapter not found.' });
    }
    const result = await runLiveProbe(provider);
    return res.status(result.statusCode).json({
      ok: result.ok,
      status: result.status,
      latencyMs: result.latencyMs,
      message: result.message,
    });
  });

  app.post('/api/providers/probe-configured', requireAdmin, async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 6)) {
      return res.status(429).json({ error: 'Bulk probe rate limit reached. Try again shortly.' });
    }
    const probeOutcome = await runStartupProbes();
    res.json({
      ...probeOutcome,
      summary: computeSummary(),
      phase3Summary: engine.getPhase3ReportSummary(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/providers/probe-zero-cred', requireAdmin, async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 4)) {
      return res.status(429).json({ error: 'Zero-credential sweep rate limit reached. Try again shortly.' });
    }
    const probeOutcome = await runStartupProbes({ onlyZeroCredential: true });
    res.json({
      ...probeOutcome,
      summary: computeSummary(),
      phase3Summary: engine.getPhase3ReportSummary(),
      checkedAt: new Date().toISOString(),
    });
  });

  app.post('/api/providers/renew', requireAdmin, (_req, res) => {
    const reactivatedIds = engine.checkRenewals();
    res.json({ reactivatedIds, checkedAt: new Date().toISOString() });
  });

  app.post('/api/providers/toggle', requireAdmin, (req, res) => {
    const parsed = ToggleSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid toggle payload.' });
    const provider = engine.providers.find((p) => p.id === parsed.data.providerId);
    if (!provider) return res.status(404).json({ error: 'Provider not found.' });
    if (parsed.data.enabled && (provider.paidOnly || !provider.freeTierEligible)) {
      return res.status(403).json({ error: 'Cannot enable paid-only provider under ₦0 permanent budget policy.' });
    }
    if (!parsed.data.enabled) {
      provider.status = 'disabled';
    } else {
      const effectiveEnv = getEffectiveEnv();
      const hasEnv =
        PUBLIC_KEYLESS_IDS.has(provider.id) ||
        provider.envKeysRequired.every((k) => Boolean(effectiveEnv[k]?.trim()));
      provider.status = provider.envKeysRequired.length > 0 && !hasEnv
        ? 'awaiting_credentials'
        : provider.verifiedByLiveTest
          ? 'connected_standby'
          : 'configuration_required';
    }
    provider.lastCheckedAt = new Date().toISOString();
    res.json({ provider });
  });

  const toProviderEntry = (d: z.infer<typeof RegisterProviderSchema>): ProviderEntry => {
    const nextMonth = new Date();
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1, 1);
    nextMonth.setUTCHours(0, 0, 0, 0);
    const excluded = d.paidOnly || !d.freeTierEligible || !d.isRecurringFree || d.socialNetworkPermitted === 'no';
    return {
      id: d.id,
      name: d.name,
      category: d.category,
      freeTierEligible: !excluded,
      paidOnly: d.paidOnly,
      isRecurringFree: d.isRecurringFree,
      websiteUrl: d.websiteUrl ?? d.docsUrl,
      pricingUrl: d.pricingUrl ?? d.docsUrl,
      regions: d.regions ?? ['Global / Check Docs'],
      socialNetworkPermitted: d.socialNetworkPermitted,
      billingRequired: d.billingRequired,
      overagesCanBeDisabled: d.overagesCanBeDisabled,
      quotaShared: Boolean(d.sharedQuotaGroup),
      ...(d.sharedQuotaGroup ? { sharedQuotaGroup: d.sharedQuotaGroup } : {}),
      ...(d.exclusionReason ? { exclusionReason: d.exclusionReason } : {}),
      adapterImplemented: false,
      lifecycleStage: 'discovered',
      preExhaustionThresholdPct: 0.85,
      quotaLabel: d.quotaLabel,
      quotaLimit: excluded ? 0 : d.quotaLimit,
      quotaUnit: d.quotaUnit,
      used: 0,
      usageSource: 'unconnected',
      resetSchedule: d.resetSchedule,
      renewalDate: nextMonth.toISOString(),
      circuitState: excluded ? 'open' : 'closed',
      errorCount: 0,
      latencyMs: null,
      status: excluded ? 'disabled' : 'awaiting_credentials',
      envKeysRequired: d.envKeysRequired,
      integrationNote: d.integrationNote,
      docsUrl: d.docsUrl,
      lastCheckedAt: null,
    };
  };

  app.post('/api/providers/register', requireAdmin, (req, res) => {
    const parsed = RegisterProviderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid provider registration details.', details: parsed.error.flatten().fieldErrors });
    }
    if (engine.providers.some((p) => p.id === parsed.data.id)) {
      return res.status(409).json({ error: `Provider ID "${parsed.data.id}" already exists in the registry.` });
    }
    try {
      const entry = toProviderEntry(parsed.data);
      engine.addCustomProvider(entry);
      return res.status(201).json({ provider: entry, registeredTotal: engine.providers.length });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Capacity limit reached.' });
    }
  });

  app.post('/api/providers/bulk-register', requireAdmin, (req, res) => {
    const parsed = BulkRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid bulk import payload.' });
    }
    let added = 0;
    const skipped: string[] = [];
    for (const item of parsed.data.providers) {
      if (engine.providers.some((p) => p.id === item.id)) {
        skipped.push(item.id);
        continue;
      }
      try {
        engine.addCustomProvider(toProviderEntry(item));
        added += 1;
      } catch {
        skipped.push(item.id);
      }
    }
    res.status(201).json({ added, skipped, registeredTotal: engine.providers.length });
  });

  // Public rate-limited support / deletion intake endpoint (works without login)
  app.post('/api/support/request', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 6)) {
      return res.status(429).json({ error: 'Please wait a minute before submitting another support request.' });
    }
    const parsed = SupportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please provide a valid email, subject, and message (min 5 characters).' });
    }
    runtimeStats.publicSupportTicketsReceived += 1;
    const ticketId = `FP-${Date.now().toString(36).toUpperCase()}`;
    return res.status(201).json({
      ticketId,
      received: true,
      note: 'Ticket reference generated. For guaranteed delivery without login, please also email facepoicampus@gmail.com with this reference ID.',
      adminEmail: 'facepoicampus@gmail.com',
    });
  });

  // Private server-side FACEPOI AI Gateway — students NEVER see underlying providers or internals
  app.post('/api/ai/assist', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 25)) {
      return res.status(429).json({ error: 'Please wait a moment before sending another question to FACEPOI Campus AI.' });
    }
    const parsed = AssistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a message between 2 and 2,000 characters.' });
    }
    const { prompt, mode, history, universityName, faculty } = parsed.data;
    const historySnippet = history
      .slice(-8)
      .map((h) => `${h.role === 'user' ? 'Student' : 'FACEPOI Campus AI'}: ${h.text}`)
      .join('\n');
    const composedPrompt = historySnippet
      ? `Recent conversation:\n${historySnippet}\n\nStudent follow-up: ${prompt}`
      : prompt;

    const dedup = engine.dedupKey(`${mode}::${universityName}::${faculty}::${composedPrompt}`);
    const idempotencyKeyRaw =
      req.headers['x-idempotency-key'] ?? req.headers['idempotency-key'];
    const idempotencyKey =
      typeof idempotencyKeyRaw === 'string' && idempotencyKeyRaw.trim().length > 0
        ? `ai:${idempotencyKeyRaw.trim().slice(0, 120)}`
        : undefined;

    const cached = engine.getCached<{ reply: string; mode: string }>(dedup);
    if (cached) {
      return res.json({ reply: cached.reply, assistant: 'FACEPOI Campus AI', mode: cached.mode, cached: true });
    }

    const modeGuidance: Record<string, string> = {
      study: 'Explain academic concepts clearly with worked examples and key revision takeaways.',
      tutor: 'Act as a patient university tutor. Break complex ideas down step-by-step and check understanding.',
      past_questions: 'Help analyze and solve university past questions with clear marking-scheme reasoning.',
      plan: 'Create a realistic structured study timetable with active recall milestones.',
      summarize: 'Summarize notes into crisp headings, key definitions, and likely exam questions.',
      campus: 'Help the student navigate campus life without inventing official university dates or fees.',
      opportunities: 'Guide the student on legitimate scholarship and internship discovery strategies without inventing deadlines.',
      business: 'Provide practical student entrepreneurship, pricing, and campus business growth advice.',
      community: 'Suggest healthy student clubs, study groups, and university community-building ideas.',
      research: 'Assist with academic research outlines, literature review strategies, and citation clarity.',
    };

    const systemInstruction = [
      'You are FACEPOI Campus AI, the official intelligent university assistant inside FACEPOI CAMPUS.',
      `Active institution context: ${universityName} · Faculty: ${faculty}.`,
      modeGuidance[mode] || modeGuidance.study,
      'IMPORTANT IDENTITY RULE: Always identify yourself strictly as "FACEPOI Campus AI". Never mention third-party AI company names, underlying APIs, model identifiers, hosting infrastructure, or internal failover.',
      'Be honest, accurate, and concise. Never fabricate official student records, grades, fees, or institutional endorsements.',
    ].join('\n');

    try {
      const coalesced = await engine.coalesceRequest<{ reply: string; mode: string }>(dedup, async () => {
        runtimeStats.aiRequestsTotal += 1;

        if (
          engine
            .getEligibleAiProviders('ai_llm')
            .filter((p) => Boolean(PROVIDER_ADAPTERS[p.id]?.executeAi)).length === 0
        ) {
          const unprobedAi = engine.providers.filter(
            (p) =>
              p.category === 'ai_llm' &&
              p.credentialsPresent === true &&
              !p.paidOnly &&
              p.circuitState !== 'open' &&
              Boolean(PROVIDER_ADAPTERS[p.id]?.executeAi)
          );
          await Promise.all(unprobedAi.map((p) => runLiveProbe(p).catch(() => null)));
        }

        const outcome = await executeWithFailover<{ reply: string; mode: string }>(engine, {
          category: 'ai_llm',
          capabilityPool: 'ai_llm',
          idempotent: true,
          idempotencyKey,
          operationName: `assist:${mode}`,
          payloadHash: dedup,
          filterCandidate: (p) => Boolean(PROVIDER_ADAPTERS[p.id]?.executeAi),
          executor: async (candidate) => {
            const resOut = await callAiProvider(candidate, composedPrompt, systemInstruction);
            return {
              result: { reply: resOut.text, mode },
              latencyMs: resOut.latencyMs,
              rateLimitRemaining: resOut.rateLimitRemaining,
              rateLimitResetAt: resOut.rateLimitResetAt,
            };
          },
        });

        if (outcome.ok && outcome.result) {
          runtimeStats.aiRequestsSucceeded += 1;
          runtimeStats.lastAiLatencyMs = outcome.switchingTimeMs || (engine.providers.find((x) => x.id === outcome.providerId)?.latencyMs ?? null);
          runtimeStats.lastProviderUsed = outcome.providerName ?? null;
          runtimeStats.lastAiError = null;
          engine.setCached(dedup, outcome.result, 30_000);
          return outcome.result;
        }

        runtimeStats.aiRequestsFailed += 1;
        runtimeStats.lastAiError = (outcome.error || 'ALL_AI_CANDIDATES_UNAVAILABLE').slice(0, 200);
        throw new Error('ALL_AI_CANDIDATES_UNAVAILABLE');
      });

      return res.json({
        reply: coalesced.reply,
        assistant: 'FACEPOI Campus AI',
        mode: coalesced.mode,
        cached: false,
      });
    } catch {
      return res.status(503).json({
        error: 'FACEPOI Campus AI is temporarily unavailable. Please try again shortly.',
      });
    }
  });

  // Advisory-only OCR / verification check — branded strictly as FACEPOI Campus AI
  app.post('/api/ai/verify-document', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 12)) {
      return res.status(429).json({ error: 'Please wait a moment before submitting another document check.' });
    }
    const parsed = VerifyDocSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid verification submission details.' });
    }
    const ai = getGeminiClientFromEnv(getEffectiveEnv());
    const eligibleVision = engine.getEligibleAiProviders('ai_vision');
    if (!ai || eligibleVision.length === 0) {
      return res.status(503).json({
        error: 'FACEPOI Campus AI document review is temporarily unavailable. Your submission will proceed to manual review.',
      });
    }

    const {
      universityName,
      matricNumber,
      matricPattern,
      fullName,
      faculty,
      department,
      departmentCodeStatus,
      departmentRulePattern,
      facultyPrefix,
      deptCode,
      studentCategory,
      admissionYear,
      sourceNote,
      institutionalEmail,
      imageBase64,
      mimeType,
    } = parsed.data;
    const textPrompt = [
      'Cross-check this student verification submission across university, faculty, department, student category, admission year, and matriculation number for FORMAT consistency and anomalies ONLY.',
      `Institution: ${universityName}`,
      `Claimed Faculty: ${faculty || 'Not provided'}`,
      `Claimed Department: ${department || 'Not provided'}`,
      `Student Category: ${studentCategory || 'current_student'}`,
      `Declared Admission Year: ${admissionYear ? String(admissionYear) : 'Auto-detect / not provided'}`,
      `Department Code Status: ${departmentCodeStatus || 'unknown'}`,
      `Confirmed Faculty Prefix: ${facultyPrefix || 'None / pending verification'}`,
      `Confirmed Department Code: ${deptCode || 'None / pending verification'}`,
      `Department Rule Pattern: ${departmentRulePattern || 'None registered'}`,
      `University Fallback Pattern: ${matricPattern}`,
      `Directory Source Note: ${sourceNote || 'None'}`,
      `Claimed Full Name: ${fullName}`,
      `Submitted Matriculation/ID: ${matricNumber}`,
      `Institutional Email Provided: ${institutionalEmail || 'None'}`,
      'IMPORTANT: Older admission years (e.g., 1999, 2000–2020) and alumni/former students must NEVER be rejected or treated as suspicious solely because of age. A "documented_historical", "alternative_historical", or "historical_verification_required" status confirms structure/review path only and must NEVER be treated as proof of official enrollment. If Department Code Status is "unconfirmed" or "no_independent_code", do NOT classify the student as invalid solely for lacking a confirmed code — flag for manual review instead. You do NOT have access to any university database. Never invent department codes, never declare official enrollment, and never mention underlying AI providers or model names.',
    ].join('\n');

    const inputPayload =
      imageBase64 && mimeType
        ? [
            { type: 'image' as const, mime_type: mimeType, data: imageBase64 },
            { type: 'text' as const, text: textPrompt },
          ]
        : textPrompt;

    runtimeStats.aiRequestsTotal += 1;
    const t0 = Date.now();
    try {
      let interaction: { output_text?: string } | null = null;
      let lastModelErr: unknown;
      for (const model of ['gemini-helium', 'gemini-3.5-flash-lite'] as const) {
        try {
          interaction = await ai.interactions.create({
            model,
            input: inputPayload,
            system_instruction: 'You are FACEPOI Campus AI. Return a strict JSON advisory note assisting a human university administrator without mentioning third-party AI vendors.',
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  formatAssessment: { type: 'string' },
                  anomaliesDetected: { type: 'array', items: { type: 'string' } },
                  recommendedNextStep: {
                    type: 'string',
                    enum: ['manual_review', 'request_clearer_evidence', 'institutional_email_check'],
                  },
                  advisorySummary: { type: 'string' },
                },
                required: ['formatAssessment', 'anomaliesDetected', 'recommendedNextStep', 'advisorySummary'],
              },
            },
            generation_config: { thinking_level: 'low' },
            store: false,
          });
          break;
        } catch (err) {
          lastModelErr = err;
          const sc = (err as { statusCode?: number; status?: number }).statusCode || (err as { status?: number }).status;
          if (sc === 429 || sc === 503 || sc === 404) continue;
          throw err;
        }
      }
      if (!interaction) throw lastModelErr instanceof Error ? lastModelErr : new Error('Document advisory failed');

      const latencyMs = Date.now() - t0;
      engine.markSuccess('gemini-vision-ocr', latencyMs, { isProbe: false });
      runtimeStats.aiRequestsSucceeded += 1;
      runtimeStats.lastAiLatencyMs = latencyMs;
      runtimeStats.lastProviderUsed = 'Google Gemini Multimodal Vision Advisory';

      const parsedAdvisory = JSON.parse(interaction.output_text?.trim() || '{}');
      return res.json({
        advisory: parsedAdvisory,
        assistant: 'FACEPOI Campus AI',
        disclaimer: 'Advisory analysis only. Official verified status requires an authorized record or human review.',
      });
    } catch (error) {
      runtimeStats.aiRequestsFailed += 1;
      const rawMsg = error instanceof Error ? error.message : 'Verification advisory failed.';
      runtimeStats.lastAiError = rawMsg.slice(0, 200);
      engine.markFailure('gemini-vision-ocr', 'temporarily_unavailable', rawMsg, 'ai_vision');
      return res.status(503).json({
        error: 'FACEPOI Campus AI document review is temporarily unavailable. Your submission will proceed to manual review.',
      });
    }
  });

  // Admin-only directory consistency & verification audit — never invents official codes
  app.post('/api/ai/directory-assist', requireAdmin, async (req, res) => {
    const parsed = DirectoryAssistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid directory audit payload.' });
    }
    const { universityId, universityName, universityDomain, records } = parsed.data;

    // Always run deterministic structural checks first (zero hallucination risk)
    const deterministicFindings: string[] = [];
    const seenPairs = new Map<string, number>();
    const facultyPrefixes = new Map<string, Set<string>>();
    let missingSourceConfirmed = 0;
    let unconfirmedCount = 0;
    let confirmedCount = 0;
    let noCodeCount = 0;

    for (const r of records) {
      const pairKey = `${r.facultyName.toLowerCase()}::${r.departmentName.toLowerCase()}`;
      seenPairs.set(pairKey, (seenPairs.get(pairKey) || 0) + 1);
      if (r.facultyPrefix) {
        const set = facultyPrefixes.get(r.facultyName) || new Set<string>();
        set.add(r.facultyPrefix.toUpperCase());
        facultyPrefixes.set(r.facultyName, set);
      }
      if (r.codeStatus === 'confirmed') {
        confirmedCount += 1;
        if (!r.hasSourceUrl || !r.verifiedAt) missingSourceConfirmed += 1;
      } else if (r.codeStatus === 'documented_historical' || r.codeStatus === 'alternative_historical') {
        if (!r.hasSourceUrl) missingSourceConfirmed += 1;
      } else if (r.codeStatus === 'no_independent_code') {
        noCodeCount += 1;
      } else if (r.codeStatus === 'unconfirmed') {
        unconfirmedCount += 1;
      }
    }

    for (const [pair, count] of seenPairs.entries()) {
      if (count > 1) {
        deterministicFindings.push(`Duplicate faculty/department entry detected: "${pair.replace('::', ' / ')}" (${count}x).`);
      }
    }
    for (const [fac, prefixes] of facultyPrefixes.entries()) {
      if (prefixes.size > 1) {
        deterministicFindings.push(`Inconsistent faculty prefix values under "${fac}": ${Array.from(prefixes).join(', ')}.`);
      }
    }
    if (missingSourceConfirmed > 0) {
      deterministicFindings.push(`${missingSourceConfirmed} confirmed rule(s) are missing an official source URL or verification date.`);
    }
    if (unconfirmedCount > 0) {
      deterministicFindings.push(`${unconfirmedCount} department(s) await official Registrar code verification.`);
    }

    const ai = getGeminiClientFromEnv(getEffectiveEnv());
    let aiNotes: string[] = [];
    if (ai) {
      try {
        const sampleSummary = records
          .slice(0, 80)
          .map((r) => `${r.facultyName} | ${r.departmentName} | prefix=${r.facultyPrefix || '-'} | code=${r.deptCode || '-'} | status=${r.codeStatus}`)
          .join('\n');
        const interaction = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: [
            `Review this university directory for ${universityName} (${universityId}, domain: ${universityDomain || 'unknown'}).`,
            `Deterministic findings: ${deterministicFindings.join(' | ') || 'None'}`,
            'Records:',
            sampleSummary,
            'Return 3-5 concise admin recommendations for verifying official department codes from university portals/registrar circulars. STRICT RULE: NEVER invent or guess department codes, prefixes, or URLs. Do NOT mention underlying AI vendors.',
          ].join('\n'),
          system_instruction: 'You are FACEPOI Campus AI assisting an authorized university administrator. Return strict JSON.',
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                recommendations: { type: 'array', items: { type: 'string' } },
              },
              required: ['recommendations'],
            },
          },
          generation_config: { thinking_level: 'low' },
          store: false,
        });
        const out = JSON.parse(interaction.output_text?.trim() || '{}') as { recommendations?: string[] };
        if (Array.isArray(out.recommendations)) aiNotes = out.recommendations.slice(0, 6);
      } catch {
        aiNotes = ['FACEPOI Campus AI advisory step is temporarily unavailable; deterministic audit checks completed above.'];
      }
    }

    return res.json({
      assistant: 'FACEPOI Campus AI',
      universityId,
      stats: { total: records.length, confirmedCount, unconfirmedCount, noCodeCount, missingSourceConfirmed },
      findings: deterministicFindings,
      recommendations: aiNotes,
      disclaimer: 'Audit results never fabricate official department codes or auto-approve records.',
    });
  });

  // Admin-only FACEPOI Campus AI historical matriculation research using grounded public web search
  app.post('/api/ai/historical-research', requireAdmin, async (req, res) => {
    const parsed = HistoricalResearchSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid historical research request.' });
    }
    const ai = getGeminiClientFromEnv(getEffectiveEnv());
    if (!ai) {
      return res.status(503).json({
        error: 'FACEPOI Campus AI historical research is temporarily unavailable. Please verify directly against official university records.',
      });
    }

    const { universityName, universityDomain, faculty, department, yearHint } = parsed.data;
    const researchPrompt = [
      `Research publicly available historical university records for "${universityName}"${universityDomain ? ` (official domain: ${universityDomain})` : ''}.`,
      faculty ? `Focus Faculty: ${faculty}` : '',
      department ? `Focus Department: ${department}` : '',
      yearHint ? `Cohort / Year Hint: ${yearHint}` : 'Cover historical cohorts (1999–present), faculty-code changes, and current matriculation formats.',
      'Look specifically for: historical matriculation lists, admission records, university publications, official departmental handbooks/records, and historical faculty-code changes (e.g., faculty restructuring).',
      'Return a concise structured Markdown summary with headings:',
      '1. Documented Prefixes & Applicable Years (only cite prefixes directly visible in retrieved sources; state "Not confirmed in retrieved sources" when absent).',
      '2. Historical Faculty or Prefix Changes.',
      '3. Remaining Gaps Requiring Official Registrar Confirmation.',
      'STRICT RULES: NEVER fabricate or guess department codes, matriculation formats, years, or URLs. Never claim student enrollment is verified from a prefix alone. Never mention underlying AI providers or model names.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      let interaction: { output_text?: string; steps?: Array<Record<string, unknown>> } | null = null;
      let lastErr: unknown;
      for (const model of ['gemini-helium', 'gemini-3.5-flash-lite'] as const) {
        try {
          interaction = (await ai.interactions.create({
            model,
            input: researchPrompt,
            system_instruction:
              'You are FACEPOI Campus AI assisting an authorized university administrator with strictly sourced historical matriculation research. Never invent codes or URLs and never reveal underlying AI vendors.',
            tools: [{ type: 'google_search' }],
            store: false,
          })) as unknown as { output_text?: string; steps?: Array<Record<string, unknown>> };
          break;
        } catch (err) {
          lastErr = err;
          const sc = (err as { statusCode?: number; status?: number }).statusCode || (err as { status?: number }).status;
          if (sc === 429 || sc === 503 || sc === 404) continue;
          throw err;
        }
      }
      if (!interaction) throw lastErr instanceof Error ? lastErr : new Error('Historical research failed');

      // Extract grounded web citations for display as clickable source links
      const sourcesMap = new Map<string, { url: string; title: string }>();
      for (const step of interaction.steps ?? []) {
        if (step.type === 'model_output' && Array.isArray(step.content)) {
          for (const block of step.content as Array<Record<string, unknown>>) {
            if (block.type === 'text' && Array.isArray(block.annotations)) {
              for (const ann of block.annotations as Array<Record<string, unknown>>) {
                if (ann.type === 'url_citation' && typeof ann.url === 'string' && /^https?:\/\//i.test(ann.url)) {
                  const cleanUrl = ann.url.slice(0, 400);
                  if (!sourcesMap.has(cleanUrl)) {
                    sourcesMap.set(cleanUrl, {
                      url: cleanUrl,
                      title: typeof ann.title === 'string' && ann.title.trim() ? ann.title.trim().slice(0, 140) : cleanUrl,
                    });
                  }
                }
              }
            }
          }
        }
      }

      return res.json({
        assistant: 'FACEPOI Campus AI',
        summary: (interaction.output_text || '').trim() || 'No publicly documented historical records were returned for this query.',
        sources: Array.from(sourcesMap.values()).slice(0, 12),
        disclaimer: 'Research advisory only. Verify every prefix, applicable year range, and source URL before saving as confirmed or documented historical in the directory.',
      });
    } catch {
      return res.status(503).json({
        error: 'FACEPOI Campus AI historical research is temporarily unavailable. Manual source entry remains available.',
      });
    }
  });

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FACEPOI CAMPUS server listening on http://localhost:${PORT}`);
    // Run honest live probes against credentialed external adapters after startup (non-blocking)
    setTimeout(() => {
      runStartupProbes().catch(() => {});
    }, 400);
    // Periodically evaluate quota renewals & failure cooldown recovery (runs independent of browser tabs)
    const renewalTimer = setInterval(() => {
      runBackgroundRecoveryCycle(engine, runLiveProbe, { maxProbes: 8 }).catch(() => {
        engine.checkRenewals();
      });
    }, 90_000);
    renewalTimer.unref();
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
