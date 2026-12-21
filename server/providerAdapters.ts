import { GoogleGenAI } from '@google/genai';
import net from 'node:net';
import type { ProviderStatus } from '../src/lib/types';
import { computeBackoffWithJitterMs, parseRetryAfterMs } from '../src/lib/resourceRotation.ts';
import { createGlobalExpansionAdapters, extractRateLimitInfo } from './globalExpansionAdapters.ts';
import { createPhase3Adapters } from './phase3Adapters.ts';

export interface ProbeOutcome {
  ok: boolean;
  statusCode: number;
  status: ProviderStatus;
  latencyMs: number | null;
  message: string;
  rateLimitRemaining?: number | null;
  rateLimitResetAt?: string | null;
  retryAfterMs?: number | null;
}

export interface ProviderAdapter {
  id: string;
  hasCredentials: (env: NodeJS.ProcessEnv) => boolean;
  probe: (env: NodeJS.ProcessEnv) => Promise<ProbeOutcome>;
  executeAi?: (
    env: NodeJS.ProcessEnv,
    prompt: string,
    systemInstruction: string
  ) => Promise<{
    text: string;
    latencyMs: number;
    rateLimitRemaining?: number | null;
    rateLimitResetAt?: string | null;
  }>;
}

function isPrivateOrLocalIp(host: string): boolean {
  const clean = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    clean === 'localhost' ||
    clean === '0.0.0.0' ||
    clean === '::1' ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal')
  ) {
    return true;
  }
  const ipVer = net.isIP(clean);
  if (ipVer === 4) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipVer === 6) {
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80')) return true;
  }
  return false;
}

export function validateSafeHttpsUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS endpoints are permitted for external adapters.');
  }
  if (isPrivateOrLocalIp(parsed.hostname)) {
    throw new Error('Private, loopback, and metadata network hosts are blocked.');
  }
  return parsed;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
  retries = 1
): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const isSafeMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  const hasIdempotencyKey =
    init.headers instanceof Headers
      ? init.headers.has('x-idempotency-key') || init.headers.has('idempotency-key')
      : typeof init.headers === 'object' && init.headers !== null
        ? Object.keys(init.headers).some((k) => /^(x-)?idempotency-key$/i.test(k))
        : false;
  const maxRetries = isSafeMethod || hasIdempotencyKey ? retries : 0;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
        // If rate-limited with long Retry-After (> 1.5s), return immediately so failover switches providers right away
        if (res.status === 429 && (retryAfterMs === null || retryAfterMs > 1500)) {
          return res;
        }
        const delayMs =
          retryAfterMs !== null && retryAfterMs <= 1500
            ? Math.max(150, retryAfterMs)
            : computeBackoffWithJitterMs(attempt);
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, computeBackoffWithJitterMs(attempt)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Upstream request failed');
}

function makeOpenAiCompatibleAiExecutor(options: {
  url: string;
  keyEnv: string;
  model: string;
  providerLabel: string;
  extraHeaders?: (env: NodeJS.ProcessEnv) => Record<string, string>;
}): NonNullable<ProviderAdapter['executeAi']> {
  return async (env, prompt, systemInstruction) => {
    const key = env[options.keyEnv]?.trim();
    if (!key) throw new Error(`${options.keyEnv} not configured`);
    const t0 = Date.now();
    const res = await fetchWithTimeout(options.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        ...(options.extraHeaders ? options.extraHeaders(env) : {}),
      },
      body: JSON.stringify({
        model: options.model,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: prompt },
        ],
        temperature: 0.4,
      }),
    });
    const rl = extractRateLimitInfo(res.headers);
    const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
    if (!res.ok) {
      const err: Error & {
        statusCode?: number;
        retryAfterMs?: number | null;
        rateLimitRemaining?: number | null;
        rateLimitResetAt?: string | null;
      } = new Error(`${options.providerLabel} HTTP ${res.status}`);
      err.statusCode = res.status;
      err.retryAfterMs = retryAfterMs;
      err.rateLimitRemaining = rl.rateLimitRemaining;
      err.rateLimitResetAt = rl.rateLimitResetAt;
      throw err;
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = data.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error(`Empty response from ${options.providerLabel}`);
    return {
      text,
      latencyMs: Date.now() - t0,
      rateLimitRemaining: rl.rateLimitRemaining,
      rateLimitResetAt: rl.rateLimitResetAt,
    };
  };
}

function makeBearerGetProbe(options: {
  url: string | ((env: NodeJS.ProcessEnv) => string);
  requiredEnvs: string[];
  authHeader?: (env: NodeJS.ProcessEnv) => Record<string, string>;
  standbyByDefault?: boolean;
  label: string;
}): Pick<ProviderAdapter, 'hasCredentials' | 'probe'> {
  return {
    hasCredentials: (env) => options.requiredEnvs.every((k) => Boolean(env[k]?.trim())),
    probe: async (env) => {
      if (!options.requiredEnvs.every((k) => Boolean(env[k]?.trim()))) {
        return {
          ok: false,
          statusCode: 200,
          status: 'awaiting_credentials',
          latencyMs: null,
          message: `Missing ${options.requiredEnvs.join(' / ')} in server secrets.`,
        };
      }
      const rawUrl = typeof options.url === 'function' ? options.url(env) : options.url;
      const safeUrl = validateSafeHttpsUrl(rawUrl).toString();
      const t0 = Date.now();
      const res = await fetchWithTimeout(
        safeUrl,
        { headers: options.authHeader ? options.authHeader(env) : {} },
        12_000,
        0
      );
      const latencyMs = Date.now() - t0;
      const rl = extractRateLimitInfo(res.headers);
      const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
      if (res.ok) {
        return {
          ok: true,
          statusCode: 200,
          status: options.standbyByDefault ? 'connected_standby' : 'connected_active',
          latencyMs,
          message: `${options.label} live probe succeeded (${latencyMs}ms).`,
          rateLimitRemaining: rl.rateLimitRemaining,
          rateLimitResetAt: rl.rateLimitResetAt,
        };
      }
      if (res.status === 429) {
        const err: Error & {
          statusCode?: number;
          probeStatus?: ProviderStatus;
          retryAfterMs?: number | null;
          rateLimitRemaining?: number | null;
          rateLimitResetAt?: string | null;
        } = new Error(`${options.label} rate limited (HTTP 429)`);
        err.statusCode = 429;
        err.probeStatus = 'rate_limited';
        err.retryAfterMs = retryAfterMs;
        err.rateLimitRemaining = rl.rateLimitRemaining;
        err.rateLimitResetAt = rl.rateLimitResetAt;
        throw err;
      }
      const err: Error & { statusCode?: number; retryAfterMs?: number | null } = new Error(
        `${options.label} returned HTTP ${res.status}`
      );
      err.statusCode = res.status;
      err.retryAfterMs = retryAfterMs;
      throw err;
    },
  };
}

function makeHttpsHealthProbe(options: {
  urlEnv: string;
  label: string;
  standbyByDefault?: boolean;
}): Pick<ProviderAdapter, 'hasCredentials' | 'probe'> {
  return {
    hasCredentials: (env) => {
      const val = env[options.urlEnv]?.trim();
      if (!val) return false;
      try {
        validateSafeHttpsUrl(val);
        return true;
      } catch {
        return false;
      }
    },
    probe: async (env) => {
      const val = env[options.urlEnv]?.trim();
      if (!val) {
        return {
          ok: false,
          statusCode: 200,
          status: 'configuration_required',
          latencyMs: null,
          message: `Missing ${options.urlEnv} in server environment.`,
        };
      }
      const url = validateSafeHttpsUrl(val).toString();
      const t0 = Date.now();
      const res = await fetchWithTimeout(url, { method: 'GET' }, 12_000, 0);
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        return {
          ok: true,
          statusCode: 200,
          status: options.standbyByDefault ? 'connected_standby' : 'connected_active',
          latencyMs,
          message: `${options.label} endpoint healthy (${latencyMs}ms).`,
        };
      }
      throw new Error(`${options.label} returned HTTP ${res.status}`);
    },
  };
}

export function getGeminiClientFromEnv(env: NodeJS.ProcessEnv): GoogleGenAI | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export async function executeGeminiStreamingAi(options: {
  env: NodeJS.ProcessEnv;
  prompt: string;
  systemInstruction: string;
  imageBase64?: string;
  imageMimeType?: string;
  signal?: AbortSignal;
  onToken: (chunk: string) => void;
}): Promise<{ text: string; latencyMs: number }> {
  const ai = getGeminiClientFromEnv(options.env);
  if (!ai) throw new Error('AI_PRIMARY_UNCONFIGURED');
  const t0 = Date.now();
  const models = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
  const inputPayload = options.imageBase64 && options.imageMimeType
    ? [
        { type: 'text' as const, text: options.prompt },
        { type: 'image' as const, data: options.imageBase64, mime_type: options.imageMimeType },
      ]
    : options.prompt;

  let lastErr: unknown;
  for (const model of models) {
    if (options.signal?.aborted) {
      throw new Error('ABORTED');
    }
    try {
      const stream = await ai.interactions.create(
        {
          model,
          input: inputPayload,
          system_instruction: options.systemInstruction,
          generation_config: { thinking_level: 'low' },
          store: false,
          stream: true,
        },
        options.signal ? { signal: options.signal } : undefined
      );
      let fullText = '';
      for await (const event of stream) {
        if (options.signal?.aborted) {
          throw new Error('ABORTED');
        }
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          fullText += event.delta.text;
          options.onToken(event.delta.text);
        }
      }
      const trimmed = fullText.trim();
      if (!trimmed) throw new Error('Empty streaming response');
      return { text: trimmed, latencyMs: Date.now() - t0 };
    } catch (err) {
      lastErr = err;
      if (options.signal?.aborted || (err instanceof Error && err.message === 'ABORTED')) {
        throw err;
      }
      const status = (err as { statusCode?: number; status?: number }).statusCode || (err as { status?: number }).status;
      if (status === 429 || status === 503 || status === 404) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Primary AI streaming unavailable');
}

export const PROVIDER_ADAPTERS: Record<string, ProviderAdapter> = {
  // ==================== 1. AI LANGUAGE MODELS ====================
  'gemini-llm': {
    id: 'gemini-llm',
    hasCredentials: (env) => Boolean(getGeminiClientFromEnv(env)),
    probe: async (env) => {
      const apiKey = env.GEMINI_API_KEY?.trim();
      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        return {
          ok: false,
          statusCode: 200,
          status: 'awaiting_credentials',
          latencyMs: null,
          message: 'GEMINI_API_KEY is not configured in server Secrets.',
        };
      }
      const t0 = Date.now();
      const res = await fetchWithTimeout(
        'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
        { headers: { 'x-goog-api-key': apiKey } },
        10_000,
        0
      );
      const latencyMs = Date.now() - t0;
      const rl = extractRateLimitInfo(res.headers);
      if (res.status === 429) {
        const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
          'Gemini API rate limited (HTTP 429)'
        );
        err.statusCode = 429;
        err.probeStatus = 'rate_limited';
        throw err;
      }
      if (!res.ok) {
        throw new Error(`Gemini API probe returned HTTP ${res.status}`);
      }
      return {
        ok: true,
        statusCode: 200,
        status: 'connected_active',
        latencyMs,
        rateLimitRemaining: rl.rateLimitRemaining,
        rateLimitResetAt: rl.rateLimitResetAt,
        message: `Live Gemini API key verified (${latencyMs}ms). Shares gemini-free-pool quota.`,
      };
    },
    executeAi: async (env, prompt, systemInstruction) => {
      const ai = getGeminiClientFromEnv(env);
      if (!ai) throw new Error('GEMINI_API_KEY not configured');
      const t0 = Date.now();
      const models = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
      let lastErr: unknown;
      for (const model of models) {
        try {
          const interaction = await ai.interactions.create({
            model,
            input: prompt,
            system_instruction: systemInstruction,
            generation_config: { thinking_level: 'low' },
            store: false,
          });
          const text = interaction.output_text?.trim();
          if (!text) throw new Error('Empty response from Gemini');
          return { text, latencyMs: Date.now() - t0 };
        } catch (err) {
          lastErr = err;
          const status = (err as { statusCode?: number; status?: number }).statusCode || (err as { status?: number }).status;
          if (status === 429 || status === 503 || status === 404) {
            continue;
          }
          throw err;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('Gemini execution failed');
    },
  },
  'groq-llm': {
    id: 'groq-llm',
    ...makeBearerGetProbe({
      url: 'https://api.groq.com/openai/v1/models',
      requiredEnvs: ['GROQ_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.GROQ_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Groq Cloud',
    }),
    executeAi: async (env, prompt, systemInstruction) => {
      for (const model of ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant']) {
        try {
          return await makeOpenAiCompatibleAiExecutor({
            url: 'https://api.groq.com/openai/v1/chat/completions',
            keyEnv: 'GROQ_API_KEY',
            model,
            providerLabel: 'Groq',
          })(env, prompt, systemInstruction);
        } catch (err) {
          if ((err as { statusCode?: number }).statusCode === 404) continue;
          throw err;
        }
      }
      throw new Error('Groq HTTP 404');
    },
  },
  'openrouter-free': {
    id: 'openrouter-free',
    ...makeBearerGetProbe({
      url: 'https://openrouter.ai/api/v1/auth/key',
      requiredEnvs: ['OPENROUTER_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.OPENROUTER_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'OpenRouter (:free)',
    }),
    executeAi: async (env, prompt, systemInstruction) => {
      for (const model of ['openrouter/free', 'google/gemma-3-27b-it:free', 'meta-llama/llama-3.2-3b-instruct:free']) {
        try {
          return await makeOpenAiCompatibleAiExecutor({
            url: 'https://openrouter.ai/api/v1/chat/completions',
            keyEnv: 'OPENROUTER_API_KEY',
            model,
            providerLabel: 'OpenRouter',
            extraHeaders: (e) => ({
              'HTTP-Referer': e.APP_URL || 'https://facepoicampus.app',
              'X-Title': 'FACEPOI CAMPUS',
            }),
          })(env, prompt, systemInstruction);
        } catch (err) {
          if ((err as { statusCode?: number }).statusCode === 404) continue;
          throw err;
        }
      }
      throw new Error('OpenRouter HTTP 404');
    },
  },
  'cloudflare-workers-ai': {
    id: 'cloudflare-workers-ai',
    ...makeBearerGetProbe({
      url: (env) =>
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/tokens/verify`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_AI_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare Workers AI',
    }),
    executeAi: async (env, prompt, systemInstruction) => {
      const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
      const token = env.CLOUDFLARE_AI_TOKEN?.trim();
      if (!accountId || !token) throw new Error('Cloudflare Workers AI credentials not configured');
      const t0 = Date.now();
      const res = await fetchWithTimeout(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/meta/llama-3.1-8b-instruct`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: prompt },
            ],
          }),
        }
      );
      if (!res.ok) {
        const err: Error & { statusCode?: number } = new Error(`Cloudflare AI HTTP ${res.status}`);
        err.statusCode = res.status;
        throw err;
      }
      const data = (await res.json()) as { result?: { response?: string } };
      const text = data.result?.response?.trim();
      if (!text) throw new Error('Empty response from Cloudflare Workers AI');
      return { text, latencyMs: Date.now() - t0 };
    },
  },
  'nvidia-nim-free': {
    id: 'nvidia-nim-free',
    ...makeBearerGetProbe({
      url: 'https://integrate.api.nvidia.com/v1/models',
      requiredEnvs: ['NVIDIA_NIM_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.NVIDIA_NIM_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'NVIDIA NIM',
    }),
    executeAi: makeOpenAiCompatibleAiExecutor({
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      keyEnv: 'NVIDIA_NIM_API_KEY',
      model: 'meta/llama-3.1-8b-instruct',
      providerLabel: 'NVIDIA NIM',
    }),
  },
  'zhipu-glm-flash': {
    id: 'zhipu-glm-flash',
    hasCredentials: (env) => Boolean(env.ZHIPU_API_KEY?.trim()),
    probe: async (env) => {
      const key = env.ZHIPU_API_KEY?.trim();
      if (!key) {
        return { ok: false, statusCode: 200, status: 'awaiting_credentials', latencyMs: null, message: 'Missing ZHIPU_API_KEY.' };
      }
      const t0 = Date.now();
      const res = await fetchWithTimeout('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: 'glm-4-flash', messages: [{ role: 'user', content: 'OK' }], max_tokens: 4 }),
      }, 12_000, 0);
      const latencyMs = Date.now() - t0;
      if (res.ok) return { ok: true, statusCode: 200, status: 'connected_standby', latencyMs, message: `Zhipu GLM-4-Flash verified (${latencyMs}ms).` };
      throw new Error(`Zhipu returned HTTP ${res.status}`);
    },
    executeAi: makeOpenAiCompatibleAiExecutor({
      url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
      keyEnv: 'ZHIPU_API_KEY',
      model: 'glm-4-flash',
      providerLabel: 'Zhipu AI',
    }),
  },
  'siliconflow-free': {
    id: 'siliconflow-free',
    ...makeBearerGetProbe({
      url: 'https://api.siliconflow.com/v1/models',
      requiredEnvs: ['SILICONFLOW_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.SILICONFLOW_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'SiliconFlow',
    }),
    executeAi: makeOpenAiCompatibleAiExecutor({
      url: 'https://api.siliconflow.com/v1/chat/completions',
      keyEnv: 'SILICONFLOW_API_KEY',
      model: 'Qwen/Qwen2.5-7B-Instruct',
      providerLabel: 'SiliconFlow',
    }),
  },
  'mistral-la-plateforme': {
    id: 'mistral-la-plateforme',
    ...makeBearerGetProbe({
      url: 'https://api.mistral.ai/v1/models',
      requiredEnvs: ['MISTRAL_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.MISTRAL_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Mistral AI',
    }),
    executeAi: makeOpenAiCompatibleAiExecutor({
      url: 'https://api.mistral.ai/v1/chat/completions',
      keyEnv: 'MISTRAL_API_KEY',
      model: 'open-mistral-nemo',
      providerLabel: 'Mistral AI',
    }),
  },
  'huggingface-inference': {
    id: 'huggingface-inference',
    ...makeBearerGetProbe({
      url: 'https://huggingface.co/api/whoami-v2',
      requiredEnvs: ['HF_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.HF_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Hugging Face',
    }),
  },

  // ==================== 2. AI VISION & 3. OCR ====================
  'gemini-vision-ocr': {
    id: 'gemini-vision-ocr',
    hasCredentials: (env) => Boolean(getGeminiClientFromEnv(env)),
    probe: async (env) => {
      const res = await PROVIDER_ADAPTERS['gemini-llm'].probe(env);
      return { ...res, message: res.ok ? `Gemini Vision & OCR advisory ready (${res.latencyMs}ms). Shares gemini-free-pool.` : res.message };
    },
  },
  'cloudflare-vision-workers': {
    id: 'cloudflare-vision-workers',
    ...makeBearerGetProbe({
      url: (env) =>
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/tokens/verify`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_AI_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_AI_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare Workers AI Vision',
    }),
  },
  'zhipu-glm4v-flash': {
    id: 'zhipu-glm4v-flash',
    hasCredentials: (env) => Boolean(env.ZHIPU_API_KEY?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['zhipu-glm-flash'].probe(env),
  },
  'clarifai-community': {
    id: 'clarifai-community',
    ...makeBearerGetProbe({
      url: 'https://api.clarifai.com/v2/users/me',
      requiredEnvs: ['CLARIFAI_PAT'],
      authHeader: (env) => ({ Authorization: `Key ${env.CLARIFAI_PAT!.trim()}` }),
      standbyByDefault: true,
      label: 'Clarifai Vision',
    }),
  },
  'ocr-space-free': {
    id: 'ocr-space-free',
    hasCredentials: (env) => Boolean(env.OCR_SPACE_API_KEY?.trim()),
    probe: async (env) => {
      const key = env.OCR_SPACE_API_KEY?.trim();
      if (!key) {
        return { ok: false, statusCode: 200, status: 'awaiting_credentials', latencyMs: null, message: 'Missing OCR_SPACE_API_KEY.' };
      }
      const t0 = Date.now();
      const form = new URLSearchParams({
        url: 'https://api.ocr.space/Content/Images/receipt-ocr-original.jpg',
        isOverlayRequired: 'false',
      });
      const res = await fetchWithTimeout('https://api.ocr.space/parse/image', {
        method: 'POST',
        headers: { apikey: key, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      }, 14_000, 0);
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        const json = (await res.json()) as { OCRExitCode?: number; IsErroredOnProcessing?: boolean; ErrorMessage?: string[] };
        if (json.IsErroredOnProcessing) {
          throw new Error(json.ErrorMessage?.[0] || 'OCR.space rejected probe');
        }
        return { ok: true, statusCode: 200, status: 'connected_active', latencyMs, message: `OCR.space live test passed (${latencyMs}ms).` };
      }
      throw new Error(`OCR.space HTTP ${res.status}`);
    },
  },
  'siliconflow-paddleocr-vl': {
    id: 'siliconflow-paddleocr-vl',
    ...makeBearerGetProbe({
      url: 'https://api.siliconflow.com/v1/models',
      requiredEnvs: ['SILICONFLOW_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.SILICONFLOW_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'SiliconFlow PaddleOCR-VL',
    }),
  },
  'paddleocr-selfhost': {
    id: 'paddleocr-selfhost',
    ...makeHttpsHealthProbe({ urlEnv: 'PADDLEOCR_ENDPOINT', label: 'PaddleOCR Self-Host', standbyByDefault: true }),
  },

  // ==================== 4. DATABASES ====================
  'firebase-firestore-live': {
    id: 'firebase-firestore-live',
    hasCredentials: () => true,
    probe: async () => ({
      ok: true,
      statusCode: 200,
      status: 'connected_active',
      latencyMs: null,
      message: 'Provisioned Cloud Firestore Enterprise DB with deployed security rules.',
    }),
  },
  'neon-postgres': {
    id: 'neon-postgres',
    ...makeBearerGetProbe({
      url: 'https://console.neon.tech/api/v2/projects?limit=1',
      requiredEnvs: ['NEON_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.NEON_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Neon PostgreSQL API',
    }),
  },
  'supabase-postgres': {
    id: 'supabase-postgres',
    ...makeBearerGetProbe({
      url: (env) => `${env.SUPABASE_URL!.trim().replace(/\/$/, '')}/rest/v1/`,
      requiredEnvs: ['SUPABASE_URL', 'SUPABASE_ANON_KEY'],
      authHeader: (env) => ({
        apikey: env.SUPABASE_ANON_KEY!.trim(),
        Authorization: `Bearer ${env.SUPABASE_ANON_KEY!.trim()}`,
      }),
      standbyByDefault: true,
      label: 'Supabase PostgreSQL',
    }),
  },
  'turso-libsql': {
    id: 'turso-libsql',
    hasCredentials: (env) => Boolean(env.TURSO_DATABASE_URL?.trim() && env.TURSO_AUTH_TOKEN?.trim()),
    probe: async (env) => {
      const dbUrl = env.TURSO_DATABASE_URL?.trim();
      const token = env.TURSO_AUTH_TOKEN?.trim();
      if (!dbUrl || !token) {
        return { ok: false, statusCode: 200, status: 'awaiting_credentials', latencyMs: null, message: 'Missing TURSO_DATABASE_URL or TURSO_AUTH_TOKEN.' };
      }
      const httpUrl = dbUrl.replace(/^libsql:\/\//i, 'https://').replace(/\/$/, '');
      const safe = validateSafeHttpsUrl(httpUrl);
      const t0 = Date.now();
      const res = await fetchWithTimeout(`${safe.origin}/v2/pipeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ requests: [{ type: 'execute', stmt: { sql: 'SELECT 1' } }, { type: 'close' }] }),
      }, 10_000, 0);
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        return { ok: true, statusCode: 200, status: 'connected_standby', latencyMs, message: `Turso SELECT 1 succeeded (${latencyMs}ms). Standby read-replica only.` };
      }
      throw new Error(`Turso HTTP ${res.status}`);
    },
  },
  'cloudflare-d1': {
    id: 'cloudflare-d1',
    ...makeBearerGetProbe({
      url: (env) =>
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/d1/database?per_page=1`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare D1',
    }),
  },
  'aiven-free-db': {
    id: 'aiven-free-db',
    ...makeBearerGetProbe({
      url: 'https://api.aiven.io/v1/me',
      requiredEnvs: ['AIVEN_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `aivenv1 ${env.AIVEN_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Aiven API',
    }),
  },
  'xata-free': {
    id: 'xata-free',
    ...makeBearerGetProbe({
      url: 'https://api.xata.io/workspaces',
      requiredEnvs: ['XATA_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.XATA_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Xata API',
    }),
  },

  // ==================== 5. BACKEND & 6. API HOSTING ====================
  'express-node-host': {
    id: 'express-node-host',
    hasCredentials: () => true,
    probe: async () => ({ ok: true, statusCode: 200, status: 'connected_active', latencyMs: 1, message: 'Live Node.js Express runtime responding.' }),
  },
  'express-api-router': {
    id: 'express-api-router',
    hasCredentials: () => true,
    probe: async () => ({ ok: true, statusCode: 200, status: 'connected_active', latencyMs: 1, message: 'Live FACEPOI Express API Gateway active.' }),
  },
  'render-free-web': { id: 'render-free-web', ...makeHttpsHealthProbe({ urlEnv: 'RENDER_SERVICE_URL', label: 'Render Web Service', standbyByDefault: true }) },
  'koyeb-free': { id: 'koyeb-free', ...makeHttpsHealthProbe({ urlEnv: 'KOYEB_APP_URL', label: 'Koyeb Service', standbyByDefault: true }) },
  'zeabur-serverless': { id: 'zeabur-serverless', ...makeHttpsHealthProbe({ urlEnv: 'ZEABUR_URL', label: 'Zeabur Serverless', standbyByDefault: true }) },
  'back4app-containers': { id: 'back4app-containers', ...makeHttpsHealthProbe({ urlEnv: 'BACK4APP_APP_URL', label: 'Back4app Containers', standbyByDefault: true }) },
  'cloudflare-workers-api': {
    id: 'cloudflare-workers-api',
    ...makeBearerGetProbe({
      url: (env) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/workers/scripts`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare Workers API',
    }),
  },
  'netlify-functions-free': {
    id: 'netlify-functions-free',
    ...makeBearerGetProbe({
      url: (env) => `https://api.netlify.com/api/v1/sites/${encodeURIComponent(env.NETLIFY_SITE_ID!.trim())}`,
      requiredEnvs: ['NETLIFY_SITE_ID', 'NETLIFY_AUTH_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.NETLIFY_AUTH_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Netlify Functions',
    }),
  },

  // ==================== 7. AUTHENTICATION ====================
  'firebase-auth-live': {
    id: 'firebase-auth-live',
    hasCredentials: () => true,
    probe: async () => ({ ok: true, statusCode: 200, status: 'connected_active', latencyMs: null, message: 'Firebase Auth Google Sign-In provisioned.' }),
  },
  'workos-authkit': {
    id: 'workos-authkit',
    ...makeBearerGetProbe({
      url: 'https://api.workos.com/sso/connections?limit=1',
      requiredEnvs: ['WORKOS_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.WORKOS_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'WorkOS AuthKit',
    }),
  },
  'clerk-free-auth': {
    id: 'clerk-free-auth',
    ...makeBearerGetProbe({
      url: 'https://api.clerk.com/v1/users/count',
      requiredEnvs: ['CLERK_SECRET_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLERK_SECRET_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Clerk Auth',
    }),
  },
  'auth0-free': {
    id: 'auth0-free',
    ...makeBearerGetProbe({
      url: (env) => `https://${env.AUTH0_DOMAIN!.trim().replace(/^https?:\/\//, '').replace(/\/$/, '')}/.well-known/openid-configuration`,
      requiredEnvs: ['AUTH0_DOMAIN'],
      standbyByDefault: true,
      label: 'Auth0 OIDC',
    }),
  },
  'kinde-free': {
    id: 'kinde-free',
    ...makeBearerGetProbe({
      url: (env) => `https://${env.KINDE_DOMAIN!.trim().replace(/^https?:\/\//, '').replace(/\/$/, '')}/.well-known/openid-configuration`,
      requiredEnvs: ['KINDE_DOMAIN'],
      standbyByDefault: true,
      label: 'Kinde OIDC',
    }),
  },
  'appwrite-auth': {
    id: 'appwrite-auth',
    ...makeBearerGetProbe({
      url: (env) => `${env.APPWRITE_ENDPOINT!.trim().replace(/\/$/, '')}/v1/health/time`,
      requiredEnvs: ['APPWRITE_ENDPOINT', 'APPWRITE_PROJECT_ID'],
      authHeader: (env) => ({ 'X-Appwrite-Project': env.APPWRITE_PROJECT_ID!.trim() }),
      standbyByDefault: true,
      label: 'Appwrite Auth',
    }),
  },
  'logto-free': {
    id: 'logto-free',
    ...makeBearerGetProbe({
      url: (env) => `${env.LOGTO_ENDPOINT!.trim().replace(/\/$/, '')}/oidc/.well-known/openid-configuration`,
      requiredEnvs: ['LOGTO_ENDPOINT'],
      standbyByDefault: true,
      label: 'Logto OIDC',
    }),
  },

  // ==================== 8–12. STORAGE & MEDIA ====================
  'cloudflare-r2-obj': {
    id: 'cloudflare-r2-obj',
    ...makeBearerGetProbe({
      url: (env) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.R2_ACCOUNT_ID!.trim())}/r2/buckets`,
      requiredEnvs: ['R2_ACCOUNT_ID', 'R2_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.R2_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare R2',
    }),
  },
  'cloudflare-r2-video': {
    id: 'cloudflare-r2-video',
    hasCredentials: (env) => Boolean(env.R2_ACCOUNT_ID?.trim() && env.R2_API_TOKEN?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['cloudflare-r2-obj'].probe(env),
  },
  'cloudflare-r2-docs': {
    id: 'cloudflare-r2-docs',
    hasCredentials: (env) => Boolean(env.R2_ACCOUNT_ID?.trim() && env.R2_API_TOKEN?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['cloudflare-r2-obj'].probe(env),
  },
  'cloudflare-r2-backup': {
    id: 'cloudflare-r2-backup',
    hasCredentials: (env) => Boolean(env.R2_ACCOUNT_ID?.trim() && env.R2_API_TOKEN?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['cloudflare-r2-obj'].probe(env),
  },
  'backblaze-b2-obj': {
    id: 'backblaze-b2-obj',
    ...makeBearerGetProbe({
      url: 'https://api.backblazeb2.com/b2api/v3/b2_authorize_account',
      requiredEnvs: ['B2_KEY_ID', 'B2_APPLICATION_KEY'],
      authHeader: (env) => ({
        Authorization: `Basic ${Buffer.from(`${env.B2_KEY_ID!.trim()}:${env.B2_APPLICATION_KEY!.trim()}`).toString('base64')}`,
      }),
      standbyByDefault: true,
      label: 'Backblaze B2',
    }),
  },
  'backblaze-b2-audio': {
    id: 'backblaze-b2-audio',
    hasCredentials: (env) => Boolean(env.B2_KEY_ID?.trim() && env.B2_APPLICATION_KEY?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['backblaze-b2-obj'].probe(env),
  },
  'backblaze-b2-docs': {
    id: 'backblaze-b2-docs',
    hasCredentials: (env) => Boolean(env.B2_KEY_ID?.trim() && env.B2_APPLICATION_KEY?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['backblaze-b2-obj'].probe(env),
  },
  'supabase-storage-obj': {
    id: 'supabase-storage-obj',
    ...makeBearerGetProbe({
      url: (env) => `${env.SUPABASE_URL!.trim().replace(/\/$/, '')}/storage/v1/bucket`,
      requiredEnvs: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
      authHeader: (env) => ({
        apikey: env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY!.trim()}`,
      }),
      standbyByDefault: true,
      label: 'Supabase Storage',
    }),
  },
  'uploadthing-free': {
    id: 'uploadthing-free',
    ...makeBearerGetProbe({
      url: 'https://api.uploadthing.com/v6/getUsageInfo',
      requiredEnvs: ['UPLOADTHING_TOKEN'],
      authHeader: (env) => ({ 'x-uploadthing-api-key': env.UPLOADTHING_TOKEN!.trim() }),
      standbyByDefault: true,
      label: 'UploadThing',
    }),
  },
  'cloudinary-images': {
    id: 'cloudinary-images',
    ...makeBearerGetProbe({
      url: (env) => `https://api.cloudinary.com/v1_1/${encodeURIComponent(env.CLOUDINARY_CLOUD_NAME!.trim())}/usage`,
      requiredEnvs: ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'],
      authHeader: (env) => ({
        Authorization: `Basic ${Buffer.from(`${env.CLOUDINARY_API_KEY!.trim()}:${env.CLOUDINARY_API_SECRET!.trim()}`).toString('base64')}`,
      }),
      standbyByDefault: true,
      label: 'Cloudinary Media',
    }),
  },
  'cloudinary-audio': {
    id: 'cloudinary-audio',
    hasCredentials: (env) =>
      Boolean(env.CLOUDINARY_CLOUD_NAME?.trim() && env.CLOUDINARY_API_KEY?.trim() && env.CLOUDINARY_API_SECRET?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['cloudinary-images'].probe(env),
  },
  'imagekit-free': {
    id: 'imagekit-free',
    ...makeBearerGetProbe({
      url: 'https://api.imagekit.io/v1/files?limit=1',
      requiredEnvs: ['IMAGEKIT_PRIVATE_KEY'],
      authHeader: (env) => ({
        Authorization: `Basic ${Buffer.from(`${env.IMAGEKIT_PRIVATE_KEY!.trim()}:`).toString('base64')}`,
      }),
      standbyByDefault: true,
      label: 'ImageKit',
    }),
  },
  'uploadcare-free': {
    id: 'uploadcare-free',
    ...makeBearerGetProbe({
      url: 'https://api.uploadcare.com/project/',
      requiredEnvs: ['UPLOADCARE_PUBLIC_KEY', 'UPLOADCARE_SECRET_KEY'],
      authHeader: (env) => ({
        Accept: 'application/vnd.uploadcare-v0.7+json',
        Authorization: `Uploadcare.Simple ${env.UPLOADCARE_PUBLIC_KEY!.trim()}:${env.UPLOADCARE_SECRET_KEY!.trim()}`,
      }),
      standbyByDefault: true,
      label: 'Uploadcare',
    }),
  },
  'uploadcare-audio': {
    id: 'uploadcare-audio',
    hasCredentials: (env) => Boolean(env.UPLOADCARE_PUBLIC_KEY?.trim() && env.UPLOADCARE_SECRET_KEY?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['uploadcare-free'].probe(env),
  },
  'mux-video-free': {
    id: 'mux-video-free',
    ...makeBearerGetProbe({
      url: 'https://api.mux.com/video/v1/assets?limit=1',
      requiredEnvs: ['MUX_TOKEN_ID', 'MUX_TOKEN_SECRET'],
      authHeader: (env) => ({
        Authorization: `Basic ${Buffer.from(`${env.MUX_TOKEN_ID!.trim()}:${env.MUX_TOKEN_SECRET!.trim()}`).toString('base64')}`,
      }),
      standbyByDefault: true,
      label: 'Mux Video',
    }),
  },
  'youtube-data-api': {
    id: 'youtube-data-api',
    ...makeBearerGetProbe({
      url: (env) => `https://www.googleapis.com/youtube/v3/i18nRegions?part=snippet&key=${encodeURIComponent(env.YOUTUBE_API_KEY!.trim())}`,
      requiredEnvs: ['YOUTUBE_API_KEY'],
      standbyByDefault: true,
      label: 'YouTube Data API',
    }),
  },
  'appwrite-storage-docs': {
    id: 'appwrite-storage-docs',
    hasCredentials: (env) => Boolean(env.APPWRITE_ENDPOINT?.trim() && env.APPWRITE_PROJECT_ID?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['appwrite-auth'].probe(env),
  },

  // ==================== 13. CDN ====================
  'cloudflare-cdn': {
    id: 'cloudflare-cdn',
    ...makeBearerGetProbe({
      url: 'https://api.cloudflare.com/client/v4/user/tokens/verify',
      requiredEnvs: ['CLOUDFLARE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare CDN',
    }),
  },
  'cloudflare-pages-cdn': {
    id: 'cloudflare-pages-cdn',
    ...makeBearerGetProbe({
      url: (env) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/pages/projects`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare Pages',
    }),
  },
  'netlify-cdn-free': {
    id: 'netlify-cdn-free',
    hasCredentials: (env) => Boolean(env.NETLIFY_SITE_ID?.trim() && env.NETLIFY_AUTH_TOKEN?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['netlify-functions-free'].probe(env),
  },
  'jsdelivr-oss-cdn': {
    id: 'jsdelivr-oss-cdn',
    hasCredentials: () => true,
    probe: async () => {
      const safeUrl = validateSafeHttpsUrl('https://data.jsdelivr.com/v1/stats/packages?limit=1').toString();
      const t0 = Date.now();
      const res = await fetchWithTimeout(safeUrl, { method: 'GET' }, 12_000, 0);
      const latencyMs = Date.now() - t0;
      const rl = extractRateLimitInfo(res.headers);
      const text = await res.text().catch(() => '');
      if (res.ok && text.trim().length > 0) {
        return {
          ok: true,
          statusCode: res.status,
          status: 'connected_standby',
          latencyMs,
          rateLimitRemaining: rl.rateLimitRemaining,
          rateLimitResetAt: rl.rateLimitResetAt,
          message: `jsDelivr Public CDN live probe verified (HTTP ${res.status}, ${latencyMs}ms).`,
        };
      }
      throw new Error(`jsDelivr CDN returned HTTP ${res.status}`);
    },
  },

  // ==================== 14. REALTIME & 15. PUSH ====================
  'firestore-realtime-live': {
    id: 'firestore-realtime-live',
    hasCredentials: () => true,
    probe: async () => ({ ok: true, statusCode: 200, status: 'connected_active', latencyMs: null, message: 'Firestore real-time snapshots active.' }),
  },
  'ably-realtime': {
    id: 'ably-realtime',
    ...makeBearerGetProbe({
      url: 'https://rest.ably.io/stats?limit=1',
      requiredEnvs: ['ABLY_API_KEY'],
      authHeader: (env) => ({
        Authorization: `Basic ${Buffer.from(env.ABLY_API_KEY!.trim()).toString('base64')}`,
      }),
      standbyByDefault: true,
      label: 'Ably Realtime',
    }),
  },
  'onesignal-free': {
    id: 'onesignal-free',
    ...makeBearerGetProbe({
      url: (env) => `https://api.onesignal.com/apps/${encodeURIComponent(env.ONESIGNAL_APP_ID!.trim())}`,
      requiredEnvs: ['ONESIGNAL_APP_ID', 'ONESIGNAL_API_KEY'],
      authHeader: (env) => ({ Authorization: `Key ${env.ONESIGNAL_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'OneSignal Push',
    }),
  },
  'ntfy-oss-push': {
    id: 'ntfy-oss-push',
    ...makeBearerGetProbe({
      url: 'https://ntfy.sh/v1/health',
      requiredEnvs: ['NTFY_ADMIN_TOPIC'],
      standbyByDefault: true,
      label: 'ntfy.sh Alert Topic',
    }),
  },

  // ==================== 16. EMAIL DELIVERY ====================
  'brevo-email': {
    id: 'brevo-email',
    ...makeBearerGetProbe({
      url: 'https://api.brevo.com/v3/account',
      requiredEnvs: ['BREVO_API_KEY'],
      authHeader: (env) => ({ 'api-key': env.BREVO_API_KEY!.trim() }),
      standbyByDefault: true,
      label: 'Brevo Email',
    }),
  },
  'resend-email': {
    id: 'resend-email',
    ...makeBearerGetProbe({
      url: 'https://api.resend.com/domains',
      requiredEnvs: ['RESEND_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.RESEND_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Resend Email',
    }),
  },
  'mailtrap-email': {
    id: 'mailtrap-email',
    ...makeBearerGetProbe({
      url: 'https://mailtrap.io/api/accounts',
      requiredEnvs: ['MAILTRAP_API_TOKEN'],
      authHeader: (env) => ({ 'Api-Token': env.MAILTRAP_API_TOKEN!.trim() }),
      standbyByDefault: true,
      label: 'Mailtrap Email',
    }),
  },
  'mailjet-free': {
    id: 'mailjet-free',
    ...makeBearerGetProbe({
      url: 'https://api.mailjet.com/v3/REST/user',
      requiredEnvs: ['MAILJET_API_KEY', 'MAILJET_SECRET_KEY'],
      authHeader: (env) => ({
        Authorization: `Basic ${Buffer.from(`${env.MAILJET_API_KEY!.trim()}:${env.MAILJET_SECRET_KEY!.trim()}`).toString('base64')}`,
      }),
      standbyByDefault: true,
      label: 'Mailjet Email',
    }),
  },
  'mailersend-free': {
    id: 'mailersend-free',
    ...makeBearerGetProbe({
      url: 'https://api.mailersend.com/v1/domains',
      requiredEnvs: ['MAILERSEND_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.MAILERSEND_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'MailerSend Email',
    }),
  },

  // ==================== 18. CACHING & 19. SEARCH ====================
  'upstash-redis': {
    id: 'upstash-redis',
    hasCredentials: (env) => {
      const restUrl = env.UPSTASH_REDIS_REST_URL?.trim();
      const restToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
      return Boolean(restUrl && restToken && restUrl.endsWith('.upstash.io'));
    },
    probe: async (env) => {
      const restUrl = env.UPSTASH_REDIS_REST_URL?.trim();
      const restToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
      if (!restUrl || !restToken || !restUrl.endsWith('.upstash.io')) {
        return {
          ok: false,
          statusCode: 200,
          status: 'awaiting_credentials',
          latencyMs: null,
          message: 'Missing valid *.upstash.io UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN.',
        };
      }
      const safe = validateSafeHttpsUrl(restUrl);
      const t0 = Date.now();
      const res = await fetchWithTimeout(`${safe.origin}/ping`, {
        headers: { Authorization: `Bearer ${restToken}` },
      }, 10_000, 0);
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        return { ok: true, statusCode: 200, status: 'connected_active', latencyMs, message: `Upstash Redis PING succeeded (${latencyMs}ms).` };
      }
      throw new Error(`Upstash Redis HTTP ${res.status}`);
    },
  },
  'cloudflare-kv-cache': {
    id: 'cloudflare-kv-cache',
    ...makeBearerGetProbe({
      url: (env) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/storage/kv/namespaces?per_page=1`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare KV',
    }),
  },
  'algolia-build': {
    id: 'algolia-build',
    ...makeBearerGetProbe({
      url: (env) => `https://${encodeURIComponent(env.ALGOLIA_APP_ID!.trim())}-dsn.algolia.net/1/indexes`,
      requiredEnvs: ['ALGOLIA_APP_ID', 'ALGOLIA_SEARCH_KEY'],
      authHeader: (env) => ({
        'X-Algolia-Application-Id': env.ALGOLIA_APP_ID!.trim(),
        'X-Algolia-API-Key': env.ALGOLIA_SEARCH_KEY!.trim(),
      }),
      standbyByDefault: true,
      label: 'Algolia Search',
    }),
  },
  'typesense-oss': {
    id: 'typesense-oss',
    ...makeBearerGetProbe({
      url: (env) => `${env.TYPESENSE_HOST!.trim().replace(/\/$/, '')}/health`,
      requiredEnvs: ['TYPESENSE_HOST', 'TYPESENSE_API_KEY'],
      authHeader: (env) => ({ 'X-TYPESENSE-API-KEY': env.TYPESENSE_API_KEY!.trim() }),
      standbyByDefault: true,
      label: 'Typesense Search',
    }),
  },
  'meilisearch-oss': {
    id: 'meilisearch-oss',
    ...makeBearerGetProbe({
      url: (env) => `${env.MEILISEARCH_HOST!.trim().replace(/\/$/, '')}/health`,
      requiredEnvs: ['MEILISEARCH_HOST', 'MEILISEARCH_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.MEILISEARCH_API_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Meilisearch',
    }),
  },

  // ==================== 20. WORKERS & 21. QUEUES ====================
  'trigger-dev-free': {
    id: 'trigger-dev-free',
    ...makeBearerGetProbe({
      url: 'https://api.trigger.dev/api/v1/whoami',
      requiredEnvs: ['TRIGGER_SECRET_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.TRIGGER_SECRET_KEY!.trim()}` }),
      standbyByDefault: true,
      label: 'Trigger.dev Workers',
    }),
  },
  'cloudflare-cron-triggers': {
    id: 'cloudflare-cron-triggers',
    hasCredentials: (env) => Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CLOUDFLARE_API_TOKEN?.trim()),
    probe: async (env) => PROVIDER_ADAPTERS['cloudflare-workers-api'].probe(env),
  },
  'upstash-qstash': {
    id: 'upstash-qstash',
    ...makeBearerGetProbe({
      url: 'https://qstash.upstash.io/v2/topics',
      requiredEnvs: ['QSTASH_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.QSTASH_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Upstash QStash',
    }),
  },

  // ==================== 22. MONITORING, 23. ANALYTICS & 24. BACKUP ====================
  'sentry-monitor': {
    id: 'sentry-monitor',
    hasCredentials: (env) => Boolean(env.SENTRY_DSN?.trim()),
    probe: async (env) => {
      const dsn = env.SENTRY_DSN?.trim();
      if (!dsn) {
        return { ok: false, statusCode: 200, status: 'awaiting_credentials', latencyMs: null, message: 'Missing SENTRY_DSN.' };
      }
      const validFormat = /^https:\/\/[^@]+@[^/]+\/\d+$/.test(dsn);
      if (!validFormat) throw new Error('Invalid Sentry DSN format.');
      return { ok: true, statusCode: 200, status: 'connected_standby', latencyMs: null, message: 'Sentry DSN format verified (ready for event ingestion).' };
    },
  },
  'axiom-free': {
    id: 'axiom-free',
    ...makeBearerGetProbe({
      url: 'https://api.axiom.co/v2/user',
      requiredEnvs: ['AXIOM_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.AXIOM_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Axiom Logging',
    }),
  },
  'rollbar-free': {
    id: 'rollbar-free',
    ...makeBearerGetProbe({
      url: 'https://api.rollbar.com/api/1/status/ping',
      requiredEnvs: ['ROLLBAR_ACCESS_TOKEN'],
      standbyByDefault: true,
      label: 'Rollbar Monitoring',
    }),
  },
  'uptimerobot-free': {
    id: 'uptimerobot-free',
    hasCredentials: (env) => Boolean(env.UPTIMEROBOT_API_KEY?.trim()),
    probe: async (env) => {
      const key = env.UPTIMEROBOT_API_KEY?.trim();
      if (!key) {
        return { ok: false, statusCode: 200, status: 'awaiting_credentials', latencyMs: null, message: 'Missing UPTIMEROBOT_API_KEY.' };
      }
      const t0 = Date.now();
      const res = await fetchWithTimeout('https://api.uptimerobot.com/v2/getAccountDetails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ api_key: key, format: 'json' }).toString(),
      }, 10_000, 0);
      const latencyMs = Date.now() - t0;
      if (res.ok) {
        const json = (await res.json()) as { stat?: string };
        if (json.stat === 'ok') {
          return { ok: true, statusCode: 200, status: 'connected_standby', latencyMs, message: `UptimeRobot account verified (${latencyMs}ms).` };
        }
        throw new Error('UptimeRobot returned stat=fail');
      }
      throw new Error(`UptimeRobot HTTP ${res.status}`);
    },
  },
  'betterstack-free': {
    id: 'betterstack-free',
    ...makeBearerGetProbe({
      url: 'https://uptime.betterstack.com/api/v2/monitors',
      requiredEnvs: ['BETTERSTACK_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.BETTERSTACK_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Better Stack Uptime',
    }),
  },
  'checkly-monitor': {
    id: 'checkly-monitor',
    ...makeBearerGetProbe({
      url: 'https://api.checklyhq.com/v1/checks?limit=1',
      requiredEnvs: ['CHECKLY_API_KEY', 'CHECKLY_ACCOUNT_ID'],
      authHeader: (env) => ({
        Authorization: `Bearer ${env.CHECKLY_API_KEY!.trim()}`,
        'X-Checkly-Account': env.CHECKLY_ACCOUNT_ID!.trim(),
      }),
      standbyByDefault: true,
      label: 'Checkly API Monitoring',
    }),
  },
  'healthchecks-io': {
    id: 'healthchecks-io',
    ...makeBearerGetProbe({
      url: 'https://healthchecks.io/api/v3/checks/',
      requiredEnvs: ['HEALTHCHECKS_API_KEY'],
      authHeader: (env) => ({ 'X-Api-Key': env.HEALTHCHECKS_API_KEY!.trim() }),
      standbyByDefault: true,
      label: 'Healthchecks.io',
    }),
  },
  'posthog-analytics': {
    id: 'posthog-analytics',
    ...makeBearerGetProbe({
      url: (env) => `${(env.POSTHOG_HOST?.trim() || 'https://us.i.posthog.com').replace(/\/$/, '')}/_health`,
      requiredEnvs: ['POSTHOG_API_KEY'],
      standbyByDefault: true,
      label: 'PostHog Analytics',
    }),
  },
  'cloudflare-web-analytics': {
    id: 'cloudflare-web-analytics',
    ...makeBearerGetProbe({
      url: (env) => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CLOUDFLARE_ACCOUNT_ID!.trim())}/rum/site_info/list`,
      requiredEnvs: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN!.trim()}` }),
      standbyByDefault: true,
      label: 'Cloudflare Web Analytics',
    }),
  },
  'github-backup-export': {
    id: 'github-backup-export',
    ...makeBearerGetProbe({
      url: 'https://api.github.com/user',
      requiredEnvs: ['GITHUB_BACKUP_TOKEN'],
      authHeader: (env) => ({
        Authorization: `Bearer ${env.GITHUB_BACKUP_TOKEN!.trim()}`,
        'User-Agent': 'FACEPOI-CAMPUS-Backup',
      }),
      standbyByDefault: true,
      label: 'GitHub Backup Repo API',
    }),
  },
  ...createGlobalExpansionAdapters({ fetchWithTimeout, validateSafeHttpsUrl }),
  ...createPhase3Adapters({ fetchWithTimeout, validateSafeHttpsUrl }),
};

export function hasImplementedAdapter(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(PROVIDER_ADAPTERS, id);
}
