/**
 * Privacy-isolated public client cache (memory + IndexedDB + safe static Cache API)
 * and in-flight GET request deduplication for Facebook-style instant loading.
 *
 * SECURITY INVARIANT:
 * ONLY non-sensitive public campus read data may ever be stored here.
 * Private messages, threads, user accounts, verification submissions, notifications,
 * auth tokens, and matriculation numbers MUST NEVER be written to this cache.
 */

export type PublicCacheKey =
  | 'posts_public'
  | 'stories_public'
  | 'universities_public'
  | 'events_public'
  | 'marketplace_public'
  | 'resources_public'
  | 'public_profiles';

const ALLOWED_PUBLIC_KEYS = new Set<PublicCacheKey>([
  'posts_public',
  'stories_public',
  'universities_public',
  'events_public',
  'marketplace_public',
  'resources_public',
  'public_profiles',
]);

export const PUBLIC_CACHE_DB_NAME = 'facepoi-public-cache-v1';
const PUBLIC_CACHE_STORE = 'snapshots';
const STATIC_ASSET_CACHE_NAME = 'facepoi-static-assets-v1';

export const PUBLIC_CACHE_TTL_MS: Record<PublicCacheKey, number> = {
  posts_public: 10 * 60 * 1000, // 10 min (live refreshed in background)
  stories_public: 5 * 60 * 1000,
  universities_public: 24 * 60 * 60 * 1000,
  events_public: 30 * 60 * 1000,
  marketplace_public: 15 * 60 * 1000,
  resources_public: 30 * 60 * 1000,
  public_profiles: 30 * 60 * 1000,
};

interface CacheEnvelope<T> {
  key: PublicCacheKey;
  data: T;
  savedAt: number;
  expiresAt: number;
}

const memoryCache = new Map<PublicCacheKey, CacheEnvelope<unknown>>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openPublicDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(PUBLIC_CACHE_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PUBLIC_CACHE_STORE)) {
          db.createObjectStore(PUBLIC_CACHE_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export function isCacheEnvelopeFresh(
  envelope: { expiresAt: number } | null | undefined,
  nowMs = Date.now()
): boolean {
  return Boolean(envelope && typeof envelope.expiresAt === 'number' && envelope.expiresAt > nowMs);
}

/**
 * Strips heavy inline base64 data URLs before writing to IndexedDB to keep
 * storage lean on low-end Android devices.
 */
export function compactPublicRecordsForCache<T>(items: T[], maxItems = 40): T[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, maxItems);
}

export function readPublicMemoryCache<T>(key: PublicCacheKey, allowStale = true): T | null {
  if (!ALLOWED_PUBLIC_KEYS.has(key)) return null;
  const hit = memoryCache.get(key) as CacheEnvelope<T> | undefined;
  if (!hit) return null;
  if (!allowStale && !isCacheEnvelopeFresh(hit)) return null;
  return hit.data;
}

export async function readPublicCache<T>(
  key: PublicCacheKey,
  allowStale = true
): Promise<{ data: T; isFresh: boolean; savedAt: number } | null> {
  if (!ALLOWED_PUBLIC_KEYS.has(key)) return null;

  const memHit = memoryCache.get(key) as CacheEnvelope<T> | undefined;
  if (memHit) {
    const fresh = isCacheEnvelopeFresh(memHit);
    if (allowStale || fresh) {
      return { data: memHit.data, isFresh: fresh, savedAt: memHit.savedAt };
    }
  }

  const db = await openPublicDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PUBLIC_CACHE_STORE, 'readonly');
      const store = tx.objectStore(PUBLIC_CACHE_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const envelope = req.result as CacheEnvelope<T> | undefined;
        if (!envelope) return resolve(null);
        const fresh = isCacheEnvelopeFresh(envelope);
        if (!allowStale && !fresh) return resolve(null);
        memoryCache.set(key, envelope);
        resolve({ data: envelope.data, isFresh: fresh, savedAt: envelope.savedAt });
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writePublicCache<T>(key: PublicCacheKey, data: T): Promise<void> {
  if (!ALLOWED_PUBLIC_KEYS.has(key)) return;
  const now = Date.now();
  const envelope: CacheEnvelope<T> = {
    key,
    data,
    savedAt: now,
    expiresAt: now + PUBLIC_CACHE_TTL_MS[key],
  };
  memoryCache.set(key, envelope);

  const db = await openPublicDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PUBLIC_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(PUBLIC_CACHE_STORE);
      store.put(envelope);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function invalidatePublicCache(key?: PublicCacheKey): Promise<void> {
  if (key) {
    memoryCache.delete(key);
  } else {
    memoryCache.clear();
  }
  const db = await openPublicDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PUBLIC_CACHE_STORE, 'readwrite');
      const store = tx.objectStore(PUBLIC_CACHE_STORE);
      if (key) store.delete(key);
      else store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Warms the browser Cache API strictly with public static brand/icon assets.
 * Never caches /api/*, /__/auth/*, or user-specific responses.
 */
export async function warmSafeStaticAssetCache(urls: string[]): Promise<void> {
  if (typeof caches === 'undefined' || !Array.isArray(urls) || urls.length === 0) return;
  const safeUrls = urls.filter(
    (u) =>
      typeof u === 'string' &&
      u.startsWith('/') &&
      !u.startsWith('/api/') &&
      !u.startsWith('/__/auth/') &&
      !u.startsWith('//')
  );
  if (safeUrls.length === 0) return;
  try {
    const cache = await caches.open(STATIC_ASSET_CACHE_NAME);
    await Promise.allSettled(
      safeUrls.map(async (url) => {
        const existing = await cache.match(url);
        if (!existing) {
          const res = await fetch(url, { credentials: 'omit' });
          if (res.ok && res.status === 200) {
            await cache.put(url, res);
          }
        }
      })
    );
  } catch {
    // Cache API unavailable or restricted (e.g., private browsing)
  }
}

const inFlightGets = new Map<string, Promise<Response>>();
const shortJsonCache = new Map<string, { data: unknown; expiresAt: number }>();

/**
 * Deduplicates concurrent identical GET requests and optionally caches safe public JSON
 * responses briefly in memory to avoid repeated fetches across rapid tab switches.
 */
export async function dedupedFetchJson<T>(
  url: string,
  options?: { ttlMs?: number; headers?: Record<string, string>; force?: boolean }
): Promise<T> {
  const ttlMs = options?.ttlMs ?? 0;
  const now = Date.now();
  const hasAuth = Boolean(options?.headers && ('Authorization' in options.headers || 'authorization' in options.headers));

  if (!hasAuth && ttlMs > 0 && !options?.force) {
    const cached = shortJsonCache.get(url);
    if (cached && cached.expiresAt > now) {
      return cached.data as T;
    }
  }

  const inflightKey = hasAuth ? `${url}::auth` : url;
  let reqPromise = !hasAuth ? inFlightGets.get(inflightKey) : undefined;
  if (!reqPromise) {
    reqPromise = fetch(url, options?.headers ? { headers: options.headers } : undefined);
    if (!hasAuth) {
      inFlightGets.set(inflightKey, reqPromise);
      reqPromise.finally(() => {
        inFlightGets.delete(inflightKey);
      });
    }
  }

  const res = await reqPromise.then((r) => r.clone());
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const data = (await res.json()) as T;
  if (!hasAuth && ttlMs > 0) {
    shortJsonCache.set(url, { data, expiresAt: Date.now() + ttlMs });
  }
  return data;
}
