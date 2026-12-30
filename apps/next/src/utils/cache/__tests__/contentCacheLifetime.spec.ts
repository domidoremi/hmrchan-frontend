import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authorCache } from '../authorCache'
import { CACHE_TTL, generateCacheKey } from '../config'
import { idbDelete, idbGet } from '../idb'
import { memoryCache } from '../memoryCache'
import { postCache } from '../postCache'

vi.mock('../idb', async () => ({
  STORES: (await import('../idbSchema')).STORES,
  idbGet: vi.fn(async () => undefined),
  idbSet: vi.fn(async () => undefined),
  idbDelete: vi.fn(async () => undefined),
  idbPruneByIndex: vi.fn(async () => 0),
  idbMutate: vi.fn(async () => false),
}))

describe('content cache lifetime', () => {
  const params = { limit: 10 }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-10T00:00:00Z'))
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    vi.resetAllMocks()
    memoryCache.clear()
  })

  afterAll(() => memoryCache.stopCleanupTimer())

  it.each([
    {
      name: 'author',
      ttl: CACHE_TTL.AUTHOR_DETAIL,
      record: { id: 'a', data: { name: 'author' } },
      read: () => authorCache.getAuthor('a'),
    },
    {
      name: 'author list',
      ttl: CACHE_TTL.AUTHOR_LIST,
      record: {
        cache_key: generateCacheKey('author_list', { limit: 10 }),
        data: [{ id: 'a' }],
        total: 1,
      },
      read: () => authorCache.getList(params),
    },
    {
      name: 'post',
      ttl: CACHE_TTL.POST_ENTITY,
      record: { uuid: 'entity:p', data: { id: 'p', title: 'post' } },
      read: () => postCache.getPostEntity('p'),
    },
    {
      name: 'post list',
      ttl: CACHE_TTL.POST_LIST,
      record: { cache_key: generateCacheKey('post_list', { limit: 10 }), uuids: [], total: 0 },
      read: () => postCache.getList(params),
    },
  ])('honors the original $name deadline after a disk read', async ({ ttl, record, read }) => {
    vi.mocked(idbGet).mockResolvedValue({ ...record, cached_at: Date.now() - ttl + 1 })
    expect(await read()).toBeDefined()
    vi.advanceTimersByTime(1)
    expect(await read()).toBeUndefined()
    expect(idbDelete).not.toHaveBeenCalled()
  })

  it('keeps an author update made while a previous read was pending', async () => {
    const disk = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)
    const reading = authorCache.getAuthor('a')
    await authorCache.setAuthor('a', { id: 'a', name: 'new' })
    disk.resolve({ id: 'a', data: { id: 'a', name: 'old' }, cached_at: Date.now() })

    expect((await reading)?.data).toEqual({ id: 'a', name: 'new' })
    expect((await authorCache.getAuthor('a'))?.data).toEqual({ id: 'a', name: 'new' })
  })

  it('drops an in-flight list read when its prefix is cleared', async () => {
    const disk = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)
    const reading = authorCache.getList(params)
    await authorCache.clearLists()
    disk.resolve({ data: ['old'], total: 1, cached_at: Date.now() })

    expect(await reading).toBeUndefined()
  })

  it('does not delete a newly written post list when the previous list has expired', async () => {
    const disk = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)
    const reading = postCache.getList(params)
    const posts = [{ id: 'b' }, { id: 'a' }]
    const meta = { next_cursor: 'next', has_more: true }
    await postCache.setList(params, posts, 2, undefined, meta)
    disk.resolve({ uuids: ['old'], total: 1, cached_at: Date.now() - CACHE_TTL.POST_LIST })

    expect(await reading).toEqual({ data: posts, total: 2, fromCache: true, meta })
    expect(idbDelete).not.toHaveBeenCalled()
  })

  it('does not repopulate a deleted post from a delayed disk read', async () => {
    const disk = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(disk.promise)
    const reading = postCache.getPostEntity('p')
    await postCache.deletePostEntity('p')
    disk.resolve({ uuid: 'entity:p', data: { id: 'p', title: 'old' }, cached_at: Date.now() })

    expect(await reading).toBeUndefined()
    expect(await postCache.getPostEntity('p')).toBeUndefined()
  })
})
