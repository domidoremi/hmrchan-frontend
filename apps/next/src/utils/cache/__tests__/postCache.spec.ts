import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'

const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn<(store: string, key: string) => Promise<unknown>>(),
  set: vi.fn<(store: string, record: { uuid?: string; cache_key?: string }) => Promise<void>>(),
}))

vi.mock('../idb', () => ({
  STORES: { POSTS: 'posts', POST_LISTS: 'post-lists' },
  idbGet: storage.get,
  idbSet: storage.set,
  idbDelete: vi.fn(),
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
  })

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers()
    memoryCache.clear()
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

  it('stores list entities when no detail has been cached', async () => {
    const summary = { id: 'post-1', title: 'List title' } as Parameters<
      typeof postCache.setList
    >[1][number]

    await postCache.setList({ limit: 20 }, [summary], 1)

    expect(await postCache.getList({ limit: 20 })).toMatchObject({ data: [summary], total: 1 })
  })
})
