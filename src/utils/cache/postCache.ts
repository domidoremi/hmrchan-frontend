import { idbGet, idbSet, idbDeleteMany, idbDeleteExpired, idbPruneByIndex, STORES } from './idb'
import { memoryCache } from './memoryCache'
import { CACHE_LIMITS, CACHE_TTL, generateCacheKey } from './config'
import { cacheStats } from './cacheStats'

export interface CachedPostList {
  cache_key: string
  uuids: string[]
  itemSource?: 'summary'
  total: number
  meta?: Record<string, unknown>
  cached_at: number
  etag?: string | undefined
}

// -------------------- Internal prune scheduling --------------------
let postEntityPruneTimer: ReturnType<typeof setTimeout> | null = null
let postListPruneTimer: ReturnType<typeof setTimeout> | null = null

function schedulePostEntityPrune(): void {
  if (postEntityPruneTimer) return
  postEntityPruneTimer = setTimeout(() => {
    postEntityPruneTimer = null
    void idbPruneByIndex(STORES.POSTS, 'cached_at', CACHE_LIMITS.IDB_POSTS_MAX_SIZE)
  }, 500)
}

function schedulePostListPrune(): void {
  if (postListPruneTimer) return
  postListPruneTimer = setTimeout(() => {
    postListPruneTimer = null
    void idbPruneByIndex(STORES.POST_LISTS, 'cached_at', CACHE_LIMITS.IDB_LISTS_MAX_SIZE)
  }, 500)
}

export interface CachedPostEntity {
  uuid: string
  data: unknown
  cached_at: number
}

async function readPostRecord<T extends CachedPostEntity | CachedPostList>(
  store: typeof STORES.POSTS | typeof STORES.POST_LISTS,
  key: string
): Promise<T | undefined> {
  const isList = store === STORES.POST_LISTS
  const memKey = isList ? key : 'post_' + key
  const ttl = isList ? CACHE_TTL.POST_LIST : CACHE_TTL.POST_ENTITY
  let inMemory = memoryCache.get<T | null>(memKey)
  const persisted = inMemory === undefined ? await idbGet<T>(store, key) : undefined
  // A network response or invalidation may have overtaken the disk read.
  if (inMemory === undefined) inMemory = memoryCache.get<T | null>(memKey)
  const cached = inMemory === undefined ? persisted : inMemory
  // Leave expired entries to transactional cleanup, not a delete after an asynchronous read.
  if (!cached || Date.now() - cached.cached_at >= ttl) return undefined
  if (!inMemory) memoryCache.set(memKey, cached, CACHE_TTL.MEMORY)
  return cached
}

export const postCache = {
  async getPostEntity(uuid: string, source?: 'summary'): Promise<unknown | undefined> {
    const startTime = performance.now()
    try {
      // Existing lists used entity: too. New lists must never substitute a detail for a missing row.
      const detail =
        source === 'summary'
          ? undefined
          : await readPostRecord<CachedPostEntity>(STORES.POSTS, `entity:${uuid}`)
      const cached =
        detail ?? (await readPostRecord<CachedPostEntity>(STORES.POSTS, `summary:${uuid}`))
      if (cached) cacheStats.recordHit('POST_ENTITY')
      else cacheStats.recordMiss('POST_ENTITY')
      return cached?.data
    } catch (error) {
      cacheStats.recordError('POST_ENTITY')
      console.error('[postCache] getPostEntity error:', error)
      return undefined
    } finally {
      cacheStats.recordResponseTime('POST_ENTITY', performance.now() - startTime)
    }
  },

  async getPostEntities(uuids: string[], source?: 'summary'): Promise<Map<string, unknown>> {
    const results = await Promise.all(
      uuids.map(async (uuid) => ({
        uuid,
        data: await this.getPostEntity(uuid, source),
      }))
    )

    const result = new Map<string, unknown>()
    for (const { uuid, data } of results) {
      if (data !== undefined) {
        result.set(uuid, data)
      }
    }

    return result
  },

  async setPostEntity(
    uuid: string,
    data: unknown,
    source: 'entity' | 'summary' = 'entity'
  ): Promise<void> {
    const cached: CachedPostEntity = {
      uuid,
      data,
      cached_at: Date.now(),
    }

    const key = `${source}:${uuid}`
    memoryCache.set(`post_${key}`, cached, CACHE_TTL.MEMORY)
    await idbSet(STORES.POSTS, { ...cached, uuid: key })
    schedulePostEntityPrune()
    cacheStats.recordSet('POST_ENTITY')
  },

  async setPostEntities(
    posts: Array<{ uuid?: string; id?: string }>,
    source: 'entity' | 'summary' = 'entity'
  ): Promise<void> {
    await Promise.all(
      posts.map((post) => {
        const uuid = post.uuid || post.id
        if (uuid && typeof uuid === 'string') {
          return this.setPostEntity(uuid, post, source)
        }
        return Promise.resolve()
      })
    )
  },

  async deletePostEntity(uuid: string): Promise<void> {
    const keys = [`entity:${uuid}`, `summary:${uuid}`]
    // A temporary miss prevents reads already in progress from restoring either key.
    for (const key of keys) memoryCache.set(`post_${key}`, null, CACHE_TTL.MEMORY)
    try {
      await idbDeleteMany(STORES.POSTS, keys)
    } finally {
      for (const key of keys) {
        const memKey = `post_${key}`
        if (memoryCache.get(memKey) === null) memoryCache.delete(memKey)
      }
    }
    cacheStats.recordDelete('POST_ENTITY')
  },

  async getList(
    params: Record<string, unknown>
  ): Promise<
    | { data: unknown[]; total: number; fromCache: boolean; meta?: Record<string, unknown> }
    | undefined
  > {
    const startTime = performance.now()
    const cacheKey = generateCacheKey('post_list', params)

    const listCache = await readPostRecord<CachedPostList>(STORES.POST_LISTS, cacheKey)
    if (!listCache) {
      cacheStats.recordMiss('POST_LIST')
      cacheStats.recordResponseTime('POST_LIST', performance.now() - startTime)
      return undefined
    }

    const entityMap = await this.getPostEntities(listCache.uuids, listCache.itemSource)

    const data: unknown[] = []
    for (const uuid of listCache.uuids) {
      const entity = entityMap.get(uuid)
      if (entity === undefined) {
        cacheStats.recordMiss('POST_LIST')
        cacheStats.recordResponseTime('POST_LIST', performance.now() - startTime)
        return undefined
      }
      data.push(entity)
    }

    cacheStats.recordHit('POST_LIST')
    cacheStats.recordResponseTime('POST_LIST', performance.now() - startTime)
    return {
      data,
      total: listCache.total,
      fromCache: true,
      ...(listCache.meta === undefined ? {} : { meta: listCache.meta }),
    }
  },

  async setList(
    params: Record<string, unknown>,
    posts: Array<{ uuid?: string; id?: string }>,
    total: number,
    etag?: string,
    meta?: Record<string, unknown>
  ): Promise<void> {
    const cacheKey = generateCacheKey('post_list', params)

    const uuids = posts
      .map((post) => post.uuid || post.id)
      .filter((uuid): uuid is string => typeof uuid === 'string')

    const listCache: CachedPostList = {
      cache_key: cacheKey,
      uuids,
      itemSource: 'summary',
      total,
      ...(meta === undefined ? {} : { meta }),
      cached_at: Date.now(),
      etag,
    }
    await this.setPostEntities(posts, 'summary')
    memoryCache.set(cacheKey, listCache, CACHE_TTL.MEMORY)
    await idbSet(STORES.POST_LISTS, listCache)
    schedulePostListPrune()
    cacheStats.recordSet('POST_LIST')
  },

  async clearLists(): Promise<void> {
    memoryCache.deleteByPrefix('post_list:')
  },

  async cleanup(): Promise<{ posts: number; lists: number }> {
    const posts = await idbDeleteExpired(STORES.POSTS, 'cached_at', CACHE_TTL.POST_ENTITY)
    const lists = await idbDeleteExpired(STORES.POST_LISTS, 'cached_at', CACHE_TTL.POST_LIST)
    return { posts, lists }
  },

  clearAll(): void {
    memoryCache.clear()
  },
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (postEntityPruneTimer) {
      clearTimeout(postEntityPruneTimer)
      postEntityPruneTimer = null
    }
    if (postListPruneTimer) {
      clearTimeout(postListPruneTimer)
      postListPruneTimer = null
    }
  })
}
