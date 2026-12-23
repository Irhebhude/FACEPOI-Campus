import type { FirestoreSettings } from 'firebase/firestore';

export const FIRESTORE_LONG_POLLING_TIMEOUT_SECONDS = 8;

/**
 * Configures Firestore WebChannel transport to auto-detect buffering proxies
 * (using fast streaming when available and short-lived long-polling fallback
 * only when needed), avoiding forced-XHR handshake stalls and 10s timeouts.
 */
export function buildFirestoreTransportSettings(): Pick<
  FirestoreSettings,
  'experimentalAutoDetectLongPolling' | 'experimentalLongPollingOptions' | 'ignoreUndefinedProperties'
> {
  return {
    experimentalAutoDetectLongPolling: true,
    experimentalLongPollingOptions: {
      timeoutSeconds: FIRESTORE_LONG_POLLING_TIMEOUT_SECONDS,
    },
    ignoreUndefinedProperties: true,
  };
}

export function isOfflineClientError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('the client is offline') ||
    lower.includes("backend didn't respond") ||
    lower.includes('unavailable')
  );
}

export function hasValidFirebaseConfig(config: {
  apiKey?: unknown;
  projectId?: unknown;
  appId?: unknown;
  firestoreDatabaseId?: unknown;
}): boolean {
  const required = [config.apiKey, config.projectId, config.appId, config.firestoreDatabaseId];
  return required.every(
    (v) => typeof v === 'string' && v.trim().length > 0 && !v.includes('remixed-project-id')
  );
}
