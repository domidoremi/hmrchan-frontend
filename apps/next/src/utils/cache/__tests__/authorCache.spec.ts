import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { authorCache, type CachedAuthor, type CachedAuthorList } from '../authorCache'
import { CACHE_TTL, generateCacheKey } from '../config'
import { idbDelete, idbGet, idbMutate, idbSet } from '../idb'
import { memoryCache } from '../memoryCache'

vi.mock('../idb', () => ({
  STORES: { META: 'meta' },
  idbGet: vi.fn(),
  idbSet: vi.fn(async () => undefined),
  idbDelete: vi.fn(async () => undefined),
  idbMutate: vi.fn(),
  idbPruneByIndex: vi.fn(),
}))

beforeAll(() => memoryCache.stopCleanupTimer())

afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  memoryCache.clear()
  vi.clearAllMocks()
})

it.each([
  { id: 'other', data: { id: 'one' } },
  { id: 'one', data: { id: 'other' } },
  { id: 'one', data: { id: null } },
])('does not promote a mismatched stored profile: %j', async (record) => {
  vi.useFakeTimers()
  vi.mocked(idbGet).mockResolvedValueOnce({ ...record, cached_at: Date.now() })
  expect(await authorCache.getAuthor('one')).toBeUndefined()
  expect(memoryCache.get('author:one')).toBeUndefined()
})

it('keeps an existing author when a write identifies a different author', async () => {
  vi.useFakeTimers()
  const id = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
  const profile = { id: id.toUpperCase(), display_name: 'Current' }
  await authorCache.setAuthor(id, profile)
  await authorCache.setAuthor(id, { id: 'other', display_name: 'Unrelated' })

  expect((await authorCache.getAuthor(id))?.data).toEqual(profile)
  expect(idbSet).toHaveBeenCalledOnce()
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
    expect(idbMutate).not.toHaveBeenCalled()
  }
)

it('does not restore a removed author when an earlier storage read finishes late', async () => {
  vi.useFakeTimers()
  const stored = Promise.withResolvers<CachedAuthor>()
  vi.mocked(idbGet).mockReturnValueOnce(stored.promise)
  const pending = authorCache.getAuthor('one')
  await authorCache.deleteAuthor('one')
  stored.resolve({ id: 'one', data: { display_name: 'Removed' }, cached_at: Date.now() })

  expect(await pending).toBeUndefined()
  expect(memoryCache.get('author:one')).toBeUndefined()
})

it('does not restore a removed author before deletion completes or block other profiles', async () => {
  vi.useFakeTimers()
  const removal = Promise.withResolvers<void>()
  vi.mocked(idbDelete).mockReturnValueOnce(removal.promise)
  vi.mocked(idbGet).mockImplementation(async (_, key) => {
    const id = key === 'author:one' ? 'one' : 'two'
    return { id, data: { id }, cached_at: Date.now() }
  })
  const deleting = authorCache.deleteAuthor('one')
  try {
    expect.soft(await authorCache.getAuthor('one')).toBeUndefined()
    expect((await authorCache.getAuthor('two'))?.data).toEqual({ id: 'two' })
  } finally {
    removal.resolve()
    await deleting
    vi.mocked(idbGet).mockReset()
  }
  expect(await authorCache.getAuthor('one')).toBeUndefined()
})

it.each(['success', 'failure'] as const)(
  'keeps a newer author after an earlier deletion finishes with %s',
  async (outcome) => {
    vi.useFakeTimers()
    const removal = Promise.withResolvers<void>()
    let stored: unknown
    vi.mocked(idbDelete).mockImplementationOnce(async () => {
      await removal.promise
      stored = undefined
    })
    vi.mocked(idbSet).mockImplementationOnce(async (_, record) => {
      stored = record
    })
    const deleting = authorCache.deleteAuthor('one')
    const current = { id: 'one', display_name: 'Current' }
    const writing = authorCache.setAuthor('one', current)
    try {
      expect((await authorCache.getAuthor('one'))?.data).toEqual(current)
    } finally {
      if (outcome === 'success') removal.resolve()
      else removal.reject(new Error('Delete failed'))
      await Promise.allSettled([deleting, writing])
    }
    await writing
    memoryCache.clear()
    vi.mocked(idbGet).mockResolvedValueOnce(stored)
    expect((await authorCache.getAuthor('one'))?.data).toEqual(current)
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
    expect(idbMutate).not.toHaveBeenCalled()
  }
)
