import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'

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

  it('preserves detail written after a summary read hits memory', async () => {
    const summary = { id: 'post-1', title: 'Summary title' }
    const detail = { ...summary, media_files: [{ id: 'media-1', file_path: '/video.mp4' }] }
    await postCache.setPostEntity(summary.id, summary)

    const listWrite = postCache.setPostEntities([summary])
    const detailWrite = postCache.setPostEntity(detail.id, detail)
    await Promise.all([listWrite, detailWrite])

    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
    memoryCache.clear()
    expect(await postCache.getPostEntity(detail.id)).toEqual(detail)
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
      const detail = { ...summary, media_files: [{ id: 'media-1', file_path: '/video.mp4' }] }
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
})
