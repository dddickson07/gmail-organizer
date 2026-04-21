/**
 * Classification result cache — avoids re-classifying unchanged threads.
 * Cache key: threadId + SHA-1-ish hash of the snippet (first 256 chars).
 * No TTL: entries persist until the thread's snippet changes or the cache is cleared.
 * Backend: electron-store.
 */

import ElectronStore from "electron-store";
import type { ClassificationResult } from "../classify/types";

const STORE_KEY = "classification_cache";
const MAX_ENTRIES = 2000;

interface CacheEntry {
  result: ClassificationResult;
  snippetHash: string;
  cachedAt: number;
}

interface ClassificationCacheSchema {
  [STORE_KEY]: Record<string, CacheEntry>;
}

// ─── Lightweight hash ─────────────────────────────────────────────────────────

/**
 * Produce a fast, deterministic string hash of `s`.
 * Not cryptographically secure — suitable only for cache keying.
 */
function hashString(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function cacheKey(threadId: string, snippet: string): string {
  return `${threadId}:${hashString(snippet.slice(0, 256))}`;
}

// ─── ClassificationCacheStore ─────────────────────────────────────────────────

export class ClassificationCacheStore {
  private store: ElectronStore<ClassificationCacheSchema>;

  constructor(store?: ElectronStore<ClassificationCacheSchema>) {
    this.store = store ?? new ElectronStore<ClassificationCacheSchema>({
      name: "classification-cache",
      defaults: { [STORE_KEY]: {} },
    });
  }

  /**
   * Look up a cached classification by threadId + snippet.
   * Returns undefined on cache miss (snippet changed or not previously classified).
   */
  get(threadId: string, snippet: string): ClassificationResult | undefined {
    const cache = this.readStore();
    const key = cacheKey(threadId, snippet);
    return cache[key]?.result;
  }

  /**
   * Store a classification result.
   * Evicts oldest entries if the cache grows beyond MAX_ENTRIES.
   */
  set(
    threadId: string,
    snippet: string,
    result: ClassificationResult
  ): void {
    const cache = this.readStore();
    const key = cacheKey(threadId, snippet);

    cache[key] = {
      result,
      snippetHash: hashString(snippet.slice(0, 256)),
      cachedAt: Date.now(),
    };

    // LRU-lite: if over limit, remove the oldest entries
    const keys = Object.keys(cache);
    if (keys.length > MAX_ENTRIES) {
      const sorted = keys.sort(
        (a, b) => cache[a].cachedAt - cache[b].cachedAt
      );
      const toRemove = sorted.slice(0, keys.length - MAX_ENTRIES);
      for (const k of toRemove) delete cache[k];
    }

    this.store.set(STORE_KEY, cache);
  }

  /** Invalidate all cached results for a given threadId. */
  invalidate(threadId: string): void {
    const cache = this.readStore();
    let changed = false;
    for (const key of Object.keys(cache)) {
      if (key.startsWith(`${threadId}:`)) {
        delete cache[key];
        changed = true;
      }
    }
    if (changed) this.store.set(STORE_KEY, cache);
  }

  /** Clear the entire cache. */
  clear(): void {
    this.store.set(STORE_KEY, {});
  }

  /** Number of cached entries. */
  size(): number {
    return Object.keys(this.readStore()).length;
  }

  private readStore(): Record<string, CacheEntry> {
    return (this.store.get(STORE_KEY) as Record<string, CacheEntry>) ?? {};
  }
}
