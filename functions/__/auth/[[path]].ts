const DEFAULT_UPSTREAM = 'gen-lang-client-0845989462.firebaseapp.com';
const FIREBASE_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.(?:firebaseapp\.com|web\.app))$/i;

interface AuthProxyEnv {
  FIREBASE_AUTH_UPSTREAM?: string;
  ASSETS?: { fetch(request: Request): Promise<Response> };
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
  if (!pathname.startsWith('/__/auth/')) return null;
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
  if (!decoded.startsWith('/__/auth/')) return null;

  return `https://${upstreamHost}${pathname}${requestUrl.search}`;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const targetUrl = resolveUpstreamUrl(incomingUrl, env);

  if (!targetUrl) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Invalid Firebase Auth proxy request path or upstream host.' }),
      {
        status: 400,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      }
    );
  }

  const method = request.method.toUpperCase();
  const normalizedPath = incomingUrl.pathname.replace(/\/+$/, '').toLowerCase();
  if (normalizedPath === '/__/auth/action' && env.ASSETS && (method === 'GET' || method === 'HEAD')) {
    const indexUrl = new URL('/index.html', incomingUrl.origin);
    const indexRes = await env.ASSETS.fetch(new Request(indexUrl.toString(), { method: 'GET' }));
    const headers = new Headers(indexRes.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('X-Robots-Tag', 'noindex, nofollow');
    headers.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    return new Response(method === 'HEAD' ? null : indexRes.body, {
      status: indexRes.status,
      statusText: indexRes.statusText,
      headers,
    });
  }
  if (incomingUrl.pathname === '/__/auth/handler' && !incomingUrl.search && (method === 'GET' || method === 'HEAD')) {
    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Completing Google Sign-In — FACEPOI Campus</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#07152E;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{max-width:360px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:24px}h1{font-size:16px;margin:0 0 8px;font-weight:700}p{font-size:13px;line-height:1.5;color:#cbd5e1;margin:0}</style></head><body><div class="card"><h1 id="title">Completing sign-in…</h1><p id="status">Returning securely to FACEPOI Campus.</p></div><script>(function(){var h=window.location.hash?window.location.hash.slice(1):'';var p=new URLSearchParams(h);var st=p.get('state')||'';var tok=p.get('id_token')||'';var err=p.get('error')||'';var desc=p.get('error_description')||'';if(st&&st.indexOf('facepoi_oauth_')===0){var payload={type:'facepoi_google_oauth_callback',state:st,idToken:tok,error:err,errorDescription:desc,ts:Date.now()};var t=document.getElementById('title');var s=document.getElementById('status');try{window.history.replaceState(null,'',window.location.pathname);}catch(e){}var sent=false;try{if(window.opener&&!window.opener.closed){window.opener.postMessage(payload,window.location.origin);sent=true;}}catch(e){}try{if(typeof BroadcastChannel==='function'){var bc=new BroadcastChannel('facepoi_google_oauth');bc.postMessage(payload);bc.close();}}catch(e){}try{window.localStorage.setItem('facepoi_google_oauth_result',JSON.stringify(payload));}catch(e){}try{window.sessionStorage.setItem('facepoi_google_oauth_result',JSON.stringify(payload));}catch(e){}if(err){if(t)t.textContent='Google Sign-In Cancelled';if(s)s.textContent=desc||err;}else if(tok){if(t)t.textContent='Signed in with Google';if(s)s.textContent=sent?'You can close this window.':'Redirecting back to FACEPOI Campus…';}else{if(t)t.textContent='Sign-In Incomplete';if(s)s.textContent='No Google credential was returned. Please try again.';}if(sent||(window.opener&&window.opener!==window)){setTimeout(function(){try{window.close();}catch(e){}},120);}else{window.location.replace('/');}return;}function ls(src,cb){var el=document.createElement('script');el.src=src;if(cb)el.onload=cb;document.head.appendChild(el);}ls('/__/auth/experiments.js',function(){ls('/__/auth/handler.js',function(){try{window.POST_BODY='{{POST_BODY}}';if(window.fireauth&&fireauth.oauthhelper&&fireauth.oauthhelper.widget){fireauth.oauthhelper.widget.initialize();}}catch(e){}});});})();</script></body></html>`;
    return new Response(method === 'HEAD' ? null : html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      },
    });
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
  forwardHeaders.set('x-forwarded-host', incomingUrl.host);
  forwardHeaders.set('x-forwarded-proto', incomingUrl.protocol.replace(':', ''));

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
  } catch (err) {
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Unable to reach Firebase Auth upstream: ${err instanceof Error ? err.message : String(err)}`,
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

  responseHeaders.set('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (incomingUrl.pathname === '/__/auth/handler') {
    responseHeaders.set('Cache-Control', 'no-store');
  }

  return new Response(method === 'HEAD' ? null : upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: responseHeaders,
  });
}
