import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FlaskConical,
  Globe2,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  Upload,
  Zap,
} from 'lucide-react';
import type {
  OperationalStatusLabel,
  ProviderCategoryId,
  ProviderEntry,
  ProviderHostingType,
  ProviderStatus,
  RegionContinent,
  ResetSchedule,
  RotationEvent,
  ZeroCredentialClass,
} from '../lib/types';
import { MAX_PROVIDERS_PER_CATEGORY, PROVIDER_CATEGORIES } from '../lib/resourceRotation';
import { CapacityScalabilityView } from './CapacityScalabilityView';

interface RedactedCredentialSlot {
  envKey: string;
  configured: boolean;
  source: 'env' | 'vault' | 'none';
  updatedAt: string | null;
  updatedByEmail: string | null;
}

const HOSTING_TYPE_META: Record<ProviderHostingType, { label: string; style: string }> = {
  core_runtime: { label: 'Core Runtime', style: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' },
  hosted_free_recurring: { label: 'Hosted Free Recurring', style: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300' },
  public_keyless_service: { label: 'Public Keyless Service', style: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300' },
  auto_installable_oss: { label: 'Auto-Installable OSS Pkg', style: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300' },
  self_hosted_oss: { label: 'Self-Hosted OSS', style: 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300' },
  excluded: { label: 'Excluded', style: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400' },
};

interface ResourceManagerViewProps {
  isAdmin: boolean;
  getAdminToken: () => Promise<string | null>;
}

interface CategoryCoverageRow {
  id: ProviderCategoryId;
  label: string;
  targetMin: number;
  targetMax: number;
  rotationRule: 'stateless_failover' | 'replication_verified' | 'storage_checksummed';
  discoveredTotal: number;
  eligibleRecurringTotal: number;
  excludedTotal: number;
  implementedAdaptersTotal: number;
  liveConnectionsTotal: number;
  failoverReadyTotal: number;
  shortfallFrom100: number;
  exclusionReasonsSummary: string[];
}

interface StatusPayload {
  budgetPolicy: string;
  vaultPersistent?: boolean;
  credentialStatus?: Record<string, RedactedCredentialSlot[]>;
  phase2Summary?: {
    registeredTotal: number;
    coreRuntimeTotal: number;
    eligibleRecurringHostedTotal: number;
    publicKeylessTotal: number;
    autoInstallableOssTotal?: number;
    eligibleSelfHostedOssTotal: number;
    awaitingCredentialsTotal: number;
    authenticatedProvidersTotal: number;
    successfullyTestedTotal: number;
    operationalTotal: number;
    failedProbesTotal: number;
    confirmedMonthlyAllowancesTotal: number;
    dailyOrRollingQuotasTotal: number;
    paymentRequiredOrExcludedTotal: number;
    billingReviewFlaggedTotal: number;
  };
  phase3Summary?: {
    beforeUpgradeTotal: number;
    newlyDiscoveredTotal: number;
    combinedTotal: number;
    zeroCredentialTotal: number;
    classAPublicServicesTotal: number;
    classBInstallableOssTotal: number;
    classCSelfHostedOssTotal: number;
    adaptersGeneratedTotal: number;
    combinedAdaptersTotal: number;
    packagesInstalledTotal: number;
    selfHostedDeployedTotal: number;
    successfullyTestedTotal: number;
    operationalTotal: number;
    failedTotal: number;
    rateLimitedTotal: number;
    awaitingDeploymentTotal: number;
    categories30Count: number;
    continentsCovered: number;
    nigeriaSupportedTotal: number;
    rejectedSummary: {
      totalCandidatesEvaluated: number;
      acceptedZeroCredential: number;
      rejectedRequiresApiKey: number;
      rejectedRequiresOAuth: number;
      rejectedHtmlDocsOrSpecAuthOnly: number;
      rejectedBrokenTimeoutHttp4xx5xx: number;
      rejectedDuplicateCanonicalHost: number;
      notes: string;
    };
    domain30Coverage: {
      domain: string;
      total: number;
      classA: number;
      classB: number;
      classC: number;
      operational: number;
      installed: number;
      awaitingDeployment: number;
      failed: number;
    }[];
  };
  summary: {
    categoriesTotal: number;
    targetMinPerCategory?: number;
    maxPerCategory: number;
    discoveredTotal: number;
    eligibleRecurringTotal: number;
    excludedTotal: number;
    implementedAdaptersTotal: number;
    registeredAdaptersTotal?: number;
    liveConnectionsTotal: number;
    failoverReadyTotal: number;
    registeredTotal: number;
    connectedTotal: number;
    standbyTotal: number;
    connectedEligibleTotal: number;
    uniqueConnectedQuotaPools: number;
    verifiedLiveTotal: number;
    credentialsPresentUnverifiedTotal: number;
    exhaustedTotal: number;
    failedTotal: number;
    awaitingTotal: number;
    configRequiredTotal: number;
    disabledTotal: number;
    queuedOps: number;
  };
  expansionSummary?: {
    existingBaselineTotal: number;
    newlyAddedTotal: number;
    phase3AddedTotal?: number;
    combinedTotal: number;
    expansionEligibleFree: number;
    expansionExcluded: number;
    expansionAdaptersWired: number;
    expansionConfigured: number;
    expansionOperational: number;
    expansionAwaitingCredentials: number;
    expansionFailedTests: number;
    nigeriaSupportedExpansion: number;
    domainsCovered: number;
    continentsCovered: number;
    statusBreakdown: Record<OperationalStatusLabel, number>;
  };
  regionCoverage?: {
    region: RegionContinent;
    total: number;
    nigeriaSupported: number;
    operational: number;
    expansionAdded: number;
    phase3Added?: number;
  }[];
  failoverDashboard?: {
    generatedAt: string;
    totalRegistered: number;
    healthyTotal: number;
    operationalTotal: number;
    failingHealthChecksTotal?: number;
    undeployedSelfHostedTotal?: number;
    withQuotaInfoTotal?: number;
    verifiedHeadersQuotaTotal?: number;
    documentedLimitQuotaTotal?: number;
    withoutQuotaInfoTotal?: number;
    providersWithAlternativesTotal?: number;
    providersWithoutAlternativesTotal?: number;
    nearingLimitTotal: number;
    exhaustedTotal: number;
    temporarilyUnavailableTotal: number;
    canaryRecoveringTotal: number;
    failoverReadyProvidersTotal: number;
    poolsTotal: number;
    poolsWithWorkingFailover: number;
    poolsWithCompatibleAlternative: number;
    poolsWithoutAlternatives: number;
    deadLetterQueueSize: number;
    lastSuccessfulVerificationAt?: string | null;
    metrics: {
      autoSwitchCount: number;
      successfulFallbacks: number;
      failedFallbacks: number;
      totalSwitchLatencyMs: number;
      switchLatencySamples: number;
      avgSwitchLatencyMs: number;
      avgDecisionLatencyMs?: number;
      decisionsUnder100MsCount?: number;
      avgFallbackResponseLatencyMs?: number;
      lastSwitchAt: string | null;
      lastRecoveryCycleAt: string | null;
      lastSuccessfulVerificationAt?: string | null;
    };
    capabilityPools: {
      poolId: string;
      label: string;
      categories: ProviderCategoryId[];
      primaryProviderId: string | null;
      primaryProviderName: string | null;
      preparedFallbackId: string | null;
      preparedFallbackName: string | null;
      standbyProviderNames?: string[];
      verifiedLiveCount: number;
      healthyStandbyCount: number;
      exhaustedCount: number;
      unavailableCount: number;
      failoverReady: boolean;
      hasCompatibleAlternative: boolean;
      lastSwitchAt: string | null;
      lastResetAt: string | null;
    }[];
    nearingLimitProviders: {
      id: string;
      name: string;
      category: ProviderCategoryId;
      capabilityPool: string;
      used: number;
      quotaLimit: number;
      usagePct: number;
      preparedFallbackId: string | null;
    }[];
    providerHistories: {
      providerId: string;
      providerName: string;
      category: ProviderCategoryId;
      capabilityPool: string;
      status: ProviderStatus;
      circuitState: ProviderEntry['circuitState'];
      recoveryStage: NonNullable<ProviderEntry['recoveryStage']>;
      trafficWeightPct: number;
      flapCount: number;
      cooldownUntil: string | null;
      retryAfterAt: string | null;
      lastQuotaResetAt: string | null;
      lastCheckedAt: string | null;
      preparedFallbackId: string | null;
      history: NonNullable<ProviderEntry['providerHistory']>;
    }[];
    recentEvents: RotationEvent[];
  };
  categoryCoverage?: CategoryCoverageRow[];
  providers: ProviderEntry[];
  events: RotationEvent[];
  queue: { id: string; category: string; promptHash: string; createdAt: string; reason: string }[];
}

const OP_STATUS_STYLE: Record<OperationalStatusLabel, string> = {
  Discovered: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  'Eligibility Confirmed': 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
  'Eligibility Verified': 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300',
  'Awaiting Deployment': 'bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300',
  Installed: 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300',
  'Awaiting Credentials': 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  Configured: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300',
  'Authentication Verified': 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300',
  'Connection Tested': 'bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300',
  Operational: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  'Rate Limited': 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  'Quota Warning': 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  'Quota Exhausted': 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
  'Temporarily Unavailable': 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
  Disabled: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  'Integration Failed': 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300',
};

interface FailoverTestResult {
  executedAt: string;
  passed: boolean;
  steps: { name: string; passed: boolean; detail: string }[];
}

interface DbContinuityResult {
  executedAt: string;
  primaryDatabase: string;
  blindCutoverBlocked: boolean;
  emptyStorageCutoverBlocked?: boolean;
  duplicatePreventionEnforced: boolean;
  freeTierCapacityNote: string;
  passed: boolean;
  checks: { name: string; passed: boolean; detail: string }[];
}

interface StressSuiteReport {
  executedAt: string;
  mode: 'simulated_fault_injection';
  disclaimer: string;
  totalScenarios: number;
  passedScenarios: number;
  allPassed: boolean;
  avgDecisionLatencyMs: number;
  maxDecisionLatencyMs: number;
  allDecisionsUnder100Ms: boolean;
  avgFallbackResponseLatencyMs: number;
  concurrentRequestsTested: number;
  concurrentSuccessRatePct: number;
  dbConsistencyPassed: boolean;
  restartRecoveryPassed: boolean;
  scenarios: {
    id: number;
    name: string;
    testKind: 'simulated_fault_injection';
    passed: boolean;
    decisionLatencyMs: number;
    fallbackResponseLatencyMs: number;
    detail: string;
  }[];
}

const STATUS_STYLE: Record<ProviderStatus, string> = {
  connected_active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  connected_standby: 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
  quota_exhausted: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  rate_limited: 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
  temporarily_unavailable: 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300',
  awaiting_credentials: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  renewal_pending: 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300',
  disabled: 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  incompatible: 'bg-red-100 text-red-800 dark:bg-red-950/60 dark:text-red-300',
  configuration_required: 'bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-300',
};

export function ResourceManagerView({ isAdmin, getAdminToken }: ResourceManagerViewProps) {
  const [activeTab, setActiveTab] = useState<'registry' | 'capacity'>('registry');
  const [data, setData] = useState<StatusPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<'all' | ProviderCategoryId>('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'live' | 'adapters' | 'eligible' | 'excluded' | 'unconfigured' | 'setup_list' | 'attention'
  >('all');
  const [cohortFilter, setCohortFilter] = useState<'all' | 'phase3' | 'expansion' | 'baseline'>('all');
  const [regionFilter, setRegionFilter] = useState<'all' | RegionContinent>('all');
  const [nigeriaFilter, setNigeriaFilter] = useState<'all' | 'yes' | 'conditional'>('all');
  const [domainFilter, setDomainFilter] = useState<'all' | string>('all');
  const [opStatusFilter, setOpStatusFilter] = useState<'all' | OperationalStatusLabel>('all');
  const [zeroCredClassFilter, setZeroCredClassFilter] = useState<'all' | ZeroCredentialClass>('all');
  const [corsFilter, setCorsFilter] = useState<'all' | 'yes' | 'server_proxy' | 'no'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [showDomain30, setShowDomain30] = useState(true);
  const [showCoverage, setShowCoverage] = useState(false);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [probingAll, setProbingAll] = useState(false);
  const [probingZeroCred, setProbingZeroCred] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkJson, setBulkJson] = useState('');
  const [testingFailover, setTestingFailover] = useState(false);
  const [testingDb, setTestingDb] = useState(false);
  const [runningRecovery, setRunningRecovery] = useState(false);
  const [runningStressSuite, setRunningStressSuite] = useState(false);
  const [stressSuiteReport, setStressSuiteReport] = useState<StressSuiteReport | null>(null);
  const [showCapabilityPools, setShowCapabilityPools] = useState(true);
  const [eventOutcomeFilter, setEventOutcomeFilter] = useState<string>('all');
  const [selectedHistoryProviderId, setSelectedHistoryProviderId] = useState<string | null>(null);
  const [failoverResult, setFailoverResult] = useState<FailoverTestResult | null>(null);
  const [dbResult, setDbResult] = useState<DbContinuityResult | null>(null);
  const [openCredProviderId, setOpenCredProviderId] = useState<string | null>(null);
  const [credDrafts, setCredDrafts] = useState<Record<string, string>>({});
  const [savingCredSlot, setSavingCredSlot] = useState<string | null>(null);

  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<ProviderCategoryId>('ai_llm');
  const [newQuotaLabel, setNewQuotaLabel] = useState('');
  const [newQuotaLimit, setNewQuotaLimit] = useState('1000');
  const [newQuotaUnit, setNewQuotaUnit] = useState('req/day');
  const [newSchedule, setNewSchedule] = useState<ResetSchedule>('daily');
  const [newDocsUrl, setNewDocsUrl] = useState('https://');
  const [newNote, setNewNote] = useState('');

  const adminFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      const token = await getAdminToken();
      if (!token) {
        throw new Error('Administrator sign-in token unavailable. Please sign in as a verified admin.');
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

  const loadStatus = useCallback(async () => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await adminFetch('/api/providers/status');
      const json = (await res.json()) as StatusPayload & { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || `Authorization failed (HTTP ${res.status}).` });
        return;
      }
      setData(json);
    } catch (err) {
      setBanner({
        kind: 'warn',
        text: err instanceof Error ? err.message : 'Failed to load live provider registry from /api/providers/status.',
      });
    } finally {
      setLoading(false);
    }
  }, [adminFetch, isAdmin]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handleProbe = async (id: string) => {
    setProbingId(id);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/probe', {
        method: 'POST',
        body: JSON.stringify({ providerId: id }),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      setBanner({
        kind: json.ok ? 'ok' : 'warn',
        text: json.message || json.error || 'Probe completed.',
      });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Network error probing provider adapter.' });
    } finally {
      setProbingId(null);
    }
  };

  const handleSaveCredential = async (providerId: string, envKey: string) => {
    const slotKey = `${providerId}::${envKey}`;
    const value = (credDrafts[slotKey] || '').trim();
    if (!value) {
      setBanner({ kind: 'warn', text: `Enter a value for ${envKey} before saving.` });
      return;
    }
    setSavingCredSlot(slotKey);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/credentials', {
        method: 'POST',
        body: JSON.stringify({ providerId, envKey, value }),
      });
      const json = (await res.json()) as { saved?: boolean; error?: string; vaultPersistent?: boolean };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || `Could not save ${envKey}.` });
        return;
      }
      // Clear draft immediately so secret never remains in client state
      setCredDrafts((prev) => {
        const next = { ...prev };
        delete next[slotKey];
        return next;
      });
      setBanner({
        kind: 'ok',
        text: `${envKey} saved encrypted on the server${json.vaultPersistent ? '' : ' (active for this server session — add to AI Studio Settings → Secrets for permanent storage)'}. Click Probe to verify.`,
      });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Unable to save credential.' });
    } finally {
      setSavingCredSlot(null);
    }
  };

  const handleDeleteCredential = async (providerId: string, envKey: string) => {
    const slotKey = `${providerId}::${envKey}`;
    setSavingCredSlot(slotKey);
    setBanner(null);
    try {
      const res = await adminFetch(
        `/api/providers/credentials/${encodeURIComponent(providerId)}/${encodeURIComponent(envKey)}`,
        { method: 'DELETE' }
      );
      const json = (await res.json()) as { removed?: boolean; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || `Could not remove ${envKey}.` });
        return;
      }
      setBanner({ kind: 'ok', text: `Removed ${envKey} from the server vault.` });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Unable to remove credential.' });
    } finally {
      setSavingCredSlot(null);
    }
  };

  const handleProbeAllConfigured = async () => {
    setProbingAll(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/probe-configured', { method: 'POST' });
      const json = (await res.json()) as {
        probedCount?: number;
        succeededCount?: number;
        failedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Bulk credential probe refused.' });
        return;
      }
      setBanner({
        kind: json.failedCount ? 'warn' : 'ok',
        text: `Probed ${json.probedCount ?? 0} credentialed adapter(s): ${json.succeededCount ?? 0} passed live verification, ${json.failedCount ?? 0} failed.`,
      });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Bulk live probe failed.' });
    } finally {
      setProbingAll(false);
    }
  };

  const handleSweepZeroCred = async () => {
    setProbingZeroCred(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/probe-zero-cred', { method: 'POST' });
      const json = (await res.json()) as {
        probedCount?: number;
        succeededCount?: number;
        failedCount?: number;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Zero-credential sweep failed.' });
        return;
      }
      setBanner({
        kind: json.failedCount ? 'warn' : 'ok',
        text: `Swept ${json.probedCount ?? 0} zero-credential endpoint(s) & OSS engines: ${json.succeededCount ?? 0} live OK, ${json.failedCount ?? 0} failed/rate-limited.`,
      });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Zero-credential sweep failed.' });
    } finally {
      setProbingZeroCred(false);
    }
  };

  const handleRenew = async () => {
    try {
      const res = await adminFetch('/api/providers/renew', { method: 'POST' });
      const json = (await res.json()) as { reactivatedIds?: string[]; error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Renewal check refused.' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: `Renewal check complete. Reactivated ${json.reactivatedIds?.length ?? 0} exhausted provider(s).`,
      });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Renewal check failed.' });
    }
  };

  const handleRunFailoverTest = async () => {
    setTestingFailover(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/test-failover', { method: 'POST' });
      const json = (await res.json()) as FailoverTestResult & { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Failover test unauthorized.' });
        return;
      }
      setFailoverResult(json);
      setBanner({
        kind: json.passed ? 'ok' : 'warn',
        text: json.passed
          ? `Isolated automatic failover test passed (${json.steps.length}/${json.steps.length} checks). Live provider state untouched.`
          : 'One or more failover checks failed — inspect report below.',
      });
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Could not run failover self-test.' });
    } finally {
      setTestingFailover(false);
    }
  };

  const handleRunDbContinuityTest = async () => {
    setTestingDb(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/test-db-continuity', { method: 'POST' });
      const json = (await res.json()) as DbContinuityResult & { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'DB continuity test unauthorized.' });
        return;
      }
      setDbResult(json);
      setBanner({
        kind: json.passed ? 'ok' : 'warn',
        text: json.passed
          ? `Database continuity check passed (${json.checks.length}/${json.checks.length} checks). Blind writable cutover blocked.`
          : 'Database continuity check reported an issue — inspect below.',
      });
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Could not run database continuity check.' });
    } finally {
      setTestingDb(false);
    }
  };

  const handleRunRecoveryCycle = async () => {
    setRunningRecovery(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/run-recovery-cycle', { method: 'POST' });
      const json = (await res.json()) as {
        cycle?: { probedIds: string[]; restoredIds: string[]; renewedIds: string[] };
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Recovery sweep failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: `Recovery cycle complete: ${json.cycle?.renewedIds.length ?? 0} renewed, ${json.cycle?.probedIds.length ?? 0} cooldown/canary probed, ${json.cycle?.restoredIds.length ?? 0} fully restored.`,
      });
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Recovery cycle failed.' });
    } finally {
      setRunningRecovery(false);
    }
  };

  const handleRunStressSuite = async () => {
    setRunningStressSuite(true);
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/run-stress-suite', { method: 'POST' });
      const json = (await res.json()) as StressSuiteReport & { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Stress suite failed.' });
        return;
      }
      setStressSuiteReport(json);
      setBanner({
        kind: json.allPassed ? 'ok' : 'warn',
        text: `Simulated 12-scenario stress suite: ${json.passedScenarios}/${json.totalScenarios} passed (avg decision ${json.avgDecisionLatencyMs}ms, concurrency ${json.concurrentSuccessRatePct}%). Live state untouched.`,
      });
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Stress suite failed.' });
    } finally {
      setRunningStressSuite(false);
    }
  };

  const handleToggle = async (p: ProviderEntry) => {
    const enable = p.status === 'disabled';
    try {
      const res = await adminFetch('/api/providers/toggle', {
        method: 'POST',
        body: JSON.stringify({ providerId: p.id, enabled: enable }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Toggle refused by policy.' });
      }
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Toggle failed.' });
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    try {
      const res = await adminFetch('/api/providers/register', {
        method: 'POST',
        body: JSON.stringify({
          id: newId.trim().toLowerCase(),
          name: newName.trim(),
          category: newCategory,
          freeTierEligible: true,
          paidOnly: false,
          quotaLabel: newQuotaLabel.trim(),
          quotaLimit: Math.max(0, Number(newQuotaLimit || 0)),
          quotaUnit: newQuotaUnit.trim(),
          resetSchedule: newSchedule,
          docsUrl: newDocsUrl.trim(),
          integrationNote: newNote.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string; registeredTotal?: number };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Registration failed.' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: `Registered adapter in catalog (total: ${json.registeredTotal}). Awaiting credentials probe.`,
      });
      setShowAdd(false);
      setNewId('');
      setNewName('');
      setNewQuotaLabel('');
      setNewNote('');
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Registration request failed.' });
    }
  };

  const handleBulkImport = async (e: FormEvent) => {
    e.preventDefault();
    setBanner(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(bulkJson);
    } catch {
      setBanner({ kind: 'warn', text: 'Invalid JSON array. Provide an array of provider adapter objects (max 100 per batch).' });
      return;
    }
    const providersArray = Array.isArray(parsed) ? parsed : (parsed as { providers?: unknown[] })?.providers;
    if (!Array.isArray(providersArray) || providersArray.length === 0) {
      setBanner({ kind: 'warn', text: 'Expected a non-empty JSON array of provider adapter objects.' });
      return;
    }
    try {
      const res = await adminFetch('/api/providers/bulk-register', {
        method: 'POST',
        body: JSON.stringify({ providers: providersArray }),
      });
      const json = (await res.json()) as {
        added?: number;
        skipped?: number;
        registeredTotal?: number;
        error?: string;
      };
      if (!res.ok) {
        setBanner({ kind: 'warn', text: json.error || 'Bulk import rejected.' });
        return;
      }
      setBanner({
        kind: 'ok',
        text: `Bulk import complete: added ${json.added ?? 0}, skipped ${json.skipped ?? 0}. Total registered: ${json.registeredTotal ?? 0}.`,
      });
      setBulkJson('');
      setShowBulk(false);
      await loadStatus();
    } catch (err) {
      setBanner({ kind: 'warn', text: err instanceof Error ? err.message : 'Network error during bulk adapter import.' });
    }
  };

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    if (!data) return map;
    for (const p of data.providers) {
      map.set(p.category, (map.get(p.category) || 0) + 1);
    }
    return map;
  }, [data]);

  const domainOptions = useMemo(() => {
    if (!data) return [];
    return Array.from(new Set(data.providers.map((p) => p.domainGroup).filter((v): v is string => Boolean(v)))).sort();
  }, [data]);

  const visibleProviders = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.providers.filter((p) => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (cohortFilter === 'phase3' && p.expansionBatch !== 'phase3-zero-cred-700-2026') return false;
      if (cohortFilter === 'expansion' && p.expansionBatch !== 'global-100-2026') return false;
      if (cohortFilter === 'baseline' && p.expansionBatch) return false;
      if (regionFilter !== 'all' && (p.hqRegion ?? 'Global') !== regionFilter) return false;
      if (nigeriaFilter !== 'all' && p.nigeriaSupported !== nigeriaFilter) return false;
      if (domainFilter !== 'all' && p.domainGroup !== domainFilter) return false;
      if (opStatusFilter !== 'all' && p.operationalStatusLabel !== opStatusFilter) return false;
      if (zeroCredClassFilter !== 'all' && p.zeroCredClass !== zeroCredClassFilter) return false;
      if (corsFilter !== 'all' && p.corsCompatible !== corsFilter) return false;
      if (q) {
        const hay = `${p.name} ${p.id} ${p.domainGroup || ''} ${p.packageName || ''} ${p.integrationNote} ${p.probeEndpointUrl || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const isExcluded =
        !p.freeTierEligible ||
        p.paidOnly ||
        p.isRecurringFree === false ||
        p.socialNetworkPermitted === 'no';
      if (statusFilter === 'live') {
        return (
          (p.status === 'connected_active' || p.status === 'connected_standby') &&
          p.verifiedByLiveTest === true
        );
      }
      if (statusFilter === 'adapters') return p.adapterImplemented === true;
      if (statusFilter === 'eligible') return !isExcluded;
      if (statusFilter === 'excluded') return isExcluded;
      if (statusFilter === 'unconfigured') {
        return (
          !isExcluded &&
          (p.status === 'awaiting_credentials' || p.status === 'configuration_required')
        );
      }
      if (statusFilter === 'setup_list') {
        return (
          !isExcluded &&
          p.adapterImplemented === true &&
          !p.credentialsPresent &&
          p.envKeysRequired.length > 0
        );
      }
      if (statusFilter === 'attention') {
        return (
          p.status === 'quota_exhausted' ||
          p.status === 'rate_limited' ||
          p.status === 'temporarily_unavailable' ||
          p.status === 'disabled' ||
          p.status === 'incompatible'
        );
      }
      return true;
    });
  }, [data, categoryFilter, cohortFilter, regionFilter, nigeriaFilter, domainFilter, opStatusFilter, zeroCredClassFilter, corsFilter, searchQuery, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [categoryFilter, cohortFilter, regionFilter, nigeriaFilter, domainFilter, opStatusFilter, zeroCredClassFilter, corsFilter, searchQuery, statusFilter]);

  const PAGE_SIZE = 50;
  const totalPages = Math.max(1, Math.ceil(visibleProviders.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedProviders = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return visibleProviders.slice(start, start + PAGE_SIZE);
  }, [visibleProviders, safePage]);

  const setupChecklistCount = useMemo(() => {
    if (!data) return 0;
    return data.providers.filter(
      (p) =>
        p.freeTierEligible &&
        !p.paidOnly &&
        p.isRecurringFree !== false &&
        p.socialNetworkPermitted !== 'no' &&
        p.adapterImplemented === true &&
        !p.credentialsPresent &&
        p.envKeysRequired.length > 0
    ).length;
  }, [data]);

  const maxPerCat = data?.summary.maxPerCategory ?? MAX_PROVIDERS_PER_CATEGORY;

  if (!isAdmin) {
    return (
      <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-2.5">
        <ShieldAlert className="w-8 h-8 text-[#2563EB] mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Administrator Access Required
        </h2>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          The Infrastructure Resource Manager is restricted strictly to Firebase-verified administrators (<code className="font-mono">email_verified == true</code>):{' '}
          <strong className="text-slate-700 dark:text-slate-200">facepoicampus@gmail.com</strong>. Backend API routes reject unauthorized requests automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('registry')}
          className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'registry'
              ? 'bg-[#1877F2] text-white'
              : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Provider Registry &amp; Failover ({data?.summary.discoveredTotal ?? 927})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('capacity')}
          className={`h-9 px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'capacity'
              ? 'bg-[#1877F2] text-white'
              : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          Real Capacity, Shards &amp; Load Tests
        </button>
      </div>

      {activeTab === 'capacity' ? (
        <CapacityScalabilityView isAdmin={isAdmin} getAdminToken={getAdminToken} />
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                FACEPOI Global Infrastructure Manager
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {PROVIDER_CATEGORIES.length} core categories · 30 Phase 3 zero-credential domains · Capacity up to {maxPerCat} per category · Permanent ₦0 budget enforcement.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={testingFailover}
                onClick={handleRunFailoverTest}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-xs font-semibold text-[#2563EB] dark:text-[#00C2FF] disabled:opacity-50"
              >
                {testingFailover ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
                Run Failover Test
              </button>
              <button
                type="button"
                disabled={testingDb}
                onClick={handleRunDbContinuityTest}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs font-semibold text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
              >
                {testingDb ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5" />}
                Run DB Continuity Test
              </button>
              <button
                type="button"
                disabled={probingAll}
                onClick={handleProbeAllConfigured}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 text-xs font-semibold text-indigo-700 dark:text-indigo-300 disabled:opacity-50"
              >
                {probingAll ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                Probe All Credentialed
              </button>
              <button
                type="button"
                onClick={handleRenew}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1D33] text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Check Renewals
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowBulk((v) => !v);
                  setShowAdd(false);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1D33] text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                <Upload className="w-3.5 h-3.5" />
                Bulk Import
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAdd((v) => !v);
                  setShowBulk(false);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Adapter
              </button>
            </div>
          </div>

          {data && (
        <div className="space-y-3">
          {/* Four Separate Honest Lifecycle Counts + Operational Status Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
                1. Discovered Providers
              </p>
              <p className="text-3xl font-extrabold text-slate-900 dark:text-white mt-0.5">
                {data.summary.discoveredTotal}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                <span className="text-emerald-600 font-semibold">
                  {data.summary.eligibleRecurringTotal} eligible recurring
                </span>{' '}
                ·{' '}
                <span className="text-rose-600 font-semibold">
                  {data.summary.excludedTotal} excluded
                </span>
              </p>
            </div>
            <div className="bg-white dark:bg-[#0F1D33] border border-blue-200 dark:border-blue-900/60 rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-[#2563EB] uppercase tracking-wide">
                2. Registered Adapters
              </p>
              <p className="text-3xl font-extrabold text-[#2563EB] mt-0.5">
                {data.summary.implementedAdaptersTotal}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Real adapter code wired · {setupChecklistCount} in Setup List
              </p>
            </div>
            <div className="bg-white dark:bg-[#0F1D33] border border-emerald-200 dark:border-emerald-900/60 rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-emerald-600 uppercase tracking-wide">
                3. Live Connections
              </p>
              <p className="text-3xl font-extrabold text-emerald-600 mt-0.5">
                {data.summary.liveConnectionsTotal}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Active: {data.summary.connectedTotal} · Standby: {data.summary.standbyTotal} · Pools: {data.summary.uniqueConnectedQuotaPools}
              </p>
            </div>
            <div className="bg-white dark:bg-[#0F1D33] border border-violet-200 dark:border-violet-900/60 rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-violet-600 dark:text-violet-400 uppercase tracking-wide">
                4. Failover-Eligible
              </p>
              <p className="text-3xl font-extrabold text-violet-600 dark:text-violet-400 mt-0.5">
                {data.summary.failoverReadyTotal}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Awaiting Creds: {data.summary.awaitingTotal} · Exhausted: {data.summary.exhaustedTotal} · Failed: {data.summary.failedTotal}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
            {[
              { label: 'Live Tested', value: data.summary.verifiedLiveTotal, tone: 'text-emerald-700 dark:text-emerald-300' },
              { label: 'Active Now', value: data.summary.connectedTotal, tone: 'text-emerald-600 dark:text-emerald-400' },
              { label: 'Standby Ready', value: data.summary.standbyTotal, tone: 'text-blue-600 dark:text-blue-400' },
              { label: 'Awaiting Credentials', value: data.summary.awaitingTotal + data.summary.configRequiredTotal, tone: 'text-slate-700 dark:text-slate-300' },
              { label: 'Quota Exhausted', value: data.summary.exhaustedTotal, tone: 'text-amber-700 dark:text-amber-300' },
              { label: 'Failed / Disabled', value: `${data.summary.failedTotal} / ${data.summary.disabledTotal}`, tone: 'text-rose-700 dark:text-rose-300' },
            ].map((item) => (
              <div key={item.label} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 flex items-center justify-between">
                <span className="text-slate-500">{item.label}</span>
                <strong className={`font-mono ${item.tone}`}>{item.value}</strong>
              </div>
            ))}
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 px-1">
            Target integration capacity: <strong>100–200 providers per category</strong> (hard cap{' '}
            <strong>{maxPerCat}/category</strong>, {data.summary.categoriesTotal * maxPerCat} total slots). Targets are engineering capacity goals, <strong>not</strong> proof of connected providers. Monthly-reset adapters are prioritized ahead of daily and weekly pools; zero duplicate accounts permitted.
          </p>

          {/* Live Global Intelligent Provider Failover Dashboard */}
          {data.failoverDashboard && (
            <section className="bg-white dark:bg-[#0F1D33] border border-violet-200 dark:border-violet-900/60 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-violet-600 dark:text-violet-400" />
                    Live Global Failover &amp; Controlled Recovery Engine
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Thresholds: 70% monitor · 80% prepare alternative · 85% prefer switch · 95% hard stop · 100% exhausted · Canary traffic ramp 10% → 25% → 50% → 100%.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={runningStressSuite}
                    onClick={handleRunStressSuite}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    {runningStressSuite ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />}
                    Run 12-Scenario Stress Suite
                  </button>
                  <button
                    type="button"
                    disabled={runningRecovery}
                    onClick={handleRunRecoveryCycle}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg bg-violet-600 text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    {runningRecovery ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    Run Recovery Cycle
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCapabilityPools((v) => !v)}
                    className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {showCapabilityPools ? 'Hide Capability Pools' : 'Show Capability Pools'}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                {[
                  { label: 'Total Registered', value: data.failoverDashboard.totalRegistered, tone: 'text-slate-900 dark:text-white' },
                  { label: 'Genuinely Operational', value: data.failoverDashboard.operationalTotal, tone: 'text-emerald-600 dark:text-emerald-400' },
                  { label: 'Failing Health Checks', value: data.failoverDashboard.failingHealthChecksTotal ?? data.failoverDashboard.temporarilyUnavailableTotal, tone: 'text-rose-600 dark:text-rose-400' },
                  { label: 'With Quota Info', value: data.failoverDashboard.withQuotaInfoTotal ?? 0, tone: 'text-blue-600 dark:text-blue-400' },
                  { label: 'Quota-Unverified', value: data.failoverDashboard.withoutQuotaInfoTotal ?? 0, tone: 'text-amber-600 dark:text-amber-400' },
                  { label: 'With Tested Fallbacks', value: data.failoverDashboard.providersWithAlternativesTotal ?? data.failoverDashboard.failoverReadyProvidersTotal, tone: 'text-violet-600 dark:text-violet-400' },
                  { label: 'Without Fallbacks', value: data.failoverDashboard.providersWithoutAlternativesTotal ?? 0, tone: 'text-slate-600 dark:text-slate-300' },
                  { label: 'Successful Failovers', value: data.failoverDashboard.metrics.successfulFallbacks, tone: 'text-emerald-700 dark:text-emerald-300' },
                  { label: 'Failed Failovers', value: data.failoverDashboard.metrics.failedFallbacks, tone: 'text-rose-700 dark:text-rose-300' },
                  { label: 'Avg Decision Time', value: `${data.failoverDashboard.metrics.avgDecisionLatencyMs ?? data.failoverDashboard.metrics.avgSwitchLatencyMs}ms`, tone: 'text-[#2563EB]' },
                  { label: 'Avg Fallback Resp', value: `${data.failoverDashboard.metrics.avgFallbackResponseLatencyMs ?? 0}ms`, tone: 'text-cyan-700 dark:text-cyan-300' },
                  { label: 'Canary / DLQ', value: `${data.failoverDashboard.canaryRecoveringTotal} / ${data.failoverDashboard.deadLetterQueueSize}`, tone: 'text-indigo-600 dark:text-indigo-300' },
                ].map((kpi) => (
                  <div key={kpi.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-slate-500 truncate">{kpi.label}</span>
                    <strong className={`font-mono ${kpi.tone}`}>{kpi.value}</strong>
                  </div>
                ))}
              </div>

              <div className="text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap gap-3 px-1">
                <span>
                  Pools with Working Failover (&ge;2 live compatible):{' '}
                  <strong className="font-mono text-emerald-700 dark:text-emerald-400">
                    {data.failoverDashboard.poolsWithWorkingFailover} / {data.failoverDashboard.poolsTotal}
                  </strong>
                </span>
                <span>
                  Pools Without Alternatives:{' '}
                  <strong className="font-mono text-slate-800 dark:text-slate-200">
                    {data.failoverDashboard.poolsWithoutAlternatives}
                  </strong>
                </span>
                <span>
                  Quota Headers / Documented:{' '}
                  <strong className="font-mono text-blue-700 dark:text-blue-400">
                    {data.failoverDashboard.verifiedHeadersQuotaTotal ?? 0} / {data.failoverDashboard.documentedLimitQuotaTotal ?? 0}
                  </strong>
                </span>
                {(data.failoverDashboard.lastSuccessfulVerificationAt || data.failoverDashboard.metrics.lastSuccessfulVerificationAt) && (
                  <span>
                    Last Successful Verification:{' '}
                    <strong>
                      {new Date(
                        (data.failoverDashboard.lastSuccessfulVerificationAt ||
                          data.failoverDashboard.metrics.lastSuccessfulVerificationAt)!
                      ).toLocaleString()}
                    </strong>
                  </span>
                )}
                {data.failoverDashboard.metrics.lastRecoveryCycleAt && (
                  <span>
                    Last Recovery Sweep:{' '}
                    <strong>{new Date(data.failoverDashboard.metrics.lastRecoveryCycleAt).toLocaleTimeString()}</strong>
                  </span>
                )}
              </div>

              {stressSuiteReport && (
                <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 p-3 space-y-2 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-slate-900 dark:text-white">
                      Simulated Stress Suite ({stressSuiteReport.passedScenarios}/{stressSuiteReport.totalScenarios} passed · Avg decision {stressSuiteReport.avgDecisionLatencyMs}ms · Max {stressSuiteReport.maxDecisionLatencyMs}ms · Concurrency {stressSuiteReport.concurrentSuccessRatePct}%)
                    </strong>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      Simulated Fault-Injection (Isolated)
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500">{stressSuiteReport.disclaimer}</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1">
                    {stressSuiteReport.scenarios.map((sc) => (
                      <div key={sc.id} className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] px-2.5 py-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-800 dark:text-slate-100">
                            {sc.id}. {sc.name}
                          </span>
                          <span className={`font-mono text-[10px] font-bold ${sc.passed ? 'text-emerald-600' : 'text-rose-600'}`}>
                            {sc.passed ? 'PASS' : 'FAIL'}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 truncate">{sc.detail}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {showCapabilityPools && data.failoverDashboard.capabilityPools.length > 0 && (
                <div className="overflow-x-auto max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 text-slate-500">
                      <tr>
                        <th className="p-2">Capability Pool</th>
                        <th className="p-2">Live Primary</th>
                        <th className="p-2">Fallback Levels (1st / 2nd+)</th>
                        <th className="p-2 text-right">Live / Standby</th>
                        <th className="p-2">Failover Status</th>
                        <th className="p-2">Last Switch / Reset</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.failoverDashboard.capabilityPools.map((pool) => (
                        <tr key={pool.poolId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                          <td className="p-2 font-semibold text-slate-900 dark:text-white">{pool.label}</td>
                          <td className="p-2 text-slate-700 dark:text-slate-200">{pool.primaryProviderName || 'None active'}</td>
                          <td className="p-2 text-[#2563EB] dark:text-[#00C2FF]">
                            {pool.standbyProviderNames && pool.standbyProviderNames.length > 0
                              ? pool.standbyProviderNames.slice(0, 3).join(' → ')
                              : pool.preparedFallbackName || 'None staged'}
                          </td>
                          <td className="p-2 text-right font-mono">{pool.verifiedLiveCount} / {pool.healthyStandbyCount}</td>
                          <td className="p-2">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                pool.failoverReady
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                  : pool.verifiedLiveCount === 1
                                    ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                    : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                              }`}
                            >
                              {pool.failoverReady ? 'Failover Ready' : pool.verifiedLiveCount === 1 ? 'Single Primary' : 'No Live Pool'}
                            </span>
                          </td>
                          <td className="p-2 text-[10px] text-slate-500 font-mono">
                            {pool.lastSwitchAt ? `Switched ${new Date(pool.lastSwitchAt).toLocaleTimeString()}` : pool.lastResetAt ? `Reset ${new Date(pool.lastResetAt).toLocaleDateString()}` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {data.failoverDashboard.providerHistories.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Individual Provider Recovery &amp; Failover History ({data.failoverDashboard.providerHistories.length})
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                    {data.failoverDashboard.providerHistories.map((ph) => (
                      <div key={ph.providerId} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5 text-[11px] space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedHistoryProviderId(selectedHistoryProviderId === ph.providerId ? null : ph.providerId)}
                            className="font-semibold text-left text-slate-900 dark:text-white hover:text-[#2563EB] truncate"
                          >
                            {ph.providerName}
                          </button>
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300">
                            {ph.recoveryStage} ({ph.trafficWeightPct}%)
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono flex flex-wrap gap-2">
                          <span>Circuit: {ph.circuitState}</span>
                          <span>Flaps: {ph.flapCount}</span>
                          {ph.cooldownUntil && <span>Cooldown until: {new Date(ph.cooldownUntil).toLocaleTimeString()}</span>}
                          {ph.lastQuotaResetAt && <span>Reset: {new Date(ph.lastQuotaResetAt).toLocaleDateString()}</span>}
                        </div>
                        {(selectedHistoryProviderId === ph.providerId || ph.history.length > 0) && (
                          <div className="text-[10px] text-slate-600 dark:text-slate-300 border-t border-slate-200/70 dark:border-slate-800 pt-1 space-y-0.5">
                            {(selectedHistoryProviderId === ph.providerId ? ph.history : ph.history.slice(0, 2)).map((h) => (
                              <div key={h.id} className="truncate">
                                <span className="font-mono text-slate-400">{new Date(h.timestamp).toLocaleTimeString()}</span> ·{' '}
                                <strong>{h.eventType}</strong>: {h.detail}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Phase 2 Honest Operational Verification Report Summary */}
          {data.phase2Summary && (
            <section className="bg-white dark:bg-[#0F1D33] border border-emerald-200 dark:border-emerald-900/60 rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    Phase 2 — Real Provider Activation &amp; Operational Breakdown
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Self-hosted open-source packages are counted separately from hosted cloud services. Only providers that pass DNS, HTTPS, auth, safe request, and response checks are marked <strong>Operational</strong>.
                  </p>
                </div>
                <span className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  Vault mode: {data.vaultPersistent ? 'Persistent key configured' : 'Session-encrypted (restart clears)'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-[11px]">
                {[
                  { label: 'Total Registered', value: data.phase2Summary.registeredTotal, tone: 'text-slate-800 dark:text-white' },
                  { label: 'Hosted Free Recurring', value: data.phase2Summary.eligibleRecurringHostedTotal, tone: 'text-blue-700 dark:text-blue-300' },
                  { label: 'Public Keyless Services', value: data.phase2Summary.publicKeylessTotal, tone: 'text-cyan-700 dark:text-cyan-300' },
                  { label: 'Self-Hosted OSS', value: data.phase2Summary.eligibleSelfHostedOssTotal, tone: 'text-purple-700 dark:text-purple-300' },
                  { label: 'Core Runtime', value: data.phase2Summary.coreRuntimeTotal, tone: 'text-emerald-700 dark:text-emerald-300' },
                  { label: 'Excluded / Paid', value: data.phase2Summary.paymentRequiredOrExcludedTotal, tone: 'text-rose-700 dark:text-rose-300' },
                  { label: 'Awaiting Credentials', value: data.phase2Summary.awaitingCredentialsTotal, tone: 'text-amber-700 dark:text-amber-300' },
                  { label: 'Authenticated', value: data.phase2Summary.authenticatedProvidersTotal, tone: 'text-indigo-700 dark:text-indigo-300' },
                  { label: 'Live-Tested OK', value: data.phase2Summary.successfullyTestedTotal, tone: 'text-teal-700 dark:text-teal-300' },
                  { label: 'Operational', value: data.phase2Summary.operationalTotal, tone: 'text-emerald-600 dark:text-emerald-400' },
                  { label: 'Monthly Quotas', value: data.phase2Summary.confirmedMonthlyAllowancesTotal, tone: 'text-blue-600 dark:text-blue-400' },
                  { label: 'Daily / Rolling Quotas', value: data.phase2Summary.dailyOrRollingQuotasTotal, tone: 'text-slate-700 dark:text-slate-300' },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-slate-500 truncate">{m.label}</span>
                    <strong className={`font-mono ${m.tone}`}>{m.value}</strong>
                  </div>
                ))}
              </div>
              {(data.phase2Summary.failedProbesTotal > 0 || data.phase2Summary.billingReviewFlaggedTotal > 0) && (
                <div className="flex flex-wrap gap-2 text-[11px] pt-1">
                  {data.phase2Summary.failedProbesTotal > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-medium">
                      <AlertCircle className="w-3.5 h-3.5" />
                      {data.phase2Summary.failedProbesTotal} live probe(s) failed — inspect red cards below
                    </span>
                  )}
                  {data.phase2Summary.billingReviewFlaggedTotal > 0 && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-medium">
                      <AlertCircle className="w-3.5 h-3.5" />
                      {data.phase2Summary.billingReviewFlaggedTotal} eligible provider(s) flagged for admin billing review
                    </span>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Phase 3 — Zero-Credential 700-Provider Expansion (227 -> 927) */}
          {data.phase3Summary && (
            <section className="bg-white dark:bg-[#0F1D33] border border-cyan-200 dark:border-cyan-900/60 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Server className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    Phase 3 — Zero-Credential Global Expansion ({data.phase3Summary.beforeUpgradeTotal} → {data.phase3Summary.combinedTotal} Providers)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    No API keys, accounts, or OAuth required. Strictly separated into Class A Public Services, Class B Installed OSS Engines, Class C Self-Hosted (Awaiting Deployment), and Class D Rejected candidates.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={probingZeroCred}
                    onClick={handleSweepZeroCred}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-lg bg-cyan-600 text-white text-[11px] font-semibold disabled:opacity-50"
                  >
                    {probingZeroCred ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                    Sweep Zero-Cred Providers
                  </button>
                  <button
                    type="button"
                    onClick={() => setCohortFilter('phase3')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      cohortFilter === 'phase3'
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    View Phase 3 ({data.phase3Summary.newlyDiscoveredTotal})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                {[
                  { label: 'Before Upgrade', value: data.phase3Summary.beforeUpgradeTotal, tone: 'text-slate-700 dark:text-slate-200' },
                  { label: 'Phase 3 Added', value: data.phase3Summary.newlyDiscoveredTotal, tone: 'text-cyan-700 dark:text-cyan-300' },
                  { label: 'Combined Registry', value: data.phase3Summary.combinedTotal, tone: 'text-[#2563EB]' },
                  { label: 'Class A Public APIs', value: data.phase3Summary.classAPublicServicesTotal, tone: 'text-sky-700 dark:text-sky-300' },
                  { label: 'Class B OSS Pkgs', value: `${data.phase3Summary.packagesInstalledTotal}/${data.phase3Summary.classBInstallableOssTotal}`, tone: 'text-teal-700 dark:text-teal-300' },
                  { label: 'Class C Self-Hosted', value: `${data.phase3Summary.selfHostedDeployedTotal}/${data.phase3Summary.classCSelfHostedOssTotal}`, tone: 'text-purple-700 dark:text-purple-300' },
                  { label: 'Adapters Generated', value: `${data.phase3Summary.adaptersGeneratedTotal} (${data.phase3Summary.combinedAdaptersTotal} total)`, tone: 'text-indigo-700 dark:text-indigo-300' },
                  { label: 'Live-Tested OK', value: data.phase3Summary.successfullyTestedTotal, tone: 'text-emerald-700 dark:text-emerald-300' },
                  { label: 'Phase 3 Operational', value: data.phase3Summary.operationalTotal, tone: 'text-emerald-600 dark:text-emerald-400' },
                  { label: 'Awaiting Deployment', value: data.phase3Summary.awaitingDeploymentTotal, tone: 'text-purple-600 dark:text-purple-300' },
                  { label: 'Failed / Rate-Limited', value: `${data.phase3Summary.failedTotal} / ${data.phase3Summary.rateLimitedTotal}`, tone: 'text-rose-700 dark:text-rose-300' },
                  { label: '30 Categories / NG', value: `${data.phase3Summary.categories30Count} / ${data.phase3Summary.nigeriaSupportedTotal}`, tone: 'text-slate-700 dark:text-slate-300' },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-2.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-slate-500 truncate">{m.label}</span>
                    <strong className={`font-mono ${m.tone}`}>{m.value}</strong>
                  </div>
                ))}
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-300">
                <strong>Class D Rejection Audit ({data.phase3Summary.rejectedSummary.totalCandidatesEvaluated.toLocaleString()} candidates probed):</strong>{' '}
                Accepted Zero-Credential: <strong className="text-emerald-700 dark:text-emerald-400">{data.phase3Summary.rejectedSummary.acceptedZeroCredential}</strong> ·{' '}
                Rejected API Key: <strong>{data.phase3Summary.rejectedSummary.rejectedRequiresApiKey.toLocaleString()}</strong> ·{' '}
                OAuth: <strong>{data.phase3Summary.rejectedSummary.rejectedRequiresOAuth}</strong> ·{' '}
                HTML Docs/Auth Specs: <strong>{data.phase3Summary.rejectedSummary.rejectedHtmlDocsOrSpecAuthOnly.toLocaleString()}</strong> ·{' '}
                Broken/4xx/5xx/Timeout: <strong>{data.phase3Summary.rejectedSummary.rejectedBrokenTimeoutHttp4xx5xx}</strong> ·{' '}
                Duplicate Canonical Hosts: <strong>{data.phase3Summary.rejectedSummary.rejectedDuplicateCanonicalHost}</strong>.
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    30-Category Zero-Credential Coverage (Click a Category to Filter)
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowDomain30((v) => !v)}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline"
                  >
                    {showDomain30 ? 'Collapse 30 Categories' : 'Expand 30 Categories'}
                  </button>
                </div>
                {showDomain30 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-72 overflow-y-auto pr-1">
                    {data.phase3Summary.domain30Coverage.map((row) => (
                      <button
                        key={row.domain}
                        type="button"
                        onClick={() => {
                          setCohortFilter('phase3');
                          setDomainFilter(domainFilter === row.domain ? 'all' : row.domain);
                        }}
                        className={`text-left rounded-lg border px-2.5 py-1.5 text-[11px] ${
                          domainFilter === row.domain
                            ? 'bg-blue-50 dark:bg-blue-950/40 border-[#2563EB]'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#0B172B]'
                        }`}
                      >
                        <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">{row.domain}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {row.total} total · A:{row.classA} B:{row.classB} C:{row.classC} · Live:{row.operational}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </section>
          )}

          {/* Infrastructure Expansion Dashboard (100 New Global Providers + Cohort Filters) */}
          {data.expansionSummary && (
            <section className="bg-white dark:bg-[#0F1D33] border border-indigo-200 dark:border-indigo-900/60 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Globe2 className="w-4 h-4 text-[#2563EB]" />
                    Global Infrastructure Breakdown ({data.expansionSummary.combinedTotal} Registered Providers)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Baseline: <strong>{data.expansionSummary.existingBaselineTotal}</strong> · Phase 2 Global 100: <strong>{data.expansionSummary.newlyAddedTotal}</strong> · Phase 3 Zero-Cred: <strong>{data.expansionSummary.phase3AddedTotal ?? 0}</strong> · Combined: <strong>{data.expansionSummary.combinedTotal}</strong> · 70% / 85% / 95% quota guard active.
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCohortFilter('expansion')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${cohortFilter === 'expansion' ? 'bg-[#2563EB] border-[#2563EB] text-white' : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'}`}
                  >
                    View Phase 2 ({data.expansionSummary.newlyAddedTotal})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCohortFilter('all');
                      setRegionFilter('all');
                      setNigeriaFilter('all');
                      setDomainFilter('all');
                      setOpStatusFilter('all');
                      setZeroCredClassFilter('all');
                      setCorsFilter('all');
                      setSearchQuery('');
                      setCategoryFilter('all');
                      setStatusFilter('all');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  >
                    Reset Filters
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                {[
                  { label: 'Original Baseline', value: data.expansionSummary.existingBaselineTotal, tone: 'text-slate-700 dark:text-slate-200' },
                  { label: 'Phase 2 Added', value: data.expansionSummary.newlyAddedTotal, tone: 'text-[#2563EB]' },
                  { label: 'Phase 3 Added', value: data.expansionSummary.phase3AddedTotal ?? 0, tone: 'text-cyan-600 dark:text-cyan-400' },
                  { label: 'New Operational', value: data.expansionSummary.expansionOperational, tone: 'text-emerald-600 dark:text-emerald-400' },
                  { label: 'New Awaiting Creds', value: data.expansionSummary.expansionAwaitingCredentials, tone: 'text-amber-700 dark:text-amber-300' },
                  { label: 'Nigeria-Ready (P2)', value: data.expansionSummary.nigeriaSupportedExpansion, tone: 'text-emerald-700 dark:text-emerald-300' },
                ].map((m) => (
                  <div key={m.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3 py-2 flex items-center justify-between">
                    <span className="text-slate-500">{m.label}</span>
                    <strong className={`font-mono ${m.tone}`}>{m.value}</strong>
                  </div>
                ))}
              </div>

              {/* 16-State Operational Status Strip */}
              <div className="space-y-1.5">
                <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  Lifecycle &amp; Readiness Breakdown (All {data.expansionSummary.combinedTotal} Providers — Click to Filter)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.entries(data.expansionSummary.statusBreakdown) as [OperationalStatusLabel, number][]).map(([label, count]) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setOpStatusFilter(opStatusFilter === label ? 'all' : label)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition ${
                        opStatusFilter === label
                          ? 'ring-2 ring-[#2563EB] border-[#2563EB]'
                          : 'border-transparent'
                      } ${OP_STATUS_STYLE[label]}`}
                    >
                      {label}: <span className="font-mono">{count}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Geographic / Continent Availability */}
              {data.regionCoverage && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                    Global Region &amp; Nigeria Availability (Click to Filter)
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5 text-[11px]">
                    {data.regionCoverage.map((r) => (
                      <button
                        key={r.region}
                        type="button"
                        onClick={() => setRegionFilter(regionFilter === r.region ? 'all' : r.region)}
                        className={`text-left rounded-lg border px-2.5 py-1.5 ${
                          regionFilter === r.region
                            ? 'bg-blue-50 dark:bg-blue-950/40 border-[#2563EB]'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B172B]'
                        }`}
                      >
                        <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">{r.region}</div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          {r.total} total · +{r.expansionAdded + (r.phase3Added ?? 0)} · {r.nigeriaSupported} NG
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Search, Cohort, Class, CORS, Nigeria & Domain Selectors */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 pt-1">
                <div className="relative lg:col-span-2">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    aria-label="Search providers by name, domain, package, or endpoint"
                    placeholder="Search 927 providers, packages, endpoints…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full min-h-[36px] pl-8 pr-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                  />
                </div>
                <select
                  aria-label="Filter by provider cohort"
                  value={cohortFilter}
                  onChange={(e) => setCohortFilter(e.target.value as 'all' | 'phase3' | 'expansion' | 'baseline')}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="all">Cohort: All ({data.expansionSummary.combinedTotal})</option>
                  <option value="phase3">Phase 3 Zero-Cred ({data.expansionSummary.phase3AddedTotal ?? 0})</option>
                  <option value="expansion">Phase 2 Global 100 ({data.expansionSummary.newlyAddedTotal})</option>
                  <option value="baseline">Original Baseline ({data.expansionSummary.existingBaselineTotal})</option>
                </select>
                <select
                  aria-label="Filter by zero-credential class"
                  value={zeroCredClassFilter}
                  onChange={(e) => setZeroCredClassFilter(e.target.value as 'all' | ZeroCredentialClass)}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="all">Zero-Cred Class: All</option>
                  <option value="A_public_service">Class A: Public Service APIs</option>
                  <option value="B_installable_oss">Class B: Installed OSS Pkgs</option>
                  <option value="C_self_hosted_oss">Class C: Self-Hosted OSS</option>
                </select>
                <select
                  aria-label="Filter by CORS compatibility"
                  value={corsFilter}
                  onChange={(e) => setCorsFilter(e.target.value as 'all' | 'yes' | 'server_proxy' | 'no')}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="all">CORS: All</option>
                  <option value="yes">CORS: Browser Direct (Yes)</option>
                  <option value="server_proxy">CORS: Backend Proxy</option>
                  <option value="no">CORS: No</option>
                </select>
                <select
                  aria-label="Filter by Nigeria availability"
                  value={nigeriaFilter}
                  onChange={(e) => setNigeriaFilter(e.target.value as 'all' | 'yes' | 'conditional')}
                  className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="all">Nigeria Support: All</option>
                  <option value="yes">Nigeria Support: Yes</option>
                  <option value="conditional">Nigeria Support: Conditional</option>
                </select>
              </div>
              <div className="pt-0.5">
                <select
                  aria-label="Filter by functional domain"
                  value={domainFilter}
                  onChange={(e) => setDomainFilter(e.target.value)}
                  className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                >
                  <option value="all">All Functional Domains ({domainOptions.length})</option>
                  {domainOptions.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </div>
            </section>
          )}
        </div>
      )}

      {banner && (
        <div
          className={`flex items-start gap-2 p-3 rounded-xl text-xs border ${
            banner.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200'
              : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
          }`}
        >
          {banner.kind === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
          <span>{banner.text}</span>
        </div>
      )}

      {failoverResult && (
        <section className="bg-white dark:bg-[#0F1D33] border border-blue-200 dark:border-blue-900 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FlaskConical className="w-4 h-4 text-[#2563EB]" />
              Automatic Failover Self-Test — {failoverResult.passed ? 'PASSED' : 'FAILED'}
            </h3>
            <span className="text-slate-400">{new Date(failoverResult.executedAt).toLocaleTimeString()}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {failoverResult.steps.map((s) => (
              <div key={s.name} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                <p className={`font-semibold ${s.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
                  {s.passed ? 'PASS' : 'FAIL'} · {s.name}
                </p>
                <p className="text-slate-500 mt-0.5">{s.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {dbResult && (
        <section className="bg-white dark:bg-[#0F1D33] border border-emerald-200 dark:border-emerald-900 rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <h3 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Database className="w-4 h-4 text-emerald-600" />
              Database Continuity Verification — {dbResult.passed ? 'PASSED' : 'FAILED'}
            </h3>
            <span className="text-slate-400">{new Date(dbResult.executedAt).toLocaleTimeString()}</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {dbResult.checks.map((c) => (
              <div key={c.name} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
                <p className={`font-semibold ${c.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600'}`}>
                  {c.passed ? 'PASS' : 'FAIL'} · {c.name}
                </p>
                <p className="text-slate-500 mt-0.5">{c.detail}</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">{dbResult.freeTierCapacityNote}</p>
        </section>
      )}

      <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 text-xs text-blue-900 dark:text-blue-200 flex items-start gap-2">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <strong>Honest worldwide audit:</strong> Fewer than 100 legitimate, card-free, recurring-free, commercial-permitted providers exist in each infrastructure category globally today. Candidates requiring credit cards, expiring trials, non-commercial licenses (e.g. Vercel Hobby), closed tiers (e.g. CockroachDB Basic, PlanetScale), or paid wallets (SMS) are explicitly marked <strong>excluded</strong> below rather than hidden or fabricated. All provider details stay strictly private to administrators; students see only <strong>FACEPOI Campus AI</strong> and <strong>FACEPOI Campus</strong>.
        </span>
      </div>

      {/* Per-Category Target vs Actual Coverage Table */}
      {data?.categoryCoverage && data.categoryCoverage.length > 0 && (
        <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Worldwide Category Coverage vs. Target (100–200, Cap {maxPerCat})
              </h2>
              <p className="text-[11px] text-slate-500">
                Reports actual eligible recurring free providers per category — even where below the 100-provider target — plus why remaining candidates fail qualification.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCoverage((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
            >
              {showCoverage ? 'Hide Table' : 'Show Table'}
            </button>
          </div>
          {showCoverage && (
            <div className="overflow-x-auto max-h-72 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-50 dark:bg-slate-900 sticky top-0 text-slate-500">
                  <tr>
                    <th className="p-2">Category</th>
                    <th className="p-2 text-right">Discovered</th>
                    <th className="p-2 text-right">Eligible Free</th>
                    <th className="p-2 text-right">Excluded</th>
                    <th className="p-2 text-right">Adapters</th>
                    <th className="p-2 text-right">Live</th>
                    <th className="p-2 text-right">Failover</th>
                    <th className="p-2 text-right">Shortfall (vs 100)</th>
                    <th className="p-2">Continuity Rule</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.categoryCoverage.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setCategoryFilter(row.id)}
                      className="cursor-pointer hover:bg-blue-50/50 dark:hover:bg-slate-800/40"
                    >
                      <td className="p-2 font-semibold text-slate-900 dark:text-white">{row.label}</td>
                      <td className="p-2 text-right font-mono">{row.discoveredTotal}</td>
                      <td className="p-2 text-right font-mono text-emerald-700 dark:text-emerald-400 font-semibold">{row.eligibleRecurringTotal}</td>
                      <td className="p-2 text-right font-mono text-rose-600 dark:text-rose-400">{row.excludedTotal}</td>
                      <td className="p-2 text-right font-mono text-[#2563EB]">{row.implementedAdaptersTotal}</td>
                      <td className="p-2 text-right font-mono text-emerald-600">{row.liveConnectionsTotal}</td>
                      <td className="p-2 text-right font-mono text-violet-600">{row.failoverReadyTotal}</td>
                      <td className="p-2 text-right font-mono text-slate-500">-{row.shortfallFrom100}</td>
                      <td className="p-2 text-slate-500 font-mono text-[10px]">{row.rotationRule}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {showAdd && (
        <form onSubmit={handleRegister} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Register New Compatible Provider Adapter</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input required placeholder="slug-id (e.g. mistral-free)" value={newId} onChange={(e) => setNewId(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
            <input required placeholder="Provider display name" value={newName} onChange={(e) => setNewName(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
            <select value={newCategory} onChange={(e) => setNewCategory(e.target.value as ProviderCategoryId)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white">
              {PROVIDER_CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ({categoryCounts.get(c.id) || 0}/{maxPerCat})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input required placeholder="Free quota label" value={newQuotaLabel} onChange={(e) => setNewQuotaLabel(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
            <input required type="number" placeholder="Limit" value={newQuotaLimit} onChange={(e) => setNewQuotaLimit(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
            <input required placeholder="Unit" value={newQuotaUnit} onChange={(e) => setNewQuotaUnit(e.target.value)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
            <select value={newSchedule} onChange={(e) => setNewSchedule(e.target.value as ResetSchedule)} className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white">
              <option value="daily">Daily reset</option>
              <option value="weekly">Weekly reset</option>
              <option value="monthly">Monthly reset</option>
              <option value="annual">Annual reset</option>
            </select>
          </div>
          <input required type="url" placeholder="Official documentation URL" value={newDocsUrl} onChange={(e) => setNewDocsUrl(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
          <input required placeholder="Adapter integration note" value={newNote} onChange={(e) => setNewNote(e.target.value)} className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white" />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowAdd(false)} className="px-3 py-2 text-xs text-slate-500">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">Add Adapter</button>
          </div>
        </form>
      )}

      {showBulk && (
        <form onSubmit={handleBulkImport} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Bulk Import Legitimate Provider Adapters (up to 100/batch)</h3>
            <p className="text-[11px] text-slate-500">
              All imported entries start as <code className="font-mono">awaiting_credentials</code> (or <code className="font-mono">disabled</code> if paid-only) and respect the {maxPerCat}-per-category cap.
            </p>
          </div>
          <textarea
            required
            rows={5}
            value={bulkJson}
            onChange={(e) => setBulkJson(e.target.value)}
            placeholder='[{"id":"example-free","name":"Example Free API","category":"ai_llm","freeTierEligible":true,"quotaLabel":"100/day","quotaLimit":100,"quotaUnit":"req/day","resetSchedule":"daily","docsUrl":"https://example.com","integrationNote":"Free tier REST adapter"}]'
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-white"
          />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowBulk(false)} className="px-3 py-2 text-xs text-slate-500">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">Import JSON Batch</button>
          </div>
        </form>
      )}

      {/* Status Quick Filter */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'all' as const, label: 'All Discovered' },
          { id: 'eligible' as const, label: 'Eligible Recurring' },
          { id: 'adapters' as const, label: 'Adapters Implemented' },
          { id: 'live' as const, label: 'Live Connections' },
          { id: 'setup_list' as const, label: `Authorization Setup List (${setupChecklistCount})` },
          { id: 'unconfigured' as const, label: 'Awaiting Credentials / Config' },
          { id: 'attention' as const, label: 'Exhausted / Failed / Blocked' },
          { id: 'excluded' as const, label: 'Excluded / Disqualified' },
        ].map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setStatusFilter(f.id)}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border ${
              statusFilter === f.id
                ? 'bg-[#2563EB] border-[#2563EB] text-white'
                : 'bg-white dark:bg-[#0F1D33] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {statusFilter === 'setup_list' && (
        <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-xs text-indigo-950 dark:text-indigo-200 flex items-start gap-2.5">
          <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-400" />
          <div>
            <strong>Secure Credential Onboarding (Zero-Cost Recurring Providers):</strong> Register one official organization account on each provider&apos;s site, then click <strong>Add Credentials</strong> on any eligible card to store keys encrypted on the server (never shown again), or set them permanently in <strong>AI Studio Settings → Secrets</strong>. Click <strong>Probe</strong> afterwards to run live verification.
          </div>
        </div>
      )}

      {/* 24 Category Filter Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold ${
            categoryFilter === 'all' ? 'bg-[#07152E] dark:bg-[#2563EB] text-white' : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          All {PROVIDER_CATEGORIES.length} Categories
        </button>
        {PROVIDER_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategoryFilter(cat.id)}
            className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium ${
              categoryFilter === cat.id ? 'bg-[#07152E] dark:bg-[#2563EB] text-white' : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {cat.label} ({categoryCounts.get(cat.id) || 0}/{maxPerCat})
          </button>
        ))}
      </div>

      {loading ? (
        <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
          Loading live provider status…
        </div>
      ) : visibleProviders.length === 0 ? (
        <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center text-xs text-slate-500">
          No providers match this category and status filter.
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-xl px-3.5 py-2 text-xs">
            <span className="text-slate-600 dark:text-slate-300">
              Showing{' '}
              <strong className="font-mono text-slate-900 dark:text-white">
                {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, visibleProviders.length)}
              </strong>{' '}
              of <strong className="font-mono text-slate-900 dark:text-white">{visibleProviders.length}</strong> matching providers
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold disabled:opacity-40"
              >
                Prev
              </button>
              <span className="font-mono text-[11px] text-slate-500">
                Page {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>

          {paginatedProviders.map((p) => (
            <div key={p.id} className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">{p.name}</h3>
                    {p.operationalStatusLabel && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${OP_STATUS_STYLE[p.operationalStatusLabel]}`}>
                        {p.operationalStatusLabel}
                      </span>
                    )}
                    {p.hostingType && HOSTING_TYPE_META[p.hostingType] && (
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${HOSTING_TYPE_META[p.hostingType].style}`}>
                        {HOSTING_TYPE_META[p.hostingType].label}
                      </span>
                    )}
                    {p.needsBillingReview && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        Admin Review: Billing Details Required
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${STATUS_STYLE[p.status]}`}>
                      {p.status.replace(/_/g, ' ')}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {p.domainGroup || PROVIDER_CATEGORIES.find((c) => c.id === p.category)?.label || p.category}
                    </span>
                    {p.expansionBatch === 'global-100-2026' && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 font-semibold">
                        Phase 2
                      </span>
                    )}
                    {p.expansionBatch === 'phase3-zero-cred-700-2026' && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-100 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300 font-semibold">
                        Phase 3 Zero-Cred
                      </span>
                    )}
                    {p.zeroCredClass && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono">
                        {p.zeroCredClass === 'A_public_service'
                          ? 'Class A: Public API'
                          : p.zeroCredClass === 'B_installable_oss'
                            ? 'Class B: OSS Pkg'
                            : 'Class C: Self-Hosted'}
                      </span>
                    )}
                    {p.corsCompatible && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        CORS: {p.corsCompatible === 'yes' ? 'Direct' : p.corsCompatible === 'server_proxy' ? 'Proxy' : 'No'}
                      </span>
                    )}
                    {p.hqRegion && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-medium">
                        {p.hqRegion}
                      </span>
                    )}
                    {p.nigeriaSupported && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          p.nigeriaSupported === 'yes'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                        }`}
                      >
                        NG: {p.nigeriaSupported}
                      </span>
                    )}
                    {p.lifecycleStage && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold uppercase tracking-wide ${
                          p.lifecycleStage === 'failover_ready'
                            ? 'bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300'
                            : p.lifecycleStage === 'live_connected'
                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              : p.lifecycleStage === 'adapter_implemented'
                                ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {p.lifecycleStage.replace(/_/g, ' ')}
                      </span>
                    )}
                    {p.socialNetworkPermitted && (
                      <span
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                          p.socialNetworkPermitted === 'yes'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : p.socialNetworkPermitted === 'no'
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                        }`}
                      >
                        Public Social: {p.socialNetworkPermitted}
                      </span>
                    )}
                    {p.sharedQuotaGroup && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-mono">
                        shared pool: {p.sharedQuotaGroup}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{p.integrationNote}</p>
                  {p.socialNetworkPolicyNote && (
                    <p className="text-[11px] text-slate-500 mt-0.5">{p.socialNetworkPolicyNote}</p>
                  )}
                  {p.exclusionReason && (
                    <p className="text-[11px] text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-lg px-2.5 py-1.5 mt-1.5">
                      <strong>Why excluded:</strong> {p.exclusionReason}
                    </p>
                  )}
                  {p.lastProbeError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 font-medium">
                      Last probe error: {p.lastProbeError}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={probingId === p.id || Boolean(p.paidOnly) || !p.freeTierEligible}
                    onClick={() => handleProbe(p.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-40"
                  >
                    {probingId === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                    Probe
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(p.paidOnly) || !p.freeTierEligible}
                    onClick={() => handleToggle(p)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                  >
                    {p.status === 'disabled' ? 'Enable' : 'Disable'}
                  </button>
                  {p.websiteUrl && (
                    <a href={p.websiteUrl} target="_blank" rel="noreferrer" className="text-[11px] font-medium text-slate-500 hover:text-[#2563EB] underline">
                      Site
                    </a>
                  )}
                  <a href={p.docsUrl} target="_blank" rel="noreferrer" className="text-[11px] font-medium text-slate-500 hover:text-[#2563EB] underline">
                    Docs
                  </a>
                  <a href={p.pricingUrl || p.docsUrl} target="_blank" rel="noreferrer" aria-label={`Pricing docs for ${p.name}`} className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline">
                    Pricing <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1 border-t border-slate-100 dark:border-slate-800/80">
                <span>Allowance: <strong className="text-slate-700 dark:text-slate-200">{p.quotaLabel}</strong></span>
                <span>
                  Remaining:{' '}
                  <strong className="text-slate-700 dark:text-slate-200">
                    {p.quotaLimit > 0
                      ? `${Math.max(0, p.quotaLimit - p.used).toLocaleString()} / ${p.quotaLimit.toLocaleString()} ${p.quotaUnit} (${Math.max(0, Math.round(((p.quotaLimit - p.used) / p.quotaLimit) * 100))}%)`
                      : 'N/A'}
                  </strong>{' '}
                  ({p.usageSource})
                </span>
                <span>Reset: <strong>{p.isRecurringFree === false ? 'non-recurring' : p.resetSchedule}</strong> · Renewal: {p.renewalDate ? new Date(p.renewalDate).toISOString().slice(0, 10) : '—'}</span>
                <span>Regions: <strong className="text-slate-700 dark:text-slate-200">{(p.regions || ['Global']).join(', ')}</strong></span>
                <span>Billing: <strong className={p.billingRequired ? 'text-rose-600' : 'text-emerald-600'}>{p.billingRequired ? 'Card required' : 'No card required'}</strong> · Overages: <strong>{(p.overagesCanBeDisabled || 'unknown').replace(/_/g, ' ')}</strong></span>
                <span>Warnings: <strong>70/85/95%</strong> · Hard-stop: <strong>{Math.round((p.hardStopThresholdPct ?? 0.95) * 100)}%</strong>{p.integrationMethod ? ` · ${p.integrationMethod.replace(/_/g, ' ')}` : ''}</span>
                {p.commercialUseEligible !== undefined && (
                  <span>Commercial use: <strong className={p.commercialUseEligible ? 'text-emerald-600' : 'text-rose-600'}>{p.commercialUseEligible ? 'Eligible' : 'Restricted'}</strong></span>
                )}
                {p.rateLimitRemaining !== null && p.rateLimitRemaining !== undefined && (
                  <span>Upstream rate limit remaining: <strong>{p.rateLimitRemaining}</strong></span>
                )}
                {p.latencyMs !== null && <span>Latency: <strong>{p.latencyMs}ms</strong></span>}
                {p.lastCheckedAt && (
                  <span>Last check: <strong>{new Date(p.lastCheckedAt).toLocaleString()}</strong></span>
                )}
                {p.packageName && (
                  <span>npm package: <code className="font-mono text-teal-700 dark:text-teal-300">{p.packageName}</code></span>
                )}
                {p.resourceRequirements && (
                  <span className="sm:col-span-2 lg:col-span-3 inline-flex flex-wrap items-center gap-1.5 text-purple-700 dark:text-purple-300">
                    <Cpu className="w-3.5 h-3.5 shrink-0" />
                    <strong>Compute Required:</strong> {p.resourceRequirements.cpu} · {p.resourceRequirements.ram} · {p.resourceRequirements.storage} · {p.resourceRequirements.network}
                  </span>
                )}
                {p.geographicRestrictions && <span className="sm:col-span-2 lg:col-span-3">Geo restrictions: <strong className="text-slate-700 dark:text-slate-200">{p.geographicRestrictions}</strong></span>}
                {p.freeTierRestrictions && <span className="sm:col-span-2 lg:col-span-3">Free-tier terms: <strong className="text-slate-700 dark:text-slate-200">{p.freeTierRestrictions}</strong></span>}
                {p.envKeysRequired.length > 0 && (
                  <span className="sm:col-span-2">
                    Credentials:{' '}
                    <code className="font-mono">{p.envKeysRequired.join(', ')}</code>
                    {p.credentialSource && p.credentialSource !== 'not_required' && (
                      <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold">
                        {p.credentialSource === 'env'
                          ? 'Server Env'
                          : p.credentialSource === 'vault'
                            ? 'Encrypted Vault'
                            : 'Not Set'}
                      </span>
                    )}
                  </span>
                )}
                {p.verificationSteps && (
                  <div className="sm:col-span-2 lg:col-span-3 flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-wide mr-1">
                      Live Checks:
                    </span>
                    {(
                      [
                        ['DNS', p.verificationSteps.dns],
                        ['HTTPS', p.verificationSteps.https],
                        ['Auth', p.verificationSteps.auth],
                        ['Request', p.verificationSteps.request],
                        ['Response', p.verificationSteps.response],
                        ['Rate Limits', p.verificationSteps.rateLimits],
                      ] as const
                    ).map(([label, ok]) => (
                      <span
                        key={label}
                        className={`text-[10px] px-2 py-0.5 rounded-md font-semibold ${
                          ok
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                            : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {ok ? '✓' : '—'} {label}
                      </span>
                    ))}
                    {p.httpStatusCode !== null && p.httpStatusCode !== undefined && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                        HTTP {p.httpStatusCode}
                      </span>
                    )}
                    {p.dnsAddress && (
                      <span className="text-[10px] font-mono text-slate-400 truncate max-w-[180px]">
                        {p.dnsAddress}
                      </span>
                    )}
                  </div>
                )}
                {p.freeTierEligible && !p.paidOnly && p.envKeysRequired.length > 0 && (
                  <div className="sm:col-span-2 lg:col-span-3 mt-1">
                    <button
                      type="button"
                      onClick={() => setOpenCredProviderId(openCredProviderId === p.id ? null : p.id)}
                      className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2563EB] hover:underline"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      {openCredProviderId === p.id ? 'Hide Credential Onboarding' : 'Add / Manage Encrypted Credentials'}
                    </button>
                    {openCredProviderId === p.id && (
                      <div className="mt-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-600 dark:text-slate-300">
                            Official signup:{' '}
                            <a
                              href={p.websiteUrl || p.docsUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#2563EB] font-semibold underline"
                            >
                              {p.websiteUrl || p.docsUrl}
                            </a>
                          </span>
                          <span className="text-[10px] text-slate-400">
                            Values are encrypted on the server and never returned to the browser.
                          </span>
                        </div>
                        <div className="space-y-2">
                          {p.envKeysRequired.map((envKey) => {
                            const slot = data?.credentialStatus?.[p.id]?.find((s) => s.envKey === envKey);
                            const slotKey = `${p.id}::${envKey}`;
                            const isBusy = savingCredSlot === slotKey;
                            return (
                              <div key={envKey} className="flex flex-col sm:flex-row sm:items-center gap-2">
                                <div className="min-w-[180px] flex items-center gap-1.5">
                                  <code className="text-[11px] font-mono text-slate-800 dark:text-slate-100">{envKey}</code>
                                  <span
                                    className={`text-[9px] px-1.5 py-0.5 rounded font-semibold ${
                                      slot?.configured
                                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                        : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                                    }`}
                                  >
                                    {slot?.source === 'env'
                                      ? 'Server Env'
                                      : slot?.source === 'vault'
                                        ? 'Vault'
                                        : 'Missing'}
                                  </span>
                                </div>
                                <input
                                  type="password"
                                  autoComplete="off"
                                  placeholder={slot?.source === 'env' ? 'Set in AI Studio Secrets' : `Paste ${envKey}`}
                                  value={credDrafts[slotKey] || ''}
                                  onChange={(e) => setCredDrafts((prev) => ({ ...prev, [slotKey]: e.target.value }))}
                                  className="flex-1 min-h-[34px] px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B172B] text-xs font-mono text-slate-900 dark:text-white"
                                />
                                <button
                                  type="button"
                                  disabled={isBusy || !credDrafts[slotKey]?.trim()}
                                  onClick={() => handleSaveCredential(p.id, envKey)}
                                  className="min-h-[34px] px-3 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold disabled:opacity-40"
                                >
                                  {isBusy ? 'Saving…' : 'Save'}
                                </button>
                                {slot?.source === 'vault' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => handleDeleteCredential(p.id, envKey)}
                                    className="min-h-[34px] px-2.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-[11px] font-semibold disabled:opacity-40"
                                  >
                                    Remove
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        <p className="text-[10px] text-slate-500">
                          {data?.vaultPersistent
                            ? 'Encrypted vault keys persist with the configured server key. Click Probe after saving to run live verification.'
                            : 'Keys saved here are encrypted in server memory for the active session. For permanent storage across restarts, also add them in AI Studio Settings → Secrets.'}
                        </p>
                      </div>
                    )}
                  </div>
                )}
                {p.setupInstructions && p.freeTierEligible && !p.paidOnly && !p.credentialsPresent && (
                  <div className="sm:col-span-2 lg:col-span-3 mt-1 p-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300">
                    <strong className="text-slate-800 dark:text-slate-100">Setup Instructions:</strong> {p.setupInstructions}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {data && data.events.length > 0 && (
        <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Activity className="w-4 h-4 text-[#2563EB]" />
              <span>Complete Failover, Recovery &amp; Registry Event Log ({data.events.length})</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'switched', 'prepared', 'recovered', 'queued', 'blocked'] as const).map((out) => (
                <button
                  key={out}
                  type="button"
                  onClick={() => setEventOutcomeFilter(out)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold capitalize border ${
                    eventOutcomeFilter === out
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {out}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {data.events
              .filter((ev) => eventOutcomeFilter === 'all' || ev.outcome === eventOutcomeFilter)
              .map((ev) => (
                <div key={ev.id} className="text-xs p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold">{ev.fromProvider}</span> →{' '}
                    <span className="font-semibold text-[#2563EB]">{ev.toProvider || 'Queue / Hold'}</span> · {ev.reason}
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-500">
                    {ev.capabilityPool && <span>[{ev.capabilityPool}]</span>}
                    {typeof ev.switchingTimeMs === 'number' && <span>{ev.switchingTimeMs}ms</span>}
                    <span>{new Date(ev.timestamp).toLocaleTimeString()}</span>
                  </div>
                </div>
              ))}
          </div>
        </section>
      )}
        </>
      )}
    </div>
  );
}
