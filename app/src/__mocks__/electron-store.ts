// Mock for electron-store — simple in-memory Map-based mock for Vitest
class Store<T extends Record<string, unknown> = Record<string, unknown>> {
  private data: Map<string, unknown>
  private defaults: Partial<T>

  constructor(options?: { defaults?: Partial<T>; name?: string; encryptionKey?: string }) {
    this.defaults = options?.defaults ?? {}
    this.data = new Map()
  }

  get<K extends keyof T>(key: K): T[K] {
    if (this.data.has(key as string)) {
      return this.data.get(key as string) as T[K]
    }
    return (this.defaults[key] ?? undefined) as T[K]
  }

  set<K extends keyof T>(key: K, value: T[K]): void {
    this.data.set(key as string, value)
  }

  delete<K extends keyof T>(key: K): void {
    this.data.delete(key as string)
  }

  has<K extends keyof T>(key: K): boolean {
    return this.data.has(key as string)
  }

  clear(): void {
    this.data.clear()
  }
}

export default Store
