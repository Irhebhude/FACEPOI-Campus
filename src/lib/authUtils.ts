export const DEFAULT_FIREBASE_AUTH_DOMAIN = 'gen-lang-client-0845989462.firebaseapp.com';

const FIREBASE_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.(?:firebaseapp\.com|web\.app))$/i;
const GENERAL_HOST_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

export function normalizeAuthDomainInput(raw?: string | null): string {
  if (!raw) return '';
  let trimmed = raw.trim();
  if (!trimmed) return '';
  trimmed = trimmed.replace(/^https?:\/\//i, '');
  trimmed = trimmed.split('/')[0] || '';
  trimmed = trimmed.split('?')[0] || '';
  trimmed = trimmed.split('#')[0] || '';
  return trimmed.trim().toLowerCase();
}

export function isValidAuthDomain(host: string): boolean {
  const normalized = normalizeAuthDomainInput(host);
  if (!normalized || normalized.length > 253) return false;
  return GENERAL_HOST_REGEX.test(normalized);
}

export function isValidFirebaseUpstreamHost(host: string): boolean {
  const normalized = normalizeAuthDomainInput(host);
  if (!normalized) return false;
  return FIREBASE_HOST_REGEX.test(normalized);
}

/**
 * Origins verified against Google OAuth (accounts.google.com/o/oauth2/auth) to accept
 * https://<host>/__/auth/handler as an authorized redirect URI.
 * Note: AI Studio's outer edge proxy can redirect popup requests through /__cookie_check.html
 * and strip query params, so we default to firebaseapp.com here and let users opt in via
 * VITE_FIREBASE_PROXY_AUTH=true (recommended on Cloudflare) or an explicit session toggle.
 */
export const VERIFIED_FIRST_PARTY_PROXY_HOSTS = new Set<string>([
  'facepoi-campus.pages.dev',
  'ais-dev-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app',
  'ais-pre-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app',
  'ais-mob-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app',
]);

export const SESSION_PROXY_AUTH_STORAGE_KEY = 'facepoi_use_proxy_auth';

export function isVerifiedFirstPartyProxyHost(hostname?: string | null): boolean {
  const normalized = normalizeAuthDomainInput(hostname);
  return Boolean(normalized && VERIFIED_FIRST_PARTY_PROXY_HOSTS.has(normalized));
}

export function readSessionProxyOverride(): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.sessionStorage.getItem(SESSION_PROXY_AUTH_STORAGE_KEY);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // sessionStorage unavailable
  }
  return null;
}

export function setSessionProxyOverride(enabled: boolean | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (enabled === null) {
      window.sessionStorage.removeItem(SESSION_PROXY_AUTH_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(SESSION_PROXY_AUTH_STORAGE_KEY, enabled ? 'true' : 'false');
    }
  } catch {
    // ignore storage failures
  }
}

export function resolveFirebaseAuthDomain(options: {
  envAuthDomain?: string | null;
  proxyAuthEnabled?: boolean | string | null;
  sessionProxyOverride?: boolean | null;
  defaultAuthDomain: string;
  currentHostname?: string | null;
}): { authDomain: string; usingCustomOrProxyDomain: boolean } {
  const normalizedDefault = normalizeAuthDomainInput(options.defaultAuthDomain) || DEFAULT_FIREBASE_AUTH_DOMAIN;
  const explicit = normalizeAuthDomainInput(options.envAuthDomain);
  if (explicit && isValidAuthDomain(explicit)) {
    return {
      authDomain: explicit,
      usingCustomOrProxyDomain: explicit !== normalizedDefault,
    };
  }

  const currentHost = normalizeAuthDomainInput(options.currentHostname);
  const isLocalHost =
    currentHost === 'localhost' ||
    currentHost === '127.0.0.1' ||
    currentHost.endsWith('.local');

  const rawFlag = options.proxyAuthEnabled;
  const flagStr = String(rawFlag ?? '').trim().toLowerCase();
  const envEnabled = rawFlag === true || flagStr === 'true' || flagStr === '1';

  const shouldUseProxy =
    options.sessionProxyOverride === true
      ? true
      : options.sessionProxyOverride === false
        ? false
        : envEnabled;

  if (shouldUseProxy && currentHost && !isLocalHost && isValidAuthDomain(currentHost)) {
    return {
      authDomain: currentHost,
      usingCustomOrProxyDomain: currentHost !== normalizedDefault,
    };
  }

  return {
    authDomain: normalizedDefault,
    usingCustomOrProxyDomain: false,
  };
}

export function isRunningInIframe(win?: { self: unknown; top: unknown } | null): boolean {
  const target = win !== undefined ? win : typeof window !== 'undefined' ? window : null;
  if (!target) return false;
  try {
    return target.self !== target.top;
  } catch {
    // Accessing window.top threw SecurityError -> definitely cross-origin iframe
    return true;
  }
}

export function extractFirebaseAuthErrorCode(error: unknown): string {
  if (!error) return 'unknown';
  if (typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/\b(auth\/[a-z0-9-]+)\b/i);
  return match ? match[1].toLowerCase() : 'unknown';
}

export function shouldAutoFallbackToRedirect(error: unknown, inIframe: boolean): boolean {
  if (inIframe) return false;
  const code = extractFirebaseAuthErrorCode(error);
  return (
    code === 'auth/popup-blocked' ||
    code === 'auth/operation-not-supported-in-this-environment' ||
    code === 'auth/web-storage-unsupported'
  );
}

export interface FormattedGoogleAuthError {
  code: string;
  title: string;
  message: string;
  canTryRedirect: boolean;
  domainToAuthorize?: string;
}

export function formatGoogleAuthError(
  error: unknown,
  currentHostname?: string | null,
  inIframe = false
): FormattedGoogleAuthError {
  const code = extractFirebaseAuthErrorCode(error);
  const rawMsg = error instanceof Error ? error.message : String(error || 'Google sign-in failed.');
  const host = normalizeAuthDomainInput(currentHostname) || (typeof window !== 'undefined' ? window.location.hostname : '');

  switch (code) {
    case 'auth/unauthorized-domain':
      return {
        code,
        title: 'Domain Not Authorized for Google Sign-In',
        message: host
          ? `Add "${host}" to Firebase Console → Authentication → Settings → Authorized domains, and verify your OAuth client redirect URIs include https://${host}/__/auth/handler (when using custom/proxy auth).`
          : 'This domain is not in Firebase Console → Authentication → Settings → Authorized domains.',
        canTryRedirect: false,
        domainToAuthorize: host || undefined,
      };
    case 'auth/popup-closed-by-user':
      return {
        code,
        title: 'Google Sign-In Popup Closed',
        message: inIframe
          ? 'The sign-in window closed before finishing. Open the app in a new tab for reliable Google Sign-In, allow popups/cookies, or sign in with Email & Password. If the popup showed ERR_QUIC_PROTOCOL_ERROR, disable QUIC (chrome://flags/#enable-quic), turn off VPN, or retry with the same-origin proxy.'
          : 'The sign-in window closed before completing authentication. Try Redirect Sign-In below, use Email & Password, or disable QUIC/VPN if the popup showed ERR_QUIC_PROTOCOL_ERROR.',
        canTryRedirect: !inIframe,
      };
    case 'auth/popup-blocked':
      return {
        code,
        title: 'Popup Blocked by Browser',
        message: inIframe
          ? 'Your browser blocked the Google sign-in popup. Enable popups for this site in your address bar and try again.'
          : 'Your browser blocked the Google sign-in popup. Allow popups or continue with Redirect Sign-In below.',
        canTryRedirect: !inIframe,
      };
    case 'auth/cancelled-popup-request':
      return {
        code,
        title: 'Sign-In Request Interrupted',
        message: 'A previous Google sign-in window was cancelled. Click Continue with Google to start a fresh sign-in.',
        canTryRedirect: !inIframe,
      };
    case 'auth/network-request-failed':
      return {
        code,
        title: 'Network / QUIC Connection Error',
        message:
          'Could not reach Google authentication servers (this can appear as ERR_QUIC_PROTOCOL_ERROR on networks blocking HTTP/3 / UDP 443). Try disabling VPN/QUIC in Chrome flags, switching networks, or enabling first-party auth proxy (VITE_FIREBASE_PROXY_AUTH=true).',
        canTryRedirect: !inIframe,
      };
    case 'auth/operation-not-allowed':
      return {
        code,
        title: 'Google Sign-In Disabled',
        message: 'Google Sign-In is disabled in Firebase Console. Enable it under Authentication → Sign-in method → Google.',
        canTryRedirect: false,
      };
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        title: 'Account Already Registered',
        message: 'This email is already registered with a different sign-in method (such as Email & Password). Sign in using that method instead.',
        canTryRedirect: false,
      };
    case 'auth/user-disabled':
      return {
        code,
        title: 'Account Disabled',
        message: 'This account has been disabled. Contact facepoicampus@gmail.com for assistance.',
        canTryRedirect: false,
      };
    case 'auth/internal-error':
      return {
        code,
        title: 'Google Authentication Error',
        message:
          'Google Sign-In hit a browser/proxy error (such as ERR_QUIC_PROTOCOL_ERROR or blocked popup relay). Verify Cross-Origin-Opener-Policy is "same-origin-allow-popups", enable first-party auth proxy (VITE_FIREBASE_PROXY_AUTH=true on Cloudflare), or try Redirect Sign-In.',
        canTryRedirect: !inIframe,
      };
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return {
        code,
        title: 'Browser Storage Restricted',
        message:
          'This browser blocks popup auth or third-party storage. Try Redirect Sign-In or open the app in a standard browser tab (Chrome/Safari/Edge).',
        canTryRedirect: !inIframe,
      };
    default:
      if (/redirect_uri_mismatch/i.test(rawMsg)) {
        return {
          code: 'redirect_uri_mismatch',
          title: 'OAuth Redirect URI Mismatch',
          message: host
            ? `Add https://${host}/__/auth/handler to your Google Cloud Console → OAuth 2.0 Client → Authorized redirect URIs.`
            : 'The current origin is missing from your Google Cloud OAuth 2.0 Client Authorized redirect URIs.',
          canTryRedirect: false,
          domainToAuthorize: host || undefined,
        };
      }
      return {
        code,
        title: 'Google Sign-In Failed',
        message: rawMsg || 'Could not complete Google Sign-In. Please try again.',
        canTryRedirect: !inIframe,
      };
  }
}

/**
 * Strictly validates and constructs the upstream Firebase Auth Hosting proxy URL
 * for `/__/auth/*` and `/__/firebase/*` requests. Rejects path traversal and non-Firebase hosts.
 */
export function buildProxyAuthTargetUrl(
  pathname: string,
  search = '',
  upstreamHost = DEFAULT_FIREBASE_AUTH_DOMAIN
): string | null {
  const safeHost = normalizeAuthDomainInput(upstreamHost);
  if (!isValidFirebaseUpstreamHost(safeHost)) return null;
  if (!pathname.startsWith('/__/auth/') && !pathname.startsWith('/__/firebase/')) return null;
  if (
    pathname.includes('..') ||
    pathname.includes('\\') ||
    pathname.includes('//') ||
    pathname.includes('\0')
  ) {
    return null;
  }

  let decoded = pathname;
  for (let i = 0; i < 3; i += 1) {
    let next = decoded;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (
      next.includes('..') ||
      next.includes('\\') ||
      next.includes('//') ||
      next.includes('\0')
    ) {
      return null;
    }
    if (next === decoded) break;
    decoded = next;
  }

  if (!decoded.startsWith('/__/auth/') && !decoded.startsWith('/__/firebase/')) return null;
  const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search || '';
  return `https://${safeHost}${pathname}${normalizedSearch}`;
}

export const DIRECT_OAUTH_STATE_PREFIX = 'facepoi_oauth_';
export const DIRECT_OAUTH_MESSAGE_TYPE = 'facepoi_google_oauth_callback';
export const DIRECT_OAUTH_RESULT_STORAGE_KEY = 'facepoi_google_oauth_result';
export const DIRECT_OAUTH_PENDING_STORAGE_KEY = 'facepoi_google_oauth_pending';
export const DIRECT_OAUTH_CHANNEL_NAME = 'facepoi_google_oauth';

/**
 * Self-contained callback page served at `/__/auth/handler` when no query string is present.
 * - For our direct Google OAuth2 flow (`#state=facepoi_oauth_...&id_token=...`), relays the
 *   Google ID token back to the opener via postMessage (strict same-origin), BroadcastChannel,
 *   and localStorage without ever touching *.firebaseapp.com.
 * - Otherwise transparently loads Firebase's standard experiments.js + handler.js so legacy
 *   Firebase popup/redirect flows remain fully compatible.
 */
export function buildDirectOAuthCallbackHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Completing Google Sign-In — FACEPOI Campus</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#07152E;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center}
    .card{max-width:360px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:24px}
    h1{font-size:16px;margin:0 0 8px;font-weight:700}
    p{font-size:13px;line-height:1.5;color:#cbd5e1;margin:0}
  </style>
</head>
<body>
  <div class="card">
    <h1 id="title">Completing sign-in…</h1>
    <p id="status">Returning securely to FACEPOI Campus.</p>
  </div>
  <script>
    (function () {
      var hash = window.location.hash ? window.location.hash.slice(1) : '';
      var params = new URLSearchParams(hash);
      var state = params.get('state') || '';
      var idToken = params.get('id_token') || '';
      var error = params.get('error') || '';
      var errorDesc = params.get('error_description') || '';

      var queryParams = new URLSearchParams(window.location.search || '');
      var qState = queryParams.get('state') || '';
      var qError = queryParams.get('error') || '';
      var qErrorDesc = queryParams.get('error_description') || '';

      var effectiveState = state || qState;
      var effectiveError = error || qError;
      var effectiveErrorDesc = errorDesc || qErrorDesc;

      if (effectiveState && effectiveState.indexOf('${DIRECT_OAUTH_STATE_PREFIX}') === 0) {
        var payload = {
          type: '${DIRECT_OAUTH_MESSAGE_TYPE}',
          state: effectiveState,
          idToken: idToken,
          error: effectiveError,
          errorDescription: effectiveErrorDesc,
          ts: Date.now()
        };

        var titleEl = document.getElementById('title');
        var statusEl = document.getElementById('status');

        if (window.history && window.history.replaceState) {
          try { window.history.replaceState(null, '', window.location.pathname); } catch (e) {}
        }

        var deliveredToOpener = false;
        try {
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(payload, window.location.origin);
            deliveredToOpener = true;
          }
        } catch (e) {}

        try {
          if (typeof BroadcastChannel === 'function') {
            var bc = new BroadcastChannel('${DIRECT_OAUTH_CHANNEL_NAME}');
            bc.postMessage(payload);
            bc.close();
          }
        } catch (e) {}

        try {
          window.localStorage.setItem('${DIRECT_OAUTH_RESULT_STORAGE_KEY}', JSON.stringify(payload));
        } catch (e) {}

        try {
          window.sessionStorage.setItem('${DIRECT_OAUTH_RESULT_STORAGE_KEY}', JSON.stringify(payload));
        } catch (e) {}

        if (effectiveError) {
          if (titleEl) titleEl.textContent = 'Google Sign-In Cancelled';
          if (statusEl) statusEl.textContent = effectiveErrorDesc || effectiveError;
        } else if (idToken) {
          if (titleEl) titleEl.textContent = 'Signed in with Google';
          if (statusEl) statusEl.textContent = deliveredToOpener ? 'You can close this window.' : 'Redirecting back to FACEPOI Campus…';
        } else {
          if (titleEl) titleEl.textContent = 'Sign-In Incomplete';
          if (statusEl) statusEl.textContent = 'No Google credential was returned. Please try again.';
        }

        if (deliveredToOpener || (window.opener && window.opener !== window)) {
          setTimeout(function () { try { window.close(); } catch (e) {} }, 120);
        } else {
          window.location.replace('/');
        }
        return;
      }

      // Not a direct OAuth callback: load standard Firebase Auth helper scripts.
      function loadScript(src, onload) {
        var s = document.createElement('script');
        s.type = 'text/javascript';
        s.src = src;
        if (onload) s.onload = onload;
        document.head.appendChild(s);
      }
      loadScript('/__/auth/experiments.js', function () {
        loadScript('/__/auth/handler.js', function () {
          try {
            window.POST_BODY = '{{POST_BODY}}';
            if (window.fireauth && fireauth.oauthhelper && fireauth.oauthhelper.widget) {
              fireauth.oauthhelper.widget.initialize();
            }
          } catch (e) {}
        });
      });
    })();
  </script>
</body>
</html>`;
}
