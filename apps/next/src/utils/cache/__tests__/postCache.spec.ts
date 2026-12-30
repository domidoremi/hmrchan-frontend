import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  shouldUseStalePostDetailOnError,
  useCachedPost,
  useCachedPostList,
} from '@/composables/useCachedPosts'
import { ApiError } from '@/api/client'
import { getPublicPostDetail } from '../publicContentCache'
import { CACHE_TTL, generateCacheKey } from '../config'
import { idbClear, idbDelete, idbGet, idbMutate, idbSet, STORES } from '../idb'
import { memoryCache } from '../memoryCache'
import { postCache, type CachedPostEntity, type CachedPostList } from '../postCache'

vi.mock('../idb', async () => ({
  STORES: (await import('../idbSchema')).STORES,
  idbGet: vi.fn(),
  idbSet: vi.fn(),
  idbMutate: vi.fn(),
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
    vi.mocked(idbMutate).mockImplementation(async (store, key, mutate) => {
      const storedKey = `${store}:${key}`
      const update = mutate(records.get(storedKey))
      if (update === undefined) return false
      if (update === null) return records.delete(storedKey)
      records.set(storedKey, update)
      return true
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

    const seedOldRecord = (key: string, data: unknown) => {
      const record = { uuid: key, data, cached_at: Date.now() }
      records.set(`${STORES.POSTS}:${key}`, record)
      memoryCache.set(`post_${key}`, record)
      readFromDisk()
    }

    it('uses only the matching summary when the stored gallery belongs to a different post', async () => {
      await postCache.setList(params, [summary], 1)
      seedOldRecord('entity:p', { ...detail, id: 'other' })
      const onCached = vi.fn()
      const { load, data } = useCachedPost(vi.fn().mockRejectedValue(new Error('Offline')))

      await expect(load('p', undefined, onCached)).resolves.toMatchObject({
        data: summary,
        fromCache: true,
      })
      expect(onCached).toHaveBeenCalledExactlyOnceWith(summary)
      expect(data.value).toEqual(summary)
      expect(await postCache.getPostEntity('p')).toEqual(summary)
    })

    it('does not show a mismatched summary in a cached list or a preview', async () => {
      await postCache.setList(params, [summary], 1)
      seedOldRecord('summary:p', { ...summary, uuid: 'p', id: 'other' })

      expect(await postCache.getList(params)).toBeUndefined()
      expect(await postCache.getPostEntity('p')).toBeUndefined()
    })

    it('does not restore an unidentified gallery when the network is offline', async () => {
      seedOldRecord('entity:p', { media_files: detail.media_files })
      const onCached = vi.fn()
      const { load, data } = useCachedPost(vi.fn().mockRejectedValue(new Error('Offline')))

      await expect(load('p', undefined, onCached)).rejects.toThrow('Offline')
      expect(onCached).not.toHaveBeenCalled()
      expect(data.value).toBeNull()
    })

    it('does not overwrite a valid gallery with a different post', async () => {
      await postCache.setPostEntity('p', detail)
      await postCache.setPostEntity('p', { ...detail, id: 'P' })
      readFromDisk()

      expect(await postCache.getPostEntity('p')).toEqual(detail)
    })

    it('keeps legacy uuid-only entries and matching UUIDv7 details readable', async () => {
      const id = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
      await postCache.setPostEntities([{ uuid: 'p' }])
      await postCache.setPostEntity(id.toUpperCase(), { id })
      readFromDisk()

      expect(await postCache.getPostEntity('p')).toEqual({ uuid: 'p' })
      expect(await postCache.getPostEntity(id.toUpperCase())).toEqual({ id })
    })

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

    it('does not restore a gallery offline after its detail request confirms it is missing', async () => {
      await postCache.setPostEntity('p', detail)
      await postCache.setList(params, [summary], 1)
      readFromDisk()
      const missing = new ApiError('Post not found', 404, 'NOT_FOUND')
      const unavailable = new ApiError('Service unavailable', 503, 'UNAVAILABLE')
      const fetchPost = vi.fn().mockRejectedValueOnce(missing).mockRejectedValueOnce(unavailable)
      const { load } = useCachedPost(fetchPost, {
        shouldUseStaleOnError: shouldUseStalePostDetailOnError,
      })

      await expect(load('p')).rejects.toBe(missing)
      readFromDisk()
      const onCached = vi.fn()
      await expect(load('p', undefined, onCached)).rejects.toBe(unavailable)
      expect(onCached).not.toHaveBeenCalled()
      expect(await postCache.getPostEntity('p')).toBeUndefined()
      expect(await postCache.getList(params)).toBeUndefined()
    })

    it('removes cached details and summaries when a background prefetch confirms a missing post', async () => {
      await postCache.setPostEntity('p', detail)
      await postCache.setList(params, [summary], 1)
      readFromDisk()
      const missing = new ApiError('Post not found', 404, 'NOT_FOUND')
      const fetchPost = vi.fn().mockRejectedValue(missing)

      await expect(getPublicPostDetail('p', fetchPost)).resolves.toMatchObject({
        data: detail,
        source: 'cache',
      })
      await vi.waitFor(() => expect(idbDelete).toHaveBeenCalledTimes(2))
      readFromDisk()

      expect(await postCache.getPostEntity('p')).toBeUndefined()
      expect(await postCache.getList(params)).toBeUndefined()
    })

    it.each(['page', 'prefetch'])(
      'keeps a newer successful detail after an older %s request returns 404',
      async (source) => {
        await postCache.setPostEntity('p', detail)
        readFromDisk()
        const response = Promise.withResolvers<typeof detail>()
        const fetchPost = vi.fn().mockReturnValue(response.promise)
        const older =
          source === 'page'
            ? useCachedPost(fetchPost, {
                shouldUseStaleOnError: shouldUseStalePostDetailOnError,
              }).load('p')
            : getPublicPostDetail('p', fetchPost)
        const observed = older.catch(() => undefined)
        await vi.waitFor(() => expect(fetchPost).toHaveBeenCalledOnce())
        const fresh = { ...detail, title: 'Restored post' }
        await useCachedPost(async () => fresh).load('p')

        response.reject(new ApiError('Post not found', 404, 'NOT_FOUND'))
        await observed
        await vi.advanceTimersByTimeAsync(0)
        readFromDisk()

        expect(await postCache.getPostEntity('p')).toEqual(fresh)
      }
    )

    it.each(['page', 'prefetch'])(
      'does not restore a missing gallery when an older %s request succeeds late',
      async (source) => {
        await postCache.setPostEntity('p', detail)
        readFromDisk()
        const response = Promise.withResolvers<typeof detail>()
        const fetchPost = vi.fn().mockReturnValue(response.promise)
        const older =
          source === 'page'
            ? useCachedPost(fetchPost).load('p')
            : getPublicPostDetail('p', fetchPost)
        await vi.waitFor(() => expect(fetchPost).toHaveBeenCalledOnce())
        const missing = new ApiError('Post not found', 404, 'NOT_FOUND')
        await expect(
          useCachedPost(async () => {
            throw missing
          }).load('p')
        ).rejects.toBe(missing)

        response.resolve(detail)
        await older
        await vi.advanceTimersByTimeAsync(0)
        readFromDisk()

        expect(await postCache.getPostEntity('p')).toBeUndefined()
        const unavailable = new ApiError('Service unavailable', 503, 'UNAVAILABLE')
        await expect(
          useCachedPost(async () => {
            throw unavailable
          }).load('p')
        ).rejects.toBe(unavailable)
      }
    )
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

  it.each(['detail', 'summary'] as const)(
    'does not restore a %s read started while disk deletion is pending',
    async (scope) => {
      await postCache.setPostEntity('p', detail)
      await postCache.setList(params, [summary], 1)
      const diskDelete = Promise.withResolvers<void>()
      vi.mocked(idbDelete).mockImplementation(async (store, key) => {
        await diskDelete.promise
        records.delete(`${store}:${key}`)
      })

      const deleting = postCache.deletePostEntity('p')
      let duringDeletion: unknown
      let listDuringDeletion: unknown
      try {
        duringDeletion = await postCache.getPostEntity('p', scope)
        listDuringDeletion = await postCache.getList(params)
      } finally {
        diskDelete.resolve()
        await deleting
      }

      expect(duringDeletion).toBeUndefined()
      expect(listDuringDeletion).toBeUndefined()
      expect(await postCache.getPostEntity('p', scope)).toBeUndefined()
    }
  )

  it('keeps other posts readable and allows new entries after deletion completes', async () => {
    const other = { id: 'other', title: 'Another post' }
    await postCache.setPostEntity('p', detail)
    await postCache.setPostEntity('other', other)
    const diskDelete = Promise.withResolvers<void>()
    vi.mocked(idbDelete).mockImplementation(async (store, key) => {
      await diskDelete.promise
      records.delete(`${store}:${key}`)
    })

    const deleting = postCache.deletePostEntity('p')
    try {
      expect(await postCache.getPostEntity('other')).toEqual(other)
      expect(await postCache.getPostEntity('p')).toBeUndefined()
    } finally {
      diskDelete.resolve()
      await deleting
    }

    const fresh = { ...detail, title: 'Fresh detail' }
    await postCache.setPostEntity('p', fresh)
    expect(await postCache.getPostEntity('p')).toEqual(fresh)
  })

  it.each([0, 1] as const)(
    'keeps reads paused across serialized overlapping deletions (first gate: %i)',
    async (firstCompletion) => {
      await postCache.setPostEntity('p', detail)
      const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const
      let calls = 0
      vi.mocked(idbDelete).mockImplementation(async (store, key) => {
        const gate = gates[calls++ < 2 ? 0 : 1]
        await gate.promise
        records.delete(`${store}:${key}`)
      })

      const deletions = [postCache.deletePostEntity('p'), postCache.deletePostEntity('p')] as const
      try {
        gates[firstCompletion].resolve()
        if (firstCompletion === 0) await deletions[0]
        else await vi.advanceTimersByTimeAsync(0)
        vi.mocked(idbGet).mockClear()
        expect(await postCache.getPostEntity('p')).toBeUndefined()
        expect(idbGet).not.toHaveBeenCalled()
      } finally {
        gates.forEach((gate) => gate.resolve())
        await Promise.all(deletions)
      }

      await postCache.setPostEntity('p', detail)
      expect(await postCache.getPostEntity('p')).toEqual(detail)
    }
  )

  it('allows reads again after disk deletion rejects', async () => {
    await postCache.setPostEntity('p', detail)
    const error = new Error('Disk deletion failed')
    vi.mocked(idbDelete).mockRejectedValueOnce(error)

    await expect(postCache.deletePostEntity('p')).rejects.toBe(error)

    expect(await postCache.getPostEntity('p')).toEqual(detail)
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
