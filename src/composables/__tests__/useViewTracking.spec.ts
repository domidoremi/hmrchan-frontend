import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { trackPostView } from '../useViewTracking'

interface ViewRecord {
  key: string
  postId: string
  viewedAt: number
}

const mocks = vi.hoisted(() => ({
  records: new Map<string, ViewRecord>(),
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
  recordBrowsing: vi.fn<typeof import('@/api/historyService').historyService.recordBrowsing>(),
}))

vi.mock('@/api', () => ({ historyService: { recordBrowsing: mocks.recordBrowsing } }))
vi.mock('@/utils/cache/idb', () => ({
  STORES: { META: 'meta' },
  idbGet: mocks.get,
  idbSet: mocks.set,
  idbDelete: mocks.remove,
}))

describe('post browsing history tracking', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.records.clear()
    mocks.get.mockImplementation(async (_store: string, key: string) => mocks.records.get(key))
    mocks.set.mockImplementation(async (_store: string, record: ViewRecord) => {
      mocks.records.set(record.key, record)
    })
    mocks.remove.mockImplementation(async (_store: string, key: string) => {
      mocks.records.delete(key)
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
