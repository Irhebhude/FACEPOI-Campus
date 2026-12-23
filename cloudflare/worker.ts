import {
  buildDirectOAuthCallbackHtml,
  buildProxyAuthTargetUrl,
  DEFAULT_FIREBASE_AUTH_DOMAIN,
} from '../src/lib/authUtils.ts';

interface StaticAssetBinding {
  fetch(request: Request): Promise<Response>;
}

interface WorkerEnv {
  ASSETS: StaticAssetBinding;
  FIREBASE_AUTH_UPSTREAM?: string;
  API_ORIGIN?: string;
}

function jsonError(status: number, message: string): Response {
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function withSecurityHeaders(response: Response, forceCoop: boolean, pathname = ''): Response {
  const headers = new Headers(response.headers);
  const contentType = headers.get('content-type') || '';
  if (forceCoop || contentType.includes('text/html')) {
    headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  }
  if (!headers.has('X-Content-Type-Options')) {
    headers.set('X-Content-Type-Options', 'nosniff');
  }
  if (!headers.has('Referrer-Policy')) {
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  }
  if (pathname.startsWith('/assets/')) {
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  } else if (
    pathname === '/favicon.svg' ||
    pathname === '/facepoi-campus-logo.png' ||
    pathname === '/facepoi-campus-logo-120.png'
  ) {
    headers.set('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
  } else if (pathname === '/site.webmanifest') {
    headers.set('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400');
  } else if (contentType.includes('text/html') || pathname === '/' || pathname === '/index.html') {
    headers.set('Cache-Control', 'no-cache');
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function proxyFirebaseAuth(request: Request, url: URL, env: WorkerEnv): Promise<Response> {
  const upstreamHost = (env.FIREBASE_AUTH_UPSTREAM || DEFAULT_FIREBASE_AUTH_DOMAIN).trim();
  const targetUrl = buildProxyAuthTargetUrl(url.pathname, url.search, upstreamHost);
  if (!targetUrl) {
    return jsonError(400, 'Invalid Firebase Auth proxy request path or upstream host.');
  }

  const method = request.method.toUpperCase();
  if (url.pathname === '/__/auth/handler' && !url.search && (method === 'GET' || method === 'HEAD')) {
    return new Response(method === 'HEAD' ? null : buildDirectOAuthCallbackHtml(), {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      },
    });
  }
  if (url.pathname.startsWith('/__/firebase/') && method !== 'GET' && method !== 'HEAD') {
    return jsonError(405, 'Method not allowed for /__/firebase/* proxy.');
  }

  const forwardHeaders = new Headers();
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
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  forwardHeaders.set('x-forwarded-host', url.host);
  forwardHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''));

  const init: RequestInit = {
    method,
    headers: forwardHeaders,
    redirect: 'manual',
  };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(targetUrl, init);
    if (url.pathname === '/__/firebase/init.json' && upstreamRes.status === 404) {
      const parsedHost = url.host ? url.host.split(':')[0] : '';
      return new Response(
        JSON.stringify({
          apiKey: 'AIzaSyCSNGtmpIwWswy-WxNwnjMtCoXa3RD8mTo',
          authDomain: parsedHost || 'facepoi-campus.pages.dev',
          projectId: 'gen-lang-client-0845989462',
          storageBucket: 'gen-lang-client-0845989462.firebasestorage.app',
          messagingSenderId: '124739074843',
          appId: '1:124739074843:web:507543e712bb39eba931be',
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          },
        }
      );
    }
  } catch (err) {
    return jsonError(
      502,
      `Unable to reach Firebase Auth upstream: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const responseHeaders = new Headers();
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
    if (val) responseHeaders.set(name, val);
  }

  const hdrs = upstreamRes.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof hdrs.getSetCookie === 'function') {
    for (const cookie of hdrs.getSetCookie()) {
      responseHeaders.append('set-cookie', cookie);
    }
  } else {
    const singleCookie = upstreamRes.headers.get('set-cookie');
    if (singleCookie) responseHeaders.append('set-cookie', singleCookie);
  }

  if (url.pathname.startsWith('/__/auth/')) {
    responseHeaders.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (url.pathname === '/__/auth/handler') {
      responseHeaders.set('Cache-Control', 'no-store');
    }
  }

  return new Response(method === 'HEAD' ? null : upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}

async function proxyBackendApi(request: Request, url: URL, env: WorkerEnv): Promise<Response> {
  const apiOriginRaw = (env.API_ORIGIN || '').trim();
  if (!apiOriginRaw) {
    return jsonError(
      503,
      'API_ORIGIN is not configured on this Cloudflare Worker. Set API_ORIGIN to your Express backend URL to serve /api/* routes.'
    );
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(apiOriginRaw);
    if (parsedOrigin.protocol !== 'https:' && parsedOrigin.protocol !== 'http:') {
      return jsonError(500, 'API_ORIGIN must use https:// or http://.');
    }
  } catch {
    return jsonError(500, 'API_ORIGIN is not a valid URL.');
  }

  const targetUrl = `${parsedOrigin.origin}${url.pathname}${url.search}`;
  const forwardHeaders = new Headers(request.headers);
  forwardHeaders.delete('host');
  forwardHeaders.set('x-forwarded-host', url.host);
  forwardHeaders.set('x-forwarded-proto', url.protocol.replace(':', ''));

  const method = request.method.toUpperCase();
  const init: RequestInit = {
    method,
    headers: forwardHeaders,
    redirect: 'manual',
  };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  try {
    const upstreamRes = await fetch(targetUrl, init);
    const contentType = upstreamRes.headers.get('content-type') || '';
    if (contentType.includes('text/html') && upstreamRes.status >= 400) {
      return jsonError(
        upstreamRes.status,
        `Upstream API returned unexpected HTML (${upstreamRes.status}) for ${url.pathname}.`
      );
    }
    return upstreamRes;
  } catch (err) {
    return jsonError(
      502,
      `Unable to reach configured API_ORIGIN: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    const normalizedPath = url.pathname.replace(/\/+$/, '').toLowerCase();
    const isActionSpaRoute =
      normalizedPath === '/reset-password' ||
      normalizedPath === '/auth/action' ||
      normalizedPath === '/__/auth/action';

    // 0. Serve branded FACEPOI CAMPUS password-reset / auth-action SPA page directly
    // (never leaks oobCode via Referer and never redirects users to unbranded firebaseapp.com UI)
    if (isActionSpaRoute && (request.method.toUpperCase() === 'GET' || request.method.toUpperCase() === 'HEAD')) {
      const indexUrl = new URL('/index.html', url.origin);
      const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), { method: 'GET' }));
      const secured = withSecurityHeaders(indexRes, true, '/index.html');
      const headers = new Headers(secured.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('Referrer-Policy', 'no-referrer');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      return new Response(request.method.toUpperCase() === 'HEAD' ? null : secured.body, {
        status: secured.status,
        statusText: secured.statusText,
        headers,
      });
    }

    // 1. Reverse-proxy Firebase Auth & Hosting endpoints on the same origin
    if (url.pathname.startsWith('/__/auth/') || url.pathname.startsWith('/__/firebase/')) {
      return proxyFirebaseAuth(request, url, env);
    }

    // 2. Proxy /api/* to configured backend origin (or return honest JSON 503 — never HTML)
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return proxyBackendApi(request, url, env);
    }

    // 3. Static asset serving with COOP and caching headers
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404) {
      return withSecurityHeaders(assetRes, false, url.pathname);
    }

    // 4. SPA fallback for navigation requests
    const accept = request.headers.get('accept') || '';
    const isHtmlNavigation =
      request.method.toUpperCase() === 'GET' &&
      accept.includes('text/html') &&
      !url.pathname.split('/').pop()?.includes('.');

    if (isHtmlNavigation) {
      const indexUrl = new URL('/index.html', url.origin);
      const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), { method: 'GET' }));
      return withSecurityHeaders(indexRes, true, '/index.html');
    }

    return withSecurityHeaders(assetRes, false, url.pathname);
  },
};
