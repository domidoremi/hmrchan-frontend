import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { cleanupViewRecords, clearViewRecords, trackPostView } from '../useViewTracking'

interface ViewRecord {
  key: string
  postId: string
  viewedAt: number
}

const mocks = vi.hoisted(() => ({
  records: new Map<string, ViewRecord>(),
  get: vi.fn(),
  getAll: vi.fn(),
  beforeWrite: vi.fn<() => Promise<void>>(),
  getAllKeys: vi.fn(),
  deleteMany: vi.fn(),
  recordBrowsing: vi.fn<typeof import('@/api/historyService').historyService.recordBrowsing>(),
}))

vi.mock('@/api', () => ({ historyService: { recordBrowsing: mocks.recordBrowsing } }))
vi.mock('@/utils/cache/idb', () => ({
  STORES: { META: 'meta' },
  idbGet: mocks.get,
  idbGetAll: mocks.getAll,
  idbMutate: async (
    _store: string,
    key: string,
    mutate: (value: ViewRecord | undefined) => ViewRecord | null | undefined
  ) => {
    await mocks.beforeWrite()
    const update = mutate(mocks.records.get(key))
    if (update === undefined) return false
    if (update === null) return mocks.records.delete(key)
    mocks.records.set(key, update)
    return true
  },
  idbGetAllKeys: mocks.getAllKeys,
  idbDeleteMany: mocks.deleteMany,
}))

describe('post browsing history tracking', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.records.clear()
    mocks.beforeWrite.mockResolvedValue(undefined)
    mocks.get.mockImplementation(async (_store: string, key: string) => mocks.records.get(key))
    mocks.getAllKeys.mockImplementation(async () => [...mocks.records.keys()])
    mocks.deleteMany.mockImplementation(async (_store: string, keys: string[]) => {
      for (const key of keys) mocks.records.delete(key)
    })
    mocks.recordBrowsing.mockResolvedValue(undefined)
    transitionAuthSessionScope(null)
  })

  afterEach(() => {
    transitionAuthSessionScope(null)
    vi.restoreAllMocks()
  })

  it('records a post after a guest visit followed by login', async () => {
    await trackPostView('post-1', false)
    expect(mocks.get).not.toHaveBeenCalled()
    expect(mocks.recordBrowsing).not.toHaveBeenCalled()
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)

    expect(mocks.recordBrowsing).toHaveBeenCalledOnce()
    expect(mocks.records.size).toBe(1)
  })

  it('records the same post for each account', async () => {
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)
    transitionAuthSessionScope('account-b')
    await trackPostView('post-1', true)

    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect(mocks.records.size).toBe(2)
  })

  it('retries on the next visit after the recording request fails', async () => {
    transitionAuthSessionScope('account-a')
    mocks.recordBrowsing.mockRejectedValueOnce(new Error('Offline'))
    await trackPostView('post-1', true)
    expect(mocks.records.size).toBe(0)
    await trackPostView('post-1', true)

    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect(mocks.records.size).toBe(1)
  })

  it('only skips successful visits for the same account and post within seven days', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)
    await trackPostView('post-1', true)
    expect(mocks.recordBrowsing).toHaveBeenCalledOnce()

    await trackPostView('post-2', true)
    clock.mockReturnValue(7 * 24 * 60 * 60 * 1000 + 1)
    await trackPostView('post-1', true)
    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(3)
    expect(mocks.records.size).toBe(2)
  })

  it('records a revisit after the clock moves behind a successful visit marker', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)
    clock.mockReturnValue(0)
    await trackPostView('post-1', true)

    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect(mocks.records.get('viewed:account-a:post-1')?.viewedAt).toBe(0)
    await trackPostView('post-1', true)
    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
  })

  it.each([Infinity, NaN, '10000', null])(
    'records a visit when the cached marker has invalid timestamp %s',
    async (viewedAt) => {
      vi.spyOn(Date, 'now').mockReturnValue(10_000)
      transitionAuthSessionScope('account-a')
      mocks.get.mockResolvedValueOnce({
        key: 'viewed:account-a:post-1',
        postId: 'post-1',
        viewedAt,
      })
      await trackPostView('post-1', true)

      expect(mocks.recordBrowsing).toHaveBeenCalledOnce()
      expect(mocks.records.get('viewed:account-a:post-1')?.viewedAt).toBe(10_000)
    }
  )

  it('coalesces repeat visits while the first request is still pending', async () => {
    transitionAuthSessionScope('account-a')
    const response = Promise.withResolvers<void>()
    mocks.recordBrowsing.mockReturnValueOnce(response.promise)
    const first = trackPostView('post-1', true)
    await vi.waitFor(() => expect(mocks.recordBrowsing).toHaveBeenCalledOnce())
    const repeat = trackPostView('post-1', true)
    response.resolve()
    await Promise.all([first, repeat])

    expect(mocks.recordBrowsing).toHaveBeenCalledOnce()
    expect(mocks.records.size).toBe(1)
  })

  it('only counts expired markers still present and expired when cleanup deletes them', async () => {
    const week = 7 * 24 * 60 * 60 * 1000
    vi.spyOn(Date, 'now').mockReturnValue(week + 1)
    for (const key of [
      'viewed:old',
      'viewed:a:new',
      'viewed:a:gone',
      'viewed:b:edge',
      'author:a',
    ]) {
      mocks.records.set(key, { key, postId: 'post-1', viewedAt: key === 'viewed:b:edge' ? 1 : 0 })
    }
    mocks.getAll.mockImplementationOnce(async () => {
      const snapshot = [...mocks.records.values()]
      mocks.records.set('viewed:a:new', {
        key: 'viewed:a:new',
        postId: 'new',
        viewedAt: Date.now(),
      })
      mocks.records.delete('viewed:a:gone')
      return snapshot
    })

    const cleaned = await cleanupViewRecords()
    expect([...mocks.records.keys()]).toEqual(['viewed:a:new', 'viewed:b:edge', 'author:a'])
    expect(cleaned).toBe(1)
  })

  it('keeps a newer success if a visit reads an expired marker and fails to report', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(7 * 24 * 60 * 60 * 1000 + 1)
    transitionAuthSessionScope('account-a')
    const key = 'viewed:account-a:post-1'
    const fresh = { key, postId: 'post-1', viewedAt: Date.now() }
    mocks.get.mockImplementationOnce(async () => {
      mocks.records.set(key, fresh)
      return { ...fresh, viewedAt: 0 }
    })
    mocks.recordBrowsing.mockRejectedValueOnce(new Error('Offline'))
    await trackPostView('post-1', true)
    await trackPostView('post-1', true)

    expect(mocks.records.get(key)).toEqual(fresh)
    expect(mocks.recordBrowsing).toHaveBeenCalledOnce()
  })

  it('does not use a legacy guest marker as a successful account visit', async () => {
    mocks.records.set('viewed:post-1', {
      key: 'viewed:post-1',
      postId: 'post-1',
      viewedAt: Date.now(),
    })
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)

    expect(mocks.recordBrowsing).toHaveBeenCalledOnce()
  })

  it('records revisits after clearing post markers for the requested account only', async () => {
    for (const key of ['viewed:post-1', 'author:account-a:post-1']) {
      mocks.records.set(key, { key, postId: 'post-1', viewedAt: Date.now() })
    }
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)
    await trackPostView('post-2', true)
    transitionAuthSessionScope('account-ab')
    await trackPostView('post-1', true)
    transitionAuthSessionScope('account-a:secondary')
    await trackPostView('post-1', true)

    await clearViewRecords('account-a')
    expect([...mocks.records.keys()]).toEqual([
      'viewed:post-1',
      'author:account-a:post-1',
      'viewed:account-ab:post-1',
      'viewed:account-a%3Asecondary:post-1',
    ])
    await trackPostView('post-1', true)
    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(4)
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)
    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(5)
  })

  it('waits for local deletion before checking a post revisited during a clear', async () => {
    transitionAuthSessionScope('account-a')
    await trackPostView('post-1', true)
    const keys = Promise.withResolvers<string[]>()
    mocks.getAllKeys.mockReturnValueOnce(keys.promise)
    const clearing = clearViewRecords('account-a')
    const repeat = clearViewRecords('account-a')
    const revisit = trackPostView('post-1', true)
    keys.resolve([...mocks.records.keys()])
    await Promise.all([clearing, repeat, revisit])

    expect(mocks.deleteMany).toHaveBeenCalledOnce()
    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
    expect(mocks.records.size).toBe(1)
  })

  it('prevents a late response from recreating a cleared marker or releasing a new visit', async () => {
    transitionAuthSessionScope('account-a')
    const response = Promise.withResolvers<void>()
    const retry = Promise.withResolvers<void>()
    mocks.recordBrowsing.mockReturnValueOnce(response.promise).mockReturnValueOnce(retry.promise)
    const first = trackPostView('post-1', true)
    await vi.waitFor(() => expect(mocks.recordBrowsing).toHaveBeenCalledOnce())
    await clearViewRecords('account-a')
    expect(mocks.recordBrowsing.mock.calls[0]?.[3]?.signal?.aborted).toBe(true)

    const revisit = trackPostView('post-1', true)
    await vi.waitFor(() => expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2))
    response.resolve()
    await first
    expect(mocks.records.size).toBe(0)
    await trackPostView('post-1', true)
    expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
    retry.resolve()
    await revisit
    expect(mocks.records.size).toBe(1)
  })

  it.each(['history clear', 'account change'])(
    'does not persist a delayed cache write after %s',
    async (invalidation) => {
      transitionAuthSessionScope('account-a')
      const write = Promise.withResolvers<void>()
      mocks.beforeWrite.mockReturnValueOnce(write.promise)
      const pending = trackPostView('post-1', true)
      try {
        await vi.waitFor(() => expect(mocks.beforeWrite).toHaveBeenCalledOnce())
        if (invalidation === 'history clear') await clearViewRecords('account-a')
        else transitionAuthSessionScope('account-b')
      } finally {
        write.resolve()
        await pending
      }

      expect(mocks.records.size).toBe(0)
      await trackPostView('post-1', true)
      expect(mocks.recordBrowsing).toHaveBeenCalledTimes(2)
      expect(mocks.records.size).toBe(1)
    }
  )

  it('does not record a previous account visit after a delayed cache read', async () => {
    transitionAuthSessionScope('account-a')
    const read = Promise.withResolvers<ViewRecord | undefined>()
    mocks.get.mockReturnValueOnce(read.promise)
    const pending = trackPostView('post-1', true)
    transitionAuthSessionScope('account-b')
    read.resolve(undefined)
    await pending

    expect(mocks.recordBrowsing).not.toHaveBeenCalled()
    expect(mocks.records.size).toBe(0)
  })

  it('aborts an active recording on account change without persisting success', async () => {
    transitionAuthSessionScope('account-a')
    const response = Promise.withResolvers<void>()
    mocks.recordBrowsing.mockReturnValueOnce(response.promise)
    const pending = trackPostView('post-1', true)
    await vi.waitFor(() => expect(mocks.recordBrowsing).toHaveBeenCalledOnce())
    const config = mocks.recordBrowsing.mock.calls[0]?.[3]
    transitionAuthSessionScope('account-b')
    response.resolve()
    await pending

    expect(config?.signal?.aborted).toBe(true)
    expect(mocks.records.size).toBe(0)
  })
})
