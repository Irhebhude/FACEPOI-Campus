const DEFAULT_UPSTREAM = 'gen-lang-client-0845989462.firebaseapp.com';
const FIREBASE_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.(?:firebaseapp\.com|web\.app))$/i;

interface AuthProxyEnv {
  FIREBASE_AUTH_UPSTREAM?: string;
}

interface PagesContext {
  request: Request;
  env: AuthProxyEnv;
}

function normalizeHost(raw?: string): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .trim()
    .toLowerCase();
}

function hasUnsafePath(value: string): boolean {
  return value.includes('..') || value.includes('\\') || value.includes('//') || value.includes('\0');
}

function resolveUpstreamUrl(requestUrl: URL, env: AuthProxyEnv): string | null {
  const upstreamHost = normalizeHost(env.FIREBASE_AUTH_UPSTREAM) || DEFAULT_UPSTREAM;
  if (!FIREBASE_HOST_REGEX.test(upstreamHost)) return null;

  const pathname = requestUrl.pathname;
  if (!pathname.startsWith('/__/firebase/')) return null;
  if (hasUnsafePath(pathname)) return null;

  let decoded = pathname;
  for (let i = 0; i < 3; i += 1) {
    let next = decoded;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (hasUnsafePath(next)) return null;
    if (next === decoded) break;
    decoded = next;
  }
  if (!decoded.startsWith('/__/firebase/')) return null;

  return `https://${upstreamHost}${pathname}${requestUrl.search}`;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const targetUrl = resolveUpstreamUrl(incomingUrl, env);

  if (!targetUrl) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Invalid Firebase proxy request path or upstream host.' }),
      {
        status: 400,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const forwardHeaders = new Headers();
  const allowedReqHeaders = [
    'accept',
    'accept-language',
    'content-type',
    'user-agent',
    'if-none-match',
    'if-modified-since',
  ];
  for (const name of allowedReqHeaders) {
    const val = request.headers.get(name);
    if (val) forwardHeaders.set(name, val);
  }
  forwardHeaders.set('x-forwarded-host', incomingUrl.host);
  forwardHeaders.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    return new Response(
      JSON.stringify({ ok: false, error: 'Method not allowed for /__/firebase/* proxy.' }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          Allow: 'GET, HEAD',
        },
      }
    );
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(targetUrl, {
      method,
      headers: forwardHeaders,
      redirect: 'manual',
    });
    if (incomingUrl.pathname === '/__/firebase/init.json' && upstreamRes.status === 404) {
      const parsedHost = incomingUrl.host ? incomingUrl.host.split(':')[0] : '';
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
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Unable to reach Firebase upstream: ${err instanceof Error ? err.message : String(err)}`,
      }),
      {
        status: 502,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const responseHeaders = new Headers();
  const copyHeaders = [
    'content-type',
    'cache-control',
    'etag',
    'last-modified',
    'vary',
    'x-content-type-options',
  ];
  for (const name of copyHeaders) {
    const val = upstreamRes.headers.get(name);
    if (val) responseHeaders.set(name, val);
  }

  return new Response(method === 'HEAD' ? null : upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}
