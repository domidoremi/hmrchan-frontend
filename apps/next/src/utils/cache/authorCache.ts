import { idbGet, idbSet, idbDelete, idbDeleteExpired, idbPruneByIndex, STORES } from './idb'
import { memoryCache } from './memoryCache'
import { CACHE_LIMITS, CACHE_TTL, generateCacheKey } from './config'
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

async function readAuthorRecord<T extends CachedAuthor | CachedAuthorList>(
  key: string,
  type: 'AUTHOR_DETAIL' | 'AUTHOR_LIST'
): Promise<T | undefined> {
  const startTime = performance.now()
  let inMemory = memoryCache.get<T>(key)
  const persisted = inMemory ? undefined : await idbGet<T>(STORES.META, key)
  // A live response may have refreshed this key while IndexedDB was opening.
  inMemory ??= memoryCache.get<T>(key)
  const cached = inMemory ?? persisted

  // Leave expired records to transactional cleanup: deleting by key here can erase a new write.
  if (cached && Date.now() - cached.cached_at < CACHE_TTL[type]) {
    if (!inMemory) memoryCache.set(key, cached, CACHE_TTL.MEMORY_EXTENDED)
    cacheStats.recordHit(type)
    cacheStats.recordResponseTime(type, performance.now() - startTime)
    return cached
  }
  cacheStats.recordMiss(type)
  cacheStats.recordResponseTime(type, performance.now() - startTime)
  return undefined
}

export const authorCache = {
  getAuthor(id: string): Promise<CachedAuthor | undefined> {
    return readAuthorRecord<CachedAuthor>(`author:${id}`, 'AUTHOR_DETAIL')
  },

  async setAuthor(id: string, data: unknown, etag?: string): Promise<void> {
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

  getList(params: object): Promise<CachedAuthorList | undefined> {
    return readAuthorRecord<CachedAuthorList>(
      generateCacheKey('author_list', params),
      'AUTHOR_LIST'
    )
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
    return idbDeleteExpired(STORES.META, 'cached_at', {
      'author_list:': CACHE_TTL.AUTHOR_LIST,
      'author:': CACHE_TTL.AUTHOR_DETAIL,
      'public_snapshot:': CACHE_TTL.PUBLIC_SNAPSHOT,
    })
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
