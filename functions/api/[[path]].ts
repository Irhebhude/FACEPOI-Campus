interface ApiProxyEnv {
  API_ORIGIN?: string;
}

interface PagesContext {
  request: Request;
  env: ApiProxyEnv;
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

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const apiOriginRaw = (env.API_ORIGIN || '').trim();

  if (!apiOriginRaw) {
    return jsonError(
      503,
      'API_ORIGIN is not configured on this Cloudflare Pages deployment. Set API_ORIGIN in Cloudflare Pages Settings → Environment variables to your backend Express server origin to serve /api/* routes.'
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
