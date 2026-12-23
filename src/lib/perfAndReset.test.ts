import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildEmailActionHandlerUrl,
  buildEmailVerifyContinueUrl,
  buildPasswordResetContinueUrl,
  formatEmailAuthError,
  isAuthActionRoute,
  isSafeContinueUrl,
  isTemporaryOrLocalHost,
  parseFirebaseActionLinkParams,
  parsePasswordResetLinkParams,
  resolveProductionAppOrigin,
  validateNewPassword,
} from './persistenceHelpers.ts';
import {
  isCacheEnvelopeFresh,
  readPublicMemoryCache,
  writePublicCache,
  invalidatePublicCache,
  type PublicCacheKey,
} from './clientCache.ts';

describe('Password Reset helpers', () => {
  it('extracts oobCode from query string resetPassword links', () => {
    const parsed = parsePasswordResetLinkParams(
      '?mode=resetPassword&oobCode=ABC123xyz&continueUrl=https%3A%2F%2Fexample.com',
      ''
    );
    assert.deepEqual(parsed, {
      oobCode: 'ABC123xyz',
      continueUrl: 'https://example.com',
    });
  });

  it('extracts oobCode from hash fragments and ignores non-reset modes', () => {
    const fromHash = parsePasswordResetLinkParams('', '#mode=resetPassword&oobCode=HASH9999');
    assert.deepEqual(fromHash, { oobCode: 'HASH9999' });

    const verifyMode = parsePasswordResetLinkParams('?mode=verifyEmail&oobCode=VERIFY123');
    assert.equal(verifyMode, null);

    const shortCode = parsePasswordResetLinkParams('?mode=resetPassword&oobCode=a');
    assert.equal(shortCode, null);
  });

  it('parses dedicated branded action routes including recoverEmail, apiKey, malformed, and verifyEmail links', () => {
    assert.equal(isAuthActionRoute('/auth/action'), true);
    assert.equal(isAuthActionRoute('/reset-password'), true);
    assert.equal(isAuthActionRoute('/reset-password/'), true);
    assert.equal(isAuthActionRoute('/__/auth/action'), true);
    assert.equal(isAuthActionRoute('/settings'), false);

    const resetRoute = parseFirebaseActionLinkParams(
      '/auth/action',
      '?mode=resetPassword&oobCode=REAL_CODE_1234&apiKey=AIzaTESTKEY123&lang=en',
      ''
    );
    assert.deepEqual(resetRoute, {
      mode: 'resetPassword',
      oobCode: 'REAL_CODE_1234',
      apiKey: 'AIzaTESTKEY123',
      lang: 'en',
      isActionRoute: true,
    });

    const recoverRoute = parseFirebaseActionLinkParams(
      '/auth/action',
      '?mode=recoverEmail&oobCode=REC_CODE_5678',
      ''
    );
    assert.equal(recoverRoute.mode, 'recoverEmail');
    assert.equal(recoverRoute.oobCode, 'REC_CODE_5678');

    const missingCode = parseFirebaseActionLinkParams(
      '/auth/action',
      '?mode=resetPassword',
      ''
    );
    assert.equal(missingCode.mode, 'invalid');
    assert.equal(missingCode.oobCode, null);
    assert.equal(missingCode.isActionRoute, true);

    const bareRoute = parseFirebaseActionLinkParams('/auth/action', '', '');
    assert.equal(bareRoute.mode, 'resetPassword');
    assert.equal(bareRoute.oobCode, null);
    assert.equal(bareRoute.isActionRoute, true);

    const verifyRoute = parseFirebaseActionLinkParams(
      '/__/auth/action',
      '?mode=verifyEmail&oobCode=EMAIL_CODE_9876',
      ''
    );
    assert.equal(verifyRoute.mode, 'verifyEmail');
    assert.equal(verifyRoute.oobCode, 'EMAIL_CODE_9876');
    assert.equal(verifyRoute.isActionRoute, true);
  });

  it('rejects unset, localhost, preview, obsolete, and firebaseapp origins and builds exact URLs only when VITE_PUBLIC_APP_ORIGIN is valid', () => {
    const validOrigin = 'https://campus.example.edu';
    assert.equal(isTemporaryOrLocalHost('localhost'), true);
    assert.equal(isTemporaryOrLocalHost('127.0.0.1'), true);
    assert.equal(isTemporaryOrLocalHost('ais-dev-abc123.europe-west1.run.app'), true);
    assert.equal(isTemporaryOrLocalHost('ais-pre-abc123.europe-west1.run.app'), true);
    assert.equal(isTemporaryOrLocalHost('gen-lang-client-0845989462.firebaseapp.com'), true);
    assert.equal(isTemporaryOrLocalHost('obsolete.searchpoi.workers.dev'), true);
    assert.equal(isTemporaryOrLocalHost('campus.example.edu'), false);

    assert.equal(resolveProductionAppOrigin(undefined), null);
    assert.equal(resolveProductionAppOrigin(''), null);
    assert.equal(resolveProductionAppOrigin('http://localhost:3000'), null);
    assert.equal(resolveProductionAppOrigin('https://ais-dev-abc.europe-west1.run.app'), null);
    assert.equal(resolveProductionAppOrigin('https://obsolete.searchpoi.workers.dev'), null);
    assert.equal(resolveProductionAppOrigin('https://gen-lang-client-0845989462.firebaseapp.com'), null);
    assert.equal(resolveProductionAppOrigin('http://campus.example.edu'), null);
    assert.equal(resolveProductionAppOrigin(validOrigin), validOrigin);

    assert.equal(buildEmailActionHandlerUrl(undefined), null);
    assert.equal(buildPasswordResetContinueUrl(undefined), null);
    assert.equal(buildEmailVerifyContinueUrl(undefined), null);

    assert.equal(buildEmailActionHandlerUrl(validOrigin), `${validOrigin}/auth/action`);
    assert.equal(buildPasswordResetContinueUrl(validOrigin), `${validOrigin}/?authAction=passwordReset`);
    assert.equal(buildEmailVerifyContinueUrl(validOrigin), `${validOrigin}/?authAction=emailVerified`);
    assert.notEqual(
      buildEmailActionHandlerUrl(validOrigin),
      buildPasswordResetContinueUrl(validOrigin)
    );

    assert.equal(isSafeContinueUrl('/settings', validOrigin), true);
    assert.equal(isSafeContinueUrl(`${validOrigin}/?login=1`, validOrigin), true);
    assert.equal(isSafeContinueUrl('https://evil.example/phish', validOrigin), false);
    assert.equal(isSafeContinueUrl('//evil.example/phish', validOrigin), false);
  });

  it('validates new password length and match accurately', () => {
    assert.equal(validateNewPassword('12345', '12345').ok, false);
    assert.equal(validateNewPassword('secret12', 'secret99').ok, false);
    assert.equal(validateNewPassword('secret12', 'secret12').ok, true);
  });

  it('formats expired, invalid, and continue-uri Firebase reset errors clearly', () => {
    assert.equal(
      formatEmailAuthError({ code: 'auth/expired-action-code' }).title,
      'Reset Link Expired'
    );
    assert.equal(
      formatEmailAuthError({ code: 'auth/invalid-action-code' }).title,
      'Invalid or Used Reset Link'
    );
    assert.equal(
      formatEmailAuthError({ code: 'auth/unauthorized-continue-uri' }).retryable,
      true
    );
    assert.equal(formatEmailAuthError({ code: 'auth/missing-email' }).title, 'Email Required');
  });
});

describe('Public client cache safety & freshness', () => {
  it('stores and invalidates allowed public keys in memory cache', async () => {
    await writePublicCache('posts_public', [{ id: 'p1', body: 'Hello campus' }]);
    const cached = readPublicMemoryCache<{ id: string; body: string }[]>('posts_public');
    assert.ok(cached);
    assert.equal(cached[0].id, 'p1');

    await invalidatePublicCache('posts_public');
    assert.equal(readPublicMemoryCache('posts_public'), null);
  });

  it('rejects private/disallowed keys from entering the public cache', async () => {
    await writePublicCache('private_messages' as PublicCacheKey, [{ secret: 'never' }]);
    assert.equal(readPublicMemoryCache('private_messages' as PublicCacheKey), null);
  });

  it('evaluates envelope freshness accurately', () => {
    const now = 10_000;
    assert.equal(isCacheEnvelopeFresh({ expiresAt: now + 5000 }, now), true);
    assert.equal(isCacheEnvelopeFresh({ expiresAt: now - 1 }, now), false);
    assert.equal(isCacheEnvelopeFresh(null, now), false);
  });
});
