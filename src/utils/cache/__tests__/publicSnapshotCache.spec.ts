import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_TTL, UUIDV7_CUTOVER_EPOCH, generateCacheKey } from '../config'
import { memoryCache } from '../memoryCache'
import {
  deletePublicSnapshot,
  getPublicSnapshot,
  setPublicSnapshot,
  type PublicSnapshotRecord,
} from '../publicSnapshotCache'

const storage = vi.hoisted(() => ({
  records: new Map<string, unknown>(),
  get: vi.fn<(store: string, key: string) => Promise<unknown>>(),
  set: vi.fn<(store: string, record: { key: string }) => Promise<void>>(),
  delete: vi.fn<(store: string, key: string) => Promise<void>>(),
  prune: vi.fn(),
}))

vi.mock('../idb', () => ({
  STORES: { META: 'meta' },
  idbGet: storage.get,
  idbSet: storage.set,
  idbDelete: storage.delete,
  idbPruneByIndex: storage.prune,
}))

interface Snapshot {
  items: { title: string }[]
}

const scope = 'journal'
const params = { page: 1 }
const now = Date.UTC(2026, 11, 8, 12)
const ttl = 60_000

function snapshotKey(snapshotParams: object = params): string {
  return generateCacheKey(`public_snapshot:${UUIDV7_CUTOVER_EPOCH}:${scope}`, snapshotParams)
}

function seedSnapshot(age: number, tier: 'memory' | 'idb'): PublicSnapshotRecord<Snapshot> {
  const record = {
    key: snapshotKey(),
    scope,
    params: { ...params },
    data: { items: [{ title: 'Saved event' }] },
    cached_at: now - age,
  }
  storage.records.set(record.key, structuredClone(record))
  if (tier === 'memory') {
    memoryCache.set(record.key, record, CACHE_TTL.MEMORY_EXTENDED)
  }
  return record
}

describe('publicSnapshotCache', () => {
  beforeAll(() => {
    memoryCache.stopCleanupTimer()
  })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(now)
    memoryCache.clear()
    storage.records.clear()
    storage.get.mockReset().mockImplementation(async (_store, key) => {
      const record = storage.records.get(key)
      return record === undefined ? undefined : structuredClone(record)
    })
    storage.set.mockReset().mockImplementation(async (_store, record) => {
      storage.records.set(record.key, structuredClone(record))
    })
    storage.delete.mockReset().mockImplementation(async (_store, key) => {
      storage.records.delete(key)
    })
    storage.prune.mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    memoryCache.clear()
  })

  describe.each(['memory', 'idb'] as const)('%s snapshots', (tier) => {
    it.each([undefined, NaN, Infinity, String(now), now + 1])(
      'ignores an invalid snapshot timestamp: %s',
      async (cached_at) => {
        const record = { key: snapshotKey(), scope, params, data: { items: [] }, cached_at }
        storage.records.set(record.key, record)
        if (tier === 'memory') memoryCache.set(record.key, record, CACHE_TTL.MEMORY_EXTENDED)

        expect(await getPublicSnapshot(scope, params)).toBeUndefined()
        expect(memoryCache.get(record.key)).toEqual(tier === 'idb' ? undefined : record)
      }
    )

    it.each([
      { age: ttl - 1, fresh: true },
      { age: ttl, fresh: false },
      { age: ttl + 1, fresh: false },
    ])('accepts age $age only while below the requested TTL', async ({ age, fresh }) => {
      const record = seedSnapshot(age, tier)

      const result = await getPublicSnapshot<Snapshot>(scope, params, ttl)

      expect(result).toEqual(fresh ? record.data : undefined)
    })

    it('treats a zero TTL as expired even for a just-written snapshot', async () => {
      seedSnapshot(0, tier)

      expect(await getPublicSnapshot(scope, params, 0)).toBeUndefined()
    })

    it('preserves a snapshot for readers whose TTL still accepts its original age', async () => {
      const record = seedSnapshot(ttl, tier)

      const shortLived = await getPublicSnapshot(scope, params, ttl)
      const retained = await getPublicSnapshot<Snapshot>(scope, params)

      expect({ shortLived, retained, persisted: storage.records.get(record.key) }).toEqual({
        shortLived: undefined,
        retained: record.data,
        persisted: record,
      })
      expect(storage.delete).not.toHaveBeenCalled()
    })

    it('returns independent nested data on each read', async () => {
      const record = seedSnapshot(0, tier)

      const first = await getPublicSnapshot<Snapshot>(scope, params)
      first!.items[0]!.title = 'Changed by caller'

      expect(await getPublicSnapshot(scope, params)).toEqual(record.data)
      expect(storage.records.get(record.key)).toEqual(record)
    })
  })

  it('expires the default seven-day snapshot after promotion to five-minute memory', async () => {
    const record = seedSnapshot(CACHE_TTL.PUBLIC_SNAPSHOT - 1, 'idb')

    expect(await getPublicSnapshot(scope, params)).toEqual(record.data)
    vi.setSystemTime(now + 1)

    expect(await getPublicSnapshot(scope, params)).toBeUndefined()
  })

  it('keeps persistent snapshots usable after the five-minute memory residence ends', async () => {
    await setPublicSnapshot(scope, params, { items: [{ title: 'Saved event' }] })
    vi.setSystemTime(now + CACHE_TTL.MEMORY_EXTENDED + 1)

    expect(await getPublicSnapshot(scope, params)).toEqual({
      items: [{ title: 'Saved event' }],
    })
    expect(storage.get).toHaveBeenCalledWith('meta', snapshotKey())
  })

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

  it('prefers a concurrent write over an older pending persistent read', async () => {
    const oldRecord = seedSnapshot(1_000, 'idb')
    let completeRead!: (record: PublicSnapshotRecord<Snapshot>) => void
    storage.get.mockImplementationOnce(
      () =>
        new Promise<PublicSnapshotRecord<Snapshot>>((resolve) => {
          completeRead = resolve
        })
    )

    const pendingRead = getPublicSnapshot<Snapshot>(scope, params)
    const freshData = { items: [{ title: 'New event' }] }
    await setPublicSnapshot(scope, params, freshData)
    completeRead(oldRecord)

    expect(await pendingRead).toEqual(freshData)
    expect(await getPublicSnapshot(scope, params)).toEqual(freshData)
  })

  it.each(['delete', 'evict newer write'])(
    'does not revive a pending read after %s',
    async (action) => {
      const oldRecord = seedSnapshot(1_000, 'idb')
      const read = Promise.withResolvers<PublicSnapshotRecord<Snapshot>>()
      storage.get.mockReturnValueOnce(read.promise)

      const pendingRead = getPublicSnapshot<Snapshot>(scope, params)
      const fresh = { items: [{ title: 'New event' }] }
      if (action === 'delete') await deletePublicSnapshot(scope, params)
      else {
        await setPublicSnapshot(scope, params, fresh)
        memoryCache.clear()
      }
      read.resolve(oldRecord)

      expect(await pendingRead).toBeUndefined()
      expect(memoryCache.get(snapshotKey())).toBeUndefined()
      expect(await getPublicSnapshot(scope, params)).toEqual(
        action === 'delete' ? undefined : fresh
      )
    }
  )

  it('skips only the key being deleted and resumes reads if deletion fails', async () => {
    const record = seedSnapshot(0, 'idb')
    const deletion = Promise.withResolvers<void>()
    storage.delete.mockReturnValueOnce(deletion.promise)
    const pendingDelete = deletePublicSnapshot(scope, params)

    expect(await getPublicSnapshot(scope, params)).toBeUndefined()
    expect(storage.get).not.toHaveBeenCalled()
    await getPublicSnapshot(scope, { page: 2 })
    expect(storage.get).toHaveBeenCalledWith('meta', snapshotKey({ page: 2 }))

    deletion.reject(new Error('Delete failed'))
    await expect(pendingDelete).rejects.toThrow('Delete failed')
    expect(await getPublicSnapshot(scope, params)).toEqual(record.data)
  })

  it('clones the caller data and parameters before storing a snapshot', async () => {
    const inputParams = { filter: { type: 'event' } }
    const data = { items: [{ title: 'Saved event' }] }
    const key = snapshotKey(inputParams)
    await setPublicSnapshot(scope, inputParams, data)

    data.items[0]!.title = 'Changed by caller'
    inputParams.filter.type = 'discussion'

    expect(await getPublicSnapshot(scope, { filter: { type: 'event' } })).toEqual({
      items: [{ title: 'Saved event' }],
    })
    expect(storage.records.get(key)).toMatchObject({
      params: { filter: { type: 'event' } },
      data: { items: [{ title: 'Saved event' }] },
    })
    expect(memoryCache.get<PublicSnapshotRecord<Snapshot>>(key)?.params).toEqual({
      filter: { type: 'event' },
    })
  })

  it('explicitly deletes a snapshot from memory and persistence', async () => {
    await setPublicSnapshot(scope, params, { items: [{ title: 'Saved event' }] })

    await deletePublicSnapshot(scope, params)

    expect(await getPublicSnapshot(scope, params)).toBeUndefined()
    expect(storage.records.has(snapshotKey())).toBe(false)
    expect(storage.delete).toHaveBeenCalledWith('meta', snapshotKey())
  })
})
