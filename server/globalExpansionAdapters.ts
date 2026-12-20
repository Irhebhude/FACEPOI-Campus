import type { ProviderStatus } from '../src/lib/types';

export interface ExpansionProbeOutcome {
  ok: boolean;
  statusCode: number;
  status: ProviderStatus;
  latencyMs: number | null;
  message: string;
  rateLimitRemaining?: number | null;
  rateLimitResetAt?: string | null;
}

export interface ExpansionAdapterDeps {
  fetchWithTimeout: (
    url: string,
    init?: RequestInit,
    timeoutMs?: number,
    retries?: number
  ) => Promise<Response>;
  validateSafeHttpsUrl: (rawUrl: string) => URL;
}

export interface ExpansionAdapterEntry {
  id: string;
  hasCredentials: (env: NodeJS.ProcessEnv) => boolean;
  probe: (env: NodeJS.ProcessEnv) => Promise<ExpansionProbeOutcome>;
  executeAi?: (
    env: NodeJS.ProcessEnv,
    prompt: string,
    systemInstruction: string
  ) => Promise<{ text: string; latencyMs: number }>;
}

export function extractRateLimitInfo(headers: Headers): {
  rateLimitRemaining: number | null;
  rateLimitResetAt: string | null;
} {
  const remRaw =
    headers.get('x-ratelimit-remaining') ??
    headers.get('x-ratelimit-remaining-requests') ??
    headers.get('ratelimit-remaining');
  const remParsed = remRaw !== null ? Number(remRaw) : Number.NaN;
  const rateLimitRemaining = Number.isFinite(remParsed) && remParsed >= 0 ? remParsed : null;

  const resetRaw =
    headers.get('x-ratelimit-reset') ??
    headers.get('x-ratelimit-reset-requests') ??
    headers.get('ratelimit-reset') ??
    headers.get('retry-after');
  let rateLimitResetAt: string | null = null;
  if (resetRaw) {
    const asNum = Number(resetRaw);
    if (Number.isFinite(asNum) && asNum > 0) {
      const ms = asNum > 1_000_000_000 ? asNum * 1000 : Date.now() + asNum * 1000;
      rateLimitResetAt = new Date(ms).toISOString();
    } else if (!Number.isNaN(Date.parse(resetRaw))) {
      rateLimitResetAt = new Date(resetRaw).toISOString();
    }
  }
  return { rateLimitRemaining, rateLimitResetAt };
}

/**
 * Factory creating SSRF-safe HTTPS probe adapters for the 100-provider
 * Global Expansion batch. Uses dependency injection to avoid circular imports.
 */
export function createGlobalExpansionAdapters(
  deps: ExpansionAdapterDeps
): Record<string, ExpansionAdapterEntry> {
  const { fetchWithTimeout, validateSafeHttpsUrl } = deps;

  const makeBearer = (options: {
    id: string;
    url: string | ((env: NodeJS.ProcessEnv) => string);
    requiredEnvs: string[];
    authHeader?: (env: NodeJS.ProcessEnv) => Record<string, string>;
    method?: 'GET' | 'HEAD' | 'POST';
    body?: string;
    contentType?: string;
    label: string;
    acceptStatuses?: number[];
  }): ExpansionAdapterEntry => {
    const hasCredentials = (env: NodeJS.ProcessEnv) =>
      options.requiredEnvs.every((k) => Boolean(env[k]?.trim()));
    return {
      id: options.id,
      hasCredentials,
      probe: async (env) => {
        if (!hasCredentials(env)) {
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
        const headers: Record<string, string> = {
          ...(options.authHeader ? options.authHeader(env) : {}),
        };
        if (options.contentType) headers['Content-Type'] = options.contentType;
        const t0 = Date.now();
        const res = await fetchWithTimeout(
          safeUrl,
          {
            method: options.method ?? 'GET',
            headers,
            ...(options.body ? { body: options.body } : {}),
          },
          12_000,
          1
        );
        const latencyMs = Date.now() - t0;
        const rl = extractRateLimitInfo(res.headers);
        const accepted = options.acceptStatuses ?? [200, 201, 204];
        if (res.ok || accepted.includes(res.status)) {
          return {
            ok: true,
            statusCode: 200,
            status: 'connected_standby',
            latencyMs,
            rateLimitRemaining: rl.rateLimitRemaining,
            rateLimitResetAt: rl.rateLimitResetAt,
            message: `${options.label} live probe verified (HTTP ${res.status}, ${latencyMs}ms).`,
          };
        }
        if (res.status === 429) {
          const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
            `${options.label} rate limited (HTTP 429)${rl.rateLimitResetAt ? `, reset ${rl.rateLimitResetAt}` : ''}`
          );
          err.statusCode = 429;
          err.probeStatus = 'rate_limited';
          throw err;
        }
        if (res.status === 401 || res.status === 403) {
          const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
            `${options.label} authentication failed (HTTP ${res.status})`
          );
          err.statusCode = res.status;
          err.probeStatus = 'temporarily_unavailable';
          throw err;
        }
        throw new Error(`${options.label} returned HTTP ${res.status}`);
      },
    };
  };

  const makeSelfHost = (options: {
    id: string;
    urlEnv: string;
    healthPath?: string;
    label: string;
    authEnv?: string;
  }): ExpansionAdapterEntry => {
    const hasCredentials = (env: NodeJS.ProcessEnv) => {
      const raw = env[options.urlEnv]?.trim();
      if (!raw) return false;
      try {
        validateSafeHttpsUrl(raw);
        return true;
      } catch {
        return false;
      }
    };
    return {
      id: options.id,
      hasCredentials,
      probe: async (env) => {
        const raw = env[options.urlEnv]?.trim();
        if (!raw) {
          return {
            ok: false,
            statusCode: 200,
            status: 'awaiting_credentials',
            latencyMs: null,
            message: `Missing HTTPS endpoint ${options.urlEnv} in server secrets.`,
          };
        }
        const base = validateSafeHttpsUrl(raw).toString().replace(/\/$/, '');
        const target = validateSafeHttpsUrl(`${base}${options.healthPath ?? ''}`).toString();
        const headers: Record<string, string> = {};
        if (options.authEnv && env[options.authEnv]?.trim()) {
          headers.Authorization = `Bearer ${env[options.authEnv]!.trim()}`;
        }
        const t0 = Date.now();
        const res = await fetchWithTimeout(target, { method: 'GET', headers }, 10_000, 1);
        const latencyMs = Date.now() - t0;
        const rl = extractRateLimitInfo(res.headers);
        if (res.ok) {
          return {
            ok: true,
            statusCode: 200,
            status: 'connected_standby',
            latencyMs,
            rateLimitRemaining: rl.rateLimitRemaining,
            rateLimitResetAt: rl.rateLimitResetAt,
            message: `${options.label} self-hosted HTTPS probe succeeded (${latencyMs}ms).`,
          };
        }
        throw new Error(`${options.label} health check returned HTTP ${res.status}`);
      },
    };
  };

  const makeKeylessPublic = (options: {
    id: string;
    url: string | ((env: NodeJS.ProcessEnv) => string);
    label: string;
    acceptStatuses?: number[];
    requireBodyText?: boolean;
  }): ExpansionAdapterEntry => ({
    id: options.id,
    hasCredentials: () => true,
    probe: async (env) => {
      const rawUrl = typeof options.url === 'function' ? options.url(env) : options.url;
      const safeUrl = validateSafeHttpsUrl(rawUrl).toString();
      const t0 = Date.now();
      const res = await fetchWithTimeout(safeUrl, { method: 'GET' }, 12_000, 0);
      const latencyMs = Date.now() - t0;
      const rl = extractRateLimitInfo(res.headers);
      const accepted = options.acceptStatuses ?? [200];
      const bodyText = await res.text().catch(() => '');
      if (accepted.includes(res.status) && (options.requireBodyText === false || bodyText.trim().length > 0)) {
        return {
          ok: true,
          statusCode: res.status,
          status: 'connected_standby',
          latencyMs,
          rateLimitRemaining: rl.rateLimitRemaining,
          rateLimitResetAt: rl.rateLimitResetAt,
          message: `${options.label} keyless live probe verified (HTTP ${res.status}, ${latencyMs}ms).`,
        };
      }
      if (res.status === 429) {
        const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
          `${options.label} rate limited (HTTP 429)${rl.rateLimitResetAt ? `, reset ${rl.rateLimitResetAt}` : ''}`
        );
        err.statusCode = 429;
        err.probeStatus = 'rate_limited';
        throw err;
      }
      const err: Error & { statusCode?: number; probeStatus?: ProviderStatus } = new Error(
        `${options.label} returned HTTP ${res.status}${res.status === 410 ? ' (endpoint deprecated/gone)' : ''}`
      );
      err.statusCode = res.status;
      err.probeStatus = 'temporarily_unavailable';
      throw err;
    },
  });

  return {
    // 1. AI Inference & LLMs
    'chutes-ai-free': makeBearer({
      id: 'chutes-ai-free',
      url: 'https://llm.chutes.ai/v1/models',
      requiredEnvs: ['CHUTES_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.CHUTES_API_KEY!.trim()}` }),
      label: 'Chutes.ai',
    }),
    'pollinations-ai-free': {
      ...makeKeylessPublic({
        id: 'pollinations-ai-free',
        url: 'https://text.pollinations.ai/models',
        label: 'Pollinations.ai',
      }),
      executeAi: async (_env, prompt, systemInstruction) => {
        const t0 = Date.now();
        const res = await fetchWithTimeout(
          'https://text.pollinations.ai/openai',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model: 'openai-fast',
              messages: [
                { role: 'system', content: systemInstruction },
                { role: 'user', content: prompt },
              ],
            }),
          },
          15_000,
          0
        );
        if (res.status === 402 || res.status === 429) {
          const err: Error & { statusCode?: number } = new Error(
            `Pollinations anonymous free cooldown reached (HTTP ${res.status})`
          );
          err.statusCode = 429;
          throw err;
        }
        if (!res.ok) {
          const err: Error & { statusCode?: number } = new Error(`Pollinations HTTP ${res.status}`);
          err.statusCode = res.status;
          throw err;
        }
        const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) throw new Error('Empty response from Pollinations.ai');
        return { text, latencyMs: Date.now() - t0 };
      },
    },
    'ollama-local-oss': makeSelfHost({
      id: 'ollama-local-oss',
      urlEnv: 'OLLAMA_BASE_URL',
      healthPath: '/api/tags',
      label: 'Ollama Self-Hosted',
    }),
    'scaleway-gen-apis': makeBearer({
      id: 'scaleway-gen-apis',
      url: 'https://api.scaleway.ai/v1/models',
      requiredEnvs: ['SCALEWAY_SECRET_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.SCALEWAY_SECRET_KEY!.trim()}` }),
      label: 'Scaleway Generative APIs',
    }),
    'alibaba-dashscope-free': makeBearer({
      id: 'alibaba-dashscope-free',
      url: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/models',
      requiredEnvs: ['DASHSCOPE_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.DASHSCOPE_API_KEY!.trim()}` }),
      label: 'Alibaba DashScope Intl',
    }),
    'lelapa-vulavula-ai': makeBearer({
      id: 'lelapa-vulavula-ai',
      url: 'https://vulavula-services.lelapa.ai/api/v1/transport/list',
      requiredEnvs: ['LELAPA_CLIENT_TOKEN'],
      authHeader: (env) => ({ 'X-CLIENT-TOKEN': env.LELAPA_CLIENT_TOKEN!.trim() }),
      acceptStatuses: [200, 404, 405],
      label: 'Lelapa AI Vulavula',
    }),

    // 2. AI Embeddings & Reranking
    'jina-ai-embeddings': makeBearer({
      id: 'jina-ai-embeddings',
      url: 'https://api.jina.ai/v1/models',
      requiredEnvs: ['JINA_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.JINA_API_KEY!.trim()}` }),
      label: 'Jina AI Embeddings',
    }),
    'voyage-ai-embeddings': makeBearer({
      id: 'voyage-ai-embeddings',
      url: 'https://api.voyageai.com/v1/embeddings',
      requiredEnvs: ['VOYAGE_API_KEY'],
      method: 'POST',
      contentType: 'application/json',
      authHeader: (env) => ({ Authorization: `Bearer ${env.VOYAGE_API_KEY!.trim()}` }),
      body: JSON.stringify({ input: ['healthcheck'], model: 'voyage-3-lite' }),
      label: 'Voyage AI Embeddings',
    }),
    'mixedbread-ai-oss': makeBearer({
      id: 'mixedbread-ai-oss',
      url: 'https://api.mixedbread.ai/v1/models',
      requiredEnvs: ['MIXEDBREAD_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.MIXEDBREAD_API_KEY!.trim()}` }),
      label: 'Mixedbread AI',
    }),

    // 3. OCR & Document Processing
    'mindee-ocr-free': makeBearer({
      id: 'mindee-ocr-free',
      url: 'https://api.mindee.net/v1/products/mindee/invoices/v4/predict',
      requiredEnvs: ['MINDEE_API_KEY'],
      method: 'GET',
      authHeader: (env) => ({ Authorization: `Token ${env.MINDEE_API_KEY!.trim()}` }),
      acceptStatuses: [200, 405],
      label: 'Mindee OCR API',
    }),
    'jina-reader-api': makeBearer({
      id: 'jina-reader-api',
      url: 'https://r.jina.ai/https://example.com',
      requiredEnvs: ['JINA_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.JINA_API_KEY!.trim()}` }),
      label: 'Jina Reader API',
    }),
    'docling-ibm-oss': makeSelfHost({
      id: 'docling-ibm-oss',
      urlEnv: 'DOCLING_SERVICE_URL',
      healthPath: '/health',
      label: 'Docling Document Service',
    }),

    // 4. Translation & Language Detection (anonymous 5,000 chars/day; optional email increases limit)
    'mymemory-translate': makeKeylessPublic({
      id: 'mymemory-translate',
      url: (env) =>
        `https://api.mymemory.translated.net/get?q=hello&langpair=en|fr${env.MYMEMORY_CONTACT_EMAIL?.trim() ? `&de=${encodeURIComponent(env.MYMEMORY_CONTACT_EMAIL.trim())}` : ''}`,
      label: 'MyMemory Translation',
    }),
    'libretranslate-oss': makeSelfHost({
      id: 'libretranslate-oss',
      urlEnv: 'LIBRETRANSLATE_URL',
      healthPath: '/languages',
      label: 'LibreTranslate Self-Hosted',
    }),
    'apertium-oss': makeSelfHost({
      id: 'apertium-oss',
      urlEnv: 'APERTIUM_APIPY_URL',
      healthPath: '/listPairs',
      label: 'Apertium Self-Hosted',
    }),

    // 5. Speech-to-Text & Text-to-Speech
    'wit-ai-speech': makeBearer({
      id: 'wit-ai-speech',
      url: 'https://api.wit.ai/message?v=20240304&q=hello',
      requiredEnvs: ['WIT_AI_SERVER_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.WIT_AI_SERVER_TOKEN!.trim()}` }),
      label: 'Wit.ai Speech & NLP',
    }),
    'cartesia-tts-free': makeBearer({
      id: 'cartesia-tts-free',
      url: 'https://api.cartesia.ai/voices',
      requiredEnvs: ['CARTESIA_API_KEY'],
      authHeader: (env) => ({
        'X-API-Key': env.CARTESIA_API_KEY!.trim(),
        'Cartesia-Version': '2024-06-10',
      }),
      label: 'Cartesia TTS',
    }),
    'elevenlabs-tts-free': makeBearer({
      id: 'elevenlabs-tts-free',
      url: 'https://api.elevenlabs.io/v1/user',
      requiredEnvs: ['ELEVENLABS_API_KEY'],
      authHeader: (env) => ({ 'xi-api-key': env.ELEVENLABS_API_KEY!.trim() }),
      label: 'ElevenLabs TTS',
    }),

    // 6. Image Processing & Optimization
    'twicpics-free': makeBearer({
      id: 'twicpics-free',
      url: 'https://api.twicpics.com/v1/domains',
      requiredEnvs: ['TWICPICS_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.TWICPICS_API_KEY!.trim()}` }),
      label: 'TwicPics',
    }),
    'sirv-image-free': makeBearer({
      id: 'sirv-image-free',
      url: 'https://api.sirv.com/v2/token',
      requiredEnvs: ['SIRV_CLIENT_ID', 'SIRV_CLIENT_SECRET'],
      method: 'POST',
      contentType: 'application/json',
      body: '{}',
      acceptStatuses: [200, 400],
      label: 'Sirv Image API',
    }),
    'weserv-images-cdn': makeKeylessPublic({
      id: 'weserv-images-cdn',
      url: 'https://wsrv.nl/',
      label: 'wsrv.nl Image Proxy',
    }),

    // 7. Video Processing
    'gumlet-video-free': makeBearer({
      id: 'gumlet-video-free',
      url: 'https://api.gumlet.com/v1/video/sources',
      requiredEnvs: ['GUMLET_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.GUMLET_API_KEY!.trim()}` }),
      label: 'Gumlet Video',
    }),
    'transloadit-community': makeBearer({
      id: 'transloadit-community',
      url: 'https://api2.transloadit.com/bill/summary',
      requiredEnvs: ['TRANSLOADIT_KEY', 'TRANSLOADIT_SECRET'],
      acceptStatuses: [200, 400, 401],
      label: 'Transloadit Community',
    }),

    // 8. Object & File Storage
    'seaweedfs-oss': makeSelfHost({
      id: 'seaweedfs-oss',
      urlEnv: 'SEAWEEDFS_S3_URL',
      healthPath: '/status',
      label: 'SeaweedFS S3',
    }),
    'garage-s3-oss': makeSelfHost({
      id: 'garage-s3-oss',
      urlEnv: 'GARAGE_ADMIN_URL',
      healthPath: '/health',
      authEnv: 'GARAGE_ADMIN_TOKEN',
      label: 'Garage S3 Storage',
    }),

    // 9. CDN & Media Delivery
    'azion-edge-cdn': makeBearer({
      id: 'azion-edge-cdn',
      url: 'https://api.azion.com/v4/edge_applications',
      requiredEnvs: ['AZION_PERSONAL_TOKEN'],
      authHeader: (env) => ({
        Authorization: `Token ${env.AZION_PERSONAL_TOKEN!.trim()}`,
        Accept: 'application/json',
      }),
      label: 'Azion Edge CDN',
    }),
    'azion-edge-functions': makeBearer({
      id: 'azion-edge-functions',
      url: 'https://api.azion.com/v4/edge_functions',
      requiredEnvs: ['AZION_PERSONAL_TOKEN'],
      authHeader: (env) => ({
        Authorization: `Token ${env.AZION_PERSONAL_TOKEN!.trim()}`,
        Accept: 'application/json',
      }),
      label: 'Azion Edge Functions',
    }),
    'cdnjs-oss-cdn': makeKeylessPublic({
      id: 'cdnjs-oss-cdn',
      url: 'https://api.cdnjs.com/libraries?limit=1',
      label: 'cdnjs Public CDN',
    }),
    'unpkg-npm-cdn': makeKeylessPublic({
      id: 'unpkg-npm-cdn',
      url: 'https://unpkg.com/',
      label: 'unpkg Public npm CDN',
    }),
    'statically-oss-cdn': makeKeylessPublic({
      id: 'statically-oss-cdn',
      url: 'https://cdn.statically.io/',
      label: 'Statically Public CDN',
    }),

    // 10. PostgreSQL, NoSQL & Vector Databases
    'nile-postgres-free': makeSelfHost({
      id: 'nile-postgres-free',
      urlEnv: 'NILE_API_URL',
      label: 'Nile Serverless Postgres',
      authEnv: 'NILE_API_TOKEN',
    }),
    'prisma-postgres-free': makeBearer({
      id: 'prisma-postgres-free',
      url: 'https://api.prisma.io/v1/workspaces',
      requiredEnvs: ['PRISMA_SERVICE_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.PRISMA_SERVICE_TOKEN!.trim()}` }),
      label: 'Prisma Postgres',
    }),
    'nhost-postgres-baas': makeSelfHost({
      id: 'nhost-postgres-baas',
      urlEnv: 'NHOST_GRAPHQL_URL',
      label: 'Nhost Postgres BaaS',
    }),
    'pocketbase-oss': makeSelfHost({
      id: 'pocketbase-oss',
      urlEnv: 'POCKETBASE_URL',
      healthPath: '/api/health',
      label: 'PocketBase Self-Hosted',
    }),
    'appwrite-cloud-baas': makeBearer({
      id: 'appwrite-cloud-baas',
      url: (env) =>
        `${(env.APPWRITE_ENDPOINT?.trim() || 'https://cloud.appwrite.io/v1').replace(/\/$/, '')}/health/time`,
      requiredEnvs: ['APPWRITE_PROJECT_ID'],
      authHeader: (env) => ({ 'X-Appwrite-Project': env.APPWRITE_PROJECT_ID!.trim() }),
      label: 'Appwrite Cloud BaaS',
    }),
    'qdrant-cloud-free': makeSelfHost({
      id: 'qdrant-cloud-free',
      urlEnv: 'QDRANT_URL',
      healthPath: '/readyz',
      authEnv: 'QDRANT_API_KEY',
      label: 'Qdrant Cloud Vector DB',
    }),
    'weaviate-cloud-free': makeSelfHost({
      id: 'weaviate-cloud-free',
      urlEnv: 'WEAVIATE_URL',
      healthPath: '/v1/.well-known/ready',
      authEnv: 'WEAVIATE_API_KEY',
      label: 'Weaviate Cloud Sandbox',
    }),
    'pinecone-starter': makeBearer({
      id: 'pinecone-starter',
      url: 'https://api.pinecone.io/indexes',
      requiredEnvs: ['PINECONE_API_KEY'],
      authHeader: (env) => ({ 'Api-Key': env.PINECONE_API_KEY!.trim() }),
      label: 'Pinecone Starter Vector DB',
    }),
    'zilliz-cloud-free': makeSelfHost({
      id: 'zilliz-cloud-free',
      urlEnv: 'ZILLIZ_ENDPOINT',
      healthPath: '/v2/vectordb/collections/list',
      authEnv: 'ZILLIZ_TOKEN',
      label: 'Zilliz Cloud (Milvus)',
    }),
    'chroma-vector-oss': makeSelfHost({
      id: 'chroma-vector-oss',
      urlEnv: 'CHROMA_SERVER_URL',
      healthPath: '/api/v1/heartbeat',
      label: 'ChromaDB Self-Hosted',
    }),

    // 11. Auth & Identity
    'zitadel-free': makeSelfHost({
      id: 'zitadel-free',
      urlEnv: 'ZITADEL_ISSUER_URL',
      healthPath: '/.well-known/openid-configuration',
      label: 'Zitadel Auth',
    }),
    'keycloak-oss': makeSelfHost({
      id: 'keycloak-oss',
      urlEnv: 'KEYCLOAK_ISSUER_URL',
      healthPath: '/.well-known/openid-configuration',
      label: 'Keycloak SSO',
    }),
    'authentik-oss': makeSelfHost({
      id: 'authentik-oss',
      urlEnv: 'AUTHENTIK_URL',
      healthPath: '/-/health/live/',
      label: 'authentik IdP',
    }),

    // 12. Serverless, Backend & App Hosting
    'scaleway-functions': makeBearer({
      id: 'scaleway-functions',
      url: (env) =>
        `https://api.scaleway.com/functions/v1beta1/regions/fr-par/namespaces?project_id=${encodeURIComponent(env.SCALEWAY_PROJECT_ID!.trim())}`,
      requiredEnvs: ['SCALEWAY_SECRET_KEY', 'SCALEWAY_PROJECT_ID'],
      authHeader: (env) => ({ 'X-Auth-Token': env.SCALEWAY_SECRET_KEY!.trim() }),
      label: 'Scaleway Serverless Functions',
    }),
    'val-town-free': makeBearer({
      id: 'val-town-free',
      url: 'https://api.val.town/v1/me',
      requiredEnvs: ['VAL_TOWN_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.VAL_TOWN_API_KEY!.trim()}` }),
      label: 'Val Town Functions',
    }),
    'fastly-compute-free': makeBearer({
      id: 'fastly-compute-free',
      url: 'https://api.fastly.com/current_user',
      requiredEnvs: ['FASTLY_API_TOKEN'],
      authHeader: (env) => ({ 'Fastly-Key': env.FASTLY_API_TOKEN!.trim() }),
      label: 'Fastly Compute Free',
    }),
    'leapcell-free': makeSelfHost({
      id: 'leapcell-free',
      urlEnv: 'LEAPCELL_HEALTH_URL',
      label: 'Leapcell Serverless',
    }),
    'shuttle-rs-free': makeSelfHost({
      id: 'shuttle-rs-free',
      urlEnv: 'SHUTTLE_APP_HEALTH_URL',
      label: 'Shuttle.rs Hosting',
    }),
    'wasmer-edge-free': makeSelfHost({
      id: 'wasmer-edge-free',
      urlEnv: 'WASMER_EDGE_HEALTH_URL',
      label: 'Wasmer Edge',
    }),
    'coolify-oss-paas': makeSelfHost({
      id: 'coolify-oss-paas',
      urlEnv: 'COOLIFY_API_URL',
      healthPath: '/api/v1/version',
      authEnv: 'COOLIFY_API_TOKEN',
      label: 'Coolify Self-Hosted PaaS',
    }),

    // 13. Realtime, Push & Email
    'livekit-cloud-free': makeSelfHost({
      id: 'livekit-cloud-free',
      urlEnv: 'LIVEKIT_HTTP_URL',
      label: 'LiveKit Cloud Realtime',
    }),
    'gotify-oss-push': makeSelfHost({
      id: 'gotify-oss-push',
      urlEnv: 'GOTIFY_URL',
      healthPath: '/health',
      label: 'Gotify Push Server',
    }),
    'novu-cloud-free': makeBearer({
      id: 'novu-cloud-free',
      url: 'https://api.novu.co/v1/environments/me',
      requiredEnvs: ['NOVU_API_KEY'],
      authHeader: (env) => ({ Authorization: `ApiKey ${env.NOVU_API_KEY!.trim()}` }),
      label: 'Novu Notifications',
    }),
    'knock-free': makeBearer({
      id: 'knock-free',
      url: 'https://api.knock.app/v1/objects',
      requiredEnvs: ['KNOCK_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.KNOCK_API_KEY!.trim()}` }),
      acceptStatuses: [200, 400, 404],
      label: 'Knock Notifications',
    }),
    'loops-email-free': makeBearer({
      id: 'loops-email-free',
      url: 'https://app.loops.so/api/v1/api-key',
      requiredEnvs: ['LOOPS_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.LOOPS_API_KEY!.trim()}` }),
      label: 'Loops.so Email',
    }),
    'listmonk-oss-email': makeSelfHost({
      id: 'listmonk-oss-email',
      urlEnv: 'LISTMONK_URL',
      healthPath: '/api/health',
      label: 'Listmonk Self-Hosted Email',
    }),
    'plunk-oss-email': makeBearer({
      id: 'plunk-oss-email',
      url: 'https://api.useplunk.com/v1/contacts',
      requiredEnvs: ['PLUNK_API_KEY'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.PLUNK_API_KEY!.trim()}` }),
      label: 'Plunk Email',
    }),

    // 14. Search, Caching, Analytics & Monitoring
    'orama-search-oss': makeSelfHost({
      id: 'orama-search-oss',
      urlEnv: 'ORAMA_ENDPOINT_URL',
      label: 'Orama Search',
    }),
    'opensearch-oss': makeSelfHost({
      id: 'opensearch-oss',
      urlEnv: 'OPENSEARCH_URL',
      healthPath: '/_cluster/health',
      label: 'OpenSearch Self-Hosted',
    }),
    'redis-cloud-free': makeBearer({
      id: 'redis-cloud-free',
      url: 'https://api.redislabs.com/v1/subscriptions',
      requiredEnvs: ['REDIS_CLOUD_ACCOUNT_KEY', 'REDIS_CLOUD_USER_KEY'],
      authHeader: (env) => ({
        'x-api-key': env.REDIS_CLOUD_ACCOUNT_KEY!.trim(),
        'x-api-secret-key': env.REDIS_CLOUD_USER_KEY!.trim(),
      }),
      label: 'Redis Cloud Free',
    }),
    'glitchtip-free': makeSelfHost({
      id: 'glitchtip-free',
      urlEnv: 'GLITCHTIP_URL',
      healthPath: '/_health/',
      label: 'GlitchTip Monitoring',
    }),
    'signoz-oss': makeSelfHost({
      id: 'signoz-oss',
      urlEnv: 'SIGNOZ_URL',
      healthPath: '/api/v1/health',
      label: 'SigNoz Observability',
    }),
    'goatcounter-free': makeSelfHost({
      id: 'goatcounter-free',
      urlEnv: 'GOATCOUNTER_SITE_URL',
      healthPath: '/api/v0/stats/total',
      authEnv: 'GOATCOUNTER_API_TOKEN',
      label: 'GoatCounter Analytics',
    }),
    'datalust-seq-oss': makeSelfHost({
      id: 'datalust-seq-oss',
      urlEnv: 'SEQ_SERVER_URL',
      healthPath: '/health',
      label: 'Seq (Datalust, Australia)',
    }),
    'matomo-oss': makeSelfHost({
      id: 'matomo-oss',
      urlEnv: 'MATOMO_URL',
      healthPath: '/index.php?module=API&method=API.getMatomoVersion&format=json',
      label: 'Matomo Analytics (NZ)',
    }),
    'buildkite-oss-ci': makeBearer({
      id: 'buildkite-oss-ci',
      url: 'https://api.buildkite.com/v2/user',
      requiredEnvs: ['BUILDKITE_API_TOKEN'],
      authHeader: (env) => ({ Authorization: `Bearer ${env.BUILDKITE_API_TOKEN!.trim()}` }),
      label: 'Buildkite (Australia)',
    }),
    'counterapi-free': makeKeylessPublic({
      id: 'counterapi-free',
      url: 'https://api.counterapi.dev/v1/facepoi-campus/health',
      acceptStatuses: [200],
      label: 'CounterAPI Free (v1)',
    }),
    'firebase-hosting-spark': makeSelfHost({
      id: 'firebase-hosting-spark',
      urlEnv: 'FIREBASE_HOSTING_URL',
      label: 'Firebase Hosting Spark',
    }),
    'github-pages-static': makeSelfHost({
      id: 'github-pages-static',
      urlEnv: 'GITHUB_PAGES_URL',
      label: 'GitHub Pages Static Host',
    }),
    'gitlab-pages-static': makeSelfHost({
      id: 'gitlab-pages-static',
      urlEnv: 'GITLAB_PAGES_URL',
      label: 'GitLab Pages Static Host',
    }),
    'surge-sh-static': makeSelfHost({
      id: 'surge-sh-static',
      urlEnv: 'SURGE_SITE_URL',
      label: 'Surge.sh Static Host',
    }),
    'codeberg-pages-foss': makeSelfHost({
      id: 'codeberg-pages-foss',
      urlEnv: 'CODEBERG_PAGES_URL',
      label: 'Codeberg Pages (FOSS)',
    }),
  };
}
