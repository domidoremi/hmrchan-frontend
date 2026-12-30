import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ApiError } from '@/api/client/error-mapping'
import { useCachedPost } from '@/composables/useCachedPosts'
import type { PostDetailResponse } from '@/api/postService'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'
import { getPublicPostDetail } from '../publicContentCache'
import { CACHE_TTL, generateCacheKey } from '../config'

vi.mock('@/utils/cache', async () => ({
  postCache: (await import('../postCache')).postCache,
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((complete) => {
    resolve = complete
  })
  return { promise, resolve }
}

const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn<(store: string, key: string) => Promise<unknown>>(),
  set: vi.fn<(store: string, record: { uuid?: string; cache_key?: string }) => Promise<void>>(),
  delete: vi.fn<(store: string, key: string) => Promise<void>>(),
}))

vi.mock('../idb', () => ({
  STORES: { POSTS: 'posts', POST_LISTS: 'post-lists' },
  idbGet: storage.get,
  idbSet: storage.set,
  idbDelete: storage.delete,
  idbMutate: async (store: string, key: string, update: (record: unknown) => unknown) => {
    const path = `${store}/${key}`
    const next = update(storage.records.get(path))
    if (next === undefined) return false
    if (next === null) storage.records.delete(path)
    else storage.records.set(path, structuredClone(next))
    return true
  },
  idbDeleteExpired: vi.fn(),
  idbPruneByIndex: vi.fn(),
}))

describe('postCache', () => {
  beforeAll(() => memoryCache.stopCleanupTimer())

  beforeEach(() => {
    vi.useFakeTimers()
    memoryCache.clear()
    storage.records.clear()
    storage.get.mockReset().mockImplementation(async (store, key) => {
      const record = storage.records.get(`${store}/${key}`)
      return record === undefined ? undefined : structuredClone(record)
    })
    storage.set.mockReset().mockImplementation(async (store, record) => {
      storage.records.set(`${store}/${record.uuid ?? record.cache_key}`, structuredClone(record))
    })
    storage.delete.mockReset().mockImplementation(async (store, key) => {
      storage.records.delete(`${store}/${key}`)
    })
  })

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers()
    memoryCache.clear()
  })

  it.each(['memory', 'idb'])('does not reuse another post’s media from %s', async (tier) => {
    const summary = { id: 'post-1', title: 'Current post' }
    const stale = {
      uuid: 'entity:post-1',
      data: { id: 'post-2', media_files: [{ id: 'other-media' }] },
      cached_at: Date.now(),
    }
    if (tier === 'memory') memoryCache.set('post_entity:post-1', stale, CACHE_TTL.MEMORY)
    else storage.records.set('posts/entity:post-1', stale)

    expect.soft(await postCache.getPostEntity(summary.id)).toBeUndefined()
    await postCache.setList({ limit: 20 }, [summary], 1)
    expect(await postCache.getPostEntity(summary.id)).toEqual(summary)
    memoryCache.clear()
    expect((await postCache.getList({ limit: 20 }))?.data).toEqual([summary])
  })

  describe.each(['memory', 'idb'])('%s post records', (tier) => {
    const now = Date.UTC(2026, 11, 18)

    it.each([now + 1, String(now)])('ignores invalid entity timestamps: %s', async (cached_at) => {
      vi.setSystemTime(now)
      const key = 'post_entity:one'
      const entity = { uuid: 'one', data: { id: 'one', media_files: [{ id: 'old' }] }, cached_at }
      storage.records.set('posts/entity:one', { ...entity, uuid: 'entity:one' })
      if (tier === 'memory') memoryCache.set(key, entity)

      expect(await postCache.getPostEntity('one')).toBeUndefined()
      expect(memoryCache.get(key)).toBeUndefined()
      expect(storage.records.has('posts/entity:one')).toBe(false)
    })

    it.each([
      { cached_at: now + 1 },
      { cached_at: String(now) },
      { cached_at: undefined },
      { cache_key: 'post_list:limit=10' },
      { total: -1 },
      { uuids: 'post-1' },
      { uuids: ['post-1', null] },
      { uuids: ['  '] },
      { uuids: Array<string>(1) },
    ])('discards an invalid post index before any entity reads: %j', async (invalid) => {
      vi.setSystemTime(now)
      const params = { limit: 20 }
      const key = generateCacheKey('post_list', params)
      const list = { cache_key: key, uuids: [], total: 0, cached_at: now, ...invalid }
      storage.records.set(`post-lists/${key}`, list)
      if (tier === 'memory') memoryCache.set(key, list)

      expect(await postCache.getList(params)).toBeUndefined()
      expect(storage.get).not.toHaveBeenCalledWith('posts', expect.anything())
      expect(memoryCache.get(key)).toBeUndefined()
      expect(storage.records.has(`post-lists/${key}`)).toBe(false)
    })
  })

  it('preserves a fresh index written after the stale IndexedDB read started', async () => {
    const params = { limit: 20 }
    const key = generateCacheKey('post_list', params)
    const saved = { id: 'post-1' }
    await postCache.setList(params, [saved], 1)
    memoryCache.clear()
    storage.get.mockResolvedValueOnce({
      cache_key: key,
      cached_at: Date.now() - CACHE_TTL.POST_LIST,
      uuids: [],
      total: 0,
    })

    await postCache.getList(params)
    expect(await postCache.getList(params)).toMatchObject({ data: [saved] })
  })

  it('keeps a valid detail when a mismatched or unidentified write arrives', async () => {
    const detail = { id: 'post-1', title: 'Saved detail' }
    await postCache.setPostEntity(detail.id, detail)
    await postCache.setPostEntity(detail.id, { id: 'post-2' })
    await postCache.setPostEntity(detail.id, { title: 'No ID' })
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    memoryCache.clear()
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
  })

  it('does not replace a valid list or entity with a conflicting summary key', async () => {
    const params = { limit: 20 }
    const saved = { id: 'post-1', title: 'Saved post' }
    await postCache.setList(params, [saved], 1)
    const conflict = { uuid: saved.id, id: 'post-2', title: 'Different post' }
    await postCache.setPostEntities([conflict])
    await postCache.setList(params, [{ id: 'post-3' }, conflict], 2)
    memoryCache.clear()
    expect(await postCache.getPostEntity(saved.id)).toEqual(saved)
    expect(await postCache.getList(params)).toMatchObject({ data: [saved], total: 1 })
  })

  it('accepts legacy uuid entries and UUIDv7 case changes across cache tiers', async () => {
    const legacy = { uuid: 'post-1', title: 'Legacy' }
    const detail = { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a003' }
    await postCache.setPostEntities([legacy])
    await postCache.setPostEntity(detail.id.toUpperCase(), detail)
    memoryCache.clear()
    expect(await postCache.getPostEntity(legacy.uuid)).toEqual(legacy)
    expect(await postCache.getPostEntity(legacy.uuid.toUpperCase())).toBeUndefined()
    expect(await postCache.getPostEntity(detail.id.toUpperCase())).toEqual(detail)
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
  })

  it('merges UUIDv7 summaries with detail without changing row IDs or requested map keys', async () => {
    const detail = { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a003', media_files: [{ id: 'media' }] }
    const summary = { id: detail.id.toUpperCase(), title: 'Latest' }
    await postCache.setPostEntity(detail.id, detail)
    memoryCache.clear()
    await postCache.setList({ limit: 1 }, [summary], 1)
    const merged = { ...detail, ...summary }
    const entities = await postCache.getPostEntities([summary.id, detail.id])
    expect(entities.get(detail.id)).toEqual(merged)
    expect(entities.get(summary.id)).toEqual(merged)
    memoryCache.clear()
    expect((await postCache.getList({ limit: 1 }))?.data).toEqual([merged])
    expect(await postCache.getPostEntity(detail.id)).toEqual(merged)
  })

  it.each(['memory', 'idb'] as const)(
    'keeps complete detail fields when a list updates an entity cached in %s',
    async (tier) => {
      const detail = {
        id: 'post-1',
        title: 'Original title',
        media_files: [{ id: 'media-1', file_path: '/video.mp4' }],
        external_links: [{ platform: 'youtube', url: 'https://example.com/video' }],
        author_other_posts: [{ id: 'post-2' }],
      }
      const summary = { id: detail.id, title: 'Updated title' }
      await postCache.setPostEntity(detail.id, detail)
      if (tier === 'idb') memoryCache.clear()

      await postCache.setList({ limit: 20 }, [summary], 1)

      expect(await postCache.getPostEntity(detail.id)).toEqual({
        ...detail,
        title: 'Updated title',
      })
      memoryCache.clear()
      expect(await postCache.getPostEntity(detail.id)).toEqual({
        ...detail,
        title: 'Updated title',
      })
    }
  )

  it.each(['entity read', 'summary merge'] as const)(
    'does not extend entity freshness after promotion into memory during %s',
    async (operation) => {
      const createdAt = Date.UTC(2026, 11, 21)
      const detail = {
        id: 'near-expiry',
        title: 'Old detail',
        media_files: [{ id: 'old-media', file_path: '/old-video.mp4' }],
      }
      const summary = { id: detail.id, title: 'Current summary' }
      vi.setSystemTime(createdAt)
      await postCache.setPostEntity(detail.id, detail)
      memoryCache.clear()
      vi.setSystemTime(createdAt + CACHE_TTL.POST_ENTITY - 1)

      expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
      expect(memoryCache.get(`post_entity:${detail.id}`)).toBeDefined()
      vi.setSystemTime(createdAt + CACHE_TTL.POST_ENTITY)

      if (operation === 'summary merge') await postCache.setPostEntities([summary])

      const expected = operation === 'summary merge' ? summary : undefined
      expect(await postCache.getPostEntity(detail.id)).toEqual(expected)
      expect(memoryCache.get<{ data: unknown }>(`post_entity:${detail.id}`)?.data).toEqual(expected)
      expect(
        (storage.records.get(`posts/entity:${detail.id}`) as { data: unknown } | undefined)?.data
      ).toEqual(expected)
      expect(await postCache.getPostEntity(detail.id)).toEqual(expected)
      memoryCache.clear()
      expect(await postCache.getPostEntity(detail.id)).toEqual(expected)

      await postCache.setPostEntity(detail.id, summary)
      expect(await postCache.getPostEntity(detail.id)).toEqual(summary)
    }
  )

  it('preserves detail written after a summary read hits memory', async () => {
    const summary = { id: 'post-1', title: 'Summary title' }
    const detail = {
      id: summary.id,
      title: 'Newer detail',
      media_files: [{ id: 'media-1', file_path: '/video.mp4' }],
    }
    await postCache.setPostEntity(summary.id, summary)

    const listWrite = postCache.setPostEntities([summary])
    const detailWrite = postCache.setPostEntity(detail.id, detail)
    await Promise.all([listWrite, detailWrite])

    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    memoryCache.clear()
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
  })

  it('does not let a delayed list index write roll back a newer detail', async () => {
    const summary = { id: 'post-1', title: 'Summary' }
    const detail = { id: summary.id, title: 'Newer detail' }
    const params = { limit: 20 }
    const indexWrite = deferred<void>()
    storage.set.mockImplementationOnce(async (store, record) => {
      await indexWrite.promise
      storage.records.set(`${store}/${record.cache_key}`, structuredClone(record))
    })

    const listWrite = postCache.setList(params, [summary], 1)
    await postCache.setPostEntity(detail.id, detail)
    indexWrite.resolve()
    await listWrite

    expect(await postCache.getList(params)).toMatchObject({ data: [detail] })
    memoryCache.clear()
    expect(await postCache.getList(params)).toMatchObject({ data: [detail] })
  })

  it('keeps a completed list readable while a second list reads the same post', async () => {
    const first = { id: 'post-1', title: 'First list' }
    const second = { id: first.id, title: 'Second list' }
    const pendingRead = deferred<unknown>()
    storage.get.mockResolvedValueOnce(undefined).mockReturnValueOnce(pendingRead.promise)

    const firstWrite = postCache.setList({ limit: 20 }, [first], 1)
    const secondWrite = postCache.setList({ limit: 30 }, [second], 1)
    try {
      await firstWrite
      expect(await postCache.getList({ limit: 20 })).toMatchObject({ data: [first] })
    } finally {
      pendingRead.resolve(undefined)
      await secondWrite
    }
    memoryCache.clear()
    expect(await postCache.getList({ limit: 20 })).toMatchObject({ data: [second] })
  })

  it('preserves fields from the preceding summary when both reads hit memory', async () => {
    const post = { id: 'post-1', title: 'Original' }
    await postCache.setPostEntity(post.id, post)
    const first = { id: post.id, title: 'First', author_name: 'Alice' }
    const second = { id: post.id, title: 'Second' }
    await Promise.all([postCache.setPostEntities([first]), postCache.setPostEntities([second])])
    expect(await postCache.getPostEntity(post.id)).toEqual({ ...first, ...second })
  })

  it('keeps the latest completed summary when a third list is still reading', async () => {
    const first = { id: 'post-1', title: 'First' }
    const second = { id: first.id, title: 'Second' }
    const third = { id: first.id, title: 'Third' }
    const firstRead = deferred<unknown>()
    const thirdRead = deferred<unknown>()
    storage.get
      .mockReturnValueOnce(firstRead.promise)
      .mockResolvedValueOnce(undefined)
      .mockReturnValueOnce(thirdRead.promise)

    const firstWrite = postCache.setPostEntities([first])
    const secondWrite = postCache.setPostEntities([second])
    const thirdWrite = postCache.setPostEntities([third])
    try {
      await secondWrite
      firstRead.resolve(undefined)
      await firstWrite
      expect(await postCache.getPostEntity(first.id)).toEqual(second)
    } finally {
      thirdRead.resolve(undefined)
      await thirdWrite
    }
    memoryCache.clear()
    expect(await postCache.getPostEntity(first.id)).toEqual(third)
  })

  it.each(['delete', 'update'] as const)(
    'discards a pending summary merge after a newer %s of the same post',
    async (operation) => {
      const summary = { id: '0195FE30-6F9D-7F31-9E6F-C9A5C478A003', title: 'Older summary' }
      const newer = { id: summary.id.toLowerCase(), title: 'Newer summary' }
      const pendingRead = deferred<unknown>()
      storage.get.mockReturnValueOnce(pendingRead.promise)
      const merging = postCache.setPostEntities([summary])
      if (operation === 'delete') await postCache.deletePostEntity(newer.id)
      else await postCache.setPostEntities([newer])
      pendingRead.resolve(undefined)
      await merging

      const expected = operation === 'delete' ? undefined : newer
      expect(await postCache.getPostEntity(summary.id)).toEqual(expected)
      memoryCache.clear()
      expect(await postCache.getPostEntity(summary.id)).toEqual(expected)
    }
  )

  it.each(['running', 'queued'])(
    'does not restore an entity while its deletion is %s',
    async (phase) => {
      const removed = { id: 'removed', title: 'Old detail' }
      const other = { id: 'other', title: 'Other detail' }
      const params = { limit: 2 }
      await postCache.setList(params, [removed, other], 2)
      memoryCache.clear()
      const release = deferred<void>()
      if (phase === 'running') {
        storage.delete.mockImplementationOnce(async (store, key) => {
          await release.promise
          storage.records.delete(store + '/' + key)
        })
      } else {
        storage.set.mockReturnValueOnce(release.promise)
      }
      const write = phase === 'queued' ? postCache.setPostEntity(removed.id, removed) : undefined
      const deleting = postCache.deletePostEntity(removed.id)
      try {
        expect.soft(await postCache.getPostEntity(removed.id)).toBeUndefined()
        expect.soft(await postCache.getList(params)).toBeUndefined()
        expect(await postCache.getPostEntity(other.id)).toEqual(other)
      } finally {
        release.resolve()
        await Promise.all([write, deleting])
      }
      expect(storage.records.has('posts/entity:removed')).toBe(false)
      expect(await postCache.getPostEntity(removed.id)).toBeUndefined()
    }
  )

  it('keeps a new detail queued after a pending deletion visible in memory and on disk', async () => {
    const fresh = { id: 'one', title: 'New detail' }
    const release = deferred<void>()
    storage.delete.mockReturnValueOnce(release.promise)
    const deleting = postCache.deletePostEntity(fresh.id)
    const writing = postCache.setPostEntity(fresh.id, fresh)
    try {
      expect(await postCache.getPostEntity(fresh.id)).toEqual(fresh)
    } finally {
      release.resolve()
      await Promise.all([deleting, writing])
    }
    memoryCache.clear()
    expect(await postCache.getPostEntity(fresh.id)).toEqual(fresh)
  })

  it('serializes persistence writes for the same entity key', async () => {
    const firstWrite = deferred<void>()
    const secondWrite = deferred<void>()
    storage.set
      .mockReset()
      .mockImplementationOnce(async (store, record) => {
        await firstWrite.promise
        storage.records.set(`${store}/${record.uuid ?? record.cache_key}`, structuredClone(record))
      })
      .mockImplementationOnce(async (store, record) => {
        await secondWrite.promise
        storage.records.set(`${store}/${record.uuid ?? record.cache_key}`, structuredClone(record))
      })

    const first = postCache.setPostEntity('post-1', { id: 'post-1', title: 'Old' })
    for (let i = 0; i < 4; i++) await Promise.resolve()
    expect(storage.set).toHaveBeenCalledTimes(1)

    const second = postCache.setPostEntity('post-1', { id: 'post-1', title: 'New' })
    for (let i = 0; i < 4; i++) await Promise.resolve()
    expect(storage.set).toHaveBeenCalledTimes(1)

    firstWrite.resolve()
    for (let i = 0; i < 4; i++) await Promise.resolve()
    expect(storage.set).toHaveBeenCalledTimes(2)

    secondWrite.resolve()
    await Promise.all([first, second])

    expect(storage.records.get('posts/entity:post-1')).toMatchObject({ data: { title: 'New' } })
  })

  it.each(['entity read', 'summary merge'] as const)(
    'ignores an older IDB snapshot after detail is written during a pending %s',
    async (operation) => {
      const summary = { id: 'post-1', title: 'Summary title' }
      const detail = {
        id: summary.id,
        title: 'Newer detail',
        media_files: [{ id: 'media-1', file_path: '/video.mp4' }],
      }
      await postCache.setPostEntity(summary.id, summary)
      memoryCache.clear()
      const staleSnapshot = structuredClone(storage.records.get(`posts/entity:${summary.id}`))
      const pendingRead = deferred<unknown>()
      storage.get.mockReturnValueOnce(pendingRead.promise)

      const reading =
        operation === 'entity read'
          ? postCache.getPostEntity(summary.id)
          : postCache.setPostEntities([summary])
      await postCache.setPostEntity(detail.id, detail)
      pendingRead.resolve(staleSnapshot)
      const result = await reading

      expect(result).toEqual(operation === 'entity read' ? detail : undefined)
      expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
      memoryCache.clear()
      expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    }
  )

  it('stores list entities when no detail has been cached', async () => {
    const summary = { id: 'post-1', title: 'List title' }

    await postCache.setList({ limit: 20 }, [summary], 1)

    expect(await postCache.getList({ limit: 20 })).toMatchObject({ data: [summary], total: 1 })
  })

  it.each(['fresh', 'expired', 'missing'] as const)(
    'returns the newer list when a pending IDB read resolves with a %s snapshot',
    async (snapshotState) => {
      const params = { limit: 20 }
      const oldPost = { id: 'old-post', title: 'Old list' }
      const newPost = { id: 'new-post', title: 'New list' }
      const oldMeta = { next_cursor: 'old-cursor', has_more: true }
      const newMeta = { next_cursor: 'new-cursor', has_more: false }
      const cacheKey = generateCacheKey('post_list', params)
      await postCache.setList(params, [oldPost], 10, undefined, oldMeta)
      memoryCache.clear()
      const stored = storage.records.get(`post-lists/${cacheKey}`)
      const snapshot =
        snapshotState === 'missing'
          ? undefined
          : {
              ...(stored as Record<string, unknown>),
              ...(snapshotState === 'expired'
                ? { cached_at: Date.now() - CACHE_TTL.POST_LIST }
                : {}),
            }
      const pendingRead = deferred<unknown>()
      storage.get.mockReturnValueOnce(pendingRead.promise)

      const reading = postCache.getList(params)
      await postCache.setList(params, [newPost], 20, undefined, newMeta)
      pendingRead.resolve(snapshot)

      expect(await reading).toEqual({
        data: [newPost],
        total: 20,
        meta: newMeta,
        fromCache: true,
      })
      memoryCache.clear()
      expect(await postCache.getList(params)).toMatchObject({
        data: [newPost],
        total: 20,
        meta: newMeta,
      })
    }
  )

  it('returns a newer list written while its cached entities are loading', async () => {
    const params = { limit: 20 }
    const oldPost = { id: 'old-post', title: 'Old list' }
    const newPost = { id: 'new-post', title: 'New list' }
    const newMeta = { next_cursor: 'new-cursor', has_more: false }
    await postCache.setList(params, [oldPost], 10, undefined, {
      next_cursor: 'old-cursor',
      has_more: true,
    })
    const oldEntity = storage.records.get(`posts/entity:${oldPost.id}`)
    memoryCache.delete(`post_entity:${oldPost.id}`)
    const pendingEntity = deferred<unknown>()
    storage.get.mockReturnValueOnce(pendingEntity.promise)

    const reading = postCache.getList(params)
    await postCache.setList(params, [newPost], 20, undefined, newMeta)
    pendingEntity.resolve(oldEntity)

    expect(await reading).toEqual({
      data: [newPost],
      total: 20,
      meta: newMeta,
      fromCache: true,
    })
  })

  describe('detail refreshes across prefetch and foreground loads', () => {
    const cached: PostDetailResponse = {
      id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10',
      platform: 'youtube',
      title: 'Cached',
      view_count: 1,
      like_count: 0,
      comment_count: 0,
      media_count: 1,
      created_at: '2026-12-01T00:00:00.000Z',
      external_links: [],
    }

    it.each(['empty', 'cached'] as const)(
      'returns fresh detail before persistence and ignores a late write failure (%s cache)',
      async (initial) => {
        if (initial === 'cached') await postCache.setPostEntity(cached.id, cached)
        const write = Promise.withResolvers<void>()
        storage.set.mockReturnValueOnce(write.promise)
        const freshPost = { ...cached, title: 'Latest title' }
        const onUpdate = vi.fn()
        const onStale = vi.fn()
        const model = useCachedPost(async () => freshPost, { onUpdate, onStale })
        const received = vi.fn()
        const loading = model.load(cached.id).then(received)
        try {
          await flushPromises()
          expect(storage.set).toHaveBeenLastCalledWith(
            'posts',
            expect.objectContaining({ data: freshPost })
          )
          expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
          expect(received).toHaveBeenCalledWith(
            expect.objectContaining({ data: freshPost, fromCache: false })
          )
          expect(model.state.value).toMatchObject({ loading: false, revalidating: false })
          expect(onUpdate).toHaveBeenCalledOnce()
        } finally {
          write.reject(new Error('Delayed persistence failed'))
          await loading
          await flushPromises()
        }
        expect(onStale).not.toHaveBeenCalled()
        expect(onUpdate).toHaveBeenCalledOnce()
        expect(model.data.value).toEqual(freshPost)
        expect(model.state.value).toMatchObject({ source: 'network', error: null })
      }
    )

    it.each(['success', 'failure'] as const)(
      'keeps the cache after a newer foreground request ends in %s',
      async (outcome) => {
        await postCache.setPostEntity(cached.id, cached)
        const older = deferred<PostDetailResponse>()
        const olderPost = { ...cached, title: 'Older prefetch' }
        const freshPost = { ...cached, title: 'Newer foreground' }
        const prefetch = vi.fn().mockReturnValueOnce(older.promise)
        await getPublicPostDetail(cached.id, prefetch)
        expect(prefetch).toHaveBeenCalledTimes(1)

        const fetch = vi.fn<() => Promise<PostDetailResponse>>()
        if (outcome === 'success') fetch.mockResolvedValue(freshPost)
        else fetch.mockRejectedValue(new Error('Offline'))
        const model = useCachedPost(fetch)
        const expected = outcome === 'success' ? freshPost : cached
        try {
          await expect(model.load(cached.id)).resolves.toMatchObject({
            data: expected,
            fromCache: outcome === 'failure',
          })
          expect(model.state.value.error).toBeNull()
        } finally {
          older.resolve(olderPost)
          await flushPromises()
        }

        expect(model.data.value).toEqual(expected)
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
      }
    )

    it('invalidates case variants of an in-flight load without rewriting the request ID', async () => {
      const response = deferred<PostDetailResponse>()
      const fetcher = vi.fn(() => response.promise)
      const model = useCachedPost(fetcher)
      const loading = model.load(cached.id.toUpperCase())
      await flushPromises()
      await model.invalidate(cached.id)
      response.resolve(cached)
      await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(cached.id.toUpperCase())
      expect(model.data.value).toBeNull()
      expect(await postCache.getPostEntity(cached.id.toUpperCase())).toBeUndefined()
    })

    it('keeps newer prefetch data across UUIDv7 aliases when the first cache read finishes late', async () => {
      const read = deferred<unknown>()
      const latest = { ...cached, title: 'Latest' }
      storage.get.mockReturnValueOnce(read.promise)
      const fetcher = vi.fn(async () => cached)
      const earlier = getPublicPostDetail(cached.id.toUpperCase(), fetcher, {
        waitForRefresh: true,
      })
      const newer = await getPublicPostDetail(cached.id, async () => latest)
      read.resolve(undefined)
      const older = await earlier
      expect(fetcher).toHaveBeenCalledExactlyOnceWith(cached.id.toUpperCase(), {})
      expect(older.key).toBe(newer.key)
      memoryCache.clear()
      expect(await postCache.getPostEntity(cached.id.toUpperCase())).toEqual(latest)
    })

    it.each([401, 403])('clears the displayed post after access loss (%i)', async (status) => {
      await postCache.setPostEntity(cached.id, cached)
      const pending = Promise.withResolvers<PostDetailResponse>()
      const model = useCachedPost(() => pending.promise, { shouldUseStaleOnError: () => true })
      const loading = model.load(cached.id)
      await flushPromises()
      expect(model.data.value).toEqual(cached)
      const denied = new ApiError('Denied', status)
      pending.reject(denied)
      await expect(loading).rejects.toBe(denied)
      expect(model.data.value).toBeNull()
      expect(model.state.value).toMatchObject({ source: null, error: denied, revalidating: false })
    })

    describe.each([
      ['foreground', cached.id],
      ['prefetch', cached.id],
      ['foreground', cached.id.toUpperCase()],
      ['prefetch', cached.id.toUpperCase()],
    ])('%s detail removal for %s', (source, id) => {
      const refresh = (fetcher: () => Promise<PostDetailResponse>, signal?: AbortSignal) => {
        const config = signal ? { signal } : {}
        return source === 'foreground'
          ? useCachedPost(fetcher).load(id, config)
          : getPublicPostDetail(id, fetcher, { ...config, waitForRefresh: true })
      }

      it.each([401, 403, 404, 410])(
        'does not reuse a withdrawn detail (%i) offline',
        async (status) => {
          await postCache.setPostEntity(cached.id, cached)
          const removed = new ApiError('Removed', status)
          const unavailable = new ApiError('Unavailable', 503)
          await expect
            .soft(
              refresh(async () => {
                throw removed
              })
            )
            .rejects.toBe(removed)
          await flushPromises()
          expect.soft(await postCache.getPostEntity(cached.id)).toBeUndefined()
          memoryCache.clear()
          await expect(
            useCachedPost(async () => {
              throw unavailable
            }).load(cached.id)
          ).rejects.toBe(unavailable)
          expect(storage.records.has('posts/entity:' + cached.id)).toBe(false)
        }
      )

      it.each(['superseded', 'aborted'])('ignores a late removal when %s', async (reason) => {
        await postCache.setPostEntity(cached.id, cached)
        const delayed = Promise.withResolvers<PostDetailResponse>()
        const controller = new AbortController()
        const pending = refresh(() => delayed.promise, controller.signal)
        await flushPromises()
        const newer = { ...cached, title: 'Updated' }
        if (reason === 'aborted') controller.abort()
        else if (source === 'foreground') {
          await getPublicPostDetail(cached.id, async () => newer, { waitForRefresh: true })
        } else {
          await useCachedPost(async () => newer).load(cached.id)
        }
        delayed.reject(new ApiError('Old response', 404))
        await Promise.allSettled([pending])
        await flushPromises()
        const expected = reason === 'aborted' ? cached : newer
        expect(await postCache.getPostEntity(id)).toEqual(expected)
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toEqual(expected)
      })
    })

    it('keeps a newer prefetch cached when an older foreground request finishes', async () => {
      await postCache.setPostEntity(cached.id, cached)
      const older = deferred<PostDetailResponse>()
      const olderPost = { ...cached, title: 'Older foreground' }
      const freshPost = { ...cached, title: 'Newer prefetch' }
      const fetch = vi.fn().mockReturnValueOnce(older.promise)
      const model = useCachedPost<PostDetailResponse>(fetch)
      const loading = model.load(cached.id)
      await flushPromises()
      expect(fetch).toHaveBeenCalledTimes(1)
      try {
        await getPublicPostDetail(cached.id, async () => freshPost)
        await flushPromises()
        expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
      } finally {
        older.resolve(olderPost)
        await expect(loading).resolves.toMatchObject({ data: olderPost, fromCache: false })
      }

      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
      memoryCache.clear()
      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
    })

    it.each(['prefetch', 'foreground'] as const)(
      'does not restore a deleted entity when an older %s completes',
      async (source) => {
        await postCache.setPostEntity(cached.id, cached)
        const older = deferred<PostDetailResponse>()
        const loading =
          source === 'prefetch'
            ? getPublicPostDetail(cached.id, () => older.promise)
            : useCachedPost(() => older.promise).load(cached.id)
        await flushPromises()
        try {
          await postCache.deletePostEntity(cached.id)
        } finally {
          older.resolve({ ...cached, title: 'Deleted response' })
          await loading
          await flushPromises()
        }

        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
      }
    )

    it.each(['prefetch', 'foreground'] as const)(
      'does not restore a deleted entity after a pending %s cache read completes',
      async (source) => {
        await postCache.setPostEntity(cached.id, cached)
        memoryCache.clear()
        const snapshot = structuredClone(storage.records.get(`posts/entity:${cached.id}`))
        const pendingRead = deferred<unknown>()
        const pendingResponse = deferred<PostDetailResponse>()
        storage.get.mockReturnValueOnce(pendingRead.promise)
        const fetch = vi.fn().mockReturnValueOnce(pendingResponse.promise)
        const loading =
          source === 'prefetch'
            ? getPublicPostDetail(cached.id, fetch)
            : useCachedPost<PostDetailResponse>(fetch).load(cached.id)
        await flushPromises()
        expect(fetch).not.toHaveBeenCalled()

        try {
          await postCache.deletePostEntity(cached.id)
          expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
        } finally {
          pendingRead.resolve(snapshot)
          await flushPromises()
          pendingResponse.resolve({ ...cached, title: 'Deleted response' })
          await loading
          await flushPromises()
        }

        expect(fetch).toHaveBeenCalledTimes(1)
        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
        memoryCache.clear()
        expect(await postCache.getPostEntity(cached.id)).toBeUndefined()
      }
    )

    it('does not supersede a prefetch when reading without revalidation', async () => {
      await postCache.setPostEntity(cached.id, cached)
      const response = deferred<PostDetailResponse>()
      const freshPost = { ...cached, title: 'Prefetched detail' }
      await getPublicPostDetail(cached.id, () => response.promise)
      const fetch = vi.fn<() => Promise<PostDetailResponse>>()
      const model = useCachedPost(fetch, { revalidate: false })
      try {
        await expect(model.load(cached.id)).resolves.toMatchObject({
          data: cached,
          fromCache: true,
        })
        expect(fetch).not.toHaveBeenCalled()
      } finally {
        response.resolve(freshPost)
        await flushPromises()
      }

      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
      memoryCache.clear()
      expect(await postCache.getPostEntity(cached.id)).toEqual(freshPost)
    })
  })
})
