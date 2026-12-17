import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { authorCache, type CachedAuthor, type CachedAuthorList } from '../authorCache'
import { CACHE_TTL, generateCacheKey } from '../config'
import { idbDelete, idbGet } from '../idb'
import { memoryCache } from '../memoryCache'

vi.mock('../idb', () => ({
  STORES: { META: 'meta' },
  idbGet: vi.fn(),
  idbSet: vi.fn(),
  idbDelete: vi.fn(),
  idbPruneByIndex: vi.fn(),
}))

beforeAll(() => memoryCache.stopCleanupTimer())

afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  memoryCache.clear()
  vi.clearAllMocks()
})

it.each([1, CACHE_TTL.AUTHOR_DETAIL])(
  'preserves a concurrent author update after a read aged %i ms',
  async (age) => {
    vi.useFakeTimers()
    const read = Promise.withResolvers<CachedAuthor>()
    vi.mocked(idbGet).mockReturnValueOnce(read.promise)
    const pending = authorCache.getAuthor('one')
    const fresh = { display_name: 'Current' }
    await authorCache.setAuthor('one', fresh)
    read.resolve({ id: 'one', data: { display_name: 'Older' }, cached_at: Date.now() - age })

    expect((await pending)?.data).toEqual(fresh)
    expect((await authorCache.getAuthor('one'))?.data).toEqual(fresh)
    expect(idbDelete).not.toHaveBeenCalled()
  }
)

it.each([1, CACHE_TTL.AUTHOR_LIST])(
  'preserves a concurrent author list update after a read aged %i ms',
  async (age) => {
    vi.useFakeTimers()
    const params = { cursor: null, limit: 20 }
    const read = Promise.withResolvers<CachedAuthorList>()
    vi.mocked(idbGet).mockReturnValueOnce(read.promise)
    const pending = authorCache.getList(params)
    const fresh = {
      data: [{ id: 'new-author', display_name: 'Current' }],
      total: 42,
      meta: { next_cursor: 'new-cursor', has_more: true },
    }
    await authorCache.setList(params, fresh.data, fresh.total, undefined, fresh.meta)
    read.resolve({
      cache_key: generateCacheKey('author_list', params),
      data: [{ id: 'old-author', display_name: 'Older' }],
      total: 1,
      meta: { next_cursor: null, has_more: false },
      cached_at: Date.now() - age,
    })

    expect(await pending).toMatchObject(fresh)
    expect(await authorCache.getList(params)).toMatchObject(fresh)
    expect(idbDelete).not.toHaveBeenCalled()
  }
)
