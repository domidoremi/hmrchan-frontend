import { matchesPublicId } from '@/types/publicId'
import { idbGet, idbSet, idbDelete, idbDeleteExpired, idbPruneByIndex, STORES } from './idb'
import { memoryCache } from './memoryCache'
import { CACHE_LIMITS, CACHE_TTL, generateCacheKey, isCacheExpired } from './config'
import { cacheStats } from './cacheStats'

export interface CachedAuthor {
  id: string
  data: unknown
  cached_at: number
  etag?: string | undefined
}

// -------------------- Internal prune scheduling --------------------
let metaPruneTimer: ReturnType<typeof setTimeout> | null = null

function scheduleMetaPrune(): void {
  if (metaPruneTimer) return
  metaPruneTimer = setTimeout(() => {
    metaPruneTimer = null
    void idbPruneByIndex(STORES.META, 'cached_at', CACHE_LIMITS.IDB_META_MAX_SIZE)
  }, 500)
}

export interface CachedAuthorList {
  cache_key: string
  data: unknown[]
  total: number
  meta?: Record<string, unknown>
  cached_at: number
  etag?: string | undefined
}

function matchesAuthorData(data: unknown, id: string): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  // Partial metadata may omit the ID. An explicit ID must agree with the cache key.
  return !('id' in data) || matchesPublicId(data.id, id)
}

export const authorCache = {
  async getAuthor(id: string): Promise<CachedAuthor | undefined> {
    const startTime = performance.now()
    const memKey = `author:${id}`
    const memCached = memoryCache.get<CachedAuthor>(memKey)
    const stored = memCached ?? (await idbGet<CachedAuthor>(STORES.META, memKey))
    const currentMemCached = memoryCache.get<CachedAuthor>(memKey)
    let cached = currentMemCached ?? stored
    if (cached) {
      if (
        !isCacheExpired(cached.cached_at, CACHE_TTL.AUTHOR_DETAIL) &&
        matchesPublicId(cached.id, id) &&
        matchesAuthorData(cached.data, id)
      ) {
        if (!currentMemCached) memoryCache.set(memKey, cached, CACHE_TTL.MEMORY_EXTENDED)
      } else {
        memoryCache.delete(memKey)
        await idbDelete(STORES.META, memKey)
        cached = undefined
      }
    }

    if (cached) cacheStats.recordHit('AUTHOR_DETAIL')
    else cacheStats.recordMiss('AUTHOR_DETAIL')
    cacheStats.recordResponseTime('AUTHOR_DETAIL', performance.now() - startTime)
    return cached
  },

  async setAuthor(id: string, data: unknown, etag?: string): Promise<void> {
    if (!matchesAuthorData(data, id)) return
    const cached: CachedAuthor = {
      id,
      data,
      cached_at: Date.now(),
      etag,
    }

    memoryCache.set(`author:${id}`, cached, CACHE_TTL.MEMORY_EXTENDED)
    await idbSet(STORES.META, { key: `author:${id}`, ...cached })
    scheduleMetaPrune()
    cacheStats.recordSet('AUTHOR_DETAIL')
  },

  async deleteAuthor(id: string): Promise<void> {
    memoryCache.delete(`author:${id}`)
    await idbDelete(STORES.META, `author:${id}`)
    cacheStats.recordDelete('AUTHOR_DETAIL')
  },

  async getList(params: object): Promise<CachedAuthorList | undefined> {
    const startTime = performance.now()
    const cacheKey = generateCacheKey('author_list', params)

    const memCached = memoryCache.get<CachedAuthorList>(cacheKey)
    const stored = memCached ?? (await idbGet<CachedAuthorList>(STORES.META, cacheKey))
    const currentMemCached = memoryCache.get<CachedAuthorList>(cacheKey)
    const cached = currentMemCached ?? stored
    if (cached) {
      if (
        !isCacheExpired(cached.cached_at, CACHE_TTL.AUTHOR_LIST) &&
        cached.cache_key === cacheKey &&
        Array.isArray(cached.data) &&
        Number.isSafeInteger(cached.total) &&
        cached.total >= 0
      ) {
        if (!currentMemCached) memoryCache.set(cacheKey, cached, CACHE_TTL.MEMORY_EXTENDED)
        cacheStats.recordHit('AUTHOR_LIST')
        cacheStats.recordResponseTime('AUTHOR_LIST', performance.now() - startTime)
        return cached
      }
      memoryCache.delete(cacheKey)
      await idbDelete(STORES.META, cacheKey)
    }

    cacheStats.recordMiss('AUTHOR_LIST')
    cacheStats.recordResponseTime('AUTHOR_LIST', performance.now() - startTime)
    return undefined
  },

  async setList(
    params: object,
    data: unknown[],
    total: number,
    etag?: string,
    meta?: Record<string, unknown>
  ): Promise<void> {
    const cacheKey = generateCacheKey('author_list', params)
    const cached: CachedAuthorList = {
      cache_key: cacheKey,
      data,
      total,
      ...(meta === undefined ? {} : { meta }),
      cached_at: Date.now(),
      etag,
    }

    memoryCache.set(cacheKey, cached, CACHE_TTL.MEMORY_EXTENDED)
    await idbSet(STORES.META, { key: cacheKey, ...cached })
    scheduleMetaPrune()
    cacheStats.recordSet('AUTHOR_LIST')
  },

  async clearLists(): Promise<void> {
    memoryCache.deleteByPrefix('author_list:')
  },

  async cleanup(): Promise<number> {
    const [authors, lists] = await Promise.all([
      idbDeleteExpired(STORES.META, 'cached_at', CACHE_TTL.AUTHOR_DETAIL, 'author:'),
      idbDeleteExpired(STORES.META, 'cached_at', CACHE_TTL.AUTHOR_LIST, 'author_list:'),
    ])
    return authors + lists
  },

  clearAll(): void {
    memoryCache.deleteByPrefix('author:')
    memoryCache.deleteByPrefix('author_list:')
  },
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (metaPruneTimer) {
      clearTimeout(metaPruneTimer)
      metaPruneTimer = null
    }
  })
}
