import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { authorCache, type CachedAuthor } from '../authorCache'
import { CACHE_TTL } from '../config'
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
