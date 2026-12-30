import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
