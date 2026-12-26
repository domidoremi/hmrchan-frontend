import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL } from '../config'
import { memoryCache } from '../memoryCache'
import { deletePublicSnapshot, getPublicSnapshot, setPublicSnapshot } from '../publicSnapshotCache'

const { idbRecords, idbRead } = vi.hoisted(() => ({
  idbRecords: new Map<string, unknown>(),
  idbRead: vi.fn<(store: string, key: string) => Promise<unknown>>(),
}))

vi.mock('../idb', async () => ({
  STORES: (await import('../idbSchema')).STORES,
  idbGet: idbRead,
  idbSet: vi.fn(async (_store: string, record: { key: string }) => {
    idbRecords.set(record.key, structuredClone(record))
  }),
  idbDelete: vi.fn(async (_store: string, key: string) => {
    idbRecords.delete(key)
  }),
  idbPruneByIndex: vi.fn(async () => 0),
}))

const cachedAt = Date.UTC(2026, 11, 1)
const shortTtl = 1000
const scope = 'journal'
const params = { limit: 20 }
const snapshot = { items: [{ id: 'entry-1', title: 'Journal entry' }] }
const sources = ['hot memory', 'IDB'] as const

describe('publicSnapshotCache', () => {
  beforeAll(() => {
    memoryCache.stopCleanupTimer()
  })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(cachedAt)
    vi.clearAllMocks()
    memoryCache.clear()
    idbRecords.clear()
    idbRead.mockReset().mockImplementation(async (_store, key) => {
      const record = idbRecords.get(key)
      return record === undefined ? undefined : structuredClone(record)
    })
  })

  afterEach(async () => {
    await vi.runOnlyPendingTimersAsync()
    vi.useRealTimers()
    memoryCache.clear()
  })

  describe.each(sources)('%s TTL boundary', (source) => {
    it.each([undefined, NaN, Infinity, String(cachedAt), cachedAt + 1])(
      'ignores an invalid snapshot timestamp: %s',
      async (cached_at) => {
        await setPublicSnapshot(scope, params, snapshot)
        const [key] = idbRecords.keys()
        if (!key) throw new Error('Missing snapshot key')
        const record = { key, scope, params, data: snapshot, cached_at }
        idbRecords.set(key, record)
        if (source === 'IDB') memoryCache.clear()
        else memoryCache.set(key, record, CACHE_TTL.MEMORY_EXTENDED)

        expect(await getPublicSnapshot(scope, params)).toBeUndefined()
        expect(memoryCache.get(key)).toEqual(source === 'IDB' ? undefined : record)
      }
    )

    it.each([shortTtl - 1, shortTtl, shortTtl + 1])(
      'accepts only snapshot ages below the caller TTL (age: %i ms)',
      async (age) => {
        await setPublicSnapshot(scope, params, snapshot)
        if (source === 'IDB') memoryCache.clear()

        vi.setSystemTime(cachedAt + age)

        const result = await getPublicSnapshot(scope, params, shortTtl)

        expect(result).toEqual(age < shortTtl ? snapshot : undefined)
      }
    )
  })

  it.each([0, 1])(
    'does not extend an IDB snapshot lifetime when hydrated just before default expiry (offset: %i ms)',
    async (offset) => {
      await setPublicSnapshot(scope, params, snapshot)
      memoryCache.clear()
      vi.setSystemTime(cachedAt + CACHE_TTL.PUBLIC_SNAPSHOT - 1)

      expect(await getPublicSnapshot(scope, params)).toEqual(snapshot)

      vi.setSystemTime(cachedAt + CACHE_TTL.PUBLIC_SNAPSHOT + offset)

      expect(await getPublicSnapshot(scope, params)).toBeUndefined()
    }
  )

  it('preserves a concurrent write while an older IDB read is pending', async () => {
    await setPublicSnapshot(scope, params, snapshot)
    memoryCache.clear()
    let completeRead!: () => void
    const pendingIdbRead = new Promise<void>((resolve) => {
      completeRead = resolve
    })
    idbRead.mockImplementationOnce(async (_store, key) => {
      const record = structuredClone(idbRecords.get(key))
      await pendingIdbRead
      return record
    })

    const pendingRead = getPublicSnapshot(scope, params)
    vi.setSystemTime(cachedAt + shortTtl)
    const freshSnapshot = { items: [{ id: 'entry-1', title: 'Updated journal entry' }] }
    await setPublicSnapshot(scope, params, freshSnapshot)
    completeRead()

    expect(await pendingRead).toEqual(freshSnapshot)
    expect(await getPublicSnapshot(scope, params)).toEqual(freshSnapshot)
  })

  it.each(['delete', 'evict newer write'])(
    'does not revive a pending read after %s',
    async (action) => {
      await setPublicSnapshot(scope, params, snapshot)
      memoryCache.clear()
      const read = Promise.withResolvers<void>()
      idbRead.mockImplementationOnce(async (_store, key) => {
        const record = structuredClone(idbRecords.get(key))
        await read.promise
        return record
      })

      const pendingRead = getPublicSnapshot(scope, params)
      const fresh = { items: [{ id: 'entry-1', title: 'New event' }] }
      if (action === 'delete') await deletePublicSnapshot(scope, params)
      else {
        await setPublicSnapshot(scope, params, fresh)
        memoryCache.clear()
      }
      read.resolve()

      expect(await pendingRead).toBeUndefined()
      expect(memoryCache.size()).toBe(0)
      expect(await getPublicSnapshot(scope, params)).toEqual(
        action === 'delete' ? undefined : fresh
      )
    }
  )

  it('reloads an unexpired IDB snapshot after the five-minute memory residence ends', async () => {
    await setPublicSnapshot(scope, params, snapshot)
    vi.setSystemTime(cachedAt + CACHE_TTL.MEMORY_EXTENDED + 1)

    expect(await getPublicSnapshot(scope, params)).toEqual(snapshot)
    expect(idbRead).toHaveBeenCalledTimes(1)
    expect(await getPublicSnapshot(scope, params)).toEqual(snapshot)
    expect(idbRead).toHaveBeenCalledTimes(1)
  })

  it.each(sources)(
    'preserves a shared snapshot after a shorter caller TTL misses from %s',
    async (source) => {
      await setPublicSnapshot(scope, params, snapshot)
      if (source === 'IDB') memoryCache.clear()
      vi.setSystemTime(cachedAt + shortTtl)

      const shortTtlResult = await getPublicSnapshot(scope, params, shortTtl)
      const defaultTtlResult = await getPublicSnapshot(scope, params)

      expect(shortTtlResult).toBeUndefined()
      expect(defaultTtlResult).toEqual(snapshot)
    }
  )

  it.each(sources)('isolates fresh snapshot input and returned data from %s', async (source) => {
    const data = {
      post: { title: 'Original title', tags: ['journal'] },
      pagination: { cursor: 'next-page' },
    }
    const expected = structuredClone(data)
    await setPublicSnapshot(scope, params, data)

    data.post.title = 'Changed input'
    data.post.tags.push('changed-input')
    data.pagination.cursor = 'changed-input'
    if (source === 'IDB') memoryCache.clear()

    const firstRead = await getPublicSnapshot<typeof data>(scope, params)
    expect(firstRead).toEqual(expected)

    firstRead!.post.title = 'Changed return value'
    firstRead!.post.tags.push('changed-return')
    firstRead!.pagination.cursor = 'changed-return'

    expect(await getPublicSnapshot(scope, params)).toEqual(expected)
    memoryCache.clear()
    expect(await getPublicSnapshot(scope, params)).toEqual(expected)
  })
})
