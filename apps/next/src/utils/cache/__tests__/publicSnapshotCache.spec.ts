import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL } from '../config'
import { idbDelete, idbGet, idbSet } from '../idb'
import { memoryCache } from '../memoryCache'
import { deletePublicSnapshot, getPublicSnapshot, setPublicSnapshot } from '../publicSnapshotCache'

vi.mock('../idb', () => ({
  STORES: { META: 'meta' },
  idbGet: vi.fn(async () => undefined),
  idbSet: vi.fn(),
  idbDelete: vi.fn(),
  idbPruneByIndex: vi.fn(),
}))

describe('public snapshots', () => {
  const scope = 'calendar'
  const params = { month: 3 }
  const original = { events: ['first'] }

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

  it('keeps snapshots separate when a query contains parameter delimiters', async () => {
    const literalQuery = { q: 'spring&sort=new' }
    const separateParams = { q: 'spring', sort: 'new' }
    await setPublicSnapshot('search', literalQuery, { items: ['literal query'] })
    await setPublicSnapshot('search', separateParams, { items: ['sorted query'] })

    expect(await getPublicSnapshot('search', literalQuery)).toEqual({ items: ['literal query'] })
    expect(await getPublicSnapshot('search', separateParams)).toEqual({ items: ['sorted query'] })
  })

  it('distinguishes a confirmed absence from a cache miss until the snapshot expires', async () => {
    const detail = { id: 'event-1' }
    await setPublicSnapshot('schedule/detail', detail, null)
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeNull()
    memoryCache.clear()
    vi.mocked(idbGet).mockResolvedValue(vi.mocked(idbSet).mock.lastCall?.[1])
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeNull()
    vi.advanceTimersByTime(CACHE_TTL.PUBLIC_SNAPSHOT)
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeUndefined()
  })

  it('expires a snapshot at its original deadline after loading it into memory', async () => {
    vi.mocked(idbGet).mockResolvedValue({
      data: original,
      cached_at: Date.now() - CACHE_TTL.PUBLIC_SNAPSHOT + 1,
    })

    expect(await getPublicSnapshot(scope, params)).toEqual(original)
    vi.advanceTimersByTime(1)
    expect(await getPublicSnapshot(scope, params)).toBeUndefined()
    expect(idbDelete).not.toHaveBeenCalled()
  })

  it('applies the requested lifetime without removing data usable by other readers', async () => {
    vi.mocked(idbGet).mockResolvedValue({ data: original, cached_at: Date.now() - 1000 })
    expect(await getPublicSnapshot(scope, params, 1000)).toBeUndefined()
    expect(idbDelete).not.toHaveBeenCalled()

    const first = await getPublicSnapshot<typeof original>(scope, params)
    expect(first).toEqual(original)
    first?.events.push('local change')
    expect(await getPublicSnapshot(scope, params, 1000)).toBeUndefined()
    expect(await getPublicSnapshot(scope, params)).toEqual({ events: ['first'] })
  })

  it('stops serving a cached snapshot after the system clock moves backwards', async () => {
    const writtenAt = Date.now()
    await setPublicSnapshot(scope, params, original)
    vi.mocked(idbGet).mockResolvedValue({ data: original, cached_at: writtenAt })
    vi.setSystemTime(writtenAt - 1000)

    expect(await getPublicSnapshot(scope, params)).toBeUndefined()
    expect(idbDelete).not.toHaveBeenCalled()
  })

  it.each([
    ['future', (): number => Date.now() + 1000],
    ['infinite', () => Infinity],
    ['numeric text', () => String(Date.now())],
    ['missing', (): null => null],
  ] as const)(
    'ignores a persisted snapshot with a %s timestamp and can reload it',
    async (_, time) => {
      vi.mocked(idbGet)
        .mockResolvedValueOnce({ data: original, cached_at: time() })
        .mockResolvedValueOnce({ data: original, cached_at: Date.now() })

      expect(await getPublicSnapshot(scope, params)).toBeUndefined()
      expect(await getPublicSnapshot(scope, params)).toEqual(original)
      expect(idbGet).toHaveBeenCalledTimes(2)
      expect(idbDelete).not.toHaveBeenCalled()
    }
  )

  it('keeps a newer write when a prior disk read finishes late', async () => {
    const diskRead = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(diskRead.promise)
    const reading = getPublicSnapshot(scope, params)
    const latest = { events: ['second'] }
    await setPublicSnapshot(scope, params, latest)
    diskRead.resolve({ data: original, cached_at: Date.now() })

    expect(await reading).toEqual(latest)
    expect(await getPublicSnapshot(scope, params)).toEqual(latest)
  })

  it('shares an in-flight read while honoring each caller’s lifetime', async () => {
    const diskRead = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(diskRead.promise)
    const short = getPublicSnapshot(scope, params, 1000)
    const normal = getPublicSnapshot(scope, params)
    diskRead.resolve({ data: original, cached_at: Date.now() - 1000 })

    expect(await short).toBeUndefined()
    expect(await normal).toEqual(original)
    expect(idbGet).toHaveBeenCalledTimes(1)
  })

  it('releases a failed read so a later lookup can retry', async () => {
    vi.mocked(idbGet)
      .mockRejectedValueOnce(new Error('read failed'))
      .mockResolvedValueOnce({ data: original, cached_at: Date.now() })

    await expect(getPublicSnapshot(scope, params)).rejects.toThrow('read failed')
    expect(await getPublicSnapshot(scope, params)).toEqual(original)
  })

  it('does not let a cleared read detach the next read of the same key', async () => {
    const first = Promise.withResolvers<unknown>()
    const second = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const cleared = getPublicSnapshot(scope, params)
    memoryCache.clear()
    const reading = getPublicSnapshot(scope, params)
    first.resolve({ data: original, cached_at: Date.now() })
    expect(await cleared).toBeUndefined()

    const latest = { events: ['new'] }
    second.resolve({ data: latest, cached_at: Date.now() })
    expect(await reading).toEqual(latest)
    expect(await getPublicSnapshot(scope, params)).toEqual(latest)
    expect(idbGet).toHaveBeenCalledTimes(2)
  })

  it('does not restore a deleted snapshot from an earlier disk read', async () => {
    const diskRead = Promise.withResolvers<unknown>()
    vi.mocked(idbGet).mockReturnValueOnce(diskRead.promise)
    const reading = getPublicSnapshot(scope, params)
    await deletePublicSnapshot(scope, params)
    diskRead.resolve({ data: original, cached_at: Date.now() })

    expect(await reading).toBeUndefined()
    expect(await getPublicSnapshot(scope, params)).toBeUndefined()
  })
})

const cachedAt = Date.UTC(2026, 11, 1)
const shortTtl = 1000
const scope = 'journal'
const params = { limit: 20 }
const snapshot = { items: [{ id: 'entry-1', title: 'Journal entry' }] }
const sources = ['hot memory', 'IDB'] as const

const idbRecords = new Map<IDBValidKey, unknown>()
const idbRead = vi.mocked(idbGet)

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
    vi.mocked(idbSet)
      .mockReset()
      .mockImplementation(async (_store, record) => {
        idbRecords.set((record as { key: string }).key, structuredClone(record))
      })
    vi.mocked(idbDelete)
      .mockReset()
      .mockImplementation(async (_store, key) => {
        idbRecords.delete(key)
      })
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

  it('distinguishes confirmed absence from a cache miss until the snapshot expires', async () => {
    const detail = { id: 'event-1' }
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeUndefined()

    await setPublicSnapshot('schedule/detail', detail, null)
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeNull()
    memoryCache.clear()
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeNull()

    vi.advanceTimersByTime(CACHE_TTL.PUBLIC_SNAPSHOT - 1)
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeNull()
    vi.advanceTimersByTime(1)
    expect(await getPublicSnapshot('schedule/detail', detail)).toBeUndefined()
  })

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
