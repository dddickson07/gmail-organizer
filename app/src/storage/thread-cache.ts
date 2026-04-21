/**
 * Thread body cache — reduces Gmail API calls by caching full thread data.
 * TTL: 1 hour per entry.
 * Backend: electron-store.
 */

import ElectronStore from "electron-store";
import type { GmailThread } from "../gmail/client";

const STORE_KEY = "thread_cache";
const TTL_MS = 60 * 60 * 1000; // 1 hour

interface CacheEntry {
  thread: GmailThread;
  cachedAt: number; // Date.now()
}

interface ThreadCacheSchema {
  [STORE_KEY]: Record<string, CacheEntry>;
}

export class ThreadCacheStore {
  private store: ElectronStore<ThreadCacheSchema>;

  constructor(store?: ElectronStore<ThreadCacheSchema>) {
    this.store = store ?? new ElectronStore<ThreadCacheSchema>({
      name: "thread-cache",
      defaults: { [STORE_KEY]: {} },
    });
  }

  /** Get a cached thread, or undefined if not present / expired. */
  get(threadId: string): GmailThread | undefined {
    const cache = (this.store.get(STORE_KEY) as Record<string, CacheEntry>) ?? {};
    const entry = cache[threadId];
    if (!entry) return undefined;
    if (Date.now() - entry.cachedAt > TTL_MS) {
      this.evict(threadId);
      return undefined;
    }
    return entry.thread;
  }

  /** Store a thread in the cache. */
  set(threadId: string, thread: GmailThread): void {
    const cache = (this.store.get(STORE_KEY) as Record<string, CacheEntry>) ?? {};
    cache[threadId] = { thread, cachedAt: Date.now() };
    this.store.set(STORE_KEY, cache);
  }

  /** Remove a specific entry. */
  evict(threadId: string): void {
    const cache = (this.store.get(STORE_KEY) as Record<string, CacheEntry>) ?? {};
    delete cache[threadId];
    this.store.set(STORE_KEY, cache);
  }

  /** Remove all expired entries (garbage collection). */
  evictExpired(): void {
    const cache = (this.store.get(STORE_KEY) as Record<string, CacheEntry>) ?? {};
    const now = Date.now();
    let changed = false;
    for (const key of Object.keys(cache)) {
      if (now - cache[key].cachedAt > TTL_MS) {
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

  /** Number of currently cached (possibly including expired) entries. */
  size(): number {
    const cache = (this.store.get(STORE_KEY) as Record<string, CacheEntry>) ?? {};
    return Object.keys(cache).length;
  }
}
