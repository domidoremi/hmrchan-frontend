import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import type { PostDetailResponse } from '@/api/postService'
import { useCachedPost } from '@/composables/useCachedPosts'
import { CACHE_TTL } from '../config'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'
import { getPublicPostDetail } from '../publicContentCache'

const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn<(store: string, key: string) => Promise<unknown>>(),
  set: vi.fn<(store: string, record: { uuid?: string; cache_key?: string }) => Promise<void>>(),
  delete: vi.fn<(store: string, key: string) => Promise<void>>(),
  prune: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../idb', () => ({
  STORES: { POSTS: 'posts', POST_LISTS: 'post_lists', META: 'meta' },
  idbGet: storage.get,
  idbSet: storage.set,
  idbDelete: storage.delete,
  idbDeleteExpired: vi.fn().mockResolvedValue(0),
  idbPruneByIndex: storage.prune,
}))

vi.mock('@/utils/cache', async () => ({
  postCache: (await import('../postCache')).postCache,
}))

const postId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
const detail: PostDetailResponse = {
  id: postId,
  platform: 'youtube',
  title: 'Saved post',
  view_count: 1,
  like_count: 0,
  comment_count: 0,
  media_count: 1,
  created_at: '2026-12-01T00:00:00Z',
  external_links: [],
}
const params = { limit: 20, cursor: null }

function seedEntity(id: string, data: unknown, tier: 'memory' | 'idb') {
  const record = { uuid: `entity:${id}`, data, cached_at: Date.now() }
  storage.records.set(`posts:entity:${id}`, structuredClone(record))
  if (tier === 'memory') memoryCache.set(`post_entity:${id}`, record, CACHE_TTL.MEMORY)
}

describe('post cache identity and missing details', () => {
  beforeAll(() => {
    memoryCache.stopCleanupTimer()
  })

  beforeEach(() => {
    vi.useFakeTimers()
    memoryCache.clear()
    storage.records.clear()
    storage.get.mockReset().mockImplementation(async (store, key) => {
      const record = storage.records.get(`${store}:${key}`)
      return record === undefined ? undefined : structuredClone(record)
    })
    storage.set.mockReset().mockImplementation(async (store, record) => {
      storage.records.set(`${store}:${record.cache_key ?? record.uuid}`, structuredClone(record))
    })
    storage.delete.mockReset().mockImplementation(async (store, key) => {
      storage.records.delete(`${store}:${key}`)
    })
    storage.prune.mockClear()
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    memoryCache.clear()
  })

  describe.each(['memory', 'idb'] as const)('%s entries', (tier) => {
    it.each([
      { id: 'another-post', media_files: [{ id: 'other-image' }] },
      { id: 'POST-1' },
      { id: 1 },
      { media_files: [{ id: 'unidentified-image' }] },
      { id: 'another-post', uuid: 'post-1' },
      { id: undefined, uuid: 'post-1' },
    ])(
      'treats a cached payload that does not identify its requested post as a miss: %j',
      async (data) => {
        seedEntity('post-1', data, tier)

        expect(await postCache.getPostEntity('post-1')).toBeUndefined()
        expect(memoryCache.get('post_entity:post-1')).toBeUndefined()
        expect(storage.records.has('posts:entity:post-1')).toBe(true)
        expect(storage.delete).not.toHaveBeenCalled()
      }
    )

    it('does not replace a valid entity with another post', async () => {
      await postCache.setPostEntity(postId, detail)
      await postCache.setPostEntity(postId, { ...detail, id: 'another-post' })
      if (tier === 'idb') memoryCache.clear()

      expect(await postCache.getPostEntity(postId)).toEqual(detail)
      expect(storage.set).toHaveBeenCalledTimes(1)
    })

    it('retains legacy uuid-only entries and accepts UUIDv7 case differences', async () => {
      await postCache.setPostEntities([{ uuid: 'post-1' }])
      await postCache.setPostEntity(postId.toUpperCase(), detail)
      if (tier === 'idb') memoryCache.clear()

      expect(await postCache.getPostEntity('post-1')).toEqual({ uuid: 'post-1' })
      expect(await postCache.getPostEntity(postId.toUpperCase())).toEqual(detail)
      expect(await postCache.getPostEntity(postId)).toEqual(detail)
      expect(storage.records.has(`posts:entity:${postId.toUpperCase()}`)).toBe(false)
      expect(storage.records.has(`posts:entity:${postId}`)).toBe(true)
    })

    it('does not fall back to an old non-canonical UUID cache key', async () => {
      seedEntity(postId.toUpperCase(), detail, tier)

      expect(await postCache.getPostEntity(postId.toUpperCase())).toBeUndefined()
      expect(await postCache.getPostEntity(postId)).toBeUndefined()
      expect(storage.get.mock.calls).toEqual([
        ['posts', `entity:${postId}`],
        ['posts', `entity:${postId}`],
      ])
    })

    it('keeps opaque cache keys case-sensitive', async () => {
      await postCache.setPostEntity('post-1', { uuid: 'post-1' })
      await postCache.setPostEntity('POST-1', { uuid: 'POST-1' })
      if (tier === 'idb') memoryCache.clear()
      await postCache.deletePostEntity('POST-1')

      expect(await postCache.getPostEntity('POST-1')).toBeUndefined()
      expect(await postCache.getPostEntity('post-1')).toEqual({ uuid: 'post-1' })
    })

    it('treats a list containing a mismatched entity as a cache miss', async () => {
      await postCache.setList(params, [detail], 1)
      seedEntity(postId, { ...detail, id: 'another-post', uuid: postId }, tier)
      if (tier === 'idb') memoryCache.clear()

      expect(await postCache.getList(params)).toBeUndefined()
      expect(await postCache.getPostEntity(postId)).toBeUndefined()
    })

    it('does not show an unidentified cached gallery when the network is offline', async () => {
      seedEntity(postId, { media_files: [{ id: 'unidentified-image' }] }, tier)
      const offline = new Error('Offline')
      const model = useCachedPost(async () => {
        throw offline
      })

      await expect(model.load(postId)).rejects.toBe(offline)
      expect(model.data.value).toBeNull()
    })

    it('removes a confirmed missing detail so a later 503 cannot restore it', async () => {
      await postCache.setList(params, [detail], 1)
      if (tier === 'idb') memoryCache.clear()
      const missing = new ApiError('Missing', 404, 'NOT_FOUND')
      const unavailable = new ApiError('Unavailable', 503, 'UNAVAILABLE')
      const fresh = { ...detail, title: 'Restored post' }
      const fetcher = vi
        .fn()
        .mockRejectedValueOnce(missing)
        .mockRejectedValueOnce(unavailable)
        .mockResolvedValueOnce(fresh)
      const model = useCachedPost(fetcher)

      await expect(model.load(postId)).rejects.toBe(missing)
      memoryCache.clear()
      await expect(model.load(postId)).rejects.toBe(unavailable)
      expect(await postCache.getPostEntity(postId)).toBeUndefined()
      expect(await postCache.getList(params)).toBeUndefined()

      await expect(model.load(postId)).resolves.toMatchObject({ data: fresh, fromCache: false })
      memoryCache.clear()
      expect(await postCache.getPostEntity(postId)).toEqual(fresh)
    })
  })

  it('recovers a matching disk entry after discarding mismatched memory data', async () => {
    seedEntity(postId, detail, 'idb')
    memoryCache.set(
      `post_entity:${postId}`,
      { uuid: postId, data: { ...detail, id: 'another-post' }, cached_at: Date.now() },
      CACHE_TTL.MEMORY
    )

    expect(await postCache.getPostEntity(postId)).toEqual(detail)
    expect(storage.delete).not.toHaveBeenCalled()
  })

  it.each(['mismatched', 'expired'] as const)(
    'keeps a newer disk write when an older %s read completes',
    async (state) => {
      const response = Promise.withResolvers<unknown>()
      storage.get.mockReturnValueOnce(response.promise)
      const pendingRead = postCache.getPostEntity(postId)
      const oldRecord = {
        uuid: `entity:${postId}`,
        data: state === 'mismatched' ? { ...detail, id: 'another-post' } : detail,
        cached_at: Date.now() - (state === 'expired' ? CACHE_TTL.POST_ENTITY : 0),
      }
      const fresh = { ...detail, title: 'Fresh post' }

      await postCache.setPostEntity(postId, fresh)
      response.resolve(oldRecord)
      await expect(pendingRead).resolves.toBeUndefined()
      memoryCache.clear()

      expect(await postCache.getPostEntity(postId)).toEqual(fresh)
      expect(storage.delete).not.toHaveBeenCalled()
    }
  )

  it.each(['memory', 'idb'] as const)(
    'does not restore lowercase UUID %s cache after an uppercase 404 followed by a lowercase 503',
    async (tier) => {
      await postCache.setPostEntity(postId, detail)
      if (tier === 'idb') memoryCache.clear()
      const missing = new ApiError('Missing', 404, 'NOT_FOUND')
      const unavailable = new ApiError('Unavailable', 503, 'UNAVAILABLE')
      const model = useCachedPost(
        vi.fn().mockRejectedValueOnce(missing).mockRejectedValueOnce(unavailable)
      )

      await expect(model.load(postId.toUpperCase())).rejects.toBe(missing)
      memoryCache.clear()
      await expect(model.load(postId)).rejects.toBe(unavailable)
      expect(await postCache.getPostEntity(postId)).toBeUndefined()
    }
  )

  it('removes details and makes cached lists miss after a public background 404', async () => {
    await postCache.setList(params, [detail], 1)
    const response = Promise.withResolvers<PostDetailResponse>()

    await expect(getPublicPostDetail(postId, () => response.promise)).resolves.toMatchObject({
      data: detail,
      source: 'cache',
    })
    response.reject(new ApiError('Missing', 404, 'NOT_FOUND'))
    await vi.advanceTimersByTimeAsync(0)
    memoryCache.clear()

    expect(await postCache.getPostEntity(postId)).toBeUndefined()
    expect(await postCache.getList(params)).toBeUndefined()
  })

  describe.each(['page', 'public refresh'] as const)('older %s', (source) => {
    async function startOlder(response: Promise<PostDetailResponse>) {
      const fetcher = vi.fn().mockReturnValue(response)
      const pending =
        source === 'page'
          ? useCachedPost(fetcher).load(postId)
          : getPublicPostDetail(postId, fetcher)
      const observed = pending.catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(0)
      expect(fetcher).toHaveBeenCalledOnce()
      return { observed }
    }

    async function fetchNewer(fetcher: () => Promise<PostDetailResponse>) {
      if (source === 'page') {
        await getPublicPostDetail(postId.toUpperCase(), fetcher)
        await vi.advanceTimersByTimeAsync(0)
      } else {
        await useCachedPost(fetcher).load(postId.toUpperCase())
      }
    }

    it.each(['success', '404'] as const)(
      'does not replace or delete a newer cross-path success after a late %s',
      async (outcome) => {
        await postCache.setPostEntity(postId, detail)
        const response = Promise.withResolvers<PostDetailResponse>()
        const { observed } = await startOlder(response.promise)
        const fresh = { ...detail, title: 'Fresh post' }
        await fetchNewer(async () => fresh)

        if (outcome === '404') response.reject(new ApiError('Missing', 404, 'NOT_FOUND'))
        else response.resolve(detail)
        await observed
        await vi.advanceTimersByTimeAsync(0)
        memoryCache.clear()

        expect(await postCache.getPostEntity(postId)).toEqual(fresh)
      }
    )

    it('does not restore a missing detail after the newer cross-path request returns 404', async () => {
      await postCache.setPostEntity(postId, detail)
      const response = Promise.withResolvers<PostDetailResponse>()
      const { observed } = await startOlder(response.promise)
      const missing = new ApiError('Missing', 404, 'NOT_FOUND')
      const newer = fetchNewer(async () => {
        throw missing
      })
      const result = await newer.catch((error: unknown) => error)
      expect(result).toBe(source === 'page' ? undefined : missing)

      response.resolve(detail)
      await observed
      await vi.advanceTimersByTimeAsync(0)
      memoryCache.clear()

      expect(await postCache.getPostEntity(postId)).toBeUndefined()
      const unavailable = new ApiError('Unavailable', 503, 'UNAVAILABLE')
      await expect(
        useCachedPost(async () => {
          throw unavailable
        }).load(postId)
      ).rejects.toBe(unavailable)
    })
  })
})
