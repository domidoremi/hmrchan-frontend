import { matchesPublicId } from '@/types/publicId'
import { idbGet, idbSet, idbDelete, idbDeleteExpired, idbPruneByIndex, STORES } from './idb'
import { memoryCache } from './memoryCache'
import { CACHE_LIMITS, CACHE_TTL, generateCacheKey } from './config'
import { cacheStats } from './cacheStats'
import { invalidatePostEntityRefresh, trackPostEntityRefresh } from './postEntityRefresh'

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

// Keep persistence operations for the same cache record in invocation order.
// IndexedDB transactions are asynchronous, and an older request can otherwise
// finish after a newer request and overwrite the newer value.
const cacheWriteQueues = new Map<string, Promise<void>>()

// Allow each list to finish independently, but never roll back a newer completed merge.
const pendingSummaryReads = new Map<string, { started: number; committed: number }>()

function enqueueCacheWrite(key: string, write: () => Promise<void>): Promise<void> {
  const previous = cacheWriteQueues.get(key)
  const current = previous ? previous.catch(() => undefined).then(write) : write()
  cacheWriteQueues.set(key, current)

  const cleanup = () => {
    if (cacheWriteQueues.get(key) === current) {
      cacheWriteQueues.delete(key)
    }
  }
  void current.then(cleanup, cleanup)

  return current
}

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

function postEntityKey(data: unknown): string | undefined {
  if (!data || typeof data !== 'object') return
  const id = 'id' in data ? data.id : undefined
  const key = 'uuid' in data && data.uuid ? data.uuid : id
  if (!key || typeof key !== 'string') return
  if (id !== undefined && !matchesPublicId(id, key)) return
  return key
}

async function writePostEntity(uuid: string, data: unknown): Promise<void> {
  const cached: CachedPostEntity = { uuid, data, cached_at: Date.now() }
  memoryCache.set(`post_entity:${uuid}`, cached, CACHE_TTL.MEMORY)
  await enqueueCacheWrite(`post_entity:${uuid}`, () =>
    idbSet(STORES.POSTS, { ...cached, uuid: `entity:${uuid}` })
  )
  schedulePostEntityPrune()
  cacheStats.recordSet('POST_ENTITY')
}

export const postCache = {
  async getPostEntity(uuid: string): Promise<unknown | undefined> {
    const startTime = performance.now()
    const memKey = `post_entity:${uuid}`
    const read = trackPostEntityRefresh(uuid)

    try {
      const memCached = memoryCache.get<CachedPostEntity>(memKey)
      const stored = memCached ?? (await idbGet<CachedPostEntity>(STORES.POSTS, `entity:${uuid}`))
      const currentMemCached = memoryCache.get<CachedPostEntity>(memKey)
      const cached = currentMemCached ?? (read.isActive() ? stored : undefined)
      if (cached) {
        if (
          Date.now() - cached.cached_at < CACHE_TTL.POST_ENTITY &&
          matchesPublicId(postEntityKey(cached.data), uuid)
        ) {
          if (!currentMemCached) memoryCache.set(memKey, cached, CACHE_TTL.MEMORY)
          cacheStats.recordHit('POST_ENTITY')
          cacheStats.recordResponseTime('POST_ENTITY', performance.now() - startTime)
          return cached.data
        }
        memoryCache.delete(memKey)
        await idbDelete(STORES.POSTS, `entity:${uuid}`)
      }

      cacheStats.recordMiss('POST_ENTITY')
      cacheStats.recordResponseTime('POST_ENTITY', performance.now() - startTime)
      return undefined
    } catch (error) {
      cacheStats.recordError('POST_ENTITY')
      cacheStats.recordResponseTime('POST_ENTITY', performance.now() - startTime)
      console.error('[postCache] getPostEntity error:', error)
      return undefined
    } finally {
      read.dispose()
    }
  },

  async getPostEntities(uuids: string[]): Promise<Map<string, unknown>> {
    const results = await Promise.all(
      uuids.map(async (uuid) => ({
        uuid,
        data: await this.getPostEntity(uuid),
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

  async setPostEntity(uuid: string, data: unknown): Promise<void> {
    if (!matchesPublicId(postEntityKey(data), uuid)) return
    pendingSummaryReads.delete(uuid)
    return writePostEntity(uuid, data)
  },

  async setPostEntities(posts: Array<{ uuid?: string; id?: string }>): Promise<void> {
    await Promise.all(
      posts.map(async (post) => {
        const uuid = postEntityKey(post)
        if (!uuid) return

        const merges = pendingSummaryReads.get(uuid) ?? { started: 0, committed: 0 }
        const version = ++merges.started
        pendingSummaryReads.set(uuid, merges)
        const loaded = await this.getPostEntity(uuid)
        if (pendingSummaryReads.get(uuid) !== merges || version < merges.committed) return
        merges.committed = version
        if (version === merges.started) pendingSummaryReads.delete(uuid)

        const latest = memoryCache.get<CachedPostEntity>(`post_entity:${uuid}`)
        const cached = latest ? latest.data : loaded
        return writePostEntity(
          uuid,
          cached !== null && typeof cached === 'object' && !Array.isArray(cached)
            ? { ...cached, ...post }
            : post
        )
      })
    )
  },

  async deletePostEntity(uuid: string): Promise<void> {
    pendingSummaryReads.delete(uuid)
    invalidatePostEntityRefresh(uuid)
    memoryCache.delete(`post_entity:${uuid}`)
    await enqueueCacheWrite(`post_entity:${uuid}`, () => idbDelete(STORES.POSTS, `entity:${uuid}`))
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

    const memCached = memoryCache.get<CachedPostList>(cacheKey)
    const stored = memCached ?? (await idbGet<CachedPostList>(STORES.POST_LISTS, cacheKey))
    const listCache = memoryCache.get<CachedPostList>(cacheKey) ?? stored

    if (!listCache) {
      cacheStats.recordMiss('POST_LIST')
      cacheStats.recordResponseTime('POST_LIST', performance.now() - startTime)
      return undefined
    }

    const age = Date.now() - listCache.cached_at
    if (age >= CACHE_TTL.POST_LIST) {
      await idbDelete(STORES.POST_LISTS, cacheKey)
      cacheStats.recordMiss('POST_LIST')
      cacheStats.recordResponseTime('POST_LIST', performance.now() - startTime)
      return undefined
    }

    const entityMap = await this.getPostEntities(listCache.uuids)
    const latest = memoryCache.get<CachedPostList>(cacheKey)
    if (latest && latest !== listCache) {
      return this.getList(params)
    }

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

    const uuids: string[] = []
    for (const post of posts) {
      const uuid = postEntityKey(post)
      // An incomplete index can point at an unrelated entity or look like an empty page.
      if (!uuid) return
      uuids.push(uuid)
    }

    const listCache: CachedPostList = {
      cache_key: cacheKey,
      uuids,
      total,
      ...(meta === undefined ? {} : { meta }),
      cached_at: Date.now(),
      etag,
    }
    memoryCache.set(cacheKey, listCache, CACHE_TTL.MEMORY)
    await Promise.all([
      enqueueCacheWrite(`post_list:${cacheKey}`, () => idbSet(STORES.POST_LISTS, listCache)),
      this.setPostEntities(posts),
    ])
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
