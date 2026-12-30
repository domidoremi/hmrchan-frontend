import { matchesPublicId } from '@/types/publicId'
import { idbSet, idbDelete, idbDeleteExpired, idbPruneByIndex, STORES } from './idb'
import { memoryCache } from './memoryCache'
import { enqueueCacheWrite, readMemoryRecord, readStoredRecord } from './readCacheRecord'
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
    const isValid = (record: CachedAuthor) =>
      !isCacheExpired(record.cached_at, CACHE_TTL.AUTHOR_DETAIL) &&
      matchesPublicId(record.id, id) &&
      matchesAuthorData(record.data, id)
    const cached =
      readMemoryRecord(memKey, isValid) ??
      (await memoryCache.getOrLoad(memKey, CACHE_TTL.AUTHOR_DETAIL, CACHE_TTL.MEMORY_EXTENDED, () =>
        readStoredRecord(STORES.META, memKey, isValid)
      ))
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

    const key = `author:${id}`
    memoryCache.set(key, cached, CACHE_TTL.MEMORY_EXTENDED)
    await enqueueCacheWrite(key, () => idbSet(STORES.META, { key, ...cached }))
    scheduleMetaPrune()
    cacheStats.recordSet('AUTHOR_DETAIL')
  },

  async deleteAuthor(id: string): Promise<void> {
    const key = `author:${id}`
    memoryCache.delete(key)
    await enqueueCacheWrite(key, () => idbDelete(STORES.META, key))
    cacheStats.recordDelete('AUTHOR_DETAIL')
  },

  async getList(params: object): Promise<CachedAuthorList | undefined> {
    const startTime = performance.now()
    const cacheKey = generateCacheKey('author_list', params)

    const isValid = (record: CachedAuthorList) =>
      !isCacheExpired(record.cached_at, CACHE_TTL.AUTHOR_LIST) &&
      record.cache_key === cacheKey &&
      Array.isArray(record.data) &&
      Number.isSafeInteger(record.total) &&
      record.total >= 0
    const cached =
      readMemoryRecord(cacheKey, isValid) ??
      (await memoryCache.getOrLoad(cacheKey, CACHE_TTL.AUTHOR_LIST, CACHE_TTL.MEMORY_EXTENDED, () =>
        readStoredRecord(STORES.META, cacheKey, isValid)
      ))
    if (cached) cacheStats.recordHit('AUTHOR_LIST')
    else cacheStats.recordMiss('AUTHOR_LIST')
    cacheStats.recordResponseTime('AUTHOR_LIST', performance.now() - startTime)
    return cached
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
    await enqueueCacheWrite(cacheKey, () => idbSet(STORES.META, { key: cacheKey, ...cached }))
    scheduleMetaPrune()
    cacheStats.recordSet('AUTHOR_LIST')
  },

  async clearLists(): Promise<void> {
    memoryCache.deleteByPrefix('author_list:')
  },

  async cleanup(): Promise<number> {
    const [details, lists] = await Promise.all([
      idbDeleteExpired(STORES.META, 'cached_at', CACHE_TTL.AUTHOR_DETAIL, 'author:'),
      idbDeleteExpired(STORES.META, 'cached_at', CACHE_TTL.AUTHOR_LIST, 'author_list:'),
    ])
    return details + lists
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
