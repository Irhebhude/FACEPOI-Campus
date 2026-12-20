import type {
  FailureClassification,
  ProviderCategoryId,
  ProviderEntry,
  QuotaVisibility,
  RotationEvent,
} from './types';

export const CONSERVATIVE_UNVERIFIED_RPM = 15;

export const MAX_PROVIDERS_PER_CATEGORY = 400;

export interface ProviderCategoryMeta {
  id: ProviderCategoryId;
  label: string;
  targetMin: number;
  targetMax: number;
  rotationRule: 'stateless_failover' | 'replication_verified' | 'storage_checksummed';
  note: string;
}

export const PROVIDER_CATEGORIES: ProviderCategoryMeta[] = [
  { id: 'ai_llm', label: 'AI Language Models', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Free-tier LLM APIs with automatic quota & circuit-breaker failover.' },
  { id: 'ai_vision', label: 'AI Image Processing', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Advisory-only image understanding, tagging, and anomaly inspection.' },
  { id: 'ocr', label: 'OCR', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Text extraction adapters for student verification documents (never auto-verifies).' },
  { id: 'database', label: 'Databases', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'replication_verified', note: 'Writable cutover requires verified replication and schema parity.' },
  { id: 'backend_hosting', label: 'Backend Hosting', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Health-checked Node.js / container compute nodes.' },
  { id: 'api_hosting', label: 'API Hosting', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Stateless API gateways with sliding-window rate limiting.' },
  { id: 'auth', label: 'Authentication', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'replication_verified', note: 'Federated identity to prevent duplicate student accounts.' },
  { id: 'object_storage', label: 'Object Storage', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'storage_checksummed', note: 'Checksummed S3-compatible object stores outside Firestore.' },
  { id: 'image_hosting', label: 'Image Storage', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'storage_checksummed', note: 'Compressed WebP/JPEG media delivery for low-bandwidth campuses.' },
  { id: 'video_storage', label: 'Video Storage', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'storage_checksummed', note: 'Large video assets require external zero-egress storage.' },
  { id: 'audio_storage', label: 'Audio Storage', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'storage_checksummed', note: 'Voice notes and lecture audio archival buckets.' },
  { id: 'document_storage', label: 'Document Storage', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'storage_checksummed', note: 'PDFs, lecture notes, and past questions with SHA-256 checksums.' },
  { id: 'cdn', label: 'CDN', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Global edge caching for fast mobile loads.' },
  { id: 'realtime', label: 'Realtime Messaging', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Live WebSocket and Firestore snapshot delivery.' },
  { id: 'push', label: 'Push Notifications', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Zero-cost Web Push / FCM notifications.' },
  { id: 'email', label: 'Email Delivery', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Transactional verification & alert email adapters.' },
  { id: 'sms', label: 'SMS Gateways', targetMin: 0, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Paid-only gateways are strictly blocked under the ₦0 budget.' },
  { id: 'caching', label: 'Caching', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Serverless Redis / read-through caches.' },
  { id: 'search', label: 'Search Engines', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Full-text campus and academic resource indexing.' },
  { id: 'workers', label: 'Background Workers', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Scheduled renewal checks and async jobs.' },
  { id: 'queues', label: 'Message Queues', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Deferred dead-letter queues when providers exhaust quotas.' },
  { id: 'monitoring', label: 'Monitoring', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Runtime error tracking and uptime probes.' },
  { id: 'analytics', label: 'Analytics', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'stateless_failover', note: 'Privacy-first usage metrics without ad tracking.' },
  { id: 'backup', label: 'Backup and Recovery', targetMin: 1, targetMax: MAX_PROVIDERS_PER_CATEGORY, rotationRule: 'storage_checksummed', note: 'Scheduled encrypted snapshots and restore verification.' },
];

export const THRESHOLD_MONITOR_70 = 0.7;
export const THRESHOLD_PREPARE_80 = 0.8;
export const DEFAULT_PRE_EXHAUSTION_THRESHOLD_PCT = 0.85;
export const DEFAULT_HARD_STOP_THRESHOLD_PCT = 0.95;
export const THRESHOLD_EXHAUSTED_100 = 1.0;

export const CANARY_TRAFFIC_STEPS = [10, 25, 50, 100] as const;

export type UsageThresholdStage =
  | 'unmeasured'
  | 'normal'
  | 'monitor_70'
  | 'prepare_80'
  | 'prefer_switch_85'
  | 'hard_stop_95'
  | 'exhausted_100';

export function getRemainingAllowance(provider: ProviderEntry): number {
  if (typeof provider.quotaRemainingReported === 'number' && provider.quotaRemainingReported >= 0) {
    return provider.quotaRemainingReported;
  }
  return Math.max(0, provider.quotaLimit - provider.used);
}

export function getUsageRatio(provider: ProviderEntry): number {
  if (provider.quotaLimit <= 0) return 1;
  return provider.used / provider.quotaLimit;
}

export function hasMeasuredUsage(provider: ProviderEntry): boolean {
  if (provider.usageSource === 'unconnected') return false;
  if (provider.quotaLimit <= 0) return false;
  return true;
}

export function evaluateUsageThreshold(provider: ProviderEntry): {
  measured: boolean;
  ratio: number | null;
  stage: UsageThresholdStage;
} {
  if (!hasMeasuredUsage(provider)) {
    return { measured: false, ratio: null, stage: 'unmeasured' };
  }
  const ratio = getUsageRatio(provider);
  const preparePct = provider.prepareThresholdPct ?? THRESHOLD_PREPARE_80;
  const switchPct = provider.preExhaustionThresholdPct ?? DEFAULT_PRE_EXHAUSTION_THRESHOLD_PCT;
  const hardStopPct = provider.hardStopThresholdPct ?? DEFAULT_HARD_STOP_THRESHOLD_PCT;

  if (ratio >= THRESHOLD_EXHAUSTED_100 || provider.status === 'quota_exhausted') {
    return { measured: true, ratio, stage: 'exhausted_100' };
  }
  if (ratio >= hardStopPct) {
    return { measured: true, ratio, stage: 'hard_stop_95' };
  }
  if (ratio >= switchPct) {
    return { measured: true, ratio, stage: 'prefer_switch_85' };
  }
  if (ratio >= preparePct) {
    return { measured: true, ratio, stage: 'prepare_80' };
  }
  if (ratio >= THRESHOLD_MONITOR_70) {
    return { measured: true, ratio, stage: 'monitor_70' };
  }
  return { measured: true, ratio, stage: 'normal' };
}

export function shouldRotatePreExhaustion(
  provider: ProviderEntry,
  thresholdPct = provider.preExhaustionThresholdPct ?? DEFAULT_PRE_EXHAUSTION_THRESHOLD_PCT
): boolean {
  if (provider.usageSource === 'unconnected') return false;
  if (provider.quotaLimit <= 0) return false;
  return getUsageRatio(provider) >= thresholdPct;
}

export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs = Date.now(),
  maxClampMs = 3_600_000
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(maxClampMs, Math.round(asSeconds * 1000));
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.min(maxClampMs, Math.max(0, parsedDate - nowMs));
  }
  return null;
}

export function computeBackoffWithJitterMs(
  attempt: number,
  baseMs = 350,
  maxMs = 8_000,
  randomFn: () => number = Math.random
): number {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  // Full/equal jitter blend in [0.5 * exp, exp] so callers never synchronize thundering-herd retries
  const jitterFactor = 0.5 + Math.max(0, Math.min(1, randomFn())) * 0.5;
  return Math.round(exp * jitterFactor);
}

export function classifyProviderFailure(input: {
  statusCode?: number | null;
  message?: string;
  isTimeout?: boolean;
}): FailureClassification {
  const msg = (input.message || '').toLowerCase();
  const code = input.statusCode ?? null;

  if (
    input.isTimeout ||
    msg.includes('abort') ||
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    msg.includes('deadline exceeded') ||
    msg.includes('etimedout')
  ) {
    return 'timeout';
  }
  if (
    msg.includes('malformed') ||
    msg.includes('invalid json') ||
    msg.includes('unexpected token') ||
    msg.includes('unexpected end of json') ||
    msg.includes('schema mismatch') ||
    msg.includes('empty response') ||
    msg.includes('parse error') ||
    msg.includes('expected json')
  ) {
    return 'malformed_response';
  }
  if (
    msg.includes('quota') ||
    msg.includes('exceeded your current quota') ||
    msg.includes('insufficient_quota') ||
    msg.includes('billing hard limit') ||
    msg.includes('monthly limit') ||
    msg.includes('daily limit')
  ) {
    return 'quota_exhausted';
  }
  if (code === 429 || msg.includes('429') || msg.includes('rate limit') || msg.includes('too many requests')) {
    return 'rate_limited';
  }
  if (
    code === 503 ||
    code === 529 ||
    msg.includes('capacity') ||
    msg.includes('overloaded') ||
    msg.includes('busy') ||
    msg.includes('model_is_overloaded')
  ) {
    return 'capacity_error';
  }
  if (
    code === 401 ||
    code === 403 ||
    msg.includes('unauthorized') ||
    msg.includes('forbidden') ||
    msg.includes('invalid api key') ||
    msg.includes('authentication')
  ) {
    return 'auth_failed';
  }
  if (
    msg.includes('enotfound') ||
    msg.includes('econnrefused') ||
    msg.includes('econnreset') ||
    msg.includes('dns') ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  ) {
    return 'connectivity_error';
  }
  if (code !== null && code >= 500) {
    return 'upstream_5xx';
  }
  return 'unknown_error';
}

export function computeDynamicCooldownMs(
  failureClass: FailureClassification,
  flapCount = 0,
  retryAfterMs?: number | null
): number {
  let baseMs = 120_000;
  if (failureClass === 'rate_limited') baseMs = 60_000;
  else if (failureClass === 'capacity_error') baseMs = 90_000;
  else if (failureClass === 'malformed_response') baseMs = 120_000;
  else if (failureClass === 'timeout' || failureClass === 'upstream_5xx') baseMs = 120_000;
  else if (failureClass === 'connectivity_error') baseMs = 180_000;
  else if (failureClass === 'auth_failed') baseMs = 600_000;
  else if (failureClass === 'quota_exhausted') baseMs = 900_000;

  // Anti-flapping escalation: double cooldown per consecutive flap up to 16x (max 1 hour)
  const flapMultiplier = Math.pow(2, Math.min(4, Math.max(0, flapCount)));
  const scaled = Math.min(3_600_000, baseMs * flapMultiplier);
  if (typeof retryAfterMs === 'number' && retryAfterMs > 0) {
    return Math.max(scaled, Math.min(3_600_000, retryAfterMs));
  }
  return scaled;
}

export function classifyQuotaVisibility(provider: ProviderEntry): QuotaVisibility {
  if (
    provider.usageSource === 'provider_reported' ||
    typeof provider.rateLimitRemaining === 'number' ||
    typeof provider.quotaRemainingReported === 'number' ||
    Boolean(provider.rateLimitResetAt)
  ) {
    return 'verified_headers';
  }
  const label = (provider.quotaLabel || '').toLowerCase();
  const hasExplicitDocumentedCap =
    provider.quotaLimit > 0 &&
    !label.includes('unverified') &&
    !label.includes('check docs') &&
    !label.includes('varies') &&
    !label.includes('unspecified') &&
    (Boolean(provider.monthlyQuotaLabel) ||
      Boolean(provider.dailyQuotaLabel) ||
      Boolean(provider.rollingQuotaLabel) ||
      /\d/.test(label));

  if (hasExplicitDocumentedCap) {
    return 'documented_limit';
  }
  return 'quota_unverified';
}

const DOMAIN_TO_POOL_MAP: Record<string, string> = {
  'AI Language Models': 'ai_llm',
  'AI Inference / LLMs': 'ai_llm',
  'Open-source AI inference tools': 'ai_llm',
  'AI Vision / Image Analysis': 'ai_vision',
  'Embeddings & Reranking': 'ai_embeddings',
  'OCR & Document Parsing': 'ocr',
  'OCR and document processing': 'ocr',
  'Translation & Language': 'translation',
  'Language translation and language datasets': 'translation',
  'Natural language processing': 'nlp',
  'Speech-to-Text / Audio': 'speech_audio',
  'Text-to-Speech': 'speech_audio',
  'Weather & Climate': 'weather',
  'Public weather and climate data': 'weather',
  'Geolocation & Geocoding': 'geolocation',
  'Maps, Routing & Elevation': 'geolocation',
  'Global geographical and mapping data': 'geolocation',
  'Geocoding and location intelligence': 'geolocation',
  'DNS & Network Intel': 'dns_rdap',
  'Public DNS and domain utilities': 'dns_rdap',
  'Cybersecurity & Threat Intel': 'security_intel',
  'Security and vulnerability intelligence feeds': 'security_intel',
  'Public Transport & Mobility': 'mobility',
  'Public transport and mobility datasets': 'mobility',
  'Currency & Financial Data': 'finance',
  'Public financial and economic datasets': 'finance',
  'Search & Knowledge': 'search',
  'Search and indexing engines': 'search',
  'Scholarly & Academic Research': 'scholarly',
  'Scientific and research datasets': 'scholarly',
  'Books and publication metadata': 'scholarly',
  'Education and academic resources': 'education',
  'Public databases and open-data sources': 'open_data',
  'Public government datasets': 'government_data',
  'CDN & Static Delivery': 'cdn',
  'CDN and static asset infrastructure': 'cdn',
  'Object & File Storage': 'object_storage',
  'Image Processing & Optimization': 'image_hosting',
  'Image processing': 'image_hosting',
  'Video Hosting & Streaming': 'video_storage',
  'Audio Hosting & Processing': 'audio_storage',
  'Video and audio processing': 'media_processing',
  'Public media metadata': 'media_metadata',
  'Document Storage': 'document_storage',
  'SQL & Distributed Databases': 'database',
  'NoSQL & Key-Value Databases': 'database',
  'Open-source relational databases': 'database',
  'Open-source document databases': 'database',
  'Vector Databases': 'vector_database',
  'Open-source vector databases': 'vector_database',
  'Authentication & Identity': 'auth',
  'Open-source authentication infrastructure': 'auth',
  'Serverless & Functions': 'workers',
  'Backend Hosting': 'backend_hosting',
  'API Gateways & Hosting': 'api_hosting',
  'Realtime Messaging': 'realtime',
  'Realtime communication infrastructure': 'realtime',
  'Push Notifications': 'push',
  'Open-source notification systems': 'push',
  'Email Delivery': 'email',
  'Background Jobs & Queues': 'queues',
  'Caching & Edge KV': 'caching',
  'Caching and queue systems': 'caching',
  'Analytics & Telemetry': 'analytics',
  'Monitoring & Uptime': 'monitoring',
  'Public internet measurement datasets': 'monitoring',
  'Monitoring, logging and analytics tools': 'monitoring',
  'Backup & Recovery': 'backup',
};

export function deriveCapabilityPoolId(provider: ProviderEntry): string {
  if (provider.capabilityPool) return provider.capabilityPool;
  if (provider.compatibilityProfile?.capabilityPool) {
    return provider.compatibilityProfile.capabilityPool;
  }
  const domain = (provider.domainGroup || '').trim();
  if (domain && DOMAIN_TO_POOL_MAP[domain]) {
    return DOMAIN_TO_POOL_MAP[domain];
  }
  if (domain && provider.expansionBatch === 'phase3-zero-cred-700-2026') {
    return `pool:${domain.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')}`;
  }
  return provider.category;
}

export const STATEFUL_CAPABILITY_POOLS = new Set([
  'database',
  'auth',
  'object_storage',
  'image_hosting',
  'video_storage',
  'audio_storage',
  'document_storage',
  'backup',
  'vector_database',
]);

export function isStatefulProvider(provider: ProviderEntry): boolean {
  const pool = deriveCapabilityPoolId(provider);
  if (STATEFUL_CAPABILITY_POOLS.has(pool)) {
    if (
      provider.zeroCredClass === 'B_installable_oss' &&
      (pool === 'image_hosting' || pool === 'document_storage')
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function isStatefulContinuityCategory(category: ProviderCategoryId): boolean {
  const meta = PROVIDER_CATEGORIES.find((c) => c.id === category);
  return meta?.rotationRule === 'replication_verified' || meta?.rotationRule === 'storage_checksummed';
}

export function isEligibleForRotation(provider: ProviderEntry, now: Date = new Date()): boolean {
  if (provider.paidOnly || !provider.freeTierEligible) return false;
  if (provider.isRecurringFree === false) return false;
  if (provider.socialNetworkPermitted === 'no') return false;
  if (provider.commercialUseEligible === false) return false;
  if (
    provider.status === 'disabled' ||
    provider.status === 'awaiting_credentials' ||
    provider.status === 'configuration_required' ||
    provider.status === 'incompatible' ||
    provider.status === 'temporarily_unavailable'
  ) {
    return false;
  }
  if (provider.circuitState === 'open') return false;

  if (provider.cooldownUntil) {
    const cdMs = Date.parse(provider.cooldownUntil);
    if (!Number.isNaN(cdMs) && cdMs > now.getTime()) return false;
  }
  if (provider.retryAfterAt) {
    const raMs = Date.parse(provider.retryAfterAt);
    if (!Number.isNaN(raMs) && raMs > now.getTime()) return false;
  }

  const renewed = new Date(provider.renewalDate) <= now;
  const remaining = getRemainingAllowance(provider);
  if (remaining <= 0 && !renewed) return false;
  if (
    provider.usageSource !== 'unconnected' &&
    shouldRotatePreExhaustion(provider) &&
    !renewed
  ) {
    return false;
  }
  if (
    (provider.status === 'quota_exhausted' ||
      provider.status === 'rate_limited' ||
      provider.status === 'renewal_pending') &&
    !renewed
  ) {
    return false;
  }

  return true;
}

export function getResetSchedulePriority(schedule: ProviderEntry['resetSchedule']): number {
  if (schedule === 'monthly') return 0;
  if (schedule === 'daily') return 1;
  if (schedule === 'weekly') return 2;
  return 3;
}

export function scoreCompatibleCandidate(
  candidate: ProviderEntry,
  sourceProvider?: ProviderEntry,
  now: Date = new Date()
): number {
  let score = 0;

  // 1. Health check & verification posture
  if (candidate.status === 'connected_active') score += 40;
  else if (candidate.status === 'connected_standby') score += 30;
  if (candidate.verifiedByLiveTest === true && candidate.responseValidated !== false) score += 15;

  // 2. Cost & reset schedule priority (monthly > daily > weekly, commercial OK)
  score += (3 - getResetSchedulePriority(candidate.resetSchedule)) * 25;
  if (candidate.commercialUseEligible !== false && candidate.socialNetworkPermitted === 'yes') score += 6;

  // 3. Actual quota availability & quota visibility (prefer verified header/documented quota)
  const qVis = candidate.quotaVisibility ?? classifyQuotaVisibility(candidate);
  if (qVis === 'verified_headers') score += 18;
  else if (qVis === 'documented_limit') score += 10;
  else score -= 4; // conservative preference for verified limits over unverified public endpoints

  if (candidate.quotaLimit > 0) {
    const remRatio = Math.max(0, Math.min(1, getRemainingAllowance(candidate) / candidate.quotaLimit));
    score += remRatio * 30;
  }

  // 4. Geographic coverage (Nigeria-accessible first)
  if (candidate.nigeriaSupported === 'yes') score += 18;
  else if (candidate.nigeriaSupported === 'conditional') score += 6;

  // 5. Response time (lower latency scores higher)
  if (typeof candidate.latencyMs === 'number' && candidate.latencyMs > 0) {
    score += Math.max(0, 15 - candidate.latencyMs / 250);
  }

  // 6. Reliability (canary weight + flap & recent error penalty)
  const weight = candidate.trafficWeightPct ?? 100;
  score += (weight / 100) * 20;
  score -= Math.min(30, (candidate.flapCount ?? 0) * 8);
  score -= Math.min(15, (candidate.errorCount ?? 0) * 3);

  // 7. Authentication simplicity (keyless public & verified OSS preferred when equal)
  if (candidate.zeroCredClass === 'A_public_service' || candidate.zeroCredClass === 'B_installable_oss') {
    score += 5;
  } else if (candidate.authVerified === true) {
    score += 4;
  }

  // 8. Data quality, freshness & format affinity
  if (candidate.compatibilityProfile?.freshnessTier === 'realtime') score += 4;
  if (sourceProvider?.compatibilityProfile && candidate.compatibilityProfile) {
    const srcOut = new Set(sourceProvider.compatibilityProfile.outputFormats ?? []);
    const candOut = candidate.compatibilityProfile.outputFormats ?? [];
    if (candOut.some((f) => srcOut.has(f))) score += 10;
  }

  // Fresh probe recency bonus
  if (candidate.lastCheckedAt) {
    const ageMin = Math.max(0, (now.getTime() - Date.parse(candidate.lastCheckedAt)) / 60_000);
    if (ageMin <= 60) score += 5;
  }

  return score;
}

export function selectCompatibleFailoverCandidates(
  providers: ProviderEntry[],
  poolOrCategory: string,
  options?: {
    excludeIds?: Set<string>;
    sourceProvider?: ProviderEntry;
    requireLiveVerified?: boolean;
    now?: Date;
  }
): ProviderEntry[] {
  const now = options?.now ?? new Date();
  const requireLive = options?.requireLiveVerified ?? true;
  const exclude = options?.excludeIds;

  return providers
    .filter((p) => {
      if (exclude?.has(p.id)) return false;
      const pool = deriveCapabilityPoolId(p);
      if (pool !== poolOrCategory && p.category !== poolOrCategory) return false;
      if (poolOrCategory.startsWith('pool:') && pool !== poolOrCategory) return false;
      if (requireLive && p.verifiedByLiveTest !== true) return false;
      return isEligibleForRotation(p, now);
    })
    .sort((a, b) => {
      const schedDiff = getResetSchedulePriority(a.resetSchedule) - getResetSchedulePriority(b.resetSchedule);
      if (schedDiff !== 0) return schedDiff;
      return (
        scoreCompatibleCandidate(b, options?.sourceProvider, now) -
        scoreCompatibleCandidate(a, options?.sourceProvider, now)
      );
    });
}

export function selectNextEligibleProvider(
  providers: ProviderEntry[],
  category: ProviderCategoryId,
  currentProviderId?: string,
  now: Date = new Date()
): ProviderEntry | null {
  const current = currentProviderId ? providers.find((p) => p.id === currentProviderId) : undefined;
  const targetPool = current ? deriveCapabilityPoolId(current) : category;
  const candidates = providers
    .filter((p) => {
      if (p.id === currentProviderId) return false;
      if (current) {
        return deriveCapabilityPoolId(p) === targetPool && p.category === category;
      }
      return p.category === category;
    })
    .filter((p) => isEligibleForRotation(p, now))
    .sort((a, b) => {
      if (a.status === 'connected_active' && b.status !== 'connected_active') return -1;
      if (b.status === 'connected_active' && a.status !== 'connected_active') return 1;
      const schedDiff = getResetSchedulePriority(a.resetSchedule) - getResetSchedulePriority(b.resetSchedule);
      if (schedDiff !== 0) return schedDiff;
      const pctA = a.quotaLimit > 0 ? getRemainingAllowance(a) / a.quotaLimit : 0;
      const pctB = b.quotaLimit > 0 ? getRemainingAllowance(b) / b.quotaLimit : 0;
      return pctB - pctA;
    });

  return candidates[0] ?? null;
}

export function reactivateRenewedProviders(
  providers: ProviderEntry[],
  now: Date = new Date()
): { updated: ProviderEntry[]; reactivatedIds: string[] } {
  const reactivatedIds: string[] = [];
  const updated = providers.map((p) => {
    if (p.paidOnly || !p.freeTierEligible) return p;
    const renewal = new Date(p.renewalDate);
    if (Number.isNaN(renewal.getTime()) || renewal > now) return p;

    const nextRenewal = new Date(renewal);
    if (p.resetSchedule === 'daily') nextRenewal.setUTCDate(nextRenewal.getUTCDate() + 1);
    else if (p.resetSchedule === 'weekly') nextRenewal.setUTCDate(nextRenewal.getUTCDate() + 7);
    else if (p.resetSchedule === 'monthly') nextRenewal.setUTCMonth(nextRenewal.getUTCMonth() + 1);
    else nextRenewal.setUTCFullYear(nextRenewal.getUTCFullYear() + 1);

    if (
      p.status === 'quota_exhausted' ||
      p.status === 'rate_limited' ||
      p.status === 'renewal_pending' ||
      p.used > 0
    ) {
      reactivatedIds.push(p.id);
      return {
        ...p,
        used: 0,
        errorCount: 0,
        circuitState: 'closed' as const,
        recoveryStage: 'healthy' as const,
        trafficWeightPct: 100,
        cooldownUntil: null,
        retryAfterAt: null,
        lastQuotaResetAt: now.toISOString(),
        status:
          p.status === 'quota_exhausted' ||
          p.status === 'rate_limited' ||
          p.status === 'renewal_pending'
            ? ('connected_standby' as const)
            : p.status,
        renewalDate: nextRenewal.toISOString(),
      };
    }
    return p;
  });

  return { updated, reactivatedIds };
}

export function executeSafeRotation(
  providers: ProviderEntry[],
  category: ProviderCategoryId,
  reason: string,
  continuityVerified = false,
  now: Date = new Date(),
  preExhaustion = false
): { updatedProviders: ProviderEntry[]; event: RotationEvent } {
  const meta = PROVIDER_CATEGORIES.find((c) => c.id === category);
  const current = providers.find((p) => p.category === category && p.status === 'connected_active');

  if (
    (meta?.rotationRule === 'replication_verified' || meta?.rotationRule === 'storage_checksummed') &&
    !continuityVerified
  ) {
    const kindLabel =
      meta.rotationRule === 'replication_verified'
        ? 'canonical database/auth'
        : 'media/object/backup storage';
    return {
      updatedProviders: providers,
      event: {
        id: `rot-${Date.now()}`,
        timestamp: now.toISOString(),
        category,
        capabilityPool: current ? deriveCapabilityPoolId(current) : category,
        fromProvider: current?.name ?? 'None',
        toProvider: null,
        reason: `${reason} — blocked: ${kindLabel} cutover requires verified data continuity/parity before switching (never switches to an empty destination).`,
        safeToSwitch: false,
        preExhaustion,
        outcome: 'blocked',
      },
    };
  }

  const next = selectNextEligibleProvider(providers, category, current?.id, now);
  if (!next) {
    return {
      updatedProviders: providers,
      event: {
        id: `rot-${Date.now()}`,
        timestamp: now.toISOString(),
        category,
        capabilityPool: current ? deriveCapabilityPoolId(current) : category,
        fromProvider: current?.name ?? 'None',
        toProvider: null,
        reason: `${reason} — no eligible ₦0 standby provider available; operations queued safely.`,
        safeToSwitch: true,
        preExhaustion,
        outcome: 'queued',
      },
    };
  }

  const updatedProviders = providers.map((p) => {
    if (current && p.id === current.id) {
      const nextStatus =
        getRemainingAllowance(p) <= 0 || (preExhaustion && shouldRotatePreExhaustion(p))
          ? 'quota_exhausted'
          : 'connected_standby';
      return { ...p, status: nextStatus as ProviderEntry['status'] };
    }
    if (p.id === next.id) {
      return { ...p, status: 'connected_active' as const };
    }
    return p;
  });

  return {
    updatedProviders,
    event: {
      id: `rot-${Date.now()}`,
      timestamp: now.toISOString(),
      category,
      capabilityPool: deriveCapabilityPoolId(next),
      fromProvider: current?.name ?? 'Unassigned',
      toProvider: next.name,
      reason,
      safeToSwitch: true,
      preExhaustion,
      outcome: 'switched',
    },
  };
}

export function summarizeCategoryCoverage(providers: ProviderEntry[]) {
  return PROVIDER_CATEGORIES.map((cat) => {
    const entries = providers.filter((p) => p.category === cat.id);
    const eligibleRecurring = entries.filter(
      (p) =>
        p.freeTierEligible &&
        !p.paidOnly &&
        p.isRecurringFree !== false &&
        p.socialNetworkPermitted !== 'no'
    ).length;
    const excluded = entries.length - eligibleRecurring;
    const implementedAdapters = entries.filter((p) => p.adapterImplemented === true).length;
    const connected = entries.filter(
      (p) =>
        (p.status === 'connected_active' || p.status === 'connected_standby') &&
        p.verifiedByLiveTest === true
    ).length;
    const failoverReady = connected >= 2 ? connected : 0;
    const awaiting = entries.filter(
      (p) => p.status === 'awaiting_credentials' || p.status === 'configuration_required'
    ).length;
    const degraded = entries.filter(
      (p) =>
        p.status === 'quota_exhausted' ||
        p.status === 'rate_limited' ||
        p.status === 'temporarily_unavailable' ||
        p.status === 'renewal_pending'
    ).length;
    const disabled = entries.filter((p) => p.status === 'disabled').length;
    return {
      ...cat,
      targetMin: 100,
      targetMax: MAX_PROVIDERS_PER_CATEGORY,
      discovered: entries.length,
      registered: entries.length,
      eligibleRecurring,
      excluded,
      implementedAdapters,
      connected,
      failoverReady,
      awaiting,
      degraded,
      disabled,
      remainingCapacity: Math.max(0, MAX_PROVIDERS_PER_CATEGORY - entries.length),
      shortfallFrom100: Math.max(0, 100 - eligibleRecurring),
    };
  });
}
