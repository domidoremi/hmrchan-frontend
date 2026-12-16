import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { historyService } from '@/api/historyService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { cleanupViewRecords, trackPostView } from '../useViewTracking'

interface StoredViewRecord {
  key: string
  postId: string
  viewedAt: number
}

const viewMocks = vi.hoisted(() => ({
  records: new Map<string, StoredViewRecord>(),
  get: vi.fn<(store: string, key: IDBValidKey) => Promise<StoredViewRecord | undefined>>(),
  getAll: vi.fn<(store: string) => Promise<StoredViewRecord[]>>(),
  getAllKeys: vi.fn<(store: string) => Promise<IDBValidKey[]>>(),
  set: vi.fn<(store: string, record: StoredViewRecord) => Promise<void>>(),
  delete: vi.fn<(store: string, key: IDBValidKey) => Promise<void>>(),
  deleteMany: vi.fn<(store: string, keys: IDBValidKey[]) => Promise<void>>(),
  clearHistory: vi.fn<() => Promise<void>>(),
  recordBrowsing: vi.fn<typeof historyService.recordBrowsing>(),
}))

vi.mock('@/utils/cache/idb', () => ({
  STORES: { META: 'meta' },
  idbGet: viewMocks.get,
  idbGetAll: viewMocks.getAll,
  idbGetAllKeys: viewMocks.getAllKeys,
  idbSet: viewMocks.set,
  idbDelete: viewMocks.delete,
  idbDeleteMany: viewMocks.deleteMany,
}))

vi.mock('@/api/client', () => ({
  apiClient: { delete: viewMocks.clearHistory },
}))

vi.mock('@/api', () => ({
  historyService: { recordBrowsing: viewMocks.recordBrowsing },
}))

describe('useViewTracking', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 9))
    viewMocks.records.clear()
    transitionAuthSessionScope('user-a')
    viewMocks.get.mockImplementation(async (_store, key) => viewMocks.records.get(String(key)))
    viewMocks.getAll.mockImplementation(async () => [...viewMocks.records.values()])
    viewMocks.getAllKeys.mockImplementation(async () => [...viewMocks.records.keys()])
    viewMocks.set.mockImplementation(async (_store, record) => {
      viewMocks.records.set(record.key, record)
    })
    viewMocks.delete.mockImplementation(async (_store, key) => {
      viewMocks.records.delete(String(key))
    })
    viewMocks.deleteMany.mockImplementation(async (_store, keys) => {
      for (const key of keys) viewMocks.records.delete(String(key))
    })
    viewMocks.clearHistory.mockResolvedValue(undefined)
    viewMocks.recordBrowsing.mockResolvedValue(undefined)
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
    vi.restoreAllMocks()
  })

  it('records a signed-in visit after the same post was visited anonymously', async () => {
    transitionAuthSessionScope(null)
    await trackPostView('post-1', false)

    transitionAuthSessionScope('user-a')
    await trackPostView('post-1', true)

    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(1)
    expect(viewMocks.get).toHaveBeenCalledTimes(1)
    expect(viewMocks.set).toHaveBeenCalledTimes(1)
  })

  it('retries the next visit after a history upload fails', async () => {
    viewMocks.recordBrowsing.mockRejectedValueOnce(new Error('History temporarily unavailable'))

    await trackPostView('post-1', true)
    await trackPostView('post-1', true)

    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect(viewMocks.set).toHaveBeenCalledTimes(1)
  })

  it.each([
    { authenticated: false, principalId: 'user-a' },
    { authenticated: true, principalId: null },
  ])('does no tracking without both authentication and a principal (%j)', async (session) => {
    transitionAuthSessionScope(session.principalId)

    await trackPostView('post-1', session.authenticated)

    expect(viewMocks.get).not.toHaveBeenCalled()
    expect(viewMocks.set).not.toHaveBeenCalled()
    expect(viewMocks.recordBrowsing).not.toHaveBeenCalled()
  })

  it('only persists a completed upload and skips later visits by the same user', async () => {
    const upload = Promise.withResolvers<void>()
    viewMocks.recordBrowsing.mockReturnValueOnce(upload.promise)

    const pending = trackPostView('post-1', true)
    await flushPromises()

    const signal = viewMocks.recordBrowsing.mock.calls[0]?.[3]?.signal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(viewMocks.set).not.toHaveBeenCalled()

    upload.resolve()
    await pending
    await trackPostView('post-1', true)

    expect(viewMocks.records.get('viewed:user-a:post-1')).toEqual({
      key: 'viewed:user-a:post-1',
      postId: 'post-1',
      viewedAt: Date.now(),
    })
    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(1)

    transitionAuthSessionScope('user-b')
    expect(signal?.aborted).toBe(false)
  })

  it.each([
    { age: 7 * 24 * 60 * 60 * 1000, expectedUploads: 0 },
    { age: 7 * 24 * 60 * 60 * 1000 + 1, expectedUploads: 1 },
  ])('expires upload markers only after seven days (%j)', async ({ age, expectedUploads }) => {
    viewMocks.records.set('viewed:user-a:post-1', {
      key: 'viewed:user-a:post-1',
      postId: 'post-1',
      viewedAt: Date.now() - age,
    })

    await trackPostView('post-1', true)

    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(expectedUploads)
    expect(viewMocks.set).toHaveBeenCalledTimes(expectedUploads)
  })

  it('keeps upload markers separate for users viewing the same post', async () => {
    await trackPostView('post-1', true)
    transitionAuthSessionScope('user-b')
    await trackPostView('post-1', true)
    transitionAuthSessionScope('user-a')
    await trackPostView('post-1', true)

    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect([...viewMocks.records.keys()]).toEqual(['viewed:user-a:post-1', 'viewed:user-b:post-1'])
  })

  it('does not attribute legacy markers to the current user', async () => {
    const legacyRecord = { key: 'viewed:post-1', postId: 'post-1', viewedAt: Date.now() }
    viewMocks.records.set(legacyRecord.key, legacyRecord)

    await trackPostView('post-1', true)

    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(1)
    expect(viewMocks.records.get(legacyRecord.key)).toEqual(legacyRecord)
    expect(viewMocks.records.has('viewed:user-a:post-1')).toBe(true)
  })

  it.each(['user-b', 'user-a', null])(
    'does not upload after the session changes during a marker read (%s)',
    async (nextPrincipal) => {
      const read = Promise.withResolvers<StoredViewRecord | undefined>()
      viewMocks.get.mockReturnValueOnce(read.promise)

      const pending = trackPostView('post-1', true)
      transitionAuthSessionScope(nextPrincipal)
      read.resolve(undefined)
      await pending

      expect(viewMocks.recordBrowsing).not.toHaveBeenCalled()
      expect(viewMocks.set).not.toHaveBeenCalled()
    }
  )

  it('cancels an upload on a user switch and ignores a late successful response', async () => {
    const upload = Promise.withResolvers<void>()
    viewMocks.recordBrowsing.mockReturnValueOnce(upload.promise)

    const pending = trackPostView('post-1', true)
    await flushPromises()
    const signal = viewMocks.recordBrowsing.mock.calls[0]?.[3]?.signal
    expect(signal?.aborted).toBe(false)

    transitionAuthSessionScope('user-b')
    expect(signal?.aborted).toBe(true)
    upload.resolve()
    await pending

    expect(viewMocks.set).not.toHaveBeenCalled()
    await trackPostView('post-1', true)
    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect([...viewMocks.records.keys()]).toEqual(['viewed:user-b:post-1'])
  })

  it('coalesces visits while the marker read, upload, and marker write are pending', async () => {
    const read = Promise.withResolvers<StoredViewRecord | undefined>()
    const upload = Promise.withResolvers<void>()
    const write = Promise.withResolvers<void>()
    viewMocks.get.mockReturnValueOnce(read.promise)
    viewMocks.recordBrowsing.mockReturnValueOnce(upload.promise)
    viewMocks.set.mockImplementationOnce(async (_store, record) => {
      await write.promise
      viewMocks.records.set(record.key, record)
    })

    const pending = trackPostView('post-1', true)
    await trackPostView('post-1', true)
    expect(viewMocks.get).toHaveBeenCalledTimes(1)

    read.resolve(undefined)
    await flushPromises()
    await trackPostView('post-1', true)
    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(1)

    upload.resolve()
    await flushPromises()
    await trackPostView('post-1', true)
    expect(viewMocks.set).toHaveBeenCalledTimes(1)

    write.resolve()
    await pending
    await trackPostView('post-1', true)
    expect(viewMocks.get).toHaveBeenCalledTimes(2)
    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(1)
  })

  it('does not let an old operation block or release tracking in a new session for the same user', async () => {
    const previousUpload = Promise.withResolvers<void>()
    const currentUpload = Promise.withResolvers<void>()
    viewMocks.recordBrowsing
      .mockReturnValueOnce(previousUpload.promise)
      .mockReturnValueOnce(currentUpload.promise)

    const previous = trackPostView('post-1', true)
    await flushPromises()
    const previousSignal = viewMocks.recordBrowsing.mock.calls[0]?.[3]?.signal

    transitionAuthSessionScope('user-a')
    expect(previousSignal?.aborted).toBe(true)
    const current = trackPostView('post-1', true)
    await flushPromises()
    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect(viewMocks.recordBrowsing.mock.calls[1]?.[3]?.signal?.aborted).toBe(false)

    previousUpload.resolve()
    await previous
    expect(viewMocks.set).not.toHaveBeenCalled()
    await trackPostView('post-1', true)
    expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(2)

    currentUpload.resolve()
    await current
    expect(viewMocks.set).toHaveBeenCalledTimes(1)
    expect([...viewMocks.records.keys()]).toEqual(['viewed:user-a:post-1'])
  })

  it.each(['clearBrowsingHistory', 'clearAllHistory'] as const)(
    'records a previously viewed post again after %s without clearing another user markers',
    async (method) => {
      await trackPostView('post-1', true)
      transitionAuthSessionScope('user-b')
      await trackPostView('post-1', true)
      transitionAuthSessionScope('user-a')
      const legacy = { key: 'viewed:post-legacy', postId: 'post-legacy', viewedAt: Date.now() }
      viewMocks.records.set(legacy.key, legacy)

      await historyService[method]()

      expect([...viewMocks.records.keys()]).toEqual(['viewed:user-b:post-1', legacy.key])
      await trackPostView('post-1', true)
      expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(3)
      expect(viewMocks.records.has('viewed:user-a:post-1')).toBe(true)
    }
  )

  it.each(['clearBrowsingHistory', 'clearAllHistory'] as const)(
    'preserves existing markers when %s fails',
    async (method) => {
      await trackPostView('post-1', true)
      const failure = new Error('History unavailable')
      viewMocks.clearHistory.mockRejectedValueOnce(failure)

      await expect(historyService[method]()).rejects.toBe(failure)
      await trackPostView('post-1', true)

      expect(viewMocks.deleteMany).not.toHaveBeenCalled()
      expect(viewMocks.records.has('viewed:user-a:post-1')).toBe(true)
      expect(viewMocks.recordBrowsing).toHaveBeenCalledOnce()
    }
  )

  it('invalidates the user that started clearing when the account changes before completion', async () => {
    await trackPostView('post-1', true)
    transitionAuthSessionScope('user-b')
    await trackPostView('post-1', true)
    transitionAuthSessionScope('user-a')
    const response = Promise.withResolvers<void>()
    viewMocks.clearHistory.mockReturnValueOnce(response.promise)
    const pending = historyService.clearBrowsingHistory()
    try {
      transitionAuthSessionScope('user-b')
      response.resolve()
      await pending
      expect([...viewMocks.records.keys()]).toEqual(['viewed:user-b:post-1'])
      await trackPostView('post-1', true)
      expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(2)
    } finally {
      response.resolve()
      await pending
    }
  })

  it.each(['read', 'upload'] as const)(
    'keeps tracking after a clear independent from a pending old %s',
    async (stage) => {
      const read = Promise.withResolvers<StoredViewRecord | undefined>()
      const previousUpload = Promise.withResolvers<void>()
      const currentUpload = Promise.withResolvers<void>()
      if (stage === 'read') {
        viewMocks.get.mockReturnValueOnce(read.promise)
      } else {
        viewMocks.recordBrowsing.mockReturnValueOnce(previousUpload.promise)
      }
      viewMocks.recordBrowsing.mockReturnValueOnce(currentUpload.promise)
      const previous = trackPostView('post-1', true)
      let current: Promise<void> | undefined
      try {
        await flushPromises()
        const clearing = historyService.clearBrowsingHistory()
        // A pending IDB read is ordered before invalidation, but its result is stale.
        read.resolve(undefined)
        await clearing

        current = trackPostView('post-1', true)
        await flushPromises()
        const uploads = stage === 'read' ? 1 : 2
        expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(uploads)

        previousUpload.resolve()
        await previous
        expect(viewMocks.set).not.toHaveBeenCalled()
        await trackPostView('post-1', true)
        expect(viewMocks.recordBrowsing).toHaveBeenCalledTimes(uploads)

        currentUpload.resolve()
        await current
        expect(viewMocks.set).toHaveBeenCalledOnce()
        expect(viewMocks.records.has('viewed:user-a:post-1')).toBe(true)
      } finally {
        read.resolve(undefined)
        previousUpload.resolve()
        currentUpload.resolve()
        await Promise.all([previous, current])
      }
    }
  )

  it('cleans expired legacy and user markers while retaining current and unrelated records', async () => {
    const expiredAt = Date.now() - 8 * 24 * 60 * 60 * 1000
    const records = [
      { key: 'viewed:old-post', postId: 'old-post', viewedAt: expiredAt },
      { key: 'viewed:user-a:post-1', postId: 'post-1', viewedAt: expiredAt },
      { key: 'viewed:user-b:post-2', postId: 'post-2', viewedAt: Date.now() },
      { key: 'other-metadata', postId: 'post-3', viewedAt: expiredAt },
    ]
    for (const record of records) viewMocks.records.set(record.key, record)

    expect(await cleanupViewRecords()).toBe(2)
    expect([...viewMocks.records.keys()]).toEqual(['viewed:user-b:post-2', 'other-metadata'])
  })
})
