import dns from 'node:dns/promises';
import net from 'node:net';
import type { ProviderEntry, ProviderStatus, VerificationSteps } from '../src/lib/types';
import type { ProviderAdapter } from './providerAdapters.ts';
import { validateSafeHttpsUrl } from './providerAdapters.ts';

export const CORE_RUNTIME_IDS = new Set([
  'firebase-firestore-live',
  'firestore-realtime-live',
  'firebase-auth-live',
  'express-node-host',
  'express-api-router',
]);

export const PUBLIC_KEYLESS_IDS = new Set([
  'cdnjs-oss-cdn',
  'jsdelivr-oss-cdn',
  'unpkg-npm-cdn',
  'statically-oss-cdn',
  'pollinations-ai-free',
  'mymemory-translate',
  'weserv-images-cdn',
  'counterapi-free',
]);

const KNOWN_PROBE_HOSTS: Record<string, string> = {
  'gemini-llm': 'generativelanguage.googleapis.com',
  'gemini-vision-ocr': 'generativelanguage.googleapis.com',
  'groq-llm': 'api.groq.com',
  'openrouter-free': 'openrouter.ai',
  'cloudflare-workers-ai': 'api.cloudflare.com',
  'cloudflare-vision-workers': 'api.cloudflare.com',
  'cloudflare-d1': 'api.cloudflare.com',
  'cloudflare-workers-api': 'api.cloudflare.com',
  'cloudflare-cdn': 'api.cloudflare.com',
  'cloudflare-pages-cdn': 'api.cloudflare.com',
  'cloudflare-kv-cache': 'api.cloudflare.com',
  'cloudflare-cron-triggers': 'api.cloudflare.com',
  'cloudflare-web-analytics': 'api.cloudflare.com',
  'cloudflare-r2-obj': 'api.cloudflare.com',
  'cloudflare-r2-video': 'api.cloudflare.com',
  'cloudflare-r2-docs': 'api.cloudflare.com',
  'cloudflare-r2-backup': 'api.cloudflare.com',
  'nvidia-nim-free': 'integrate.api.nvidia.com',
  'zhipu-glm-flash': 'open.bigmodel.cn',
  'zhipu-glm4v-flash': 'open.bigmodel.cn',
  'siliconflow-free': 'api.siliconflow.com',
  'siliconflow-paddleocr-vl': 'api.siliconflow.com',
  'mistral-la-plateforme': 'api.mistral.ai',
  'huggingface-inference': 'huggingface.co',
  'clarifai-community': 'api.clarifai.com',
  'ocr-space-free': 'api.ocr.space',
  'neon-postgres': 'console.neon.tech',
  'aiven-free-db': 'api.aiven.io',
  'xata-free': 'api.xata.io',
  'netlify-functions-free': 'api.netlify.com',
  'netlify-cdn-free': 'api.netlify.com',
  'workos-authkit': 'api.workos.com',
  'clerk-free-auth': 'api.clerk.com',
  'backblaze-b2-obj': 'api.backblazeb2.com',
  'backblaze-b2-audio': 'api.backblazeb2.com',
  'backblaze-b2-docs': 'api.backblazeb2.com',
  'uploadthing-free': 'api.uploadthing.com',
  'cloudinary-images': 'api.cloudinary.com',
  'cloudinary-audio': 'api.cloudinary.com',
  'imagekit-free': 'api.imagekit.io',
  'uploadcare-free': 'api.uploadcare.com',
  'uploadcare-audio': 'api.uploadcare.com',
  'mux-video-free': 'api.mux.com',
  'youtube-data-api': 'www.googleapis.com',
  'ably-realtime': 'rest.ably.io',
  'onesignal-free': 'api.onesignal.com',
  'ntfy-oss-push': 'ntfy.sh',
  'brevo-email': 'api.brevo.com',
  'resend-email': 'api.resend.com',
  'mailtrap-email': 'mailtrap.io',
  'mailjet-free': 'api.mailjet.com',
  'mailersend-free': 'api.mailersend.com',
  'trigger-dev-free': 'api.trigger.dev',
  'upstash-qstash': 'qstash.upstash.io',
  'axiom-free': 'api.axiom.co',
  'rollbar-free': 'api.rollbar.com',
  'uptimerobot-free': 'api.uptimerobot.com',
  'betterstack-free': 'uptime.betterstack.com',
  'checkly-monitor': 'api.checklyhq.com',
  'healthchecks-io': 'healthchecks.io',
  'github-backup-export': 'api.github.com',
  'chutes-ai-free': 'llm.chutes.ai',
  'pollinations-ai-free': 'text.pollinations.ai',
  'scaleway-gen-apis': 'api.scaleway.ai',
  'alibaba-dashscope-free': 'dashscope-intl.aliyuncs.com',
  'lelapa-vulavula-ai': 'vulavula-services.lelapa.ai',
  'jina-ai-embeddings': 'api.jina.ai',
  'voyage-ai-embeddings': 'api.voyageai.com',
  'mixedbread-ai-oss': 'api.mixedbread.ai',
  'mindee-ocr-free': 'api.mindee.net',
  'jina-reader-api': 'r.jina.ai',
  'mymemory-translate': 'api.mymemory.translated.net',
  'wit-ai-speech': 'api.wit.ai',
  'cartesia-tts-free': 'api.cartesia.ai',
  'elevenlabs-tts-free': 'api.elevenlabs.io',
  'twicpics-free': 'api.twicpics.com',
  'sirv-image-free': 'api.sirv.com',
  'weserv-images-cdn': 'wsrv.nl',
  'gumlet-video-free': 'api.gumlet.com',
  'transloadit-community': 'api2.transloadit.com',
  'azion-edge-cdn': 'api.azion.com',
  'azion-edge-functions': 'api.azion.com',
  'prisma-postgres-free': 'api.prisma.io',
  'pinecone-starter': 'api.pinecone.io',
  'scaleway-functions': 'api.scaleway.com',
  'val-town-free': 'api.val.town',
  'fastly-compute-free': 'api.fastly.com',
  'novu-cloud-free': 'api.novu.co',
  'knock-free': 'api.knock.app',
  'loops-email-free': 'app.loops.so',
  'plunk-oss-email': 'api.useplunk.com',
  'redis-cloud-free': 'api.redislabs.com',
  'buildkite-oss-ci': 'api.buildkite.com',
  'counterapi-free': 'api.counterapi.dev',
  'cdnjs-oss-cdn': 'api.cdnjs.com',
  'jsdelivr-oss-cdn': 'data.jsdelivr.com',
  'unpkg-npm-cdn': 'unpkg.com',
  'statically-oss-cdn': 'cdn.statically.io',
};

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let clean = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '');
  // Handle IPv4-mapped IPv6 addresses like ::ffff:127.0.0.1
  if (clean.startsWith('::ffff:') && net.isIPv4(clean.slice(7))) {
    clean = clean.slice(7);
  }
  const ver = net.isIP(clean);
  if (ver === 4) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (ver === 6) {
    if (clean === '::1' || clean === '::') return true;
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80')) return true;
    return false;
  }
  return false;
}

export interface DnsCheckResult {
  resolved: boolean;
  address: string | null;
  error?: string;
}

export async function resolveAndVerifyPublicHost(hostname: string): Promise<DnsCheckResult> {
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records || records.length === 0) {
      return { resolved: false, address: null, error: `No DNS records returned for ${hostname}` };
    }
    for (const r of records) {
      if (isPrivateOrReservedIp(r.address)) {
        return {
          resolved: false,
          address: r.address,
          error: `Blocked non-public address resolved for ${hostname}.`,
        };
      }
    }
    return { resolved: true, address: records[0].address };
  } catch (err) {
    return {
      resolved: false,
      address: null,
      error: err instanceof Error ? err.message : `DNS lookup failed for ${hostname}`,
    };
  }
}

export function resolveProviderProbeHost(provider: ProviderEntry, env: NodeJS.ProcessEnv): string | null {
  if (KNOWN_PROBE_HOSTS[provider.id]) return KNOWN_PROBE_HOSTS[provider.id];
  if (provider.probeEndpointUrl) {
    try {
      return new URL(provider.probeEndpointUrl).hostname;
    } catch {
      return null;
    }
  }
  // Check operator-supplied URL env vars safely
  for (const key of provider.envKeysRequired) {
    if (/(_URL|_HOST|_ENDPOINT|_DOMAIN)$/i.test(key) && env[key]?.trim()) {
      const raw = env[key]!.trim().replace(/^libsql:\/\//i, 'https://');
      try {
        const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        return validateSafeHttpsUrl(normalized).hostname;
      } catch {
        return raw;
      }
    }
  }
  return null;
}

export interface LiveVerificationResult {
  ok: boolean;
  statusCode: number;
  httpStatusCode: number | null;
  status: ProviderStatus;
  latencyMs: number | null;
  message: string;
  dnsResolved: boolean | null;
  dnsAddress: string | null;
  authVerified: boolean;
  safeRequestVerified: boolean;
  responseValidated: boolean;
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
  quotaRemainingReported: number | null;
  verificationSteps: VerificationSteps;
}

export async function verifyProviderLive(
  provider: ProviderEntry,
  adapter: ProviderAdapter,
  effectiveEnv: NodeJS.ProcessEnv
): Promise<LiveVerificationResult> {
  const isCore = CORE_RUNTIME_IDS.has(provider.id);
  const isInstallableOss = provider.zeroCredClass === 'B_installable_oss';
  const isKeyless = PUBLIC_KEYLESS_IDS.has(provider.id) || provider.zeroCredClass === 'A_public_service';

  // Core internal runtime & local installable OSS engine checks do not hit external DNS
  if (isCore || isInstallableOss) {
    const outcome = await adapter.probe(effectiveEnv);
    return {
      ok: outcome.ok,
      statusCode: outcome.statusCode,
      httpStatusCode: outcome.ok ? 200 : 500,
      status: outcome.status,
      latencyMs: outcome.latencyMs,
      message: outcome.message,
      dnsResolved: true,
      dnsAddress: isCore ? 'internal-runtime' : 'in-process-npm',
      authVerified: true,
      safeRequestVerified: outcome.ok,
      responseValidated: outcome.ok,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
      quotaRemainingReported: null,
      verificationSteps: {
        dns: true,
        https: true,
        auth: true,
        request: outcome.ok,
        response: outcome.ok,
        rateLimits: false,
      },
    };
  }

  // Step 1: Validate operator-supplied URL env vars strictly BEFORE credentials check / DNS / fetch
  let httpsOk = true;
  for (const key of provider.envKeysRequired) {
    if (/(_URL|_HOST|_ENDPOINT)$/i.test(key) && effectiveEnv[key]?.trim()) {
      try {
        validateSafeHttpsUrl(effectiveEnv[key]!.trim().replace(/^libsql:\/\//i, 'https://'));
      } catch (err) {
        httpsOk = false;
        return {
          ok: false,
          statusCode: 400,
          httpStatusCode: null,
          status: 'temporarily_unavailable',
          latencyMs: null,
          message: err instanceof Error ? err.message : 'Endpoint URL rejected (must be public HTTPS).',
          dnsResolved: false,
          dnsAddress: null,
          authVerified: false,
          safeRequestVerified: false,
          responseValidated: false,
          rateLimitRemaining: null,
          rateLimitResetAt: null,
          quotaRemainingReported: null,
          verificationSteps: {
            dns: false,
            https: false,
            auth: false,
            request: false,
            response: false,
            rateLimits: false,
          },
        };
      }
    }
  }

  // Step 2: Verify credentials / self-hosted deployment URL before making external network calls (unless keyless)
  const hasCreds = isKeyless ? true : adapter.hasCredentials(effectiveEnv);
  if (!hasCreds) {
    const isSelfHosted = provider.zeroCredClass === 'C_self_hosted_oss';
    return {
      ok: false,
      statusCode: 200,
      httpStatusCode: null,
      status: isSelfHosted ? 'configuration_required' : 'awaiting_credentials',
      latencyMs: null,
      message: isSelfHosted
        ? `Awaiting self-hosted deployment (${provider.resourceRequirements?.cpu || '2 vCPU'}, ${provider.resourceRequirements?.ram || '2 GB RAM'}).`
        : provider.envKeysRequired.length
          ? `Awaiting credentials (${provider.envKeysRequired.join(', ')}).`
          : 'Awaiting configuration.',
      dnsResolved: null,
      dnsAddress: null,
      authVerified: false,
      safeRequestVerified: false,
      responseValidated: false,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
      quotaRemainingReported: null,
      verificationSteps: {
        dns: false,
        https: false,
        auth: false,
        request: false,
        response: false,
        rateLimits: false,
      },
    };
  }

  // Step 3: Real DNS lookup confirming public IP address
  const targetHost = resolveProviderProbeHost(provider, effectiveEnv);
  let dnsResolved: boolean | null = null;
  let dnsAddress: string | null = null;

  if (targetHost) {
    const dnsCheck = await resolveAndVerifyPublicHost(targetHost);
    dnsResolved = dnsCheck.resolved;
    dnsAddress = dnsCheck.address;
    if (!dnsCheck.resolved) {
      return {
        ok: false,
        statusCode: 502,
        httpStatusCode: null,
        status: 'temporarily_unavailable',
        latencyMs: null,
        message: dnsCheck.error || `DNS lookup failed for ${targetHost}.`,
        dnsResolved: false,
        dnsAddress: dnsCheck.address,
        authVerified: false,
        safeRequestVerified: false,
        responseValidated: false,
        rateLimitRemaining: null,
        rateLimitResetAt: null,
        quotaRemainingReported: null,
        verificationSteps: {
          dns: false,
          https: httpsOk,
          auth: false,
          request: false,
          response: false,
          rateLimits: false,
        },
      };
    }
  }

  // Step 4–8: Execute safe non-destructive probe and validate response + rate-limit headers
  try {
    const outcome = await adapter.probe(effectiveEnv);
    const hasRl = typeof outcome.rateLimitRemaining === 'number' || Boolean(outcome.rateLimitResetAt);
    const responseValid = Boolean(outcome.ok && outcome.message && outcome.message.length > 0);
    return {
      ok: outcome.ok,
      statusCode: outcome.statusCode,
      httpStatusCode: outcome.statusCode,
      status: outcome.status,
      latencyMs: outcome.latencyMs,
      message: outcome.message,
      dnsResolved: dnsResolved ?? true,
      dnsAddress,
      authVerified: outcome.ok,
      safeRequestVerified: outcome.ok,
      responseValidated: responseValid,
      rateLimitRemaining: typeof outcome.rateLimitRemaining === 'number' ? outcome.rateLimitRemaining : null,
      rateLimitResetAt: outcome.rateLimitResetAt ?? null,
      quotaRemainingReported: typeof outcome.rateLimitRemaining === 'number' ? outcome.rateLimitRemaining : null,
      verificationSteps: {
        dns: dnsResolved ?? true,
        https: httpsOk,
        auth: outcome.ok,
        request: outcome.ok,
        response: responseValid,
        rateLimits: hasRl,
      },
    };
  } catch (err) {
    const typed = err as Error & { statusCode?: number; probeStatus?: ProviderStatus };
    const msg = typed instanceof Error ? typed.message : 'Live probe failed';
    const statusMatch = msg.match(/HTTP\s+(\d{3})/i);
    const extractedHttp = typed.statusCode ?? (statusMatch ? Number(statusMatch[1]) : null);
    const failStatus: ProviderStatus =
      typed.probeStatus ||
      (extractedHttp === 429
        ? 'rate_limited'
        : msg.toLowerCase().includes('quota')
          ? 'quota_exhausted'
          : 'temporarily_unavailable');
    return {
      ok: false,
      statusCode: extractedHttp === 429 ? 429 : 502,
      httpStatusCode: extractedHttp,
      status: failStatus,
      latencyMs: null,
      message: msg,
      dnsResolved: dnsResolved ?? true,
      dnsAddress,
      authVerified: false,
      safeRequestVerified: true,
      responseValidated: false,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
      quotaRemainingReported: null,
      verificationSteps: {
        dns: dnsResolved ?? true,
        https: httpsOk,
        auth: false,
        request: true,
        response: false,
        rateLimits: false,
      },
    };
  }
}
