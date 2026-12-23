import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FIREBASE_AUTH_DOMAIN,
  buildProxyAuthTargetUrl,
  extractFirebaseAuthErrorCode,
  formatGoogleAuthError,
  isRunningInIframe,
  isValidAuthDomain,
  isValidFirebaseUpstreamHost,
  isVerifiedFirstPartyProxyHost,
  normalizeAuthDomainInput,
  resolveFirebaseAuthDomain,
  shouldAutoFallbackToRedirect,
} from './authUtils.ts';

test('isVerifiedFirstPartyProxyHost recognizes facepoi-campus.pages.dev and AI Studio proxy hosts', () => {
  assert.equal(isVerifiedFirstPartyProxyHost('facepoi-campus.pages.dev'), true);
  assert.equal(isVerifiedFirstPartyProxyHost('https://facepoi-campus.pages.dev/'), true);
  assert.equal(isVerifiedFirstPartyProxyHost('ais-dev-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app'), true);
  assert.equal(isVerifiedFirstPartyProxyHost('random-domain.com'), false);
  assert.equal(isVerifiedFirstPartyProxyHost(''), false);
});

test('normalizeAuthDomainInput strips protocol, path, query, hash, and lowercases', () => {
  assert.equal(normalizeAuthDomainInput('https://FacePoiCampus.COM/auth?foo=1#bar'), 'facepoicampus.com');
  assert.equal(normalizeAuthDomainInput('  http://my-app.pages.dev/  '), 'my-app.pages.dev');
  assert.equal(normalizeAuthDomainInput(''), '');
  assert.equal(normalizeAuthDomainInput(null), '');
});

test('isValidAuthDomain and isValidFirebaseUpstreamHost enforce strict host rules', () => {
  assert.equal(isValidAuthDomain('facepoi-campus.pages.dev'), true);
  assert.equal(isValidAuthDomain('facepoi-campus.workers.dev'), true);
  assert.equal(isValidAuthDomain('facepoicampus.com'), true);
  assert.equal(isValidAuthDomain('localhost'), false);
  assert.equal(isValidAuthDomain('bad host!'), false);

  assert.equal(isValidFirebaseUpstreamHost(DEFAULT_FIREBASE_AUTH_DOMAIN), true);
  assert.equal(isValidFirebaseUpstreamHost('my-project.web.app'), true);
  assert.equal(isValidFirebaseUpstreamHost('evil.com'), false);
  assert.equal(isValidFirebaseUpstreamHost('firebaseapp.com.evil.com'), false);
  assert.equal(isValidFirebaseUpstreamHost('gen-lang-client-0845989462.firebaseapp.com@evil.com'), false);
});

test('resolveFirebaseAuthDomain respects explicit override, proxy flag, and localhost guard', () => {
  const def = DEFAULT_FIREBASE_AUTH_DOMAIN;

  // Default behavior: never silently override domain
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      defaultAuthDomain: def,
      currentHostname: 'facepoi.pages.dev',
    }),
    { authDomain: def, usingCustomOrProxyDomain: false }
  );

  // Explicit VITE_FIREBASE_AUTH_DOMAIN wins (with protocol/path stripped)
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      envAuthDomain: 'https://auth.facepoicampus.com/',
      proxyAuthEnabled: false,
      defaultAuthDomain: def,
      currentHostname: 'facepoi.pages.dev',
    }),
    { authDomain: 'auth.facepoicampus.com', usingCustomOrProxyDomain: true }
  );

  // Proxy flag switches to current host on Cloudflare Pages & Workers
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      proxyAuthEnabled: 'true',
      defaultAuthDomain: def,
      currentHostname: 'facepoi-campus.pages.dev',
    }),
    { authDomain: 'facepoi-campus.pages.dev', usingCustomOrProxyDomain: true }
  );
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      proxyAuthEnabled: true,
      defaultAuthDomain: def,
      currentHostname: 'facepoi-campus.user.workers.dev',
    }),
    { authDomain: 'facepoi-campus.user.workers.dev', usingCustomOrProxyDomain: true }
  );

  // Proxy flag is ignored on localhost
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      proxyAuthEnabled: 'true',
      defaultAuthDomain: def,
      currentHostname: 'localhost',
    }),
    { authDomain: def, usingCustomOrProxyDomain: false }
  );

  // AI Studio origins default to firebaseapp.com (avoiding /__cookie_check.html query-stripping)
  // unless env proxy flag or explicit sessionProxyOverride enables same-origin proxy.
  const aisDevHost = 'ais-dev-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app';
  const aisPreHost = 'ais-pre-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app';
  const aisMobHost = 'ais-mob-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app';
  assert.deepEqual(
    resolveFirebaseAuthDomain({ defaultAuthDomain: def, currentHostname: aisDevHost }),
    { authDomain: def, usingCustomOrProxyDomain: false }
  );
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      defaultAuthDomain: def,
      currentHostname: aisPreHost,
      sessionProxyOverride: true,
    }),
    { authDomain: aisPreHost, usingCustomOrProxyDomain: true }
  );
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      defaultAuthDomain: def,
      currentHostname: aisMobHost,
      proxyAuthEnabled: 'true',
    }),
    { authDomain: aisMobHost, usingCustomOrProxyDomain: true }
  );

  // Explicit sessionProxyOverride=false overrides VITE_FIREBASE_PROXY_AUTH=true
  assert.deepEqual(
    resolveFirebaseAuthDomain({
      proxyAuthEnabled: 'true',
      sessionProxyOverride: false,
      defaultAuthDomain: def,
      currentHostname: aisDevHost,
    }),
    { authDomain: def, usingCustomOrProxyDomain: false }
  );
});

test('isRunningInIframe detects same-window, iframe, and cross-origin SecurityError', () => {
  const win = {};
  assert.equal(isRunningInIframe({ self: win, top: win }), false);
  assert.equal(isRunningInIframe({ self: {}, top: {} }), true);
  assert.equal(
    isRunningInIframe({
      self: win,
      get top() {
        throw new Error('Blocked a frame with origin from accessing a cross-origin frame.');
      },
    }),
    true
  );
  assert.equal(isRunningInIframe(null), false);
});

test('extractFirebaseAuthErrorCode and shouldAutoFallbackToRedirect handle popup errors safely', () => {
  assert.equal(extractFirebaseAuthErrorCode({ code: 'auth/popup-blocked' }), 'auth/popup-blocked');
  assert.equal(
    extractFirebaseAuthErrorCode(new Error('Firebase: Error (auth/unauthorized-domain).')),
    'auth/unauthorized-domain'
  );
  assert.equal(extractFirebaseAuthErrorCode(new Error('random failure')), 'unknown');

  // Never auto-redirect inside an iframe
  assert.equal(shouldAutoFallbackToRedirect({ code: 'auth/popup-blocked' }, true), false);
  assert.equal(
    shouldAutoFallbackToRedirect({ code: 'auth/operation-not-supported-in-this-environment' }, true),
    false
  );

  // Auto-redirect outside iframe for popup/environment blocks
  assert.equal(shouldAutoFallbackToRedirect({ code: 'auth/popup-blocked' }, false), true);
  assert.equal(
    shouldAutoFallbackToRedirect({ code: 'auth/operation-not-supported-in-this-environment' }, false),
    true
  );
  assert.equal(shouldAutoFallbackToRedirect({ code: 'auth/web-storage-unsupported' }, false), true);

  // Do NOT auto-redirect on user cancel or unauthorized domain
  assert.equal(shouldAutoFallbackToRedirect({ code: 'auth/popup-closed-by-user' }, false), false);
  assert.equal(shouldAutoFallbackToRedirect({ code: 'auth/unauthorized-domain' }, false), false);
});

test('formatGoogleAuthError produces actionable guidance with domainToAuthorize and redirect flags', () => {
  const unauth = formatGoogleAuthError({ code: 'auth/unauthorized-domain' }, 'facepoi.pages.dev', false);
  assert.equal(unauth.code, 'auth/unauthorized-domain');
  assert.equal(unauth.domainToAuthorize, 'facepoi.pages.dev');
  assert.equal(unauth.canTryRedirect, false);
  assert.match(unauth.message, /facepoi\.pages\.dev/);

  const popupClosedTop = formatGoogleAuthError({ code: 'auth/popup-closed-by-user' }, 'facepoi.pages.dev', false);
  assert.equal(popupClosedTop.canTryRedirect, true);

  const popupClosedIframe = formatGoogleAuthError({ code: 'auth/popup-closed-by-user' }, 'ais-dev.run.app', true);
  assert.equal(popupClosedIframe.canTryRedirect, false);

  const popupBlocked = formatGoogleAuthError({ code: 'auth/popup-blocked' }, 'facepoi.workers.dev', false);
  assert.equal(popupBlocked.canTryRedirect, true);

  const internalErr = formatGoogleAuthError({ code: 'auth/internal-error' }, 'facepoi.pages.dev', false);
  assert.match(internalErr.message, /same-origin-allow-popups/);
  assert.equal(internalErr.canTryRedirect, true);

  const mismatch = formatGoogleAuthError(new Error('Error 400: redirect_uri_mismatch'), 'facepoi.pages.dev', false);
  assert.equal(mismatch.code, 'redirect_uri_mismatch');
  assert.equal(mismatch.domainToAuthorize, 'facepoi.pages.dev');
  assert.equal(mismatch.canTryRedirect, false);
});

test('buildProxyAuthTargetUrl allows valid Firebase Auth paths and blocks traversal/SSRF', () => {
  assert.equal(
    buildProxyAuthTargetUrl('/__/auth/handler', 'apiKey=abc&mode=select'),
    `https://${DEFAULT_FIREBASE_AUTH_DOMAIN}/__/auth/handler?apiKey=abc&mode=select`
  );
  assert.equal(
    buildProxyAuthTargetUrl('/__/auth/iframe', ''),
    `https://${DEFAULT_FIREBASE_AUTH_DOMAIN}/__/auth/iframe`
  );
  assert.equal(
    buildProxyAuthTargetUrl('/__/firebase/init.json', '?useEmulator=false', 'custom-proj.web.app'),
    'https://custom-proj.web.app/__/firebase/init.json?useEmulator=false'
  );

  // Reject traversal, encoded traversal, double-encoded traversal, backslash, double slash, null byte
  assert.equal(buildProxyAuthTargetUrl('/__/auth/../../api/health'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/auth/%2e%2e/%2e%2e/api/health'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/auth/%252e%252e/secret'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/auth/..\\secret'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/auth//handler'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/auth/handler%00.js'), null);
  assert.equal(buildProxyAuthTargetUrl('/api/health'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/other/handler'), null);

  // Reject non-Firebase upstream hosts (SSRF protection)
  assert.equal(buildProxyAuthTargetUrl('/__/auth/handler', '', 'evil.com'), null);
  assert.equal(buildProxyAuthTargetUrl('/__/auth/handler', '', 'gen-lang-client-0845989462.firebaseapp.com.evil.com'), null);
});

test('direct Google OAuth2 helpers enforce verified hosts, state CSRF, nonce replay check, and safe callback HTML', async () => {
  const {
    buildDirectOAuthCallbackHtml,
    DIRECT_OAUTH_MESSAGE_TYPE,
    DIRECT_OAUTH_STATE_PREFIX,
  } = await import('./authUtils.ts');
  const {
    buildDirectGoogleOAuthUrl,
    isDirectGoogleOAuthAvailable,
    validateDirectOAuthResult,
  } = await import('./googleOAuthDirect.ts');

  const aisDev = 'ais-dev-bdfkchxngxaoeulywevqde-240152964872.europe-west1.run.app';
  assert.equal(isDirectGoogleOAuthAvailable({ hostname: aisDev, oAuthClientId: '123.apps.googleusercontent.com' }), true);
  assert.equal(isDirectGoogleOAuthAvailable({ hostname: 'localhost', oAuthClientId: '123.apps.googleusercontent.com' }), false);
  assert.equal(isDirectGoogleOAuthAvailable({ hostname: 'facepoi.pages.dev', oAuthClientId: '123.apps.googleusercontent.com' }), false);
  assert.equal(
    isDirectGoogleOAuthAvailable({ hostname: 'facepoi.pages.dev', proxyAuthEnabled: 'true', oAuthClientId: '123.apps.googleusercontent.com' }),
    true
  );

  const authUrl = buildDirectGoogleOAuthUrl({
    clientId: '123.apps.googleusercontent.com',
    redirectUri: `https://${aisDev}/__/auth/handler`,
    state: `${DIRECT_OAUTH_STATE_PREFIX}abc`,
    nonce: 'nonce123',
  });
  const parsed = new URL(authUrl);
  assert.equal(parsed.origin, 'https://accounts.google.com');
  assert.equal(parsed.pathname, '/o/oauth2/v2/auth');
  assert.equal(parsed.searchParams.get('response_type'), 'id_token');
  assert.equal(parsed.searchParams.get('redirect_uri'), `https://${aisDev}/__/auth/handler`);
  assert.equal(parsed.searchParams.get('nonce'), 'nonce123');
  assert.equal(authUrl.includes('firebaseapp.com'), false);

  const fakePayload = Buffer.from(JSON.stringify({ nonce: 'nonce123', email: 'a@b.com' })).toString('base64url');
  const fakeJwt = `eyJhbGciOiJSUzI1NiJ9.${fakePayload}.sig`;
  const pending = { state: `${DIRECT_OAUTH_STATE_PREFIX}abc`, nonce: 'nonce123', createdAt: 1000, mode: 'popup' as const };

  assert.deepEqual(
    validateDirectOAuthResult(pending, { type: DIRECT_OAUTH_MESSAGE_TYPE, state: pending.state, idToken: fakeJwt, ts: 1500 }, 2000),
    { ok: true, idToken: fakeJwt }
  );
  assert.equal(
    validateDirectOAuthResult(pending, { type: DIRECT_OAUTH_MESSAGE_TYPE, state: 'wrong', idToken: fakeJwt, ts: 1500 }, 2000).ok,
    false
  );
  const wrongNonceJwt = `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ nonce: 'tampered' })).toString('base64url')}.sig`;
  assert.equal(
    validateDirectOAuthResult(pending, { type: DIRECT_OAUTH_MESSAGE_TYPE, state: pending.state, idToken: wrongNonceJwt, ts: 1500 }, 2000).ok,
    false
  );
  assert.equal(
    validateDirectOAuthResult(pending, { type: DIRECT_OAUTH_MESSAGE_TYPE, state: pending.state, error: 'access_denied', ts: 1500 }, 2000).ok,
    false
  );
  assert.equal(
    validateDirectOAuthResult(pending, { type: DIRECT_OAUTH_MESSAGE_TYPE, state: pending.state, idToken: fakeJwt, ts: 1500 }, 1000 + 11 * 60 * 1000).ok,
    false
  );

  const html = buildDirectOAuthCallbackHtml();
  assert.equal(html.includes('innerHTML'), false);
  assert.equal(html.includes("postMessage(payload, window.location.origin)"), true);
  assert.equal(html.includes("postMessage(payload, '*')"), false);
  assert.equal(html.includes(DIRECT_OAUTH_STATE_PREFIX), true);
});
