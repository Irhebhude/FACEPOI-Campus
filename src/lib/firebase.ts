import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  waitForPendingWrites,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { readSessionProxyOverride, resolveFirebaseAuthDomain } from './authUtils';
import {
  buildFirestoreTransportSettings,
  hasValidFirebaseConfig,
  isOfflineClientError,
} from './firestoreConfig';

const REMEMBER_ME_STORAGE_KEY = 'facepoi-campus-remember-me';

const { authDomain: resolvedAuthDomain, usingCustomOrProxyDomain: isProxyAuthActive } =
  resolveFirebaseAuthDomain({
    envAuthDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
    proxyAuthEnabled: import.meta.env.VITE_FIREBASE_PROXY_AUTH as string | undefined,
    sessionProxyOverride: readSessionProxyOverride(),
    defaultAuthDomain: firebaseConfig.authDomain,
    currentHostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
  });

const resolvedConfig = {
  ...firebaseConfig,
  authDomain: resolvedAuthDomain,
};

export const oAuthClientId =
  (firebaseConfig as { oAuthClientId?: string }).oAuthClientId || '';
export { resolvedAuthDomain, isProxyAuthActive };

const app = getApps().length > 0 ? getApp() : initializeApp(resolvedConfig);

function createResilientFirestore(): Firestore {
  const databaseId = resolvedConfig.firestoreDatabaseId;
  if (typeof window === 'undefined') {
    return getFirestore(app, databaseId);
  }
  const transportSettings = buildFirestoreTransportSettings();
  try {
    // Use memoryLocalCache so embedded preview iframes and multi-tab sessions never deadlock
    // waiting on an IndexedDB primary-tab lease; persistent public cache is managed via localStorage/IDB.
    return initializeFirestore(
      app,
      {
        ...transportSettings,
        localCache: memoryLocalCache(),
      },
      databaseId
    );
  } catch {
    // Already initialized (module re-evaluation)
    return getFirestore(app, databaseId);
  }
}

export const db = createResilientFirestore();

export async function waitForFirestoreWrites(): Promise<void> {
  try {
    await waitForPendingWrites(db);
  } catch {
    // ignore if offline or unsupported
  }
}

export function readRememberMePreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(REMEMBER_ME_STORAGE_KEY);
    return raw !== 'false';
  } catch {
    return true;
  }
}

export async function applyAuthPersistence(rememberMe: boolean): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REMEMBER_ME_STORAGE_KEY, rememberMe ? 'true' : 'false');
  } catch {
    // ignore storage errors
  }
  const target = rememberMe ? indexedDBLocalPersistence : browserSessionPersistence;
  try {
    await setPersistence(auth, target);
  } catch {
    if (rememberMe) {
      try {
        await setPersistence(auth, browserLocalPersistence);
      } catch {
        // leave existing persistence intact
      }
    }
  }
}

function createResilientAuth(): Auth {
  if (typeof window === 'undefined') {
    return getAuth(app);
  }
  const rememberMe = readRememberMePreference();
  const persistenceOrder = rememberMe
    ? [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence]
    : [browserSessionPersistence];
  try {
    return initializeAuth(app, {
      persistence: persistenceOrder,
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    // Already initialized (e.g. module re-evaluated)
    return getAuth(app);
  }
}

export const auth = createResilientAuth();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  if (!hasValidFirebaseConfig(resolvedConfig)) {
    console.error('Please check your Firebase configuration.');
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (!isOfflineClientError(error)) {
      return false;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return false;
    }
    // Retry once after a short backoff to ride out cold TLS / proxy warmup before reporting failure
    await new Promise((resolve) => setTimeout(resolve, 1500));
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return true;
    } catch (retryError) {
      if (isOfflineClientError(retryError)) {
        console.error('Please check your Firebase configuration.');
      }
      return false;
    }
  }
}

export const PRIMARY_ADMIN_EMAIL = 'facepoicampus@gmail.com';
export const PLATFORM_OWNER_EMAIL = 'facepoicampus@gmail.com';
export const ADMIN_EMAILS = [
  'facepoicampus@gmail.com',
  'prosperirhebhude41@gmail.com',
] as const;

export function isAuthorizedAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (ADMIN_EMAILS as readonly string[]).includes(normalized);
}
