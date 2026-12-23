import {
  DIRECT_OAUTH_CHANNEL_NAME,
  DIRECT_OAUTH_MESSAGE_TYPE,
  DIRECT_OAUTH_PENDING_STORAGE_KEY,
  DIRECT_OAUTH_RESULT_STORAGE_KEY,
  DIRECT_OAUTH_STATE_PREFIX,
  isVerifiedFirstPartyProxyHost,
} from './authUtils.ts';

export interface PendingDirectOAuth {
  state: string;
  nonce: string;
  createdAt: number;
  mode: 'popup' | 'redirect';
}

export interface DirectOAuthCallbackPayload {
  type: string;
  state: string;
  idToken?: string;
  error?: string;
  errorDescription?: string;
  ts: number;
}

const MAX_PENDING_AGE_MS = 10 * 60 * 1000;

function randomHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isDirectGoogleOAuthAvailable(options: {
  hostname?: string | null;
  proxyAuthEnabled?: boolean | string | null;
  oAuthClientId?: string | null;
}): boolean {
  if (!options.oAuthClientId || !options.oAuthClientId.trim()) return false;
  const host = (options.hostname || '').trim().toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local')) {
    return false;
  }
  if (isVerifiedFirstPartyProxyHost(host)) return true;
  const flag = String(options.proxyAuthEnabled ?? '').trim().toLowerCase();
  return options.proxyAuthEnabled === true || flag === 'true' || flag === '1';
}

export function buildDirectGoogleOAuthUrl(options: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
}): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', options.clientId);
  url.searchParams.set('redirect_uri', options.redirectUri);
  url.searchParams.set('response_type', 'id_token');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', options.state);
  url.searchParams.set('nonce', options.nonce);
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function validateDirectOAuthResult(
  pending: PendingDirectOAuth | null,
  payload: DirectOAuthCallbackPayload | null,
  nowMs = Date.now()
): { ok: true; idToken: string } | { ok: false; code: string; message: string } {
  if (!pending) {
    return { ok: false, code: 'auth/invalid-credential', message: 'Google sign-in session expired. Please try again.' };
  }
  if (nowMs - pending.createdAt > MAX_PENDING_AGE_MS) {
    return { ok: false, code: 'auth/expired-action-code', message: 'Google sign-in session timed out. Please try again.' };
  }
  if (!payload || payload.type !== DIRECT_OAUTH_MESSAGE_TYPE) {
    return { ok: false, code: 'auth/invalid-credential', message: 'Invalid Google sign-in response.' };
  }
  if (!payload.state || payload.state !== pending.state) {
    return { ok: false, code: 'auth/invalid-credential', message: 'Google sign-in state mismatch. Please try again.' };
  }
  if (payload.error) {
    const isCancel = payload.error === 'access_denied';
    return {
      ok: false,
      code: isCancel ? 'auth/popup-closed-by-user' : 'auth/internal-error',
      message: payload.errorDescription || (isCancel ? 'Google Sign-In was cancelled.' : `Google Sign-In error: ${payload.error}`),
    };
  }
  if (!payload.idToken) {
    return { ok: false, code: 'auth/invalid-credential', message: 'No Google ID token was returned.' };
  }
  const claims = decodeJwtPayload(payload.idToken);
  if (!claims || claims.nonce !== pending.nonce) {
    return { ok: false, code: 'auth/invalid-credential', message: 'Google ID token nonce verification failed.' };
  }
  return { ok: true, idToken: payload.idToken };
}

function savePending(pending: PendingDirectOAuth): void {
  const raw = JSON.stringify(pending);
  try {
    window.sessionStorage.setItem(DIRECT_OAUTH_PENDING_STORAGE_KEY, raw);
  } catch {
    // ignore
  }
  try {
    window.localStorage.setItem(DIRECT_OAUTH_PENDING_STORAGE_KEY, raw);
  } catch {
    // ignore
  }
}

function readPending(): PendingDirectOAuth | null {
  for (const store of [
    () => window.sessionStorage.getItem(DIRECT_OAUTH_PENDING_STORAGE_KEY),
    () => window.localStorage.getItem(DIRECT_OAUTH_PENDING_STORAGE_KEY),
  ]) {
    try {
      const raw = store();
      if (!raw) continue;
      const parsed = JSON.parse(raw) as PendingDirectOAuth;
      if (parsed && typeof parsed.state === 'string' && typeof parsed.nonce === 'string') {
        return parsed;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function clearPendingAndResult(): void {
  for (const fn of [
    () => window.sessionStorage.removeItem(DIRECT_OAUTH_PENDING_STORAGE_KEY),
    () => window.localStorage.removeItem(DIRECT_OAUTH_PENDING_STORAGE_KEY),
    () => window.sessionStorage.removeItem(DIRECT_OAUTH_RESULT_STORAGE_KEY),
    () => window.localStorage.removeItem(DIRECT_OAUTH_RESULT_STORAGE_KEY),
  ]) {
    try {
      fn();
    } catch {
      // ignore
    }
  }
}

function makeAuthError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export function startDirectGoogleOAuthRedirect(clientId: string): void {
  const pending: PendingDirectOAuth = {
    state: `${DIRECT_OAUTH_STATE_PREFIX}${randomHex(16)}`,
    nonce: randomHex(16),
    createdAt: Date.now(),
    mode: 'redirect',
  };
  clearPendingAndResult();
  savePending(pending);
  const authUrl = buildDirectGoogleOAuthUrl({
    clientId,
    redirectUri: `${window.location.origin}/__/auth/handler`,
    state: pending.state,
    nonce: pending.nonce,
  });
  window.location.assign(authUrl);
}

export async function consumePendingDirectGoogleRedirect(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  let rawResult: string | null = null;
  try {
    rawResult = window.sessionStorage.getItem(DIRECT_OAUTH_RESULT_STORAGE_KEY);
  } catch {
    // ignore
  }
  if (!rawResult) {
    try {
      rawResult = window.localStorage.getItem(DIRECT_OAUTH_RESULT_STORAGE_KEY);
    } catch {
      // ignore
    }
  }
  if (!rawResult) return null;

  const pending = readPending();
  if (!pending || pending.mode !== 'redirect') return null;

  let payload: DirectOAuthCallbackPayload | null = null;
  try {
    payload = JSON.parse(rawResult) as DirectOAuthCallbackPayload;
  } catch {
    clearPendingAndResult();
    throw makeAuthError('auth/invalid-credential', 'Could not parse Google Sign-In response.');
  }

  clearPendingAndResult();
  const checked = validateDirectOAuthResult(pending, payload);
  if (!checked.ok) {
    throw makeAuthError(checked.code, checked.message);
  }
  return checked.idToken;
}

export function requestDirectGoogleIdTokenPopup(clientId: string): Promise<string> {
  const pending: PendingDirectOAuth = {
    state: `${DIRECT_OAUTH_STATE_PREFIX}${randomHex(16)}`,
    nonce: randomHex(16),
    createdAt: Date.now(),
    mode: 'popup',
  };

  clearPendingAndResult();
  savePending(pending);

  const authUrl = buildDirectGoogleOAuthUrl({
    clientId,
    redirectUri: `${window.location.origin}/__/auth/handler`,
    state: pending.state,
    nonce: pending.nonce,
  });

  const width = 520;
  const height = 640;
  const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
  const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
  const popup = globalThis.open(
    authUrl,
    'facepoi_google_oauth',
    `popup=yes,width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
  );

  if (!popup) {
    clearPendingAndResult();
    return Promise.reject(makeAuthError('auth/popup-blocked', 'The browser blocked the Google sign-in popup.'));
  }

  return new Promise<string>((resolve, reject) => {
    let settled = false;
    let closedTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let channel: BroadcastChannel | null = null;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore
        }
        channel = null;
      }
      if (closedTimer) clearInterval(closedTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
    };

    const finishWithPayload = (payload: DirectOAuthCallbackPayload | null) => {
      if (settled) return;
      if (!payload || payload.type !== DIRECT_OAUTH_MESSAGE_TYPE || payload.state !== pending.state) {
        return;
      }
      settled = true;
      cleanup();
      clearPendingAndResult();
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore
      }
      const checked = validateDirectOAuthResult(pending, payload);
      if (checked.ok) {
        resolve(checked.idToken);
      } else {
        reject(makeAuthError(checked.code, checked.message));
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      finishWithPayload(event.data as DirectOAuthCallbackPayload);
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key !== DIRECT_OAUTH_RESULT_STORAGE_KEY || !event.newValue) return;
      try {
        finishWithPayload(JSON.parse(event.newValue) as DirectOAuthCallbackPayload);
      } catch {
        // ignore
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);

    if (typeof BroadcastChannel === 'function') {
      try {
        channel = new BroadcastChannel(DIRECT_OAUTH_CHANNEL_NAME);
        channel.onmessage = (event) => {
          finishWithPayload(event.data as DirectOAuthCallbackPayload);
        };
      } catch {
        // ignore
      }
    }

    closedTimer = setInterval(() => {
      if (settled) return;
      // Check localStorage fallback right before declaring popup closed
      try {
        const stored = window.localStorage.getItem(DIRECT_OAUTH_RESULT_STORAGE_KEY);
        if (stored) {
          finishWithPayload(JSON.parse(stored) as DirectOAuthCallbackPayload);
          if (settled) return;
        }
      } catch {
        // ignore
      }
      try {
        if (popup.closed) {
          // Give postMessage / storage event a brief grace window after close()
          setTimeout(() => {
            if (settled) return;
            try {
              const storedAfter = window.localStorage.getItem(DIRECT_OAUTH_RESULT_STORAGE_KEY);
              if (storedAfter) {
                finishWithPayload(JSON.parse(storedAfter) as DirectOAuthCallbackPayload);
                if (settled) return;
              }
            } catch {
              // ignore
            }
            settled = true;
            cleanup();
            clearPendingAndResult();
            reject(makeAuthError('auth/popup-closed-by-user', 'The Google sign-in window closed before finishing.'));
          }, 400);
        }
      } catch {
        // ignore cross-origin closed checks
      }
    }, 350);

    timeoutTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      clearPendingAndResult();
      reject(makeAuthError('auth/popup-closed-by-user', 'Google Sign-In timed out. Please try again.'));
    }, 3 * 60 * 1000);
  });
}
