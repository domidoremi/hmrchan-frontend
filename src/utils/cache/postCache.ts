import { matchesPublicId } from '@/types/publicId'
import {
  idbGet,
  idbSet,
  idbDelete,
  idbClear,
  idbDeleteExpired,
  idbPruneByIndex,
  STORES,
} from './idb'
import { isFreshRecord, memoryCache } from './memoryCache'
import { CACHE_LIMITS, CACHE_TTL, generateCacheKey } from './config'
import { cacheStats } from './cacheStats'

export interface CachedPostList {
  cache_key: string
  uuids: string[]
  total: number
  meta?: Record<string, unknown>
  cached_at: number
  etag?: string | undefined
}

// -------------------- Internal prune scheduling --------------------
let postEntityPruneTimer: ReturnType<typeof setTimeout> | null = null
let postListPruneTimer: ReturnType<typeof setTimeout> | null = null
let listInvalidationVersion = 0
let pendingListClears = 0
const pendingEntityDeletes = new Map<string, number>()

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

type PostEntityScope = 'detail' | 'summary'

function matchesCachedPost(uuid: string, data: unknown): boolean {
  if (!data || typeof data !== 'object') return false
  if ('id' in data) return matchesPublicId(uuid, data.id)
  return 'uuid' in data && matchesPublicId(uuid, data.uuid)
}

export const postCache = {
  async getPostEntity(
    uuid: string,
    scope: PostEntityScope = 'detail'
  ): Promise<unknown | undefined> {
    if (pendingEntityDeletes.has(uuid)) return undefined
    const startTime = performance.now()
    const prefixes =
      scope === 'detail' ? (['entity', 'summary'] as const) : (['summary', 'entity'] as const)

    try {
      let cached = memoryCache.getFresh<CachedPostEntity>(
        `post_${prefixes[0]}:${uuid}`,
        CACHE_TTL.POST_ENTITY
      )
      if (!matchesCachedPost(uuid, cached?.data)) {
        const invalidationVersion = memoryCache.getInvalidationVersion()
        // Start both reads together so invalidation also cancels the fallback read.
        const entries = await Promise.all(
          prefixes.map((prefix) =>
            memoryCache.getOrLoad(
              `post_${prefix}:${uuid}`,
              CACHE_TTL.POST_ENTITY,
              CACHE_TTL.MEMORY,
              () => idbGet<CachedPostEntity>(STORES.POSTS, `${prefix}:${uuid}`)
            )
          )
        )
        const canUseReadResults = invalidationVersion === memoryCache.getInvalidationVersion()
        cached = prefixes
          .map(
            (prefix, index) =>
              memoryCache.getFresh<CachedPostEntity>(
                `post_${prefix}:${uuid}`,
                CACHE_TTL.POST_ENTITY
              ) ?? (canUseReadResults ? entries[index] : undefined)
          )
          .find(
            (entry) =>
              isFreshRecord(entry, CACHE_TTL.POST_ENTITY) && matchesCachedPost(uuid, entry.data)
          )
      }
      if (cached) cacheStats.recordHit('POST_ENTITY')
      else cacheStats.recordMiss('POST_ENTITY')
      cacheStats.recordResponseTime('POST_ENTITY', performance.now() - startTime)
      return cached?.data
    } catch (error) {
      cacheStats.recordError('POST_ENTITY')
      cacheStats.recordResponseTime('POST_ENTITY', performance.now() - startTime)
      console.error('[postCache] getPostEntity error:', error)
      return undefined
    }
  },

  async getPostEntities(
    uuids: string[],
    scope: PostEntityScope = 'detail'
  ): Promise<Map<string, unknown>> {
    const results = await Promise.all(
      uuids.map(async (uuid) => ({
        uuid,
        data: await this.getPostEntity(uuid, scope),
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
    scope: PostEntityScope = 'detail'
  ): Promise<void> {
    if (!matchesCachedPost(uuid, data)) return
    const prefix = scope === 'detail' ? 'entity' : 'summary'
    const cached: CachedPostEntity = {
      uuid,
      data,
      cached_at: Date.now(),
    }

    memoryCache.set(`post_${prefix}:${uuid}`, cached, CACHE_TTL.MEMORY)

    await idbSet(STORES.POSTS, { ...cached, uuid: `${prefix}:${uuid}` })
    schedulePostEntityPrune()
    cacheStats.recordSet('POST_ENTITY')
  },

  async setPostEntities(
    posts: Array<{ uuid?: string; id?: string }>,
    scope: PostEntityScope = 'detail'
  ): Promise<void> {
    await Promise.all(
      posts.map((post) => {
        const uuid = post.uuid || post.id
        if (uuid && typeof uuid === 'string') {
          return this.setPostEntity(uuid, post, scope)
        }
        return Promise.resolve()
      })
    )
  },

  async deletePostEntity(uuid: string): Promise<void> {
    pendingEntityDeletes.set(uuid, (pendingEntityDeletes.get(uuid) ?? 0) + 1)
    memoryCache.delete(`post_entity:${uuid}`)
    memoryCache.delete(`post_summary:${uuid}`)
    try {
      await Promise.all([
        idbDelete(STORES.POSTS, `entity:${uuid}`),
        idbDelete(STORES.POSTS, `summary:${uuid}`),
      ])
      cacheStats.recordDelete('POST_ENTITY')
    } finally {
      const remaining = (pendingEntityDeletes.get(uuid) ?? 0) - 1
      if (remaining > 0) pendingEntityDeletes.set(uuid, remaining)
      else pendingEntityDeletes.delete(uuid)
    }
  },

  async getList(
    params: Record<string, unknown>
  ): Promise<
    | { data: unknown[]; total: number; fromCache: boolean; meta?: Record<string, unknown> }
    | undefined
  > {
    if (pendingListClears > 0) return undefined
    const invalidationVersion = listInvalidationVersion
    const startTime = performance.now()
    const cacheKey = generateCacheKey('post_list', params)

    const listCache = await memoryCache.getOrLoad(
      cacheKey,
      CACHE_TTL.POST_LIST,
      CACHE_TTL.MEMORY,
      () => idbGet<CachedPostList>(STORES.POST_LISTS, cacheKey)
    )

    if (invalidationVersion !== listInvalidationVersion || !listCache) {
      cacheStats.recordMiss('POST_LIST')
      cacheStats.recordResponseTime('POST_LIST', performance.now() - startTime)
      return undefined
    }

    const entityMap = await this.getPostEntities(listCache.uuids, 'summary')
    if (invalidationVersion !== listInvalidationVersion) return undefined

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
      total,
      ...(meta === undefined ? {} : { meta }),
      cached_at: Date.now(),
      etag,
    }
    memoryCache.set(cacheKey, listCache, CACHE_TTL.MEMORY)
    await idbSet(STORES.POST_LISTS, listCache)
    schedulePostListPrune()
    cacheStats.recordSet('POST_LIST')

    await this.setPostEntities(posts, 'summary')
  },

  async clearLists(): Promise<void> {
    listInvalidationVersion += 1
    pendingListClears += 1
    memoryCache.deleteByPrefix('post_list:')
    try {
      await idbClear(STORES.POST_LISTS)
    } finally {
      pendingListClears -= 1
    }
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
