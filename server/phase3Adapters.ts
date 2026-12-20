import MiniSearch from 'minisearch';
import Fuse from 'fuse.js';
import { franc } from 'franc';
import nlp from 'compromise';
import natural from 'natural';
import { marked } from 'marked';
import { XMLParser } from 'fast-xml-parser';
import QRCode from 'qrcode';
import { LRUCache } from 'lru-cache';
import { CronExpressionParser } from 'cron-parser';
import { SignJWT, jwtVerify } from 'jose';
import { Counter, Registry } from 'prom-client';
import type { ProviderStatus } from '../src/lib/types';
import type { ExpansionAdapterDeps, ExpansionAdapterEntry } from './globalExpansionAdapters.ts';
import { extractRateLimitInfo } from './globalExpansionAdapters.ts';
import { PHASE3_PROVIDERS_700, type Phase3Seed } from './phase3Catalog700.ts';

const MAX_RESPONSE_BYTES = 256 * 1024; // 256 KB safety cap

export const phase3ResponseCache = new LRUCache<string, { status: number; bodyPreview: string }>({
  max: 1000,
  ttl: 60_000,
});

export const phase3PromRegistry = new Registry();
const phase3PromCounter = new Counter({
  name: 'facepoi_phase3_probes_total',
  help: 'Total Phase 3 zero-credential provider probes executed',
  labelNames: ['result'] as const,
  registers: [phase3PromRegistry],
});

async function readBoundedText(
  res: Response,
  maxBytes = MAX_RESPONSE_BYTES
): Promise<{ text: string; truncated: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { text: '', truncated: false };
  let received = 0;
  let truncated = false;
  const decoder = new TextDecoder();
  let out = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (received >= maxBytes) {
        truncated = true;
        break;
      }
    }
    out += decoder.decode();
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore stream cancel errors
    }
  }
  return { text: out, truncated };
}

function buildSelfHostedUrlEnvKey(id: string): string {
  return `SH_${id.replace(/[^a-z0-9]+/gi, '_').toUpperCase()}_URL`;
}

export function getSelfHostedUrlEnvKey(id: string): string {
  return buildSelfHostedUrlEnvKey(id);
}

async function runInstallableOssCheck(id: string): Promise<{ ok: boolean; detail: string; latencyMs: number }> {
  const t0 = Date.now();
  switch (id) {
    case 'oss-pkg-minisearch': {
      const ms = new MiniSearch({ fields: ['title', 'faculty'], storeFields: ['title'] });
      ms.addAll([
        { id: 1, title: 'Banking and Finance FMS/BAF', faculty: 'Management Sciences' },
        { id: 2, title: 'Computer Science FPS/CSC', faculty: 'Physical Sciences' },
      ]);
      const hits = ms.search('banking');
      return {
        ok: hits.length === 1 && hits[0].id === 1,
        detail: `MiniSearch indexed 2 records & matched "${hits[0]?.title}"`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-fusejs': {
      const fuse = new Fuse([{ name: 'Ambrose Alli University' }, { name: 'University of Benin' }], {
        keys: ['name'],
        threshold: 0.4,
      });
      const hits = fuse.search('Ambros Ali');
      return {
        ok: hits.length > 0,
        detail: `Fuse.js fuzzy matched ${hits.length} campus record(s)`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-franc': {
      const lang = franc('Ekpoma is a university town in Edo State, Nigeria where students collaborate.');
      return {
        ok: lang === 'eng',
        detail: `franc classified language code "${lang}" cleanly`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-compromise': {
      const doc = nlp('Ambrose Alli University students study engineering and finance in Ekpoma.');
      const nouns = doc.nouns().out('array');
      return {
        ok: nouns.length >= 2,
        detail: `Compromise extracted ${nouns.length} noun phrase(s)`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-natural': {
      const stem = natural.PorterStemmer.stem('matriculations');
      const sim = natural.JaroWinklerDistance('FMS/BAF/23/83392', 'FMS/BAF/23/83392');
      return {
        ok: Boolean(stem) && sim === 1,
        detail: `Natural stemmed "${stem}" and verified string distance=${sim}`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-marked': {
      const html = await marked.parse('# FACEPOI Study Guide\n- Active recall check');
      return {
        ok: html.includes('<h1>FACEPOI Study Guide</h1>'),
        detail: `Marked compiled CommonMark AST (${html.length} chars)`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-fast-xml-parser': {
      const parser = new XMLParser();
      const parsed = parser.parse('<feed><entry><title>AAU Research Paper</title></entry></feed>') as {
        feed?: { entry?: { title?: string } };
      };
      return {
        ok: parsed?.feed?.entry?.title === 'AAU Research Paper',
        detail: `XMLParser decoded feed entry "${parsed?.feed?.entry?.title}"`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-qrcode': {
      const svg = await QRCode.toString('https://facepoi.edu.ng/verify', { type: 'svg' });
      return {
        ok: svg.includes('<svg') && svg.includes('</svg>'),
        detail: `node-qrcode generated ${svg.length}-byte SVG verification badge`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-lru-cache': {
      phase3ResponseCache.set('__health__', { status: 200, bodyPreview: 'ok' });
      const hit = phase3ResponseCache.get('__health__');
      return {
        ok: hit?.status === 200 && hit.bodyPreview === 'ok',
        detail: `LRUCache verified set/get (size=${phase3ResponseCache.size})`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-cron-parser': {
      const interval = CronExpressionParser.parse('0 0 * * *', { tz: 'UTC' });
      const nextIso = interval.next().toDate().toISOString();
      return {
        ok: Boolean(nextIso && nextIso.endsWith('Z')),
        detail: `CronExpressionParser resolved next UTC schedule ${nextIso}`,
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-jose': {
      const secret = new Uint8Array(32).fill(7);
      const token = await new SignJWT({ scope: 'health' })
        .setProtectedHeader({ alg: 'HS256' })
        .setIssuedAt()
        .setExpirationTime('1m')
        .sign(secret);
      const verified = await jwtVerify(token, secret);
      return {
        ok: verified.payload.scope === 'health',
        detail: 'jose signed and verified HS256 JWT assertion locally',
        latencyMs: Date.now() - t0,
      };
    }
    case 'oss-pkg-prom-client': {
      phase3PromCounter.inc({ result: 'self_check' }, 0);
      const metrics = await phase3PromRegistry.metrics();
      return {
        ok: metrics.includes('facepoi_phase3_probes_total'),
        detail: `prom-client emitted ${metrics.length} bytes of OpenMetrics telemetry`,
        latencyMs: Date.now() - t0,
      };
    }
    default:
      return { ok: false, detail: `Unknown installable OSS package adapter: ${id}`, latencyMs: Date.now() - t0 };
  }
}

export function createPhase3Adapters(deps: ExpansionAdapterDeps): Record<string, ExpansionAdapterEntry> {
  const { fetchWithTimeout, validateSafeHttpsUrl } = deps;
  const adapters: Record<string, ExpansionAdapterEntry> = {};

  for (const seed of PHASE3_PROVIDERS_700 as Phase3Seed[]) {
    if (seed.zeroCredClass === 'A_public_service') {
      const rawTarget = seed.probeEndpointUrl || seed.websiteUrl;
      const expectedHost = new URL(rawTarget).hostname.toLowerCase();
      adapters[seed.id] = {
        id: seed.id,
        hasCredentials: () => true,
        probe: async () => {
          const safeUrl = validateSafeHttpsUrl(rawTarget);
          if (safeUrl.hostname.toLowerCase() !== expectedHost) {
            throw new Error(`Canonical domain allowlist mismatch for ${seed.id}`);
          }
          const t0 = Date.now();
          const res = await fetchWithTimeout(
            safeUrl.toString(),
            {
              method: 'GET',
              headers: {
                'User-Agent': 'FACEPOI-Campus-App/1.0 (+https://facepoi.edu.ng; mailto:facepoicampus@gmail.com)',
                Accept: seed.probeAccept || 'application/json, application/rdap+json, application/xml, text/plain, */*;q=0.5',
              },
            },
            8000,
            1
          );
          const latencyMs = Date.now() - t0;
          const rl = extractRateLimitInfo(res.headers);
          const ct = (res.headers.get('content-type') || '').toLowerCase();

          if (res.status === 429) {
            phase3PromCounter.inc({ result: 'rate_limited' });
            const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
              `${seed.name} rate limited (HTTP 429)`
            );
            err.statusCode = 429;
            err.probeStatus = 'rate_limited';
            throw err;
          }

          const { text: body, truncated } = await readBoundedText(res);
          const trimmed = body.trim();
          const isHtml =
            ct.includes('text/html') &&
            !trimmed.startsWith('{') &&
            !trimmed.startsWith('[') &&
            !trimmed.startsWith('<?xml');

          if (!res.ok) {
            phase3PromCounter.inc({ result: 'http_error' });
            const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
              `${seed.name} returned HTTP ${res.status}`
            );
            err.statusCode = res.status;
            err.probeStatus = 'temporarily_unavailable';
            throw err;
          }

          if (trimmed.length < 2 || isHtml) {
            phase3PromCounter.inc({ result: 'invalid_schema' });
            throw new Error(`${seed.name} returned unexpected HTML or empty payload`);
          }

          if (ct.includes('json') || ct.includes('rdap') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
              JSON.parse(trimmed);
            } catch {
              // Bounded prefix may truncate long JSON payloads at 256KB — accept if valid non-empty JSON start
              if (!truncated) {
                phase3PromCounter.inc({ result: 'invalid_json' });
                throw new Error(`${seed.name} returned malformed JSON`);
              }
            }
          }

          phase3ResponseCache.set(seed.id, {
            status: res.status,
            bodyPreview: trimmed.slice(0, 200),
          });
          phase3PromCounter.inc({ result: 'ok' });
          return {
            ok: true,
            statusCode: res.status,
            status: 'connected_standby',
            latencyMs,
            rateLimitRemaining: rl.rateLimitRemaining,
            rateLimitResetAt: rl.rateLimitResetAt,
            message: `${seed.name} live zero-credential probe verified (HTTP ${res.status}, ${latencyMs}ms).`,
          };
        },
      };
    } else if (seed.zeroCredClass === 'B_installable_oss') {
      adapters[seed.id] = {
        id: seed.id,
        hasCredentials: () => true,
        probe: async () => {
          const outcome = await runInstallableOssCheck(seed.id);
          if (outcome.ok) {
            phase3PromCounter.inc({ result: 'oss_ok' });
            return {
              ok: true,
              statusCode: 200,
              status: 'connected_active',
              latencyMs: outcome.latencyMs,
              message: outcome.detail,
            };
          }
          phase3PromCounter.inc({ result: 'oss_fail' });
          throw new Error(outcome.detail);
        },
      };
    } else {
      // Class C: Self-hosted OSS component — requires operator deployment URL (never fabricated!)
      const envKey = buildSelfHostedUrlEnvKey(seed.id);
      adapters[seed.id] = {
        id: seed.id,
        hasCredentials: (env) => {
          const raw = env[envKey]?.trim();
          if (!raw) return false;
          try {
            validateSafeHttpsUrl(raw);
            return true;
          } catch {
            return false;
          }
        },
        probe: async (env) => {
          const raw = env[envKey]?.trim();
          if (!raw) {
            return {
              ok: false,
              statusCode: 200,
              status: 'configuration_required',
              latencyMs: null,
              message: `Awaiting self-hosted deployment (CPU: ${seed.resourceRequirements?.cpu || '2 vCPU'}, RAM: ${seed.resourceRequirements?.ram || '2 GB'}).`,
            };
          }
          const safeUrl = validateSafeHttpsUrl(raw).toString();
          const t0 = Date.now();
          const res = await fetchWithTimeout(safeUrl, { method: 'GET' }, 8000, 1);
          const latencyMs = Date.now() - t0;
          if (res.ok) {
            return {
              ok: true,
              statusCode: res.status,
              status: 'connected_standby',
              latencyMs,
              message: `${seed.name} deployed self-hosted node healthy (HTTP ${res.status}, ${latencyMs}ms).`,
            };
          }
          throw new Error(`${seed.name} self-hosted node returned HTTP ${res.status}`);
        },
      };
    }
  }

  return adapters;
}
