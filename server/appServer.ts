import express from 'express';
import type http from 'node:http';
import { createHash } from 'node:crypto';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  ALL_24_CATEGORIES,
  MAX_PROVIDERS_PER_CATEGORY,
  ServerProviderEngine,
} from './providerEngine.ts';
import { executeWithFailover, runBackgroundRecoveryCycle } from './failoverOrchestrator.ts';
import { runProductionStressSuite } from './stressTestRunner.ts';
import { PROVIDER_ADAPTERS, executeGeminiStreamingAi, getGeminiClientFromEnv } from './providerAdapters.ts';
import { ServerCredentialVault } from './credentialVault.ts';
import { CORE_RUNTIME_IDS, PUBLIC_KEYLESS_IDS, verifyProviderLive } from './liveVerifier.ts';
import { verifyFirebaseAdminBearer, verifyFirebaseUserBearer } from './adminAuth.ts';
import { ServerStudentStore } from './studentStore.ts';
import { ServerNotificationEngine } from './notificationEngine.ts';
import { PartitionedLocalObjectStore } from './distributedStorage.ts';
import { PartitionedDatabaseCluster } from './partitionedDb.ts';
import { RealtimeGateway } from './realtimeGateway.ts';
import { ApiGatewayEngine } from './apiGateway.ts';
import { ProgressiveLoadTestManager } from './loadTestEngine.ts';
import { buildCapacityOverview, generateFinalCapacityReport } from './capacityEngine.ts';
import { ServerSocialStore } from './socialStore.ts';
import { SelfHealingEngine } from './selfHealingEngine.ts';
import { PresenceManager } from './presenceManager.ts';
import { createPresenceBusFromEnv } from './distributedPresenceBus.ts';
import { VerifiedRecordsRegistry } from './verifiedRecordsRegistry.ts';
import {
  FOUNDER_OWNER_ROLE,
  hasProtectedRoleTampering,
  isVerifiedFounderToken,
  sanitizeProfileForViewer,
  stripProtectedProfilePatchFields,
} from './founderIdentity.ts';
import {
  buildDirectOAuthCallbackHtml,
  buildProxyAuthTargetUrl,
  DEFAULT_FIREBASE_AUTH_DOMAIN,
} from '../src/lib/authUtils.ts';
import { MonetisationStore } from './monetisationStore.ts';
import {
  createMonetisationApiRouter,
  createMonetisationWebhookRouter,
} from './monetisationRoutes.ts';
import type { ChatThread, ProviderCategoryId, ProviderEntry } from '../src/lib/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.resolve(path.dirname(__filename), '..');

let PORT = Number(process.env.PORT || 3000);
let isProduction = process.env.NODE_ENV === 'production';

function loadFirestoreDatabaseId(): string {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { firestoreDatabaseId?: string };
      if (parsed.firestoreDatabaseId) return parsed.firestoreDatabaseId;
    }
  } catch {
    // ignore
  }
  return 'ai-studio-f2539513-5e33-43c8-a955-7f6061646dc8';
}

const FIRESTORE_DATABASE_ID = loadFirestoreDatabaseId();

const vault = new ServerCredentialVault();
const engine = new ServerProviderEngine(vault.getEffectiveEnv(process.env), {
  stateFilePath: path.resolve(__dirname, '.facepoi-data/provider-state.json'),
});
const studentStore = new ServerStudentStore(
  path.resolve(__dirname, '.facepoi-data/server-student-store.json')
);
const notificationEngine = new ServerNotificationEngine(
  path.resolve(__dirname, '.facepoi-data')
);
const objectStore = new PartitionedLocalObjectStore(
  path.resolve(__dirname, '.facepoi-data/object-storage')
);
const partitionedDb = new PartitionedDatabaseCluster({
  baseDir: path.resolve(__dirname, '.facepoi-data'),
  shardCount: 4,
  readReplicasPerShard: 2,
});
const presenceBus = createPresenceBusFromEnv(vault.getEffectiveEnv(process.env));
const presenceManager = new PresenceManager({
  filePath: path.resolve(__dirname, '.facepoi-data/presence-state.json'),
  bus: presenceBus,
  heartbeatTtlMs: 45_000,
  pruneIntervalMs: 10_000,
});
const realtimeGateway = new RealtimeGateway(presenceManager);
const verifiedRecordsRegistry = new VerifiedRecordsRegistry(
  path.resolve(__dirname, '.facepoi-data/authorized-university-records.json'),
  path.resolve(__dirname, '.facepoi-data/verification-audit-logs.json')
);
const apiGateway = new ApiGatewayEngine();
const loadTestManager = new ProgressiveLoadTestManager(
  path.resolve(__dirname, '.facepoi-data')
);
const socialStore = new ServerSocialStore(
  path.resolve(__dirname, '.facepoi-data/social-store.json')
);
const selfHealingEngine = new SelfHealingEngine(
  path.resolve(__dirname, '.facepoi-data')
);

// Audit and reconcile student store and notifications on startup to eliminate any inaccurate verified statuses or contradictory notifications
function runStartupVerificationAudit(): void {
  const auditRes = studentStore.auditAndReconcileVerificationStatuses(
    (profile) => {
      const m = verifiedRecordsRegistry.matchStudentRecord({
        universityId: profile.universityId,
        matricNumber: profile.matricNumber || '',
        fullName: profile.fullName,
        faculty: profile.faculty,
        department: profile.department,
        admissionYear: profile.admissionYear,
      });
      return m.matched;
    },
    (idOrUid) => {
      const logs = verifiedRecordsRegistry.listAuditLogs(500);
      return logs.some(
        (l) => l.action === 'manual_approved' && (l.targetId === idOrUid || l.summary.includes(idOrUid))
      );
    }
  );

  const fixedNotifs = notificationEngine.auditAndReconcileNotifications(
    (n) =>
      n.title === 'Student Identity Verified Automatically' &&
      (n.body.includes('No live official university API') || n.body.includes('not connected') || n.body.includes('authorized roster')),
    (n) => ({
      ...n,
      title: 'Matriculation Format Validated',
      body: 'Your matriculation number format and department details have been validated by FACEPOI Campus AI. Identity verification is awaiting official institutional evidence or administrator confirmation.',
    })
  );

  if (auditRes.reconciledCount > 0) {
    for (const uid of auditRes.reconciledOwnerIds) {
      verifiedRecordsRegistry.recordAuditLog({
        action: 'status_correction',
        actor: 'system:startup_audit_reconciliation',
        universityId: 'global',
        targetId: uid,
        summary: `Reconciled verification status for account ${uid}: Corrected to manual_review awaiting authoritative institutional evidence.`,
      });

      notificationEngine.dispatchNotification({
        recipientId: uid,
        eventType: 'ai_verification_result',
        category: 'verification',
        title: 'Verification Status Audited',
        body: 'Your account verification status has been audited: Matriculation format is validated. Academic student identity is awaiting official institutional roster confirmation or administrator review.',
        senderName: 'FACEPOI Campus Verification',
        priority: 'high',
        idempotencyKey: `audit_reconciliation_${uid}`,
      });
    }
    console.log(`[Audit] Reconciled ${auditRes.reconciledCount} unverified account(s) and ${fixedNotifs} contradictory notification(s).`);
  }
}

// Audit reconciliation runs inside createConfiguredBackend() so module evaluation stays lean.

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

export interface ConfiguredBackend {
  app: express.Express;
  realtimeGateway: RealtimeGateway;
  isAiAvailable: () => boolean;
  startBackgroundTasks: (httpServer: http.Server) => void;
  stopBackgroundTasks: () => void;
}

export async function createConfiguredBackend(options: {
  port: number;
  isProduction: boolean;
  viteMiddlewares?: express.RequestHandler;
}): Promise<ConfiguredBackend> {
  PORT = options.port;
  isProduction = options.isProduction;
  runStartupVerificationAudit();

  const app = express();
  app.disable('x-powered-by');

  // Ensure Google Sign-In OAuth popups can communicate back via postMessage across browsers & Cloudflare
  app.use((req, res, next) => {
    if (!req.path.startsWith('/api')) {
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    }
    next();
  });

  // First-party reverse proxy for Firebase Auth & Hosting endpoints (/__/auth/* and /__/firebase/*)
  // Registered BEFORE express.json so upstream bodies pass through untouched and BEFORE Vite/SPA fallback.
  app.all(/^\/__\/(?:auth|firebase)\//, async (req, res, next) => {
    const rawUrl = req.originalUrl || req.url || '';
    const qIdx = rawUrl.indexOf('?');
    const rawPathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const rawSearch = qIdx >= 0 ? rawUrl.slice(qIdx) : '';
    const upstreamHost = (process.env.FIREBASE_AUTH_UPSTREAM || DEFAULT_FIREBASE_AUTH_DOMAIN).trim();
    const targetUrl = buildProxyAuthTargetUrl(rawPathname, rawSearch, upstreamHost);

    if (!targetUrl) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid Firebase Auth proxy request path or upstream host.',
      });
    }

    const method = req.method.toUpperCase();
    const normalizedPath = rawPathname.replace(/\/+$/, '').toLowerCase();

    // Serve branded FACEPOI CAMPUS password-reset / auth-action SPA directly on /__/auth/action
    if (normalizedPath === '/__/auth/action' && (method === 'GET' || method === 'HEAD')) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return next();
    }

    // Serve self-contained callback relay for direct Google OAuth2 flow (never touches firebaseapp.com)
    if (rawPathname === '/__/auth/handler' && !rawSearch && (method === 'GET' || method === 'HEAD')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
      res.status(200);
      if (method === 'HEAD') return res.end();
      return res.send(buildDirectOAuthCallbackHtml());
    }

    if (rawPathname.startsWith('/__/firebase/') && method !== 'GET' && method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({
        ok: false,
        error: 'Method not allowed for /__/firebase/* proxy.',
      });
    }

    const forwardHeaders: Record<string, string> = {};
    const allowedReqHeaders = [
      'accept',
      'accept-language',
      'content-type',
      'cookie',
      'user-agent',
      'referer',
      'origin',
      'if-none-match',
      'if-modified-since',
    ];
    for (const name of allowedReqHeaders) {
      const val = req.headers[name];
      if (typeof val === 'string' && val) {
        forwardHeaders[name] = val;
      } else if (Array.isArray(val) && val.length > 0) {
        forwardHeaders[name] = val.join(', ');
      }
    }
    const reqHost = req.headers['x-forwarded-host'] || req.headers.host;
    if (typeof reqHost === 'string' && reqHost) {
      forwardHeaders['x-forwarded-host'] = reqHost;
    }
    const reqProto = req.headers['x-forwarded-proto'] || req.protocol;
    if (typeof reqProto === 'string' && reqProto) {
      forwardHeaders['x-forwarded-proto'] = reqProto;
    }

    const fetchInit: RequestInit = {
      method,
      headers: forwardHeaders,
      redirect: 'manual',
    };

    if (method !== 'GET' && method !== 'HEAD') {
      const maxBytes = 2 * 1024 * 1024;
      const chunks: Buffer[] = [];
      let total = 0;
      try {
        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > maxBytes) {
            return res.status(413).json({ ok: false, error: 'Proxy request payload too large.' });
          }
          chunks.push(buf);
        }
      } catch {
        return res.status(400).json({ ok: false, error: 'Failed to read proxy request body.' });
      }
      if (total > 0) {
        fetchInit.body = new Uint8Array(Buffer.concat(chunks));
      }
    }

    try {
      const upstreamRes = await fetch(targetUrl, fetchInit);
      if (rawPathname === '/__/firebase/init.json' && upstreamRes.status === 404) {
        try {
          const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
          if (fs.existsSync(cfgPath)) {
            const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as {
              apiKey?: string;
              authDomain?: string;
              projectId?: string;
              storageBucket?: string;
              messagingSenderId?: string;
              appId?: string;
              measurementId?: string;
            };
            const reqHostHeader = typeof reqHost === 'string' ? reqHost.split(':')[0] : '';
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            return res.status(200).json({
              apiKey: parsed.apiKey,
              authDomain: reqHostHeader || parsed.authDomain,
              projectId: parsed.projectId,
              storageBucket: parsed.storageBucket,
              messagingSenderId: parsed.messagingSenderId,
              appId: parsed.appId,
              ...(parsed.measurementId ? { measurementId: parsed.measurementId } : {}),
            });
          }
        } catch {
          // fall through to upstream 404
        }
      }
      const copyHeaders = [
        'content-type',
        'cache-control',
        'content-security-policy',
        'location',
        'etag',
        'last-modified',
        'vary',
        'pragma',
        'expires',
        'x-content-type-options',
      ];
      for (const name of copyHeaders) {
        const val = upstreamRes.headers.get(name);
        if (val) res.setHeader(name, val);
      }

      const hdrs = upstreamRes.headers as Headers & { getSetCookie?: () => string[] };
      if (typeof hdrs.getSetCookie === 'function') {
        const cookies = hdrs.getSetCookie();
        if (cookies.length > 0) res.setHeader('set-cookie', cookies);
      } else {
        const singleCookie = upstreamRes.headers.get('set-cookie');
        if (singleCookie) res.setHeader('set-cookie', singleCookie);
      }

      if (rawPathname.startsWith('/__/auth/')) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
        if (rawPathname === '/__/auth/handler') {
          res.setHeader('Cache-Control', 'no-store');
        }
      }

      res.status(upstreamRes.status);
      if (method === 'HEAD') {
        return res.end();
      }
      const bodyBuf = Buffer.from(await upstreamRes.arrayBuffer());
      return res.send(bodyBuf);
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: `Unable to reach Firebase Auth upstream: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

  const monetisationStore = new MonetisationStore();
  // Raw-body webhooks MUST mount before express.json() for Paystack HMAC-SHA512 byte integrity
  app.use(createMonetisationWebhookRouter(monetisationStore));

  app.use(express.json({ limit: '25mb' }));
  app.use(apiGateway.middleware());
  app.use(createMonetisationApiRouter(monetisationStore));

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

  // Resilient student verification & profile store (ensures accounts can register even if cloud rules reject unverified emails)
  const SubmitVerificationSchema = z.object({
    ownerId: z.string().min(1).max(128),
    fullName: z.string().min(1).max(120),
    email: z.string().email().max(160),
    universityId: z.string().min(1).max(64),
    country: z.string().min(1).max(80),
    faculty: z.string().min(1).max(140),
    department: z.string().min(1).max(140),
    level: z.string().min(1).max(24),
    studentCategory: z.enum(['current_student', 'graduate_alumni', 'postgraduate', 'former_student']).optional(),
    admissionYear: z.number().int().min(1950).max(2199).optional(),
    matricNumber: z.string().min(1).max(64),
    evidenceMethod: z.enum(['institutional_email', 'student_id_document', 'manual_review', 'authorized_api', 'ai_model_validated']),
    institutionalEmail: z.string().max(160).optional(),
    aiAdvisoryNote: z.string().max(800).optional(),
    formatValidationStatus: z.enum([
      'matched_confirmed_rule',
      'matched_historical_rule',
      'historical_verification_required',
      'unconfirmed_department_code',
      'no_independent_code',
      'mismatch',
      'missing',
    ]).optional(),
    matchedRuleLabel: z.string().max(180).optional(),
    status: z.enum(['pending', 'manual_review', 'verified', 'rejected', 'source_unavailable', 'expired']),
    reviewNote: z.string().max(500).optional(),
    identityKey: z.string().min(1).max(160),
    avatarDataUrl: z.string().max(350000).optional(),
    age: z.number().int().min(15).max(110).optional(),
    birthYear: z.number().int().min(1940).max(2015).optional(),
    birthDate: z.string().max(30).optional(),
  });

  app.post('/api/student/check-duplicate-identity', (req, res) => {
    const { identityKey, ownerId } = req.body || {};
    if (!identityKey || typeof identityKey !== 'string') {
      return res.status(400).json({ error: 'identityKey is required' });
    }
    const isDup = studentStore.checkDuplicateIdentity(identityKey, typeof ownerId === 'string' ? ownerId : undefined);
    return res.json({ hasDuplicate: isDup });
  });

  // Public non-PII Founder & Owner identity descriptor (zero email, zero matricNumber)
  app.get('/api/founder/identity', (_req, res) => {
    return res.json({
      ok: true,
      founder: studentStore.getFounderPublicSummary(),
    });
  });

  app.post('/api/student/verify-submit', async (req, res) => {
    const rawBody = (req.body || {}) as Record<string, unknown>;
    if (hasProtectedRoleTampering(rawBody)) {
      return res.status(403).json({
        error: 'Role and founder badge fields are server-managed and cannot be submitted by clients.',
      });
    }

    const parsed = SubmitVerificationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid verification submission payload.', details: parsed.error.issues });
    }
    const payload = { ...parsed.data };

    // Cryptographically verify founder token when Bearer header is provided
    let verifiedFounderToken = false;
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      if (authCheck.user.uid !== payload.ownerId) {
        return res.status(403).json({ error: 'Cannot submit verification for another account.' });
      }
      verifiedFounderToken = isVerifiedFounderToken(authCheck.user);
    }

    const authMatch = verifiedRecordsRegistry.matchStudentRecord({
      universityId: payload.universityId,
      matricNumber: payload.matricNumber,
      fullName: payload.fullName,
      faculty: payload.faculty,
      department: payload.department,
      admissionYear: payload.admissionYear,
    });

    let notifTitle = 'Matriculation Format Validated';
    let notifBody = '';
    let notifPriority: 'high' | 'normal' = 'normal';

    if (authMatch.matched) {
      // 1. Authoritative Institutional Record Match (Official roster or live official university API match)
      payload.status = 'verified';
      payload.evidenceMethod = 'authorized_api';
      payload.reviewNote = authMatch.reason;
      notifTitle = 'Student Identity Verified Automatically';
      notifBody = `Your student identity has been confirmed automatically against authorized institutional records (${authMatch.record?.sourceName || 'Official University Registry'}).`;
      notifPriority = 'high';
    } else if (authMatch.confidence === 'partial_mismatch') {
      // 2. Mismatch against official records
      payload.status = 'manual_review';
      payload.evidenceMethod = 'manual_review';
      payload.reviewNote = authMatch.reason;
      notifTitle = 'Verification Status: Mismatch Detected';
      notifBody = `${authMatch.reason} Routed to authorized manual review.`;
      notifPriority = 'high';
    } else {
      // 3. No authoritative records currently imported or connected
      // Format validation NEVER equals student identity verification!
      const isFormatValid =
        payload.formatValidationStatus === 'matched_confirmed_rule' ||
        payload.formatValidationStatus === 'matched_historical_rule' ||
        payload.formatValidationStatus === 'historical_verification_required';

      payload.status = 'manual_review';
      payload.evidenceMethod = 'manual_review';

      if (isFormatValid) {
        payload.reviewNote =
          'Matriculation format is valid. Format validation does NOT confirm student identity — queued for authorized official record sync or manual administrator review.';
        notifTitle = 'Matriculation Format Validated';
        notifBody =
          'Your matriculation number format and department details have been validated by FACEPOI Campus AI. Identity verification is queued awaiting official institutional evidence or authorized administrator review.';
      } else {
        payload.reviewNote = 'Awaiting official identity evidence or departmental confirmation.';
        notifTitle = 'Awaiting Official Identity Evidence';
        notifBody =
          'Your registration is preserved. Official departmental confirmation or authorized student records are required before verification can complete.';
      }
    }

    const out = studentStore.submitVerification(payload, { verifiedFounderToken });
    if (!out.ok) {
      return res.status(409).json({ error: 'An account with this university and matriculation number is already registered or under review.' });
    }

    if (payload.status === 'verified') {
      verifiedRecordsRegistry.recordAuditLog({
        action: 'auto_approved',
        actor: 'system:authorized_roster_match',
        universityId: payload.universityId,
        targetId: out.requestId,
        sourceName: authMatch.record?.sourceName || 'Authorized University Records',
        summary: `Auto-approved ${payload.fullName} (${payload.matricNumber}) via exact match against "${authMatch.record?.sourceName}".`,
      });
    } else if (authMatch.confidence === 'partial_mismatch') {
      verifiedRecordsRegistry.recordAuditLog({
        action: 'partial_mismatch_flagged',
        actor: 'system:authorized_roster_match',
        universityId: payload.universityId,
        targetId: out.requestId,
        sourceName: authMatch.record?.sourceName,
        summary: `Flagged partial mismatch for ${payload.matricNumber}: ${authMatch.reason}`,
      });
    }

    apiGateway.responseCache.delete('public_profiles_list');
    // Privacy guarantee: never index founder's private matricNumber into public search tokens
    const isFounder = studentStore.isFounderOwnerUid(payload.ownerId);
    partitionedDb.indexSearchDocument({
      docId: `student_${payload.ownerId}`,
      universityId: payload.universityId,
      kind: 'student',
      tokens: isFounder
        ? `${payload.fullName} Founder Owner FACEPOI CAMPUS`
        : `${payload.fullName} ${payload.matricNumber} ${payload.department} ${payload.faculty}`,
      title: payload.fullName,
    });

    // Truthful, non-contradictory notification matching server-side decision
    notificationEngine.dispatchNotification({
      recipientId: payload.ownerId,
      eventType: 'ai_verification_result',
      category: 'verification',
      title: notifTitle,
      body: notifBody,
      senderName: 'FACEPOI Campus Verification',
      targetType: 'profile',
      targetId: payload.ownerId,
      targetUniversityId: payload.universityId,
      priority: notifPriority,
      idempotencyKey: `verif_${payload.status}_${out.requestId}`,
    });

    realtimeGateway.broadcastAll({
      type: 'profile_update',
      ownerId: payload.ownerId,
      verificationStatus: payload.status,
      ts: Date.now(),
    });

    return res.status(201).json({
      ...out,
      reviewNote: payload.reviewNote,
      autoApproved: out.status === 'verified',
      authoritativeMatch: authMatch.confidence,
      notificationTitle: notifTitle,
      notificationBody: notifBody,
    });
  });

  app.get('/api/student/profile/:uid', async (req, res) => {
    const uid = req.params.uid;
    const profile = studentStore.getProfile(uid);
    if (!profile) {
      return res.json({ ok: true, profile: null });
    }

    let canViewPrivate = false;
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (authCheck.ok) {
        if (authCheck.user.uid === uid) {
          canViewPrivate = true;
          // Auto-bind locked founder account if verified founder token signs in
          if (isVerifiedFounderToken(authCheck.user) && !studentStore.getFounderOwnerUid()) {
            studentStore.bindVerifiedFounderAccount(uid);
          }
        } else {
          const adminCheck = await verifyFirebaseAdminBearer(req.headers.authorization);
          if (adminCheck.ok) canViewPrivate = true;
        }
      }
    }

    return res.json({
      ok: true,
      profile: sanitizeProfileForViewer(profile, canViewPrivate),
    });
  });

  app.post('/api/student/profile/:uid', async (req, res) => {
    const uid = req.params.uid;
    const patch = req.body;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return res.status(400).json({ error: 'Invalid patch payload' });
    }

    // Strict server-side authorization: users can only edit their own profile
    const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    if (authCheck.user.uid !== uid) {
      return res.status(403).json({ error: 'You may only update your own profile.' });
    }

    // Explicitly block any attempt to assign, remove, or spoof roles or founder badges
    if (hasProtectedRoleTampering(patch as Record<string, unknown>)) {
      return res.status(403).json({
        error: 'Protected role and Founder & Owner badge attributes cannot be modified via profile updates.',
      });
    }

    const safePatch = stripProtectedProfilePatchFields(patch as Record<string, unknown>);
    const updated = studentStore.updateProfile(uid, safePatch);
    apiGateway.responseCache.delete('public_profiles_list');
    realtimeGateway.broadcastAll({
      type: 'profile_update',
      ownerId: uid,
      fullName: updated.fullName,
      avatarDataUrl: updated.avatarDataUrl,
      avatarUrl: updated.avatarUrl,
      coverDataUrl: updated.coverDataUrl,
      coverUrl: updated.coverUrl,
      role: updated.role,
      isFounderOwner: updated.isFounderOwner === true,
      ts: Date.now(),
    });
    return res.json({ ok: true, profile: updated });
  });

  // Protected role-management endpoint (strictly forbids granting/revoking FOUNDER_OWNER)
  app.post('/api/admin/roles', requireAdmin, (req, res) => {
    const { targetUid, role } = (req.body || {}) as { targetUid?: unknown; role?: unknown };
    if (typeof targetUid !== 'string' || !targetUid.trim()) {
      return res.status(400).json({ error: 'targetUid is required.' });
    }
    const allowedRoles = ['student', 'moderator', 'university_admin', 'platform_owner', FOUNDER_OWNER_ROLE];
    if (typeof role !== 'string' || !allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Invalid role value.' });
    }
    const result = studentStore.assignUserRole(targetUid.trim(), role as any);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    apiGateway.responseCache.delete('public_profiles_list');
    return res.json({ ok: true, profile: result.profile });
  });

  app.get('/api/student/public-profiles', (_req, res) => {
    const { value: list } = apiGateway.getCachedOrCompute('public_profiles_list', 10_000, () =>
      studentStore.getAllPublicProfiles()
    );
    return res.json({ ok: true, profiles: list });
  });

  app.get('/api/student/verification-requests', requireAdmin, (_req, res) => {
    const list = studentStore.getAllVerificationRequests();
    return res.json({ ok: true, requests: list });
  });

  // Authorized University Records Registry & Admin Verification Review
  const ImportRecordsSchema = z.object({
    sourceName: z.string().trim().min(2).max(120),
    universityId: z.string().trim().min(2).max(64),
    records: z
      .array(
        z.object({
          matricNumber: z.string().trim().min(3).max(64),
          fullName: z.string().trim().min(2).max(120),
          faculty: z.string().trim().max(120).optional(),
          department: z.string().trim().max(120).optional(),
          admissionYear: z.number().int().min(1950).max(2100).optional(),
          institutionalEmail: z.string().trim().max(160).optional(),
        })
      )
      .min(1)
      .max(500),
  });

  app.get('/api/admin/verification/sources', requireAdmin, (_req, res) => {
    const summary = verifiedRecordsRegistry.getSourcesSummary();
    const pendingCount = studentStore
      .getAllVerificationRequests()
      .filter((r) => r.status === 'manual_review' || r.status === 'pending' || r.status === 'source_unavailable').length;
    return res.json({ ok: true, ...summary, pendingManualCount: pendingCount });
  });

  app.get('/api/admin/verification/records', requireAdmin, (req, res) => {
    const uni = typeof req.query.universityId === 'string' ? req.query.universityId : undefined;
    return res.json({ ok: true, records: verifiedRecordsRegistry.listRecords(uni, 200) });
  });

  app.post('/api/admin/verification/records/import', requireAdmin, (req, res) => {
    const parsed = ImportRecordsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid roster import payload.', details: parsed.error.issues });
    }
    const adminEmail = (req as { adminEmail?: string }).adminEmail || 'admin';
    const result = verifiedRecordsRegistry.importRecords(
      parsed.data.records.map((r) => ({
        ...r,
        universityId: parsed.data.universityId,
        sourceName: parsed.data.sourceName,
      })),
      adminEmail
    );
    return res.status(201).json({ ok: true, ...result });
  });

  app.get('/api/admin/verification/audit-logs', requireAdmin, (req, res) => {
    const rawLimit = Number.parseInt(String(req.query.limit || '100'), 10);
    const limit = Number.isFinite(rawLimit) ? rawLimit : 100;
    return res.json({ ok: true, logs: verifiedRecordsRegistry.listAuditLogs(limit) });
  });

  app.delete('/api/admin/verification/records/:id', requireAdmin, (req, res) => {
    const adminEmail = (req as { adminEmail?: string }).adminEmail || 'admin';
    const ok = verifiedRecordsRegistry.deleteRecord(req.params.id, adminEmail);
    return res.json({ ok });
  });

  const AdminReviewSchema = z.object({
    requestId: z.string().min(1).max(128),
    ownerId: z.string().max(128).optional(),
    decision: z.enum(['verified', 'rejected']),
    note: z.string().trim().min(1).max(500),
    faculty: z.string().trim().max(120).optional(),
    department: z.string().trim().max(120).optional(),
  });

  app.post('/api/admin/verification/review', requireAdmin, (req, res) => {
    const parsed = AdminReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid review payload.', details: parsed.error.issues });
    }
    const adminEmail = (req as { adminEmail?: string }).adminEmail || 'admin';
    const out = studentStore.reviewVerificationRequest({
      requestId: parsed.data.requestId,
      ownerId: parsed.data.ownerId,
      decision: parsed.data.decision,
      reviewNote: parsed.data.note,
      reviewedBy: adminEmail,
      faculty: parsed.data.faculty,
      department: parsed.data.department,
    });
    if (!out.ok || !out.profile) {
      return res.status(404).json({ error: 'Verification request or student profile not found.' });
    }

    apiGateway.responseCache.delete('public_profiles_list');
    const recipientId = out.profile.ownerId;
    const isApproved = parsed.data.decision === 'verified';
    verifiedRecordsRegistry.recordAuditLog({
      action: isApproved ? 'manual_approved' : 'manual_rejected',
      actor: adminEmail,
      universityId: out.profile.universityId,
      targetId: parsed.data.requestId,
      summary: `${isApproved ? 'Approved' : 'Rejected'} verification for ${out.profile.fullName} (${out.profile.matricNumber || 'n/a'}): ${parsed.data.note}`,
    });
    const assignmentNote =
      parsed.data.faculty || parsed.data.department
        ? ` Updated assignment: ${out.profile.faculty} / ${out.profile.department}.`
        : '';

    notificationEngine.dispatchNotification({
      recipientId,
      eventType: 'ai_verification_result',
      category: 'verification',
      title: isApproved ? 'Student Verification Approved' : 'Student Verification Needs Attention',
      body: `${parsed.data.note}${assignmentNote}`,
      senderName: 'FACEPOI Campus Verification',
      targetType: 'profile',
      targetId: recipientId,
      targetUniversityId: out.profile.universityId,
      priority: 'high',
      idempotencyKey: `verif_admin_${parsed.data.requestId}_${parsed.data.decision}_${Date.now()}`,
    });

    realtimeGateway.broadcastAll({
      type: 'profile_update',
      ownerId: recipientId,
      verificationStatus: parsed.data.decision,
      faculty: out.profile.faculty,
      department: out.profile.department,
      ts: Date.now(),
    });

    return res.json({ ok: true, request: out.request, profile: out.profile });
  });

  // Real-time Notification Engine Endpoints
  const DispatchNotificationSchema = z.object({
    recipientId: z.string().min(1).max(128),
    eventType: z.string().min(1).max(64),
    category: z.enum(['messages', 'social', 'followers', 'security', 'campus', 'ai', 'verification', 'system']).optional(),
    title: z.string().min(1).max(140),
    body: z.string().min(1).max(400),
    senderId: z.string().max(128).optional(),
    senderName: z.string().max(120).optional(),
    senderAvatar: z.string().max(350000).optional(),
    senderHandle: z.string().max(48).optional(),
    targetType: z.enum(['post', 'comment', 'message', 'thread', 'profile', 'event', 'resource', 'listing', 'verification', 'settings', 'ai']).optional(),
    targetId: z.string().max(128).optional(),
    targetUniversityId: z.string().max(64).optional(),
    actionUrl: z.string().max(300).optional(),
    priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
    idempotencyKey: z.string().max(160).optional(),
    channel: z.enum(['in_app', 'push', 'email', 'sms']).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  });

  app.post('/api/notifications/dispatch', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 80)) {
      return res.status(429).json({ error: 'Notification rate limit exceeded. Slow down.' });
    }
    const parsed = DispatchNotificationSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid notification dispatch payload.', details: parsed.error.issues });
    }
    const result = notificationEngine.dispatchNotification(parsed.data as any);
    if (result.notification?.targetUniversityId) {
      realtimeGateway.broadcastToUniversity(result.notification.targetUniversityId, {
        type: 'notification',
        notificationId: result.notification.id,
        category: result.notification.category,
      });
    }
    return res.status(200).json(result);
  });

  app.get('/api/notifications/stream', (req, res) => {
    const recipientId = String(req.query.recipientId || '').trim();
    if (!recipientId) {
      return res.status(400).json({ error: 'recipientId query parameter is required.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sseId = `sse_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const unregisterSse = realtimeGateway.registerSseClient(sseId, recipientId);

    const unreadCount = notificationEngine.getUnreadCount(recipientId);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, unreadCount })}\n\n`);

    const onNotification = (notif: { recipientId: string }) => {
      if (notif.recipientId === recipientId) {
        res.write(`event: notification\ndata: ${JSON.stringify(notif)}\n\n`);
      }
    };

    notificationEngine.on('notification', onNotification);

    const keepAlive = setInterval(() => {
      res.write(`: ping ${Date.now()}\n\n`);
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      unregisterSse();
      notificationEngine.off('notification', onNotification);
    });
  });

  app.get('/api/notifications', (req, res) => {
    const recipientId = String(req.query.recipientId || '').trim();
    if (!recipientId) {
      return res.status(400).json({ error: 'recipientId query parameter is required.' });
    }
    const category = req.query.category ? String(req.query.category) : undefined;
    const unreadOnly = req.query.unreadOnly === 'true';
    const limit = req.query.limit ? Number(req.query.limit) : 30;
    const offset = req.query.offset ? Number(req.query.offset) : 0;

    const out = notificationEngine.getNotifications(recipientId, { category, unreadOnly, limit, offset });
    return res.json({ ok: true, ...out });
  });

  app.get('/api/notifications/unread-count/:uid', (req, res) => {
    const uid = req.params.uid;
    const count = notificationEngine.getUnreadCount(uid);
    return res.json({ ok: true, unreadCount: count });
  });

  app.post('/api/notifications/read-all', (req, res) => {
    const recipientId = String(req.body?.recipientId || '').trim();
    if (!recipientId) return res.status(400).json({ error: 'recipientId is required in body.' });
    const count = notificationEngine.markAllAsRead(recipientId);
    return res.json({ ok: true, markedCount: count });
  });

  app.post('/api/notifications/device-token', (req, res) => {
    const { token, userId, platform, deviceName, userAgent } = req.body || {};
    if (!token || !userId) {
      return res.status(400).json({ error: 'token and userId are required.' });
    }
    notificationEngine.registerDeviceToken({
      token: String(token),
      userId: String(userId),
      platform: platform === 'android' ? 'android' : platform === 'ios' ? 'ios' : 'web',
      deviceName: deviceName ? String(deviceName) : undefined,
      userAgent: userAgent ? String(userAgent) : (req.headers['user-agent'] as string | undefined),
      registeredAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      active: true,
    });
    return res.json({ ok: true, message: 'Device token registered successfully.' });
  });

  app.delete('/api/notifications/device-token', (req, res) => {
    const token = (req.body && req.body.token) || req.query.token;
    const userId = (req.body && req.body.userId) || req.query.userId;
    if (!token || !userId) {
      return res.status(400).json({ error: 'token and userId are required.' });
    }
    const removed = notificationEngine.unregisterDeviceToken(String(token), String(userId));
    return res.json({ ok: true, removed });
  });

  app.get('/api/notifications/devices/:uid', (req, res) => {
    const uid = req.params.uid;
    const tokens = notificationEngine.getDeviceTokens(uid);
    return res.json({ ok: true, devices: tokens });
  });

  app.post('/api/notifications/:id/read', (req, res) => {
    const id = req.params.id;
    const recipientId = String(req.body?.recipientId || '').trim();
    if (!recipientId) return res.status(400).json({ error: 'recipientId is required in body.' });
    const marked = notificationEngine.markAsRead(id, recipientId);
    return res.json({ ok: marked });
  });

  app.delete('/api/notifications/:id', (req, res) => {
    const id = req.params.id;
    const recipientId = String(req.query.recipientId || req.body?.recipientId || '').trim();
    if (!recipientId) return res.status(400).json({ error: 'recipientId is required.' });
    const deleted = notificationEngine.deleteNotification(id, recipientId);
    return res.json({ ok: deleted });
  });

  app.get('/api/notifications/preferences/:uid', (req, res) => {
    const uid = req.params.uid;
    const prefs = notificationEngine.getPreferences(uid);
    return res.json({ ok: true, preferences: prefs });
  });

  app.post('/api/notifications/preferences/:uid', (req, res) => {
    const uid = req.params.uid;
    const patch = req.body;
    if (!patch || typeof patch !== 'object') {
      return res.status(400).json({ error: 'Invalid preferences payload' });
    }
    const updated = notificationEngine.updatePreferences(uid, patch);
    return res.json({ ok: true, preferences: updated });
  });

  // Push relay status & dispatch endpoint (reports honestly whether server FCM/VAPID keys exist)
  app.post('/api/notifications/send-push', (req, res) => {
    const { recipientId, title, body } = req.body || {};
    if (!recipientId || !title) {
      return res.status(400).json({ error: 'recipientId and title are required.' });
    }
    const effectiveEnv = getEffectiveEnv();
    const fcmConfigured = Boolean(
      effectiveEnv.FIREBASE_SERVICE_ACCOUNT_JSON || effectiveEnv.FCM_SERVER_KEY || effectiveEnv.VAPID_PRIVATE_KEY
    );
    const tokens = notificationEngine.getDeviceTokens(recipientId);
    const result = notificationEngine.dispatchNotification({
      recipientId,
      eventType: 'system_general',
      category: 'system',
      title,
      body: body || 'Test notification alert',
      channel: fcmConfigured && tokens.length > 0 ? 'push' : 'in_app',
    });
    return res.json({
      ok: true,
      fcmPushConfigured: fcmConfigured,
      registeredTokensCount: tokens.length,
      inAppRealtimeDelivered: Boolean(result.notification),
      note: fcmConfigured
        ? 'Notification dispatched via server stream and push queue.'
        : 'Delivered via in-app real-time SSE stream. External closed-app FCM push requires FCM_SERVER_KEY or FIREBASE_SERVICE_ACCOUNT_JSON.',
      notification: result.notification,
    });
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

  // =========================================================================
  // Media Object Storage Routes (Photos, Videos, Voice Notes, Documents)
  // =========================================================================
  const MediaUploadSchema = z.object({
    fileName: z.string().trim().min(1).max(160),
    mimeType: z.string().trim().min(3).max(120),
    base64: z.string().min(4).max(24_000_000),
    folder: z.enum(['posts', 'stories', 'messages', 'avatars', 'covers', 'ai']).optional().default('posts'),
    ownerId: z.string().trim().max(128).optional(),
  });

  const SAFE_MEDIA_MIME = /^(image\/(jpeg|jpg|png|webp|gif)|video\/(mp4|webm|quicktime)|audio\/(webm|ogg|mpeg|mp3|wav|mp4|aac)|application\/(pdf|msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|presentationml\.presentation)|vnd\.ms-powerpoint)|text\/plain)$/i;

  app.post('/api/media/upload', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 40)) {
      return res.status(429).json({ error: 'Upload rate limit reached. Please wait a moment.' });
    }
    const parsed = MediaUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid media upload payload.' });
    }
    const { fileName, mimeType, base64, folder, ownerId } = parsed.data;
    if (!SAFE_MEDIA_MIME.test(mimeType)) {
      return res.status(400).json({ error: `Unsupported media format: ${mimeType}` });
    }

    const stripped = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
    const buf = Buffer.from(stripped, 'base64');
    if (buf.length === 0 || buf.length > 18 * 1024 * 1024) {
      return res.status(413).json({ error: 'Uploaded file must be between 1 byte and 18 MB.' });
    }

    const extMatch = fileName.match(/\.([a-zA-Z0-9]{1,8})$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'bin';
    const ownerSeg = (ownerId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'anon';
    const key = `${folder}/${ownerSeg}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const meta = objectStore.putObject(key, buf, mimeType);
    const integrity = objectStore.verifyIntegrity(meta.key);
    return res.status(201).json({
      ok: integrity.ok,
      key: meta.key,
      url: `/api/media/${meta.key}`,
      checksumSha256: meta.checksumSha256,
      sizeBytes: meta.sizeBytes,
      mimeType: meta.contentType,
    });
  });

  app.get('/api/media/upload/status/:uploadId', (req, res) => {
    const status = objectStore.getResumableUploadStatus(req.params.uploadId);
    if (!status) return res.status(404).json({ error: 'Upload session not found.' });
    return res.json({ ok: true, ...status });
  });

  app.get(/^\/api\/media\/(.+)$/, (req, res) => {
    const rawParam = (req.params as Record<string, string | string[]>)[0];
    const joinedKey = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam || '');
    try {
      const found = objectStore.getObject(joinedKey);
      if (!found) {
        return res.status(404).json({ error: 'Media asset not found.' });
      }
      const { data, meta } = found;
      const total = data.length;
      const rangeHeader = req.headers.range;
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Type', meta.contentType || 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const parts = rangeHeader.replace(/bytes=/, '').split('-');
        const start = Math.max(0, Number.parseInt(parts[0] || '0', 10));
        const end = parts[1] ? Math.min(total - 1, Number.parseInt(parts[1], 10)) : total - 1;
        if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        const chunk = data.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(chunk.length));
        res.end(chunk);
        return;
      }

      res.setHeader('Content-Length', String(total));
      res.end(data);
    } catch {
      return res.status(400).json({ error: 'Invalid media path.' });
    }
  });

  app.delete(/^\/api\/media\/(.+)$/, async (req, res) => {
    const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const rawParam = (req.params as Record<string, string | string[]>)[0];
    const joinedKey = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam || '');
    const parts = joinedKey.split('/');
    const keyOwner = parts[1];
    const isAuthorizedAdmin = ['facepoicampus@gmail.com', 'prosperirhebhude41@gmail.com'].includes(
      authCheck.user.email
    );
    if (keyOwner && keyOwner !== authCheck.user.uid && !isAuthorizedAdmin) {
      return res.status(403).json({ error: 'You do not have permission to delete this media asset.' });
    }
    try {
      const deleted = objectStore.deleteObject(joinedKey);
      return res.json({ ok: deleted });
    } catch {
      return res.status(400).json({ error: 'Invalid media key.' });
    }
  });

  // Resumable chunked uploads for interrupted photo/video uploads
  const ResumableInitSchema = z.object({
    fileName: z.string().trim().min(1).max(160),
    mimeType: z.string().trim().min(3).max(120),
    totalSizeBytes: z.number().int().min(1).max(18 * 1024 * 1024),
    totalChunks: z.number().int().min(1).max(200),
    folder: z.enum(['posts', 'stories', 'messages', 'avatars', 'covers', 'ai']).default('posts'),
    ownerId: z.string().trim().max(80).optional(),
  });

  app.post('/api/media/upload/init', (req, res) => {
    const parsed = ResumableInitSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid resumable upload init payload.' });
    }
    const { fileName, mimeType, totalSizeBytes, totalChunks, folder, ownerId } = parsed.data;
    if (!SAFE_MEDIA_MIME.test(mimeType)) {
      return res.status(400).json({ error: `Unsupported media format: ${mimeType}` });
    }
    const extMatch = fileName.match(/\.([a-zA-Z0-9]{1,8})$/);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'bin';
    const ownerSeg = (ownerId || 'anon').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'anon';
    const key = `${folder}/${ownerSeg}/${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const session = objectStore.initResumableUpload({
      key,
      contentType: mimeType,
      totalChunks,
      totalSizeBytes,
      ownerId: ownerSeg,
    });
    return res.status(201).json({ ok: true, ...session, key });
  });

  app.post('/api/media/upload/chunk', (req, res) => {
    const { uploadId, chunkIndex, base64 } = req.body || {};
    if (typeof uploadId !== 'string' || typeof chunkIndex !== 'number' || typeof base64 !== 'string') {
      return res.status(400).json({ error: 'uploadId, chunkIndex, and base64 chunk data are required.' });
    }
    try {
      const stripped = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
      const buf = Buffer.from(stripped, 'base64');
      if (buf.length === 0 || buf.length > 4 * 1024 * 1024) {
        return res.status(413).json({ error: 'Chunk must be between 1 byte and 4 MB.' });
      }
      const status = objectStore.putUploadChunk(uploadId, chunkIndex, buf);
      return res.json(status);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Chunk upload failed.' });
    }
  });

  app.post('/api/media/upload/complete', (req, res) => {
    const { uploadId } = req.body || {};
    if (typeof uploadId !== 'string' || !uploadId.trim()) {
      return res.status(400).json({ error: 'uploadId is required.' });
    }
    try {
      const meta = objectStore.completeResumableUpload(uploadId);
      const integrity = objectStore.verifyIntegrity(meta.key);
      return res.status(201).json({
        ok: integrity.ok,
        key: meta.key,
        url: `/api/media/${meta.key}`,
        checksumSha256: meta.checksumSha256,
        sizeBytes: meta.sizeBytes,
        mimeType: meta.contentType,
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not finalize upload.' });
    }
  });

  // Public sanitized service-isolation & AI availability endpoints (ZERO vendor names or secrets)
  app.get('/api/system/service-status', (_req, res) => {
    res.json(
      selfHealingEngine.getPublicServicesStatus({
        engine,
        storage: objectStore,
        database: partitionedDb,
        realtime: realtimeGateway,
        effectiveEnv: getEffectiveEnv(),
      })
    );
  });

  app.get('/api/ai/status', (_req, res) => {
    res.json(selfHealingEngine.getPublicAiStatus(engine));
  });

  app.get('/api/realtime/presence', (req, res) => {
    const viewerId = typeof req.query.viewerId === 'string' ? req.query.viewerId : null;
    const rawIds = typeof req.query.userIds === 'string' ? req.query.userIds : '';
    const requestedIds = rawIds ? rawIds.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const presenceMap =
      requestedIds.length > 0 ? presenceManager.queryManyForViewer(requestedIds, viewerId) : undefined;
    return res.json({
      ok: true,
      onlineUserIds: presenceManager.getOnlineUserIds(),
      ...(presenceMap ? { presenceMap } : {}),
    });
  });

  app.post('/api/presence/heartbeat', (req, res) => {
    const { userId, sessionId, deviceLabel } = req.body || {};
    if (typeof userId !== 'string' || !userId.trim() || typeof sessionId !== 'string' || !sessionId.trim()) {
      return res.status(400).json({ error: 'userId and sessionId are required.' });
    }
    const out = presenceManager.touchSession({
      userId: userId.trim().slice(0, 128),
      sessionId: sessionId.trim().slice(0, 128),
      deviceLabel: typeof deviceLabel === 'string' ? deviceLabel.slice(0, 64) : undefined,
    });
    return res.json({ ok: true, ...out, ttlMs: presenceManager.heartbeatTtlMs });
  });

  app.post('/api/presence/disconnect', (req, res) => {
    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }
    const { sessionId } = body || {};
    if (typeof sessionId !== 'string' || !sessionId.trim()) {
      return res.status(400).json({ error: 'sessionId is required.' });
    }
    const out = presenceManager.disconnectSession(sessionId.trim().slice(0, 128));
    return res.json({ ok: true, ...out });
  });

  app.post('/api/presence/query', (req, res) => {
    const { viewerUserId, targetUserIds } = req.body || {};
    const ids = Array.isArray(targetUserIds) ? targetUserIds.map(String).slice(0, 250) : [];
    const viewer = typeof viewerUserId === 'string' && viewerUserId.trim() ? viewerUserId.trim() : null;
    const presenceMap = presenceManager.queryManyForViewer(ids, viewer);
    return res.json({ ok: true, presenceMap });
  });

  app.get('/api/presence/privacy/:uid', (req, res) => {
    const privacy = presenceManager.getPrivacy(req.params.uid);
    return res.json({ ok: true, privacy });
  });

  app.post('/api/presence/privacy', async (req, res) => {
    const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const PrivacySchema = z.object({
      activeStatusEnabled: z.boolean().optional(),
      onlineVisibility: z.enum(['everyone', 'followers', 'contacts', 'nobody']).optional(),
      lastActiveVisibility: z.enum(['everyone', 'followers', 'contacts', 'nobody']).optional(),
    });
    const parsed = PrivacySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid privacy settings payload.' });
    }
    const next = presenceManager.setPrivacy(authCheck.user.uid, parsed.data);
    return res.json({ ok: true, privacy: next });
  });

  app.post('/api/presence/block', async (req, res) => {
    const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
    if (!authCheck.ok) {
      return res.status(authCheck.status).json({ error: authCheck.error });
    }
    const { targetUserId, blocked } = req.body || {};
    if (typeof targetUserId !== 'string' || !targetUserId.trim() || typeof blocked !== 'boolean') {
      return res.status(400).json({ error: 'targetUserId and boolean blocked are required.' });
    }
    presenceManager.setBlockedStatus(authCheck.user.uid, targetUserId.trim().slice(0, 128), blocked);
    return res.json({ ok: true });
  });

  app.post('/api/presence/edges', (req, res) => {
    const { userId, followingIds, contactIds } = req.body || {};
    if (typeof userId !== 'string' || !userId.trim()) {
      return res.status(400).json({ error: 'userId is required.' });
    }
    const cleanUid = userId.trim().slice(0, 128);
    if (Array.isArray(followingIds)) {
      for (const fid of followingIds.slice(0, 300)) {
        if (typeof fid === 'string' && fid.trim()) {
          presenceManager.recordFollowEdge(cleanUid, fid.trim().slice(0, 128), true);
        }
      }
    }
    if (Array.isArray(contactIds)) {
      for (const cid of contactIds.slice(0, 300)) {
        if (typeof cid === 'string' && cid.trim()) {
          presenceManager.recordContactPair(cleanUid, cid.trim().slice(0, 128));
        }
      }
    }
    return res.json({ ok: true });
  });

  app.get('/api/presence/stats', (_req, res) => {
    return res.json({ ok: true, ...presenceManager.getSnapshot() });
  });

  // =========================================================================
  // Streaming FACEPOI Campus AI & Persistent AI Conversations
  // =========================================================================
  const StreamAssistSchema = AssistSchema.extend({
    prompt: z.string().trim().min(1).max(6000),
    imageBase64: z.string().max(8_000_000).optional(),
    imageMimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']).optional(),
    docText: z.string().max(24_000).optional(),
  });

  app.post('/api/ai/assist/stream', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip, 30)) {
      return res.status(429).json({ error: 'Please wait a moment before sending another question to FACEPOI Campus AI.' });
    }
    const parsed = StreamAssistSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a valid message or attachment for FACEPOI Campus AI.' });
    }

    const { prompt, mode, history, universityName, faculty, imageBase64, imageMimeType, docText } = parsed.data;
    const historySnippet = history
      .slice(-10)
      .map((h) => `${h.role === 'user' ? 'Student' : 'FACEPOI Campus AI'}: ${h.text}`)
      .join('\n');
    const docSection = docText?.trim()
      ? `\n\nAttached study document content:\n"""\n${docText.trim().slice(0, 18_000)}\n"""\n`
      : '';
    const composedPrompt = historySnippet
      ? `Recent conversation:\n${historySnippet}${docSection}\n\nStudent request: ${prompt}`
      : `${docSection}${prompt}`.trim();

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

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const writeEvent = (eventName: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    runtimeStats.aiRequestsTotal += 1;
    const studentKey = String(req.body?.studentId || req.ip || 'anon');
    const slot = await selfHealingEngine.acquireAiSlot(studentKey, controller.signal);
    if (!slot.ok) {
      writeEvent('error', {
        error: slot.message,
        retryAfterSec: slot.retryAfterSec,
      });
      if (!res.writableEnded) res.end();
      return;
    }

    try {
      const strippedImg = imageBase64
        ? (imageBase64.includes(',') ? imageBase64.slice(imageBase64.indexOf(',') + 1) : imageBase64)
        : undefined;

      try {
        const streamed = await executeGeminiStreamingAi({
          env: getEffectiveEnv(),
          prompt: composedPrompt,
          systemInstruction,
          imageBase64: strippedImg,
          imageMimeType,
          signal: controller.signal,
          onToken: (token) => {
            writeEvent('delta', { token });
          },
        });
        engine.markSuccess('gemini-llm', streamed.latencyMs, { isProbe: false });
        runtimeStats.aiRequestsSucceeded += 1;
        runtimeStats.lastAiLatencyMs = streamed.latencyMs;
        runtimeStats.lastProviderUsed = 'FACEPOI Primary AI';
        runtimeStats.lastAiError = null;
        selfHealingEngine.resolveOpenIncidentsForCategory('ai', 'Primary AI request succeeded.');
        writeEvent('done', { reply: streamed.text, assistant: 'FACEPOI Campus AI', mode });
        res.end();
        return;
      } catch (primaryErr) {
        if (controller.signal.aborted || (primaryErr instanceof Error && primaryErr.message === 'ABORTED')) {
          res.end();
          return;
        }
        selfHealingEngine.recordIncident({
          service: 'ai',
          category: 'ai',
          severity: 'warning',
          status: 'recovering',
          providerId: 'gemini-llm',
          summary: 'Primary AI request failed; attempting automatic compatible failover.',
        });
        // Failover through non-streaming AI providers if primary streaming failed (text-only fallback)
        const dedup = engine.dedupKey(`stream_fb::${mode}::${universityName}::${composedPrompt.slice(0, 500)}`);
        const outcome = await executeWithFailover<{ reply: string; mode: string }>(engine, {
          category: 'ai_llm',
          capabilityPool: 'ai_llm',
          idempotent: true,
          operationName: `assist_stream_fallback:${mode}`,
          payloadHash: dedup,
          filterCandidate: (p) => p.id !== 'gemini-llm' && Boolean(PROVIDER_ADAPTERS[p.id]?.executeAi),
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
          const words = outcome.result.reply.split(/(\s+)/);
          for (let i = 0; i < words.length; i += 6) {
            if (controller.signal.aborted) break;
            writeEvent('delta', { token: words.slice(i, i + 6).join('') });
          }
          runtimeStats.aiRequestsSucceeded += 1;
          selfHealingEngine.resolveOpenIncidentsForCategory('ai', 'Failover AI completed request.');
          writeEvent('done', { reply: outcome.result.reply, assistant: 'FACEPOI Campus AI', mode });
          res.end();
          return;
        }
        throw primaryErr;
      }
    } catch {
      if (!controller.signal.aborted) {
        runtimeStats.aiRequestsFailed += 1;
        writeEvent('error', {
          error: 'FACEPOI Campus AI is temporarily unavailable. Your conversation history is preserved and all other campus features remain online.',
        });
      }
      if (!res.writableEnded) res.end();
    } finally {
      slot.release();
    }
  });

  app.get('/api/ai/conversations/:uid', (req, res) => {
    const uid = req.params.uid;
    return res.json({ ok: true, conversations: socialStore.listAiConversations(uid) });
  });

  app.post('/api/ai/conversations', (req, res) => {
    const conv = req.body;
    if (!conv || typeof conv.id !== 'string' || typeof conv.ownerId !== 'string') {
      return res.status(400).json({ error: 'Invalid AI conversation payload.' });
    }
    const saved = socialStore.upsertAiConversation(conv);
    return res.json({ ok: true, conversation: saved });
  });

  app.delete('/api/ai/conversations/:convId', (req, res) => {
    const ownerId = String(req.query.ownerId || req.body?.ownerId || '').trim();
    if (!ownerId) return res.status(400).json({ error: 'ownerId required.' });
    const deleted = socialStore.deleteAiConversation(req.params.convId, ownerId);
    return res.json({ ok: deleted });
  });

  // =========================================================================
  // Dual-Layer Real-Time Social Sync (Stories, Posts, Drafts, Messages)
  // =========================================================================
  // --- Stories ---
  app.get('/api/social/stories', (req, res) => {
    const universityId = req.query.universityId ? String(req.query.universityId) : undefined;
    return res.json({ ok: true, stories: socialStore.listActiveStories(universityId) });
  });

  app.post('/api/social/stories', (req, res) => {
    const body = req.body;
    if (!body?.authorId || !body?.caption || !body?.universityId) {
      return res.status(400).json({ error: 'authorId, universityId, and caption are required.' });
    }
    const nowIso = new Date().toISOString();
    const story = socialStore.upsertStory({
      id: body.id || `story_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      authorId: String(body.authorId),
      authorName: String(body.authorName || 'Student'),
      authorHandle: body.authorHandle ? String(body.authorHandle) : undefined,
      authorAvatar: body.authorAvatar ? String(body.authorAvatar) : undefined,
      universityId: String(body.universityId),
      caption: String(body.caption).slice(0, 600),
      mediaDataUrl: body.mediaDataUrl,
      mediaUrl: body.mediaUrl,
      mediaType: body.mediaType || (body.mediaUrl || body.mediaDataUrl ? 'image' : 'text'),
      accentTheme: body.accentTheme || 'blue',
      visibility: body.visibility || 'public',
      viewerIds: Array.isArray(body.viewerIds) ? body.viewerIds : [],
      viewsCount: Number(body.viewsCount || 0),
      reactions: body.reactions || {},
      repliesCount: Number(body.repliesCount || 0),
      createdAt: body.createdAt || nowIso,
      expiresAt: body.expiresAt || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    });
    realtimeGateway.broadcastAll({ type: 'story_update', action: 'upsert', story });
    return res.status(201).json({ ok: true, story });
  });

  app.post('/api/social/stories/:id/view', (req, res) => {
    const viewerId = String(req.body?.viewerId || '').trim();
    if (!viewerId) return res.status(400).json({ error: 'viewerId required.' });
    const story = socialStore.recordStoryView(req.params.id, viewerId);
    if (!story) return res.status(404).json({ error: 'Story not found.' });
    realtimeGateway.broadcastAll({ type: 'story_update', action: 'upsert', story });
    return res.json({ ok: true, story });
  });

  app.post('/api/social/stories/:id/react', (req, res) => {
    const uid = String(req.body?.uid || '').trim();
    const emoji = String(req.body?.emoji || '').trim();
    if (!uid || !emoji) return res.status(400).json({ error: 'uid and emoji required.' });
    const story = socialStore.reactToStory(req.params.id, emoji, uid);
    if (!story) return res.status(404).json({ error: 'Story not found.' });
    realtimeGateway.broadcastAll({ type: 'story_update', action: 'upsert', story });
    return res.json({ ok: true, story });
  });

  app.post('/api/social/stories/:id/reply', (req, res) => {
    const story = socialStore.incrementStoryReplies(req.params.id);
    if (!story) return res.status(404).json({ error: 'Story not found.' });
    realtimeGateway.broadcastAll({ type: 'story_update', action: 'upsert', story });
    return res.json({ ok: true, story });
  });

  app.delete('/api/social/stories/:id', (req, res) => {
    const uid = String(req.query.uid || req.body?.uid || '').trim();
    const isAdminFlag = req.query.isAdmin === 'true' || req.body?.isAdmin === true;
    const ok = socialStore.deleteStory(req.params.id, uid, isAdminFlag);
    if (ok) realtimeGateway.broadcastAll({ type: 'story_update', action: 'delete', storyId: req.params.id });
    return res.json({ ok });
  });

  // --- Posts & Drafts ---
  app.get('/api/social/posts', (_req, res) => {
    return res.json({ ok: true, posts: socialStore.listPosts() });
  });

  app.post('/api/social/posts', (req, res) => {
    const body = req.body;
    if (!body?.authorId || !body?.universityId) {
      return res.status(400).json({ error: 'authorId and universityId are required.' });
    }
    const post = socialStore.upsertPost({
      ...body,
      id: body.id || `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: body.createdAt || new Date().toISOString(),
    });
    realtimeGateway.broadcastAll({ type: 'post_update', action: 'upsert', post });
    return res.status(201).json({ ok: true, post });
  });

  app.patch('/api/social/posts/:id', (req, res) => {
    const uid = String(req.body?.uid || req.body?.authorId || '').trim();
    const isAdminFlag = req.body?.isAdmin === true;
    const patch = { ...req.body };
    delete patch.uid;
    delete patch.isAdmin;
    const post = socialStore.updatePost(req.params.id, uid, patch, isAdminFlag);
    if (!post) return res.status(404).json({ error: 'Post not found or permission denied.' });
    realtimeGateway.broadcastAll({ type: 'post_update', action: 'upsert', post });
    return res.json({ ok: true, post });
  });

  app.post('/api/social/posts/:id/vote', (req, res) => {
    const uid = String(req.body?.uid || '').trim();
    const optionId = String(req.body?.optionId || '').trim();
    if (!uid || !optionId) return res.status(400).json({ error: 'uid and optionId required.' });
    const post = socialStore.votePostPoll(req.params.id, optionId, uid);
    if (!post) return res.status(404).json({ error: 'Poll post not found.' });
    realtimeGateway.broadcastAll({ type: 'post_update', action: 'upsert', post });
    return res.json({ ok: true, post });
  });

  app.post('/api/social/posts/:id/action', (req, res) => {
    const uid = String(req.body?.uid || '').trim();
    const action = req.body?.action as 'like' | 'repost' | 'bookmark';
    if (!uid || !['like', 'repost', 'bookmark'].includes(action)) {
      return res.status(400).json({ error: 'Invalid post action.' });
    }
    const post = socialStore.togglePostAction(req.params.id, uid, action);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    realtimeGateway.broadcastAll({ type: 'post_update', action: 'upsert', post });
    return res.json({ ok: true, post });
  });

  app.get('/api/social/posts/:id/comments', (req, res) => {
    return res.json({ ok: true, comments: socialStore.getPostComments(req.params.id) });
  });

  app.post('/api/social/posts/:id/comments', (req, res) => {
    const c = req.body;
    if (!c?.authorId || !c?.body) return res.status(400).json({ error: 'authorId and body required.' });
    const comment = {
      id: c.id || `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      authorId: String(c.authorId),
      authorName: String(c.authorName || 'Student'),
      authorHandle: c.authorHandle,
      authorAvatar: c.authorAvatar,
      universityShortName: String(c.universityShortName || 'CAMPUS'),
      body: String(c.body),
      verified: Boolean(c.verified),
      createdAt: c.createdAt || new Date().toISOString(),
    };
    const comments = socialStore.addPostComment(req.params.id, comment);
    realtimeGateway.broadcastAll({ type: 'post_comment', postId: req.params.id, comment, commentsCount: comments.length });
    return res.status(201).json({ ok: true, comment, comments });
  });

  app.delete('/api/social/posts/:id', (req, res) => {
    const uid = String(req.query.uid || req.body?.uid || '').trim();
    const isAdminFlag = req.query.isAdmin === 'true' || req.body?.isAdmin === true;
    const ok = socialStore.deletePost(req.params.id, uid, isAdminFlag);
    if (ok) realtimeGateway.broadcastAll({ type: 'post_update', action: 'delete', postId: req.params.id });
    return res.json({ ok });
  });

  app.get('/api/social/drafts/:uid', (req, res) => {
    return res.json({ ok: true, drafts: socialStore.listDrafts(req.params.uid) });
  });

  app.post('/api/social/drafts', (req, res) => {
    const d = req.body;
    if (!d?.ownerId || !d?.universityId) return res.status(400).json({ error: 'ownerId and universityId required.' });
    const draft = socialStore.saveDraft({
      ...d,
      id: d.id || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      updatedAt: new Date().toISOString(),
    });
    return res.json({ ok: true, draft });
  });

  app.delete('/api/social/drafts/:id', (req, res) => {
    const uid = String(req.query.uid || req.body?.uid || '').trim();
    const ok = socialStore.deleteDraft(req.params.id, uid);
    return res.json({ ok });
  });

  // --- Threads & Messages ---
  const broadcastSanitizedThreadEvent = (
    threadId: string,
    targetUserIds: string[],
    buildPayload: (participantUid: string, sanitizedThread: ChatThread) => Record<string, unknown>
  ) => {
    for (const targetUid of Array.from(new Set(targetUserIds))) {
      const userThread = socialStore.getThreadForUser(threadId, targetUid);
      if (!userThread) continue;
      realtimeGateway.broadcastToUsers([targetUid], buildPayload(targetUid, userThread));
    }
  };

  app.get('/api/social/threads/:uid', async (req, res) => {
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      if (authCheck.user.uid !== req.params.uid) {
        return res.status(403).json({ error: 'Cannot access another user\'s conversations.' });
      }
    }
    return res.json({ ok: true, threads: socialStore.listThreadsForUser(req.params.uid) });
  });

  app.post('/api/social/threads', (req, res) => {
    const t = req.body;
    if (!t?.title || !Array.isArray(t.participantIds) || t.participantIds.length === 0) {
      return res.status(400).json({ error: 'title and participantIds required.' });
    }
    const thread = socialStore.upsertThread({
      id: t.id || `thr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      participantIds: t.participantIds,
      title: String(t.title),
      subtitle: t.subtitle,
      universityId: String(t.universityId || 'aau-ekpoma'),
      isGroup: Boolean(t.isGroup),
      lastMessage: t.lastMessage || 'Conversation started',
      lastMessageSenderId: t.lastMessageSenderId,
      unreadCounts: t.unreadCounts || {},
      archivedBy: t.archivedBy || [],
      mutedBy: t.mutedBy || [],
      blockedBy: t.blockedBy || [],
      pinnedMessageIds: t.pinnedMessageIds || [],
      updatedAt: t.updatedAt || new Date().toISOString(),
    });
    broadcastSanitizedThreadEvent(thread.id, thread.participantIds, (_pid, userThread) => ({
      type: 'thread_update',
      thread: userThread,
    }));
    return res.status(201).json({ ok: true, thread });
  });

  app.patch('/api/social/threads/:id', async (req, res) => {
    let uid = String(req.body?.uid || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      uid = authCheck.user.uid;
    }
    const { archive, mute, block, title } = req.body || {};
    if (!uid) return res.status(400).json({ error: 'uid required.' });
    const thread = socialStore.updateThreadMeta(req.params.id, uid, (curr) => {
      const toggleArr = (arr: string[] | undefined, flag: boolean | undefined) => {
        if (typeof flag !== 'boolean') return arr || [];
        const set = new Set(arr || []);
        if (flag) set.add(uid);
        else set.delete(uid);
        return Array.from(set);
      };
      return {
        ...curr,
        ...(typeof title === 'string' && title.trim() ? { title: title.trim() } : {}),
        archivedBy: toggleArr(curr.archivedBy, archive),
        mutedBy: toggleArr(curr.mutedBy, mute),
        blockedBy: toggleArr(curr.blockedBy, block),
      };
    });
    if (!thread) return res.status(404).json({ error: 'Thread not found.' });
    broadcastSanitizedThreadEvent(thread.id, thread.participantIds, (_pid, userThread) => ({
      type: 'thread_update',
      thread: userThread,
    }));
    return res.json({ ok: true, thread });
  });

  app.post('/api/social/threads/:id/read', async (req, res) => {
    let uid = String(req.body?.uid || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      uid = authCheck.user.uid;
    }
    if (!uid) return res.status(400).json({ error: 'uid required.' });
    const thread = socialStore.markThreadRead(req.params.id, uid);
    if (!thread) return res.status(404).json({ error: 'Thread not found.' });
    broadcastSanitizedThreadEvent(thread.id, thread.participantIds, (_pid, userThread) => ({
      type: 'thread_update',
      thread: userThread,
    }));
    return res.json({ ok: true, thread });
  });

  app.post('/api/social/threads/:id/messages', async (req, res) => {
    const m = req.body;
    let senderId = String(m?.senderId || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      senderId = authCheck.user.uid;
    }
    if (!senderId || (!m?.body && !m?.mediaUrl && !m?.mediaDataUrl)) {
      return res.status(400).json({ error: 'senderId and message content required.' });
    }
    const out = socialStore.sendMessage(req.params.id, {
      id: m.id || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      senderId,
      senderName: String(m.senderName || 'Student'),
      senderAvatar: m.senderAvatar,
      body: String(m.body || ''),
      mediaDataUrl: m.mediaDataUrl,
      mediaUrl: m.mediaUrl,
      mediaType: m.mediaType,
      fileName: m.fileName,
      mimeType: m.mimeType,
      durationSec: m.durationSec,
      replyTo: m.replyTo,
      forwardedFrom: m.forwardedFrom,
      createdAt: m.createdAt || new Date().toISOString(),
    });
    if (!out) return res.status(404).json({ error: 'Thread not found or not a participant.' });
    broadcastSanitizedThreadEvent(req.params.id, out.thread.participantIds, (_pid, userThread) => ({
      type: 'chat_message',
      threadId: req.params.id,
      thread: userThread,
      message: out.message,
    }));
    return res.status(201).json({ ok: true, ...out });
  });

  app.patch('/api/social/threads/:id/messages/:msgId', async (req, res) => {
    let uid = String(req.body?.uid || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      uid = authCheck.user.uid;
    }
    const nextBody = String(req.body?.body || '').trim();
    if (!uid || !nextBody) return res.status(400).json({ error: 'uid and body required.' });
    const msg = socialStore.editMessage(req.params.id, req.params.msgId, uid, nextBody);
    if (!msg) return res.status(404).json({ error: 'Message not editable.' });
    const participants = socialStore.getThreadParticipants(req.params.id);
    if (participants.length > 0) {
      broadcastSanitizedThreadEvent(req.params.id, participants, (_pid, userThread) => ({
        type: 'chat_message_update',
        threadId: req.params.id,
        message: msg,
        thread: userThread,
      }));
    }
    return res.json({ ok: true, message: msg });
  });

  app.delete('/api/social/threads/:id/messages/:msgId', async (req, res) => {
    let uid = String(req.query.uid || req.body?.uid || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      uid = authCheck.user.uid;
    }
    const rawScope = String(req.query.scope || req.body?.scope || 'me').trim().toLowerCase();
    if (rawScope !== 'me' && rawScope !== 'everyone') {
      return res.status(400).json({ error: 'Invalid deletion scope. Use "me" or "everyone".' });
    }
    const scope: 'me' | 'everyone' = rawScope;
    if (!uid) return res.status(400).json({ error: 'uid required.' });

    const delRes = socialStore.deleteMessage(req.params.id, req.params.msgId, uid, scope);
    if (!delRes.ok) {
      const status = delRes.code === 'not_found' ? 404 : 403;
      return res.status(status).json({ error: delRes.error, code: delRes.code });
    }

    const { message: msg, participantIds, mediaKeyToDelete, alreadyDeleted } = delRes;

    // Permanent attachment cleanup when media is no longer referenced anywhere
    let attachmentCleanup: 'deleted' | 'retained_referenced' | 'not_applicable' | 'missing_or_already_deleted' = 'not_applicable';
    if (scope === 'everyone' && mediaKeyToDelete) {
      if (socialStore.isAttachmentReferencedElsewhere(mediaKeyToDelete, req.params.msgId)) {
        attachmentCleanup = 'retained_referenced';
      } else {
        const cleanKey = mediaKeyToDelete.split('?')[0].replace(/^\/+api\/media\/+/, '').replace(/^\/+/, '');
        try {
          const removed = objectStore.deleteObject(cleanKey);
          attachmentCleanup = removed ? 'deleted' : 'missing_or_already_deleted';
          if (removed) {
            console.log('[Media Cleanup] Permanently deleted unreferenced message attachment:', cleanKey);
          }
        } catch (mediaErr) {
          console.warn('[Media Cleanup] Failed deleting object:', cleanKey, mediaErr);
          attachmentCleanup = 'missing_or_already_deleted';
        }
      }
    }

    // Redact notification previews for deleted-for-everyone messages
    const notificationsRedacted =
      scope === 'everyone'
        ? notificationEngine.redactNotificationsForDeletedMessage(req.params.msgId, req.params.id)
        : 0;

    // Broadcast per-participant sanitized deletion event (never leak caller's deletedFor list to others)
    const targets = scope === 'everyone' ? participantIds : [uid];
    broadcastSanitizedThreadEvent(req.params.id, targets, (_pid, userThread) => ({
      type: 'chat_message_delete',
      threadId: req.params.id,
      messageId: req.params.msgId,
      scope,
      message: msg,
      thread: userThread,
      deletedBy: uid,
      ts: Date.now(),
    }));

    return res.json({
      ok: true,
      message: msg,
      scope,
      alreadyDeleted,
      attachmentCleanup,
      notificationsRedacted,
      thread: socialStore.getThreadForUser(req.params.id, uid),
    });
  });

  app.post('/api/admin/messages/repair', requireAdmin, (_req, res) => {
    const result = socialStore.repairOrphanedThreads();
    return res.json({ ok: true, ...result });
  });

  app.post('/api/social/threads/:id/messages/:msgId/react', async (req, res) => {
    let uid = String(req.body?.uid || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      uid = authCheck.user.uid;
    }
    const emoji = String(req.body?.emoji || '').trim();
    if (!uid || !emoji) return res.status(400).json({ error: 'uid and emoji required.' });
    const msg = socialStore.reactToMessage(req.params.id, req.params.msgId, uid, emoji);
    if (!msg) return res.status(404).json({ error: 'Message not found.' });
    const participants = socialStore.getThreadParticipants(req.params.id);
    if (participants.length > 0) {
      broadcastSanitizedThreadEvent(req.params.id, participants, (_pid, userThread) => ({
        type: 'chat_message_update',
        threadId: req.params.id,
        message: msg,
        thread: userThread,
      }));
    }
    return res.json({ ok: true, message: msg });
  });

  app.post('/api/social/threads/:id/messages/:msgId/pin', async (req, res) => {
    let uid = String(req.body?.uid || '').trim();
    if (req.headers.authorization) {
      const authCheck = await verifyFirebaseUserBearer(req.headers.authorization);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ error: authCheck.error });
      }
      uid = authCheck.user.uid;
    }
    if (!uid) return res.status(400).json({ error: 'uid required.' });
    const out = socialStore.togglePinMessage(req.params.id, req.params.msgId, uid);
    if (!out) return res.status(404).json({ error: 'Message not found.' });
    broadcastSanitizedThreadEvent(req.params.id, out.thread.participantIds, (_pid, userThread) => ({
      type: 'chat_message_update',
      threadId: req.params.id,
      message: out.message,
      thread: userThread,
    }));
    return res.json({ ok: true, ...out });
  });

  // =========================================================================
  // Phase 7: Real Capacity Engineering, Distributed Infrastructure & Load Testing
  // =========================================================================
  const buildLiveOverview = () => {
    const effectiveEnv = getEffectiveEnv();
    const counts = studentStore.getCounts();
    return buildCapacityOverview({
      effectiveEnv,
      storage: objectStore.getCapacitySnapshot(effectiveEnv),
      database: partitionedDb.getSnapshot(),
      realtime: realtimeGateway.getSnapshot(effectiveEnv),
      gateway: apiGateway.getMetricsSnapshot(),
      engine,
      registeredLocalProfiles: counts.registeredProfiles,
      verifiedStudents: counts.verifiedStudents,
      lastLoadTestReport: loadTestManager.getStatus().lastReport,
      firestoreDatabaseId: FIRESTORE_DATABASE_ID,
    });
  };

  app.get('/api/capacity/overview', requireAdmin, (_req, res) => {
    res.json(buildLiveOverview());
  });

  app.get('/api/capacity/report', requireAdmin, (_req, res) => {
    const overview = buildLiveOverview();
    res.json({
      overview,
      report: generateFinalCapacityReport(overview),
    });
  });

  app.post('/api/capacity/backup', requireAdmin, (_req, res) => {
    const backup = partitionedDb.createVerifiedBackup();
    const verification = partitionedDb.verifyBackupIntegrity(backup.backupId);
    res.json({
      ok: backup.integrityVerified && verification.ok,
      backup,
      verification,
      database: partitionedDb.getSnapshot(),
    });
  });

  // =========================================================================
  // Admin-Only Self-Healing, High-Availability & Verified Restore Control Plane
  // =========================================================================
  app.get('/api/admin/resilience/overview', requireAdmin, (_req, res) => {
    const counts = studentStore.getCounts();
    const lastReport = loadTestManager.getStatus().lastReport;
    res.json(
      selfHealingEngine.getAdminOverview({
        engine,
        storage: objectStore,
        database: partitionedDb,
        realtime: realtimeGateway,
        gateway: apiGateway,
        effectiveEnv: getEffectiveEnv(),
        registeredProfiles: counts.registeredProfiles,
        verifiedConcurrentUsers: lastReport ? lastReport.maxPassedConcurrency : 0,
      })
    );
  });

  app.post('/api/admin/resilience/recover', requireAdmin, async (_req, res) => {
    const t0 = performance.now();
    try {
      const cycle = await runBackgroundRecoveryCycle(engine, runLiveProbe, { maxProbes: 12 });
      const recoveredIds = Array.from(new Set([...(cycle.renewedIds || []), ...(cycle.restoredIds || [])]));
      selfHealingEngine.markRecoveryCycle(performance.now() - t0, recoveredIds);
      const counts = studentStore.getCounts();
      const lastReport = loadTestManager.getStatus().lastReport;
      return res.json({
        ok: true,
        cycle,
        overview: selfHealingEngine.getAdminOverview({
          engine,
          storage: objectStore,
          database: partitionedDb,
          realtime: realtimeGateway,
          gateway: apiGateway,
          effectiveEnv: getEffectiveEnv(),
          registeredProfiles: counts.registeredProfiles,
          verifiedConcurrentUsers: lastReport ? lastReport.maxPassedConcurrency : 0,
        }),
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Recovery cycle failed.' });
    }
  });

  app.post('/api/admin/resilience/self-test', requireAdmin, (_req, res) => {
    const report = selfHealingEngine.runResilienceSelfTest({
      engine,
      database: partitionedDb,
      storage: objectStore,
    });
    res.json({ ok: report.allPassed, report });
  });

  app.get('/api/admin/resilience/backups', requireAdmin, (_req, res) => {
    res.json({ ok: true, backups: partitionedDb.listBackups() });
  });

  app.post('/api/admin/resilience/backup', requireAdmin, (_req, res) => {
    const backup = partitionedDb.createVerifiedBackup();
    const verification = partitionedDb.verifyBackupIntegrity(backup.backupId);
    selfHealingEngine.recordIncident({
      service: 'database',
      category: 'database',
      severity: backup.integrityVerified && verification.ok ? 'info' : 'critical',
      status: backup.integrityVerified && verification.ok ? 'resolved' : 'open',
      summary: `Backup ${backup.backupId} created (${backup.shardsCount} shards, ${Math.round(backup.totalBytes / 1024)} KB, verified=${verification.ok}).`,
      ...(backup.integrityVerified && verification.ok ? { resolvedAt: new Date().toISOString(), recoveryDurationMs: 0 } : {}),
    });
    res.json({ ok: backup.integrityVerified && verification.ok, backup, verification, backups: partitionedDb.listBackups() });
  });

  app.post('/api/admin/resilience/backup/:id/test-restore', requireAdmin, (req, res) => {
    const result = partitionedDb.testRestoreBackup(req.params.id);
    selfHealingEngine.recordIncident({
      service: 'database',
      category: 'database',
      severity: result.ok ? 'info' : 'critical',
      status: result.ok ? 'resolved' : 'open',
      summary: result.ok
        ? `Backup restore dry-run ${result.backupId} passed (${result.restoredShards} shards, ${result.totalRowsVerified} rows in ${result.restoreDurationMs}ms).`
        : `Backup restore dry-run ${result.backupId} failed: ${result.failedChecks.join('; ')}`,
      ...(result.ok ? { resolvedAt: new Date().toISOString(), recoveryDurationMs: result.restoreDurationMs } : {}),
    });
    res.json(result);
  });

  app.post('/api/capacity/storage/verify', requireAdmin, (_req, res) => {
    const result = objectStore.verifyAllStoredObjects();
    res.json({
      ok: result.failed === 0,
      result,
      storage: objectStore.getCapacitySnapshot(getEffectiveEnv()),
    });
  });

  app.get('/api/capacity/storage/objects', requireAdmin, (_req, res) => {
    res.json({
      objects: objectStore.listObjects(50),
      storage: objectStore.getCapacitySnapshot(getEffectiveEnv()),
    });
  });

  const PutStorageObjectSchema = z.object({
    key: z.string().trim().min(1).max(200),
    contentBase64: z.string().max(6_000_000),
    contentType: z.string().trim().max(100).optional().default('application/octet-stream'),
  });

  app.post('/api/capacity/storage/object', requireAdmin, (req, res) => {
    const parsed = PutStorageObjectSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid object upload payload.' });
    }
    try {
      const buf = Buffer.from(parsed.data.contentBase64, 'base64');
      if (buf.length > 4 * 1024 * 1024) {
        return res.status(413).json({ error: 'Object exceeds 4 MB safety limit.' });
      }
      const meta = objectStore.putObject(parsed.data.key, buf, parsed.data.contentType);
      const integrity = objectStore.verifyIntegrity(meta.key);
      return res.status(201).json({ ok: integrity.ok, meta, integrity });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Object write failed.' });
    }
  });

  app.get('/api/capacity/loadtest/status', requireAdmin, (_req, res) => {
    res.json(loadTestManager.getStatus());
  });

  app.post('/api/capacity/loadtest/run', requireAdmin, async (req, res) => {
    if (loadTestManager.getStatus().running) {
      return res.status(409).json({ error: 'Progressive load test is already in progress.' });
    }
    const maxStageRaw = Number(req.body?.maxStageConcurrency ?? 100_000);
    const maxStageConcurrency = Number.isFinite(maxStageRaw)
      ? Math.max(100, Math.min(100_000, maxStageRaw))
      : 100_000;
    try {
      const report = await loadTestManager.runProgressiveSuite({
        baseUrl: `http://127.0.0.1:${PORT}`,
        maxStageConcurrency,
        sampleTelemetry: () => {
          const snap = apiGateway.getMetricsSnapshot();
          return { cpuPct: snap.cpuUtilizationPct, memoryRssMb: snap.memoryRssMb };
        },
        cleanupSandbox: () => ({
          deletedObjects: objectStore.cleanupSandbox(),
          deletedDbRows: partitionedDb.cleanupSandboxRows(),
          deletedNotifications: notificationEngine.cleanupSandboxNotifications(),
        }),
      });
      const overview = buildLiveOverview();
      return res.json({
        ok: true,
        report,
        finalReport: generateFinalCapacityReport(overview),
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Load test run failed.' });
    }
  });

  // Strict sandbox-isolated load-test execution endpoint (gated by active ephemeral per-run token)
  const SandboxExecSchema = z.object({
    op: z.enum([
      'register',
      'login',
      'post_create',
      'photo_upload',
      'message_send',
      'notification_dispatch',
      'search_query',
      'db_read_write',
    ]),
    vuId: z.string().min(1).max(64),
    universityId: z.string().min(1).max(40),
    seq: z.number().int().min(0),
  });

  app.post('/api/loadtest/sandbox/exec', (req, res) => {
    const token = typeof req.headers['x-loadtest-token'] === 'string' ? req.headers['x-loadtest-token'] : '';
    if (!loadTestManager.isValidRunToken(token)) {
      return res.status(403).json({ error: 'Unauthorized or expired load-test sandbox execution token.' });
    }
    const parsed = SandboxExecSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid sandbox request payload.' });
    }
    const { op, vuId, universityId, seq } = parsed.data;
    const payloadHash = createHash('sha256').update(`${op}:${vuId}:${seq}`).digest('hex').slice(0, 16);

    if (op === 'photo_upload') {
      const objMeta = objectStore.putSandboxObject(`${vuId}_${seq}`, Buffer.from(`sandbox:${vuId}:${seq}`));
      const dbRes = partitionedDb.executeSandboxOp({ id: `${vuId}_${op}`, universityId, opType: op, payloadHash });
      return res.json({ ok: true, op, shardId: dbRes.shardId, bytes: objMeta.sizeBytes });
    }

    if (op === 'notification_dispatch') {
      const notif = notificationEngine.dispatchNotification({
        recipientId: `loadtest_sandbox_${vuId}`,
        eventType: 'system_general',
        title: 'Load Test Sandbox Notification',
        body: `Sandbox op ${seq}`,
        targetUniversityId: universityId,
      });
      return res.json({ ok: notif.ok, op });
    }

    if (op === 'search_query') {
      const { value: cachedProfiles } = apiGateway.getCachedOrCompute('public_profiles_list', 10_000, () =>
        studentStore.getAllPublicProfiles()
      );
      const qRes = partitionedDb.querySearchPartition(universityId, 'student', 10);
      return res.json({ ok: true, op, shardId: qRes.shardId, hits: qRes.rows.length, cachedProfiles: cachedProfiles.length });
    }

    if (op === 'login') {
      const { value: cachedProfiles, hit } = apiGateway.getCachedOrCompute('public_profiles_list', 10_000, () =>
        studentStore.getAllPublicProfiles()
      );
      const dbRes = partitionedDb.executeSandboxOp({ id: `${vuId}_login`, universityId, opType: op, payloadHash });
      return res.json({ ok: true, op, cacheHit: hit, shardId: dbRes.shardId, directorySize: cachedProfiles.length });
    }

    const dbRes = partitionedDb.executeSandboxOp({
      id: `${vuId}_${op}_${seq % 256}`,
      universityId,
      opType: op,
      payloadHash,
    });
    return res.json({ ok: true, op, shardId: dbRes.shardId, readHits: dbRes.readHits });
  });

  // Catch-all for any unmatched /api/* routes to guarantee JSON response and prevent HTML fallthrough
  app.all('/api/*', (req, res) => {
    res.status(404).json({ ok: false, error: `API endpoint not found: ${req.method} ${req.originalUrl}` });
  });

  // Global Express JSON error handling middleware
  app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(`[Server Error] ${req.method} ${req.originalUrl}:`, err);
    if (res.headersSent) return;
    res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Internal server error' });
  });

  if (!isProduction && options.viteMiddlewares) {
    app.use(options.viteMiddlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  let connTimer: NodeJS.Timeout | null = null;
  let probeTimer: NodeJS.Timeout | null = null;
  let renewalTimer: NodeJS.Timeout | null = null;

  return {
    app,
    realtimeGateway,
    isAiAvailable: () => engine.getEligibleAiProviders('ai_llm').length > 0,
    startBackgroundTasks: (httpServer: http.Server) => {
      connTimer = setInterval(() => {
        httpServer.getConnections((err, count) => {
          if (!err) {
            apiGateway.setActiveTcpConnections(count);
          }
        });
      }, 2000);
      connTimer.unref();

      // Run honest live probes against credentialed external adapters after startup (non-blocking)
      probeTimer = setTimeout(() => {
        runStartupProbes().catch(() => {});
      }, 400);
      probeTimer.unref();

      // Periodically evaluate quota renewals & failure cooldown recovery (runs independent of browser tabs)
      renewalTimer = setInterval(() => {
        const t0 = performance.now();
        runBackgroundRecoveryCycle(engine, runLiveProbe, { maxProbes: 8 })
          .then((cycle) => {
            const recovered = Array.from(new Set([...(cycle.renewedIds || []), ...(cycle.restoredIds || [])]));
            selfHealingEngine.markRecoveryCycle(performance.now() - t0, recovered);
          })
          .catch(() => {
            engine.checkRenewals();
          });
      }, 90_000);
      renewalTimer.unref();
    },
    stopBackgroundTasks: () => {
      if (connTimer) clearInterval(connTimer);
      if (probeTimer) clearTimeout(probeTimer);
      if (renewalTimer) clearInterval(renewalTimer);
    },
  };
}
