import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useCachedPost, useCachedPostList } from '@/composables/useCachedPosts'
import { CACHE_TTL, generateCacheKey } from '../config'
import { idbClear, idbDelete, idbGet, idbSet, STORES } from '../idb'
import { memoryCache } from '../memoryCache'
import { postCache, type CachedPostEntity, type CachedPostList } from '../postCache'

vi.mock('../idb', async () => ({
  STORES: (await import('../idbSchema')).STORES,
  idbGet: vi.fn(),
  idbSet: vi.fn(),
  idbDelete: vi.fn(),
  idbClear: vi.fn(),
  idbPruneByIndex: vi.fn(),
}))

describe('post cache entity isolation', () => {
  const records = new Map<string, unknown>()
  const params = { limit: 10 }
  const summary = { id: 'p', title: 'Updated summary', media_count: 2 }
  const detail = {
    id: 'p',
    title: 'Full post',
    media_files: [{ id: 'first-image' }, { id: 'second-image' }],
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-18T00:00:00Z'))
    vi.mocked(idbGet).mockImplementation(async (store, key) => records.get(`${store}:${key}`))
    vi.mocked(idbSet).mockImplementation(async (store, value) => {
      const key = (value as CachedPostEntity).uuid ?? (value as CachedPostList).cache_key
      records.set(`${store}:${key}`, structuredClone(value))
    })
    vi.mocked(idbClear).mockImplementation(async (store) => {
      for (const key of records.keys()) {
        if (key.startsWith(`${store}:`)) records.delete(key)
      }
    })
    vi.mocked(idbDelete).mockImplementation(async (store, key) => {
      records.delete(`${store}:${key}`)
    })
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.resetAllMocks()
    memoryCache.clear()
    records.clear()
  })

  afterAll(() => memoryCache.stopCleanupTimer())

  describe.each(['memory', 'disk'])('%s reads', (layer) => {
    const readFromDisk = () => {
      if (layer === 'disk') memoryCache.clear()
    }

    it('preserves the cached gallery after a list refresh and a failed detail request', async () => {
      const fetchPost = vi
        .fn()
        .mockResolvedValueOnce(detail)
        .mockRejectedValueOnce(new Error('Offline'))
      const { load, data, state } = useCachedPost(fetchPost)
      await load('p')
      await postCache.setList(params, [summary], 1)
      readFromDisk()

      expect(await load('p')).toMatchObject({ data: detail, fromCache: true })
      expect(data.value).toEqual(detail)
      expect(state.value.error).toBeNull()
      expect(await postCache.getList(params)).toMatchObject({ data: [summary], total: 1 })
    })

    it('keeps the list summary when a detail request succeeds later', async () => {
      await postCache.setList(params, [summary], 1)
      await postCache.setPostEntity('p', detail)
      readFromDisk()

      expect(await postCache.getList(params)).toMatchObject({ data: [summary] })
      expect(await postCache.getPostEntity('p')).toEqual(detail)
    })

    it('still uses a list summary for a post preview before loading full details', async () => {
      await postCache.setList(params, [summary], 1)
      readFromDisk()

      expect(await postCache.getPostEntity('p')).toEqual(summary)
    })

    it('invalidates both details and summaries', async () => {
      await postCache.setPostEntity('p', detail)
      await postCache.setList(params, [summary], 1)
      await postCache.deletePostEntity('p')
      readFromDisk()

      expect(await postCache.getPostEntity('p')).toBeUndefined()
      expect(await postCache.getList(params)).toBeUndefined()
    })
  })

  it('clears persisted lists while preserving detail and summary entities', async () => {
    await postCache.setPostEntity('p', detail)
    await postCache.setList(params, [summary], 1)

    await postCache.clearLists()

    expect(await postCache.getList(params)).toBeUndefined()
    memoryCache.clear()
    expect(await postCache.getList(params)).toBeUndefined()
    expect(await postCache.getPostEntity('p')).toEqual(detail)
    expect(await postCache.getPostEntity('p', 'summary')).toEqual(summary)
    expect(idbClear).toHaveBeenCalledExactlyOnceWith(STORES.POST_LISTS)
  })

  it('does not restore a list read started while disk clearing is pending', async () => {
    await postCache.setList(params, [summary], 1)
    const cleared = Promise.withResolvers<void>()
    vi.mocked(idbClear).mockImplementation(async (store) => {
      await cleared.promise
      for (const key of records.keys()) {
        if (key.startsWith(`${store}:`)) records.delete(key)
      }
    })

    const clearing = postCache.clearLists()
    const reading = postCache.getList(params)
    await vi.advanceTimersByTimeAsync(0)
    cleared.resolve()
    await clearing
    expect(await reading).toBeUndefined()

    expect(await postCache.getList(params)).toBeUndefined()
  })

  it('does not restore a list when its entity read outlives clearing', async () => {
    await postCache.setList(params, [summary], 1)
    const entities = Promise.withResolvers<Map<string, unknown>>()
    vi.spyOn(postCache, 'getPostEntities').mockReturnValueOnce(entities.promise)
    const reading = postCache.getList(params)
    await vi.advanceTimersByTimeAsync(0)

    await postCache.clearLists()
    entities.resolve(new Map([['p', summary]]))

    expect(await reading).toBeUndefined()
    vi.mocked(postCache.getPostEntities).mockRestore()
  })
  it('loads fresh data after awaiting the composable cache clear', async () => {
    const fresh = { ...summary, title: 'Fresh summary' }
    const fetchPosts = vi.fn().mockResolvedValue({ data: [fresh], total: 1 })
    await postCache.setList(params, [summary], 1)
    const { load, clearCache } = useCachedPostList(fetchPosts, { revalidate: false })
    expect(await load(params)).toMatchObject({ data: [summary], fromCache: true })

    await clearCache()

    expect(await load(params)).toMatchObject({ data: [fresh], fromCache: false })
    expect(fetchPosts).toHaveBeenCalledOnce()
  })

  it('discards a pending disk list read after clearing completes', async () => {
    await postCache.setList(params, [summary], 1)
    memoryCache.clear()
    const disk = Promise.withResolvers<CachedPostList | undefined>()
    const cacheKey = generateCacheKey('post_list', params)
    const oldRecord = records.get(`${STORES.POST_LISTS}:${cacheKey}`) as CachedPostList
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)
    const reading = postCache.getList(params)

    await postCache.clearLists()
    disk.resolve(oldRecord)

    expect(await reading).toBeUndefined()
    expect(await postCache.getList(params)).toBeUndefined()
  })
  it('reads existing list entries that share the legacy detail key', async () => {
    const cacheKey = generateCacheKey('post_list', params)
    records.set(`${STORES.POSTS}:entity:p`, {
      uuid: 'entity:p',
      data: detail,
      cached_at: Date.now(),
    })
    records.set(`${STORES.POST_LISTS}:${cacheKey}`, {
      cache_key: cacheKey,
      uuids: ['p'],
      total: 1,
      cached_at: Date.now(),
    })

    expect(await postCache.getPostEntity('p')).toEqual(detail)
    expect(await postCache.getList(params)).toMatchObject({ data: [detail], total: 1 })
  })

  it.each([
    {
      name: 'detail',
      write: () => postCache.setPostEntity('p', detail),
      read: () => postCache.getPostEntity('p'),
      expected: detail,
    },
    {
      name: 'list',
      write: () => postCache.setList(params, [summary], 1),
      read: () => postCache.getList(params),
      expected: { data: [summary], total: 1, fromCache: true },
    },
  ])('serves a cached $name from memory without disk reads', async ({ write, read, expected }) => {
    await write()
    expect(await read()).toEqual(expected)
    expect(idbGet).not.toHaveBeenCalled()
  })

  it('does not extend the detail deadline when a summary is refreshed', async () => {
    await postCache.setPostEntity('p', detail)
    vi.advanceTimersByTime(CACHE_TTL.POST_ENTITY - 1)
    await postCache.setList(params, [summary], 1)

    expect(await postCache.getPostEntity('p')).toEqual(detail)
    vi.advanceTimersByTime(1)
    expect(await postCache.getPostEntity('p')).toEqual(summary)
    expect(await postCache.getList(params)).toMatchObject({ data: [summary] })
  })

  it('does not restore a summary while invalidation is waiting for disk deletion', async () => {
    await postCache.setPostEntity('p', detail)
    await postCache.setList(params, [summary], 1)
    memoryCache.clear()
    const diskRead = Promise.withResolvers<void>()
    const diskDelete = Promise.withResolvers<void>()
    vi.mocked(idbGet).mockImplementation(async (store, key) => {
      const record = records.get(`${store}:${key}`)
      await diskRead.promise
      return record
    })
    vi.mocked(idbDelete).mockImplementation(async (store, key) => {
      await diskDelete.promise
      records.delete(`${store}:${key}`)
    })

    const reading = postCache.getPostEntity('p')
    const deleting = postCache.deletePostEntity('p')
    diskRead.resolve()
    const result = await reading
    diskDelete.resolve()
    await deleting

    expect(result).toBeUndefined()
    expect(await postCache.getPostEntity('p')).toBeUndefined()
  })

  it('drops an in-memory summary if the post is invalidated while its detail read is pending', async () => {
    await postCache.setList(params, [summary], 1)
    const disk = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)

    const reading = postCache.getPostEntity('p')
    await postCache.deletePostEntity('p')
    disk.resolve(undefined)

    expect(await reading).toBeUndefined()
    expect(await postCache.getPostEntity('p')).toBeUndefined()
  })

  it('drops an already-read fallback when all caches are cleared during the detail read', async () => {
    await postCache.setList(params, [summary], 1)
    const disk = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)

    const reading = postCache.getPostEntity('p')
    memoryCache.clear()
    disk.resolve(undefined)

    expect(await reading).toBeUndefined()
  })

  it('prefers details written after the primary read finished while its fallback is pending', async () => {
    const fallback = Promise.withResolvers<unknown>()
    const fallbackStarted = Promise.withResolvers<void>()
    vi.mocked(idbGet).mockImplementation(async (_store, key) => {
      if (key === 'summary:p') {
        fallbackStarted.resolve()
        return fallback.promise
      }
      return undefined
    })

    const reading = postCache.getPostEntity('p')
    await fallbackStarted.promise
    await postCache.setPostEntity('p', detail)
    fallback.resolve({ uuid: 'summary:p', data: summary, cached_at: Date.now() })

    expect(await reading).toEqual(detail)
  })

  it('does not return details that expire while the fallback read is pending', async () => {
    const fallback = Promise.withResolvers<unknown>()
    vi.mocked(idbGet)
      .mockResolvedValueOnce({
        uuid: 'entity:p',
        data: detail,
        cached_at: Date.now() - CACHE_TTL.POST_ENTITY + 1,
      })
      .mockReturnValueOnce(fallback.promise)

    const reading = postCache.getPostEntity('p')
    await vi.advanceTimersByTimeAsync(0)
    expect(memoryCache.getFresh('post_entity:p', CACHE_TTL.POST_ENTITY)).toBeDefined()
    vi.advanceTimersByTime(1)
    fallback.resolve({ uuid: 'summary:p', data: summary, cached_at: Date.now() })

    expect(await reading).toEqual(summary)
  })
})
