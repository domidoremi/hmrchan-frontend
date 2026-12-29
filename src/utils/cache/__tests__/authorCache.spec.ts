import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { authorCache } from '../authorCache'
import { CACHE_TTL } from '../config'
import { memoryCache } from '../memoryCache'

const storage = vi.hoisted(() => ({
  get: vi.fn<() => Promise<unknown>>(),
  delete: vi.fn(),
}))

vi.mock('../idb', () => ({
  STORES: { META: 'meta' },
  idbGet: storage.get,
  idbSet: vi.fn(),
  idbDelete: storage.delete,
  idbPruneByIndex: vi.fn(),
}))

beforeAll(() => memoryCache.stopCleanupTimer())
beforeEach(() => {
  vi.useFakeTimers()
  storage.get.mockReset()
  storage.delete.mockClear()
})
afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  memoryCache.clear()
})

const params = { limit: 24 }
const author = { id: 'one', username: 'current' }

describe.each([
  {
    name: 'profile',
    ttl: CACHE_TTL.AUTHOR_DETAIL,
    data: author,
    read: () => authorCache.getAuthor(author.id),
    write: () => authorCache.setAuthor(author.id, author),
  },
  {
    name: 'directory',
    ttl: CACHE_TTL.AUTHOR_LIST,
    data: [author],
    read: () => authorCache.getList(params),
    write: () => authorCache.setList(params, [author], 1),
  },
])('$name cache', ({ ttl, data, read, write }) => {
  it.each(['fresh', 'expired'] as const)(
    'keeps the online update when an earlier %s disk record arrives late',
    async (state) => {
      const disk = Promise.withResolvers<unknown>()
      storage.get.mockReturnValueOnce(disk.promise)
      const pending = read()
      await write()
      disk.resolve({ cached_at: Date.now() - (state === 'fresh' ? 1000 : ttl), data: 'old' })
      const result = await pending
      expect(storage.delete).not.toHaveBeenCalled()
      expect(result?.data).toEqual(data)
      expect((await read())?.data).toEqual(data)
      expect(storage.get).toHaveBeenCalledOnce()
    }
  )

  it('does not extend the lifetime of a disk record by moving it into memory', async () => {
    storage.get.mockResolvedValue({ cached_at: Date.now() - ttl + 1, data })
    expect((await read())?.data).toEqual(data)
    vi.advanceTimersByTime(1)
    expect(await read()).toBeUndefined()
  })
})
