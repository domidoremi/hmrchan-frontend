import { IDBDatabase, IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { historyService } from '@/api/historyService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { idbClear, idbGet, idbGetAllKeys, idbPutMany, STORES } from '@/utils/cache/idb'
import { cleanupViewRecords, trackPostView } from '../useViewTracking'

const recordBrowsing = vi.hoisted(() => vi.fn<typeof historyService.recordBrowsing>())
vi.mock('@/api', () => ({ historyService: { recordBrowsing } }))

const database = new IDBFactory()
const now = Date.UTC(2026, 11, 9)
const boundary = now - 7 * 24 * 60 * 60 * 1000
const expired = { key: 'viewed:user-a:post-1', postId: 'post-1', viewedAt: boundary - 1 }

describe('view record retention', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', database)
    vi.stubGlobal('IDBKeyRange', IDBKeyRange)
    vi.spyOn(Date, 'now').mockReturnValue(now)
    transitionAuthSessionScope('user-a')
    recordBrowsing.mockReset().mockResolvedValue(undefined)
    await idbClear(STORES.META)
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('cleans expired legacy and user markers while retaining current and unrelated records', async () => {
    await idbPutMany(STORES.META, [
      { key: 'viewed:old-post', postId: 'old-post', viewedAt: boundary - 1 },
      expired,
      { key: 'viewed:user-b:post-2', postId: 'post-2', viewedAt: now },
      { key: 'viewed:user-a:post-3', postId: 'post-3', viewedAt: boundary },
      { key: 'other-metadata', postId: 'post-4', viewedAt: boundary - 1 },
    ])

    expect(await cleanupViewRecords()).toBe(2)
    expect(await idbGetAllKeys(STORES.META)).toEqual([
      'other-metadata',
      'viewed:user-a:post-3',
      'viewed:user-b:post-2',
    ])
    await trackPostView('post-3', true)
    expect(recordBrowsing).not.toHaveBeenCalled()
  })

  it('keeps a visit uploaded while cleanup is running and does not upload it again', async () => {
    await idbPutMany(STORES.META, [expired])
    const started = Promise.withResolvers<void>()
    const upload = Promise.withResolvers<void>()
    recordBrowsing.mockImplementationOnce(() => {
      started.resolve()
      return upload.promise
    })
    const visit = trackPostView('post-1', true)
    await started.promise

    // Finish the upload just after cleanup queues its first transaction.
    const create = IDBDatabase.prototype.transaction
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementationOnce(function (
      this: IDBDatabase,
      ...args
    ) {
      const tx = create.apply(this, args)
      upload.resolve()
      return tx
    })
    await Promise.all([cleanupViewRecords(), visit])
    const saved = await idbGet(STORES.META, expired.key)
    await trackPostView('post-1', true)

    expect(recordBrowsing).toHaveBeenCalledOnce()
    expect(saved).toEqual({ ...expired, viewedAt: now })
  })

  it('counts each expired marker only once across concurrent cleanups', async () => {
    await idbPutMany(STORES.META, [expired])
    const counts = await Promise.all([cleanupViewRecords(), cleanupViewRecords()])
    expect(counts[0] + counts[1]).toBe(1)
    expect(await idbGet(STORES.META, expired.key)).toBeUndefined()
  })
})
