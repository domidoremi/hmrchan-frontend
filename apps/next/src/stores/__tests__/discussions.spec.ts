import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDiscussionsStore } from '../discussions'
import { ApiError, type CursorCollectionResponse } from '@/api/client'
import type { Discussion, DiscussionComment } from '@/api/discussionService'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  getSummary: vi.fn(),
  snapshot: vi.fn(),
  writeSnapshot: vi.fn(),
  deleteSnapshot: vi.fn(),
  reportError: vi.fn(),
}))
vi.mock('@/utils/clientReporter', () => ({ reportClientError: mocks.reportError }))
vi.mock('@/api/discussionService', () => ({ discussionService: mocks }))
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: mocks.snapshot,
  setPublicSnapshot: mocks.writeSnapshot,
  deletePublicSnapshot: mocks.deleteSnapshot,
}))

const discussion = (id: string): Discussion => ({
  id,
  title: id,
  content: 'Public discussion',
  category: 'general',
  author: { id: 'author', username: 'author' },
  tags: [],
  view_count: 0,
  likes_count: 0,
  comments_count: 0,
  created_at: '2026-11-08T00:00:00Z',
})

const comment = (id: string, discussionId: string): DiscussionComment => ({
  id,
  discussion_id: discussionId,
  content: id,
  user: { id: 'reader', username: 'reader' },
  like_count: 0,
  reply_count: 0,
  created_at: '2026-11-08T00:00:00Z',
})

const page = <T>(items: T[], cursor: string | null = null): CursorCollectionResponse<T> => ({
  items,
  next_cursor: cursor,
  has_more: cursor !== null,
})

function holdSnapshot<T>() {
  const pending = Promise.withResolvers<T | null>()
  const started = Promise.withResolvers<void>()
  mocks.snapshot.mockImplementationOnce(() => {
    started.resolve()
    return pending.promise
  })
  return { ...pending, started: started.promise }
}

describe('public discussions', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.list.mockReset()
    mocks.get.mockReset()
    mocks.getComments.mockReset()
    mocks.snapshot.mockReset()
    mocks.writeSnapshot.mockReset().mockResolvedValue(undefined)
    mocks.deleteSnapshot.mockReset().mockResolvedValue(undefined)
  })

  it('counts the completed public cursor feed without requesting private account totals', async () => {
    mocks.list
      .mockResolvedValueOnce({
        items: [discussion('one')],
        next_cursor: 'page-two',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [discussion('one'), discussion('two')], has_more: false })
    const store = useDiscussionsStore()
    expect(await store.fetchDiscussions(true)).toBe(true)
    expect(store.total).toBeNull()
    expect(await store.loadMore()).toBe(true)
    expect(store.items.map((item) => item.id)).toEqual(['one', 'two'])
    expect(store.total).toBe(2)
    expect(mocks.getSummary).not.toHaveBeenCalled()
  })

  it('clears a previous total when a refreshed feed has another page', async () => {
    mocks.list
      .mockResolvedValueOnce({ items: [discussion('one')], has_more: false })
      .mockResolvedValueOnce({ items: [discussion('two')], next_cursor: 'more', has_more: true })
    const store = useDiscussionsStore()
    await store.fetchDiscussions(true)
    expect(store.total).toBe(1)
    await store.fetchDiscussions(true)
    expect(store.total).toBeNull()
  })

  it('clears the detail error after a successful retry', async () => {
    mocks.get
      .mockRejectedValueOnce(new Error('request rejected'))
      .mockResolvedValueOnce(discussion('one'))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('one')
    expect(store.error).toBe('community.error.fetchFailed')
    await store.fetchDiscussion('one')
    expect(store.currentDiscussion?.id).toBe('one')
    expect(store.error).toBeNull()
  })

  it('clears the previous detail and identifies a missing discussion', async () => {
    mocks.get
      .mockResolvedValueOnce(discussion('one'))
      .mockRejectedValueOnce(new ApiError('Discussion not found', 404))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('one')
    store.source = 'fallback'
    await store.fetchDiscussion('missing')
    expect(store.currentDiscussion).toBeNull()
    expect(store.source).toBe('live')
    expect(store.error).toBe('common.notFound')
  })

  it('evicts only the deleted detail and its UUID route alias before offline recovery', async () => {
    const id = '019b67af-19cf-7890-abcd-111111111111'
    const alias = id.toUpperCase()
    const snapshots = new Map([
      [alias, discussion(id)],
      ['other', discussion('other')],
    ])
    mocks.writeSnapshot.mockImplementation((_scope, params, value) =>
      snapshots.set(params.id, value)
    )
    mocks.deleteSnapshot.mockImplementation((_scope, params) => snapshots.delete(params.id))
    mocks.snapshot.mockImplementation((_scope, params) => snapshots.get(params.id))
    mocks.get.mockResolvedValueOnce(discussion(id)).mockRejectedValue(new ApiError('Offline', 503))
    const store = useDiscussionsStore()
    await store.fetchDiscussion(alias)
    expect(store.currentDiscussion?.id).toBe(id)
    await store.invalidateDeletedDiscussion(id, alias)
    expect(store.currentDiscussion).toBeNull()
    expect([...snapshots.keys()]).toEqual(['other'])
    expect(mocks.deleteSnapshot).toHaveBeenCalledWith('community/discussion', { id })
    expect(mocks.deleteSnapshot).toHaveBeenCalledWith('community/discussion', { id: alias })
    setActivePinia(createPinia())
    const reopened = useDiscussionsStore()
    expect(await reopened.fetchDiscussion(alias)).toBeNull()
    expect(await reopened.fetchDiscussion(id)).toBeNull()
    expect((await reopened.fetchDiscussion('other'))?.id).toBe('other')
  })

  it('discards an in-flight live detail even when its signal belongs to the page', async () => {
    const response = Promise.withResolvers<Discussion>()
    mocks.get.mockReturnValueOnce(response.promise)
    const store = useDiscussionsStore()
    const read = store.fetchDiscussion('one', { signal: new AbortController().signal })
    await store.invalidateDeletedDiscussion('one')
    response.resolve(discussion('one'))
    expect(await read).toBeNull()
    expect(store.currentDiscussion).toBeNull()
    expect(mocks.writeSnapshot).not.toHaveBeenCalled()
  })

  it.each(['read', 'write'])(
    'evicts a late snapshot %s without interrupting another detail',
    async (stage) => {
      const pending = Promise.withResolvers<void>()
      const started = Promise.withResolvers<void>()
      const completeLate = async () => {
        started.resolve()
        await pending.promise
        snapshots.set('one', discussion('one'))
        return discussion('one')
      }
      const snapshots = new Map<string, Discussion>()
      mocks.deleteSnapshot.mockImplementation((_scope, params) => snapshots.delete(params.id))
      if (stage === 'read') {
        mocks.get.mockRejectedValueOnce(new ApiError('Offline', 503))
        mocks.snapshot.mockImplementationOnce(completeLate)
      } else {
        mocks.get.mockResolvedValueOnce(discussion('one'))
        mocks.writeSnapshot.mockImplementationOnce(completeLate)
      }
      const store = useDiscussionsStore()
      const oldRead = store.fetchDiscussion('one')
      await started.promise
      const current = Promise.withResolvers<Discussion>()
      mocks.get.mockReturnValueOnce(current.promise)
      const currentRead = store.fetchDiscussion('two')
      await store.invalidateDeletedDiscussion('one')
      current.resolve(discussion('two'))
      expect((await currentRead)?.id).toBe('two')
      pending.resolve()
      expect(await oldRead).toBeNull()
      expect(store.currentDiscussion?.id).toBe('two')
      expect(snapshots.has('one')).toBe(false)
    }
  )

  it('does not revive a deleted detail when cache cleanup fails', async () => {
    const storageError = new Error('Storage unavailable')
    mocks.deleteSnapshot.mockRejectedValueOnce(storageError)
    mocks.get
      .mockResolvedValueOnce(discussion('one'))
      .mockRejectedValueOnce(new ApiError('Offline', 503))
    mocks.snapshot.mockResolvedValue(discussion('one'))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('one')
    await store.invalidateDeletedDiscussion('one')
    expect(mocks.reportError).toHaveBeenCalledWith(
      'discussion_detail_snapshot_delete',
      storageError
    )
    expect(await store.fetchDiscussion('one')).toBeNull()
    expect(store.currentDiscussion).toBeNull()
  })

  it('keeps the total unknown for an incomplete cached feed', async () => {
    mocks.list.mockRejectedValue(new Error('service unavailable'))
    mocks.snapshot.mockResolvedValue({
      items: [discussion('one')],
      next_cursor: 'more',
      has_more: true,
    })
    const store = useDiscussionsStore()
    expect(await store.fetchDiscussions(true)).toBe(true)
    expect(store.source).toBe('cached')
    expect(store.total).toBeNull()
    expect(mocks.getSummary).not.toHaveBeenCalled()
  })

  it('reports zero when the public feed is empty', async () => {
    mocks.list.mockResolvedValue({ items: [], has_more: false })
    const store = useDiscussionsStore()
    await store.fetchDiscussions(true)
    expect(store.total).toBe(0)
    expect(mocks.getSummary).not.toHaveBeenCalled()
  })

  it.each(['cached', 'missing'])(
    'keeps a refreshed feed when an older append snapshot finishes (%s)',
    async (snapshotResult) => {
      mocks.list
        .mockResolvedValueOnce(page([discussion('first')], 'older-cursor'))
        .mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
        .mockResolvedValueOnce(page([discussion('current')], 'current-cursor'))
      const store = useDiscussionsStore()
      await store.fetchDiscussions(true)
      const snapshot = holdSnapshot<CursorCollectionResponse<Discussion>>()
      const pending = store.loadMore()
      await snapshot.started
      expect(mocks.snapshot).toHaveBeenCalledWith('community/discussions', {
        limit: 20,
        cursor: 'older-cursor',
      })

      await store.fetchDiscussions(true)
      const readFeed = () => ({
        ids: store.items.map((item) => item.id),
        cursor: store.nextCursor,
        total: store.total,
        hasMore: store.hasMore,
        source: store.source,
        error: store.error,
        loading: store.isLoading,
      })
      const currentFeed = {
        ids: ['current'],
        cursor: 'current-cursor',
        total: null,
        hasMore: true,
        source: 'live',
        error: null,
        loading: false,
      }
      expect(readFeed()).toEqual(currentFeed)

      snapshot.resolve(snapshotResult === 'cached' ? page([discussion('stale')]) : null)
      const result = await pending
      expect(readFeed()).toEqual(currentFeed)
      expect(result).toBe(false)
    }
  )

  it.each(['cached', 'missing'])(
    'keeps the current detail when an older snapshot finishes (%s)',
    async (snapshotResult) => {
      const snapshot = holdSnapshot<Discussion>()
      const olderController = new AbortController()
      const currentController = new AbortController()
      mocks.get
        .mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
        .mockResolvedValueOnce(discussion('current'))
      const store = useDiscussionsStore()
      const pending = store.fetchDiscussion('older', { signal: olderController.signal })
      await snapshot.started
      expect(mocks.snapshot).toHaveBeenCalledWith('community/discussion', { id: 'older' })

      await store.fetchDiscussion('current', { signal: currentController.signal })
      expect(olderController.signal.aborted).toBe(false)
      const readDetail = () => ({
        id: store.currentDiscussion?.id,
        source: store.source,
        error: store.error,
      })
      const currentDetail = { id: 'current', source: 'live', error: null }
      expect(readDetail()).toEqual(currentDetail)

      snapshot.resolve(snapshotResult === 'cached' ? discussion('stale') : null)
      const result = await pending
      expect(readDetail()).toEqual(currentDetail)
      expect(result).toBeNull()
    }
  )

  it('keeps the accepted detail when its next snapshot read is externally aborted', async () => {
    mocks.get
      .mockResolvedValueOnce(discussion('current'))
      .mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('current')
    const snapshot = holdSnapshot<Discussion>()
    const controller = new AbortController()
    const pending = store.fetchDiscussion('older', { signal: controller.signal })
    await snapshot.started

    controller.abort()
    snapshot.resolve(discussion('stale'))
    const result = await pending
    expect(store.currentDiscussion?.id).toBe('current')
    expect(store.source).toBe('live')
    expect(store.error).toBeNull()
    expect(result).toBeNull()
  })

  it.each(['cached', 'missing'])(
    'keeps refreshed comments when an older append snapshot finishes (%s)',
    async (snapshotResult) => {
      mocks.getComments
        .mockResolvedValueOnce(page([comment('first', 'older')], 'older-cursor'))
        .mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
        .mockResolvedValueOnce(page([comment('current', 'current')], 'current-cursor'))
        .mockResolvedValueOnce(page([comment('next', 'current')]))
      const store = useDiscussionsStore()
      await store.fetchComments('older', true)
      const snapshot = holdSnapshot<CursorCollectionResponse<DiscussionComment>>()
      const pending = store.loadMoreComments('older')
      await snapshot.started
      expect(mocks.snapshot).toHaveBeenCalledWith('community/discussion-comments', {
        id: 'older',
        cursor: 'older-cursor',
        limit: 20,
      })

      await store.fetchComments('current', true)
      const readComments = () => ({
        ids: store.currentComments.map((item) => item.id),
        total: store.commentsTotal,
        hasMore: store.hasMoreComments,
        source: store.source,
        loading: store.commentsLoading,
      })
      const currentComments = {
        ids: ['current'],
        total: 1,
        hasMore: true,
        source: 'live',
        loading: false,
      }
      expect(readComments()).toEqual(currentComments)

      snapshot.resolve(snapshotResult === 'cached' ? page([comment('stale', 'older')]) : null)
      const result = await pending
      expect(readComments()).toEqual(currentComments)
      expect(result).toBe(false)

      expect(await store.loadMoreComments('current')).toBe(true)
      expect(mocks.getComments.mock.lastCall?.slice(0, 2)).toEqual([
        'current',
        { limit: 20, cursor: 'current-cursor' },
      ])
      expect(store.currentComments.map((item) => item.id)).toEqual(['current', 'next'])
    }
  )
})
