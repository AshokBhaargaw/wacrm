import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildCacheKey,
  clearAllLocalCaches,
  readLocalCache,
  readLruCacheItem,
  writeLocalCache,
  writeLruCacheItem,
} from "./local-cache";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("local-cache", () => {
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("writes and reads a cached value within TTL", () => {
    const key = buildCacheKey("user-1", "tasks");
    expect(writeLocalCache(key, [{ id: "t1" }])).toBe(true);
    expect(readLocalCache(key)).toEqual([{ id: "t1" }]);
  });

  it("returns null and removes expired or corrupted entries", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
    const key = buildCacheKey("user-1", "conversations");
    writeLocalCache(key, [{ id: "c1" }]);

    vi.advanceTimersByTime(60_000);
    expect(readLocalCache(key, 30_000)).toBeNull();
    expect(storage.getItem(key)).toBeNull();

    storage.setItem(key, "{invalid-json");
    expect(readLocalCache(key)).toBeNull();
  });

  it("evicts oldest LRU items when exceeding maxEntries", () => {
    vi.useFakeTimers();
    const key = buildCacheKey("user-1", "messages");

    vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
    writeLruCacheItem(key, "conv-1", ["m1"], 2);

    vi.setSystemTime(new Date("2026-12-29T10:00:10Z"));
    writeLruCacheItem(key, "conv-2", ["m2"], 2);

    vi.setSystemTime(new Date("2026-12-29T10:00:20Z"));
    writeLruCacheItem(key, "conv-3", ["m3"], 2);

    expect(readLruCacheItem(key, "conv-1")).toBeNull();
    expect(readLruCacheItem(key, "conv-2")).toEqual(["m2"]);
    expect(readLruCacheItem(key, "conv-3")).toEqual(["m3"]);
  });

  it("evicts older cache buckets on QuotaExceededError and retries", () => {
    const oldKey = buildCacheKey("user-1", "old");
    const newKey = buildCacheKey("user-1", "new");
    storage.setItem(oldKey, JSON.stringify({ savedAt: 100, data: "old" }));

    let failedOnce = false;
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (k: string, v: string) => {
      if (k === newKey && !failedOnce) {
        failedOnce = true;
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      }
      origSetItem(k, v);
    };

    expect(writeLocalCache(newKey, { fresh: true })).toBe(true);
    expect(storage.getItem(oldKey)).toBeNull();
    expect(readLocalCache(newKey)).toEqual({ fresh: true });
  });

  it("clears only wacrm:cache:* keys on clearAllLocalCaches", () => {
    const cacheKey = buildCacheKey("user-1", "tasks");
    writeLocalCache(cacheKey, [1, 2, 3]);
    storage.setItem("wacrm:inbox:contact-panel-open", "false");

    clearAllLocalCaches();

    expect(storage.getItem(cacheKey)).toBeNull();
    expect(storage.getItem("wacrm:inbox:contact-panel-open")).toBe("false");
  });
});
