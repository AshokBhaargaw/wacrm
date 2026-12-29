/**
 * Lightweight, quota-safe `localStorage` stale-while-revalidate cache helpers.
 *
 * All reads/writes are guarded so SSR (`typeof window === "undefined"`),
 * private-browsing `SecurityError`s, corrupted JSON, and `QuotaExceededError`
 * never throw into UI code.
 */

export const LOCAL_CACHE_PREFIX = "wacrm:cache:v1:";

/** Default cache freshness window (24 hours). */
export const DEFAULT_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface CacheEnvelope<T> {
  savedAt: number;
  data: T;
}

interface LruEntry<T> {
  savedAt: number;
  data: T;
}

type LruMap<T> = Record<string, LruEntry<T>>;

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function buildCacheKey(scope: string, bucket: string): string {
  return `${LOCAL_CACHE_PREFIX}${scope}:${bucket}`;
}

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED"
  );
}

/**
 * Evict oldest `wacrm:cache:` entries by `savedAt` when storage quota is full.
 */
function evictOldestCacheEntries(storage: Storage, excludeKey?: string): void {
  const candidates: { key: string; savedAt: number }[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key || !key.startsWith("wacrm:cache:") || key === excludeKey) continue;
    let savedAt = 0;
    try {
      const raw = storage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as { savedAt?: unknown };
        if (typeof parsed?.savedAt === "number") {
          savedAt = parsed.savedAt;
        }
      }
    } catch {
      savedAt = 0;
    }
    candidates.push({ key, savedAt });
  }

  candidates.sort((a, b) => a.savedAt - b.savedAt);
  // Drop up to half (minimum 1) of our cached buckets, oldest first.
  const dropCount = Math.max(1, Math.ceil(candidates.length / 2));
  for (let i = 0; i < dropCount && i < candidates.length; i++) {
    try {
      storage.removeItem(candidates[i].key);
    } catch {
      // ignore
    }
  }
}

export function readLocalCache<T>(
  key: string,
  maxAgeMs: number = DEFAULT_CACHE_MAX_AGE_MS,
): T | null {
  const storage = getStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CacheEnvelope<T>>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      typeof parsed.savedAt !== "number" ||
      !("data" in parsed)
    ) {
      storage.removeItem(key);
      return null;
    }
    if (maxAgeMs > 0 && Date.now() - parsed.savedAt > maxAgeMs) {
      storage.removeItem(key);
      return null;
    }
    return parsed.data as T;
  } catch {
    return null;
  }
}

export function writeLocalCache<T>(key: string, data: T): boolean {
  const storage = getStorage();
  if (!storage) return false;

  const payload = JSON.stringify({
    savedAt: Date.now(),
    data,
  } satisfies CacheEnvelope<T>);

  try {
    storage.setItem(key, payload);
    return true;
  } catch (err) {
    if (isQuotaError(err)) {
      evictOldestCacheEntries(storage, key);
      try {
        storage.setItem(key, payload);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

export function readLruCacheItem<T>(
  key: string,
  itemId: string,
  maxAgeMs: number = DEFAULT_CACHE_MAX_AGE_MS,
): T | null {
  const map = readLocalCache<LruMap<T>>(key, 0);
  if (!map || typeof map !== "object") return null;
  const entry = map[itemId];
  if (!entry || typeof entry.savedAt !== "number") return null;
  if (maxAgeMs > 0 && Date.now() - entry.savedAt > maxAgeMs) {
    return null;
  }
  return entry.data;
}

export function writeLruCacheItem<T>(
  key: string,
  itemId: string,
  data: T,
  maxEntries: number = 25,
): boolean {
  const existing = readLocalCache<LruMap<T>>(key, 0) ?? {};
  const next: LruMap<T> = {
    ...existing,
    [itemId]: { savedAt: Date.now(), data },
  };

  const entries = Object.entries(next);
  if (entries.length > maxEntries) {
    entries.sort((a, b) => b[1].savedAt - a[1].savedAt);
    const trimmed: LruMap<T> = {};
    for (const [id, entry] of entries.slice(0, maxEntries)) {
      trimmed[id] = entry;
    }
    return writeLocalCache(key, trimmed);
  }

  return writeLocalCache(key, next);
}

/**
 * Remove all `wacrm:cache:` keys (e.g. on sign-out so a subsequent user on the
 * same browser never sees a previous user's cached conversations or tasks).
 */
export function clearAllLocalCaches(): void {
  const storage = getStorage();
  if (!storage) return;

  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith("wacrm:cache:")) {
      keys.push(key);
    }
  }
  for (const key of keys) {
    try {
      storage.removeItem(key);
    } catch {
      // ignore
    }
  }
}
