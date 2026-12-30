import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureViewRecordScope,
  cleanupViewRecords,
  hasViewedPost,
  invalidateViewRecords,
  isViewRecordScopeCurrent,
  markPostAsViewed,
} from '../viewRecords'

interface StoredViewRecord {
  key: string
  postId: string
  viewedAt: number
}

const storage = vi.hoisted(() => ({
  records: new Map<string, StoredViewRecord>(),
  get: vi.fn<(store: string, key: IDBValidKey) => Promise<StoredViewRecord | undefined>>(),
  set: vi.fn<(store: string, record: StoredViewRecord) => Promise<void>>(),
  getAllKeys: vi.fn<(store: string) => Promise<IDBValidKey[]>>(),
  deleteMany: vi.fn<(store: string, keys: IDBValidKey[]) => Promise<void>>(),
  getAll: vi.fn<(store: string) => Promise<StoredViewRecord[]>>(),
  mutate:
    vi.fn<
      (
        store: string,
        key: IDBValidKey,
        update: (value: StoredViewRecord | undefined) => StoredViewRecord | null | undefined
      ) => Promise<boolean>
    >(),
}))

vi.mock('../idb', () => ({
  STORES: { META: 'meta' },
  idbGet: storage.get,
  idbSet: storage.set,
  idbGetAllKeys: storage.getAllKeys,
  idbDeleteMany: storage.deleteMany,
  idbGetAll: storage.getAll,
  idbMutate: storage.mutate,
}))

function record(key: string, age = 0): StoredViewRecord {
  return { key, postId: 'post-1', viewedAt: Date.now() - age }
}

describe('viewRecords', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 9))
    storage.records.clear()
    storage.get.mockImplementation(async (_store, key) => storage.records.get(String(key)))
    storage.set.mockImplementation(async (_store, value) => {
      storage.records.set(value.key, value)
    })
    storage.getAllKeys.mockImplementation(async () => [...storage.records.keys()])
    storage.deleteMany.mockImplementation(async (_store, keys) => {
      for (const key of keys) storage.records.delete(String(key))
    })
    storage.getAll.mockImplementation(async () => [...storage.records.values()])
    storage.mutate.mockImplementation(async (_store, key, update) => {
      const next = update(storage.records.get(String(key)))
      if (next === undefined) return false
      if (next === null) storage.records.delete(String(key))
      else storage.records.set(String(key), next)
      return true
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('preserves the marker shape and seven-day expiration boundary', async () => {
    const scope = captureViewRecordScope('user-a')
    await markPostAsViewed(scope, 'post-1', () => true)

    expect(storage.records.get('viewed:user-a:post-1')).toEqual({
      key: 'viewed:user-a:post-1',
      postId: 'post-1',
      viewedAt: Date.now(),
    })
    storage.records.set('viewed:user-a:post-1', record('viewed:user-a:post-1', 7 * 86400000))
    expect(await hasViewedPost(scope, 'post-1')).toBe(true)
    storage.records.set('viewed:user-a:post-1', record('viewed:user-a:post-1', 7 * 86400000 + 1))
    expect(await hasViewedPost(scope, 'post-1')).toBe(false)
    expect(await hasViewedPost(scope, 'missing')).toBe(false)
  })

  it('invalidates synchronously and deletes only exact owner prefixes', async () => {
    const scope = captureViewRecordScope('user-a')
    const otherScope = captureViewRecordScope('user-b')
    const keys = [
      'viewed:user-a:post-1',
      'viewed:user-a:post-2',
      'viewed:user-b:post-1',
      'viewed:user-a-extra:post-1',
      'viewed:legacy-post',
      'other-metadata',
    ]
    for (const key of keys) storage.records.set(key, record(key))
    storage.getAllKeys.mockResolvedValueOnce([...keys, 1, ['other', 'key']])

    const pending = invalidateViewRecords('user-a')
    const currentScope = captureViewRecordScope('user-a')
    expect(isViewRecordScopeCurrent(scope)).toBe(false)
    expect(currentScope.generation).toBe(scope.generation + 1)
    expect(isViewRecordScopeCurrent(otherScope)).toBe(true)
    await pending
    await flushPromises()

    expect([...storage.records.keys()]).toEqual(keys.slice(2))
    expect(storage.deleteMany).toHaveBeenCalledExactlyOnceWith('meta', keys.slice(0, 2))
    expect(isViewRecordScopeCurrent(scope)).toBe(false)
    expect(captureViewRecordScope('user-a')).toEqual(currentScope)
  })

  it('finishes an active write before deletion and queues new reads and writes behind deletion', async () => {
    const write = Promise.withResolvers<void>()
    const deletion = Promise.withResolvers<void>()
    const scope = captureViewRecordScope('user-a')
    storage.set.mockImplementationOnce(async (_store, value) => {
      await write.promise
      storage.records.set(value.key, value)
    })
    storage.deleteMany.mockImplementationOnce(async (_store, keys) => {
      await deletion.promise
      for (const key of keys) storage.records.delete(String(key))
    })

    const previousWrite = markPostAsViewed(scope, 'post-1', () => true)
    await flushPromises()
    const clearing = invalidateViewRecords('user-a')
    const currentScope = captureViewRecordScope('user-a')
    const currentRead = hasViewedPost(currentScope, 'post-1')
    const currentWrite = markPostAsViewed(currentScope, 'post-1', () => true)
    expect(storage.getAllKeys).not.toHaveBeenCalled()

    write.resolve()
    await flushPromises()
    expect(storage.deleteMany).toHaveBeenCalledExactlyOnceWith('meta', ['viewed:user-a:post-1'])
    expect(storage.get).not.toHaveBeenCalled()
    expect(storage.set).toHaveBeenCalledTimes(1)

    deletion.resolve()
    expect(await currentRead).toBe(false)
    await Promise.all([previousWrite, clearing, currentWrite])
    expect(storage.records.has('viewed:user-a:post-1')).toBe(true)
    expect(storage.set).toHaveBeenCalledTimes(2)
  })

  it('ignores an invalidated pending read and skips queued old reads and writes', async () => {
    const read = Promise.withResolvers<StoredViewRecord | undefined>()
    const scope = captureViewRecordScope('user-a')
    storage.get.mockReturnValueOnce(read.promise)
    const pendingRead = hasViewedPost(scope, 'post-1')
    await flushPromises()
    const queuedRead = hasViewedPost(scope, 'post-2')
    const queuedWrite = markPostAsViewed(scope, 'post-3', () => true)
    const clearing = invalidateViewRecords('user-a')

    read.resolve(record('viewed:user-a:post-1'))
    expect(await pendingRead).toBe(false)
    expect(await queuedRead).toBe(false)
    await Promise.all([queuedWrite, clearing])

    expect(storage.get).toHaveBeenCalledTimes(1)
    expect(storage.set).not.toHaveBeenCalled()
  })

  it('checks the session callback when a queued write starts', async () => {
    const read = Promise.withResolvers<StoredViewRecord | undefined>()
    const scope = captureViewRecordScope('user-a')
    let current = true
    storage.get.mockReturnValueOnce(read.promise)
    const pendingRead = hasViewedPost(scope, 'post-1')
    await flushPromises()
    const pendingWrite = markPostAsViewed(scope, 'post-2', () => current)
    current = false
    read.resolve(undefined)
    await Promise.all([pendingRead, pendingWrite])

    expect(storage.set).not.toHaveBeenCalled()
  })

  it('keeps a different owner independent while a write is blocked', async () => {
    const write = Promise.withResolvers<void>()
    const scope = captureViewRecordScope('user-a')
    storage.set.mockImplementationOnce(async (_store, value) => {
      await write.promise
      storage.records.set(value.key, value)
    })
    const pendingWrite = markPostAsViewed(scope, 'post-1', () => true)
    await flushPromises()

    await invalidateViewRecords('user-b')
    expect(isViewRecordScopeCurrent(scope)).toBe(true)
    expect(await hasViewedPost(captureViewRecordScope('user-b'), 'post-1')).toBe(false)
    write.resolve()
    await pendingWrite
  })

  it.each(['read', 'write', 'delete'] as const)(
    'continues queued operations after a %s rejects',
    async (operation) => {
      const failure = new Error('Storage unavailable')
      const scope = captureViewRecordScope('user-a')
      let failed: Promise<unknown>
      if (operation === 'read') {
        storage.get.mockRejectedValueOnce(failure)
        failed = hasViewedPost(scope, 'post-1')
      } else if (operation === 'write') {
        storage.set.mockRejectedValueOnce(failure)
        failed = markPostAsViewed(scope, 'post-1', () => true)
      } else {
        storage.deleteMany.mockRejectedValueOnce(failure)
        failed = invalidateViewRecords('user-a')
      }
      const pendingWrite = markPostAsViewed(captureViewRecordScope('user-a'), 'post-2', () => true)

      await expect(failed).rejects.toBe(failure)
      await pendingWrite
      expect(await hasViewedPost(captureViewRecordScope('user-a'), 'post-2')).toBe(true)
    }
  )

  it('keeps later operations serialized after an earlier operation settles', async () => {
    const firstRead = Promise.withResolvers<StoredViewRecord | undefined>()
    const secondRead = Promise.withResolvers<StoredViewRecord | undefined>()
    const scope = captureViewRecordScope('user-a')
    storage.get.mockReturnValueOnce(firstRead.promise).mockReturnValueOnce(secondRead.promise)
    const first = hasViewedPost(scope, 'post-1')
    const second = hasViewedPost(scope, 'post-2')
    firstRead.resolve(undefined)
    await first
    await flushPromises()

    const third = hasViewedPost(scope, 'post-3')
    await flushPromises()
    expect(storage.get).toHaveBeenCalledTimes(2)
    secondRead.resolve(undefined)
    await Promise.all([second, third])
    expect(storage.get).toHaveBeenCalledTimes(3)
  })

  it('preserves a marker refreshed after the cleanup snapshot was read', async () => {
    const scope = captureViewRecordScope('user-a')
    const expiredAge = 8 * 86400000
    const firstKey = 'viewed:user-a:first'
    const refreshedKey = 'viewed:user-a:post-1'
    storage.records.set(firstKey, record(firstKey, expiredAge))
    storage.records.set(refreshedKey, record(refreshedKey, expiredAge))
    storage.getAll.mockImplementationOnce(async () => {
      const snapshot = [...storage.records.values()]
      await markPostAsViewed(scope, 'post-1', () => true)
      return snapshot
    })

    expect(await cleanupViewRecords()).toBe(1)
    expect(storage.records.has(firstKey)).toBe(false)
    expect(await hasViewedPost(scope, 'post-1')).toBe(true)
  })

  it('does not count a marker removed after the cleanup snapshot was read', async () => {
    const key = 'viewed:user-a:post-1'
    storage.records.set(key, record(key, 8 * 86400000))
    storage.getAll.mockImplementationOnce(async () => {
      const snapshot = [...storage.records.values()]
      await invalidateViewRecords('user-a')
      return snapshot
    })

    expect(await cleanupViewRecords()).toBe(0)
    expect(storage.records.size).toBe(0)
  })

  it('retains legacy cleanup behavior for expired markers and storage failure', async () => {
    const expiredAge = 8 * 86400000
    const keys = ['viewed:legacy-post', 'viewed:user-a:post-1', 'viewed:user-b:post-1', 'other']
    for (const [index, key] of keys.entries()) {
      storage.records.set(key, record(key, index === 2 ? 0 : expiredAge))
    }

    expect(await cleanupViewRecords()).toBe(2)
    expect([...storage.records.keys()]).toEqual(keys.slice(2))
    storage.getAll.mockRejectedValueOnce(new Error('Storage unavailable'))
    expect(await cleanupViewRecords()).toBe(0)
  })
})
