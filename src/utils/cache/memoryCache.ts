import { cacheStats } from './cacheStats'
import { CACHE_LIMITS } from './config'

interface CacheEntry<T> {
  data: T
  timestamp: number
  ttl: number
}

export function isFreshRecord<T extends { cached_at: number }>(
  record: T | undefined,
  ttl: number
): record is T {
  if (record === undefined || !Number.isFinite(record.cached_at)) return false
  const elapsed = Date.now() - record.cached_at
  return elapsed >= 0 && elapsed < ttl
}

class MemoryCache {
  private cache = new Map<string, CacheEntry<unknown>>()
  private readonly pendingReads = new Map<string, Promise<unknown>>()
  private invalidationVersion = 0
  private maxSize: number = CACHE_LIMITS.MEMORY_MAX_SIZE
  private cleanupTimer: ReturnType<typeof setInterval> | null = null
  private readonly CLEANUP_INTERVAL = 60 * 1000
  private readonly MIN_SIZE = 100
  private readonly MAX_SIZE = 300
  private hitCount = 0
  private missCount = 0

  constructor() {
    this.startCleanupTimer()
  }

  private startCleanupTimer(): void {
    if (this.cleanupTimer) return

    this.cleanupTimer = setInterval(() => {
      this.cleanup()
    }, this.CLEANUP_INTERVAL)

    if (typeof this.cleanupTimer === 'object' && 'unref' in this.cleanupTimer) {
      this.cleanupTimer.unref()
    }
  }

  stopCleanupTimer(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer)
      this.cleanupTimer = null
    }
  }

  private cleanup(): void {
    const now = Date.now()
    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.timestamp > entry.ttl) {
        this.cache.delete(key)
      }
    }

    this.adjustCapacity()
  }

  private adjustCapacity(): void {
    const totalRequests = this.hitCount + this.missCount
    if (totalRequests < 100) return

    const hitRate = this.hitCount / totalRequests

    if (hitRate > 0.8 && this.cache.size > this.maxSize * 0.9 && this.maxSize < this.MAX_SIZE) {
      this.maxSize = Math.min(this.maxSize + 50, this.MAX_SIZE)
      if (import.meta.env.DEV) {
        console.log(
          `[MemoryCache] Increased capacity to ${this.maxSize} (hit rate: ${(hitRate * 100).toFixed(1)}%)`
        )
      }
    }

    if (hitRate < 0.5 && this.maxSize > this.MIN_SIZE) {
      this.maxSize = Math.max(this.maxSize - 50, this.MIN_SIZE)
      this.trimToCapacity()
      if (import.meta.env.DEV) {
        console.log(
          `[MemoryCache] Decreased capacity to ${this.maxSize} (hit rate: ${(hitRate * 100).toFixed(1)}%)`
        )
      }
    }

    this.hitCount = 0
    this.missCount = 0
  }

  private trimToCapacity(): void {
    while (this.cache.size > this.maxSize) {
      const oldest = this.cache.keys().next()
      if (oldest.done) break
      this.cache.delete(oldest.value)
    }
  }

  get<T>(key: string): T | undefined {
    const startTime = performance.now()
    const entry = this.cache.get(key) as CacheEntry<T> | undefined
    if (!entry) {
      this.missCount++
      cacheStats.recordMiss('MEMORY')
      cacheStats.recordResponseTime('MEMORY', performance.now() - startTime)
      return undefined
    }

    if (Date.now() - entry.timestamp > entry.ttl) {
      this.cache.delete(key)
      this.missCount++
      cacheStats.recordMiss('MEMORY')
      cacheStats.recordResponseTime('MEMORY', performance.now() - startTime)
      return undefined
    }

    this.cache.delete(key)
    this.cache.set(key, entry)

    this.hitCount++
    cacheStats.recordHit('MEMORY')
    cacheStats.recordResponseTime('MEMORY', performance.now() - startTime)
    return entry.data
  }

  getFresh<T extends { cached_at: number }>(key: string, ttl: number): T | undefined {
    const record = this.get<T>(key)
    return isFreshRecord(record, ttl) ? record : undefined
  }

  getInvalidationVersion(): number {
    return this.invalidationVersion
  }

  async getOrLoad<T extends { cached_at: number }>(
    key: string,
    ttl: number,
    memoryTtl: number,
    load: () => Promise<T | undefined>
  ): Promise<T | undefined> {
    const cached = this.getFresh<T>(key, ttl)
    if (cached) return cached

    let pending = this.pendingReads.get(key) as Promise<T | undefined> | undefined
    if (!pending) {
      pending = load()
        .then((record) => {
          // A write or invalidation during the read takes precedence, even in the same millisecond.
          if (this.pendingReads.get(key) !== pending) return this.get<T>(key)
          if (isFreshRecord(record, ttl)) this.set(key, record, memoryTtl)
          return record
        })
        .finally(() => {
          if (this.pendingReads.get(key) === pending) this.pendingReads.delete(key)
        })
      this.pendingReads.set(key, pending)
    }

    const record = await pending
    return isFreshRecord(record, ttl) ? record : undefined
  }

  set<T>(key: string, data: T, ttl = 5 * 60 * 1000): void {
    this.pendingReads.delete(key)
    this.cache.delete(key)
    this.cache.set(key, {
      data,
      timestamp: Date.now(),
      ttl,
    })
    this.trimToCapacity()
    cacheStats.recordSet('MEMORY')
  }

  delete(key: string): void {
    this.invalidationVersion++
    this.pendingReads.delete(key)
    this.cache.delete(key)
    cacheStats.recordDelete('MEMORY')
  }

  deleteByPrefix(prefix: string): void {
    this.invalidationVersion++
    for (const key of this.pendingReads.keys()) {
      if (key.startsWith(prefix)) this.pendingReads.delete(key)
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key)
      }
    }
  }

  clear(): void {
    this.invalidationVersion++
    this.pendingReads.clear()
    this.cache.clear()
  }

  size(): number {
    return this.cache.size
  }
}

export const memoryCache = new MemoryCache()

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    memoryCache.stopCleanupTimer()
  })
}
