import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDiscussionsStore } from '../discussions'
import { ApiError, type CursorCollectionResponse } from '@/api/client'
import type { Discussion, DiscussionComment } from '@/api/discussionService'
import { COMMUNITY_FALLBACK_DISCUSSIONS } from '@/fallbacks/communityFallback'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  like: vi.fn(),
  unlike: vi.fn(),
  likeComment: vi.fn(),
  unlikeComment: vi.fn(),
  getSummary: vi.fn(),
  snapshot: vi.fn(),
  writeSnapshot: vi.fn(),
}))
vi.mock('@/api/discussionService', () => ({ discussionService: mocks }))
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: mocks.snapshot,
  setPublicSnapshot: mocks.writeSnapshot,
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

function holdSnapshotWrite() {
  const pending = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  mocks.writeSnapshot.mockImplementationOnce(() => {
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
    mocks.like.mockReset()
    mocks.unlike.mockReset()
    mocks.likeComment.mockReset()
    mocks.unlikeComment.mockReset()
    mocks.snapshot.mockReset()
    mocks.writeSnapshot.mockReset().mockResolvedValue(undefined)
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

  it.each(['another', 42])('ignores a detail snapshot with an unrelated ID (%s)', async (id) => {
    mocks.get.mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
    mocks.snapshot.mockResolvedValueOnce({ ...discussion('stale'), id })
    const store = useDiscussionsStore()
    store.currentDiscussion = discussion('previous')

    await expect(store.fetchDiscussion('42')).resolves.toBeNull()
    expect(store.currentDiscussion).toBeNull()
    expect(store.error).toBe('community.error.fetchFailed')
    expect(store.source).toBe('live')
  })

  it('uses the matching local discussion instead of an unrelated snapshot', async () => {
    const fallback = COMMUNITY_FALLBACK_DISCUSSIONS[0]
    if (!fallback) throw new Error('Expected a local discussion')
    mocks.get.mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
    mocks.snapshot.mockResolvedValueOnce(discussion('another'))
    const store = useDiscussionsStore()

    await expect(store.fetchDiscussion(fallback.id)).resolves.toEqual(fallback)
    expect(store.source).toBe('fallback')
    expect(store.error).toBeNull()
  })

  it('keeps a matching snapshot when the requested UUID uses different casing', async () => {
    const cached = discussion('01941ae0-1b8f-7000-8000-00000000000a')
    mocks.get.mockRejectedValueOnce(new ApiError('Service Unavailable', 503))
    mocks.snapshot.mockResolvedValueOnce(cached)
    const store = useDiscussionsStore()

    await expect(store.fetchDiscussion(cached.id.toUpperCase())).resolves.toEqual(cached)
    expect(store.source).toBe('cached')
    expect(store.error).toBeNull()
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

  it('keeps successful live feed pagination when snapshot writes fail', async () => {
    mocks.list
      .mockResolvedValueOnce(page([discussion('one')], 'page-two'))
      .mockResolvedValueOnce(page([discussion('one'), discussion('two')]))
    mocks.writeSnapshot.mockRejectedValue(
      new DOMException('Data could not be cloned', 'DataCloneError')
    )
    const store = useDiscussionsStore()

    await expect(store.fetchDiscussions(true)).resolves.toBe(true)
    expect(store.items.map((item) => item.id)).toEqual(['one'])
    expect(store.nextCursor).toBe('page-two')
    expect(store.total).toBeNull()
    expect(store.hasMore).toBe(true)
    expect(store.error).toBeNull()
    expect(store.source).toBe('live')

    await expect(store.loadMore()).resolves.toBe(true)
    expect(mocks.list.mock.lastCall?.[0]).toEqual({ limit: 20, cursor: 'page-two' })
    expect(store.items.map((item) => item.id)).toEqual(['one', 'two'])
    expect(store.total).toBe(2)
    expect(store.nextCursor).toBeNull()
    expect(store.hasMore).toBe(false)
    expect(store.isLoading).toBe(false)
    expect(store.error).toBeNull()
    expect(store.source).toBe('live')
    expect(mocks.snapshot).not.toHaveBeenCalled()
  })

  it('keeps a successful live detail when its snapshot write fails', async () => {
    const liveDiscussion = discussion('one')
    mocks.get.mockResolvedValue(liveDiscussion)
    mocks.writeSnapshot.mockRejectedValue(
      new DOMException('Data could not be cloned', 'DataCloneError')
    )
    const store = useDiscussionsStore()
    store.error = 'community.error.fetchFailed'

    await expect(store.fetchDiscussion('one')).resolves.toEqual(liveDiscussion)
    expect(store.currentDiscussion).toEqual(liveDiscussion)
    expect(store.error).toBeNull()
    expect(store.source).toBe('live')
    expect(mocks.snapshot).not.toHaveBeenCalled()
  })

  it('keeps successful live comment pagination when snapshot writes fail', async () => {
    mocks.getComments
      .mockResolvedValueOnce(page([comment('first', 'one')], 'page-two'))
      .mockResolvedValueOnce(page([comment('first', 'one'), comment('second', 'one')]))
    mocks.writeSnapshot.mockRejectedValue(
      new DOMException('Data could not be cloned', 'DataCloneError')
    )
    const store = useDiscussionsStore()

    await expect(store.fetchComments('one', true)).resolves.toBe(true)
    expect(store.currentComments.map((item) => item.id)).toEqual(['first'])
    expect(store.commentsTotal).toBe(1)
    expect(store.hasMoreComments).toBe(true)
    expect(store.source).toBe('live')

    await expect(store.loadMoreComments('one')).resolves.toBe(true)
    expect(mocks.getComments.mock.lastCall?.slice(0, 2)).toEqual([
      'one',
      { limit: 20, cursor: 'page-two' },
    ])
    expect(store.currentComments.map((item) => item.id)).toEqual(['first', 'second'])
    expect(store.commentsTotal).toBe(2)
    expect(store.hasMoreComments).toBe(false)
    expect(store.commentsLoading).toBe(false)
    expect(store.error).toBeNull()
    expect(store.source).toBe('live')
    expect(mocks.snapshot).not.toHaveBeenCalled()
  })

  it.each(['resolved', 'rejected'])(
    'cancels a superseded live feed after its snapshot write is %s',
    async (writeResult) => {
      mocks.list
        .mockResolvedValueOnce(page([discussion('older')], 'older-cursor'))
        .mockResolvedValueOnce(page([discussion('current')], 'current-cursor'))
      const snapshot = holdSnapshotWrite()
      const store = useDiscussionsStore()
      const pending = store.fetchDiscussions(true)
      await snapshot.started

      await expect(store.fetchDiscussions(true)).resolves.toBe(true)
      if (writeResult === 'resolved') snapshot.resolve()
      else snapshot.reject(new Error('snapshot write failed'))

      await expect(pending).resolves.toBe(false)
      expect(store.items.map((item) => item.id)).toEqual(['current'])
      expect(store.nextCursor).toBe('current-cursor')
      expect(store.total).toBeNull()
      expect(store.hasMore).toBe(true)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeNull()
      expect(store.source).toBe('live')
    }
  )

  it.each(['resolved', 'rejected'])(
    'cancels a superseded live detail after its snapshot write is %s',
    async (writeResult) => {
      mocks.get
        .mockResolvedValueOnce(discussion('older'))
        .mockResolvedValueOnce(discussion('current'))
      const snapshot = holdSnapshotWrite()
      const olderController = new AbortController()
      const currentController = new AbortController()
      const store = useDiscussionsStore()
      const pending = store.fetchDiscussion('older', { signal: olderController.signal })
      await snapshot.started

      await store.fetchDiscussion('current', { signal: currentController.signal })
      expect(olderController.signal.aborted).toBe(false)
      if (writeResult === 'resolved') snapshot.resolve()
      else snapshot.reject(new Error('snapshot write failed'))

      await expect(pending).resolves.toBeNull()
      expect(store.currentDiscussion?.id).toBe('current')
      expect(store.error).toBeNull()
      expect(store.source).toBe('live')
    }
  )

  it('cancels an externally aborted detail after its snapshot write completes', async () => {
    mocks.get.mockResolvedValue(discussion('one'))
    const snapshot = holdSnapshotWrite()
    const controller = new AbortController()
    const store = useDiscussionsStore()
    const pending = store.fetchDiscussion('one', { signal: controller.signal })
    await snapshot.started

    controller.abort()
    snapshot.resolve()

    await expect(pending).resolves.toBeNull()
    expect(store.currentDiscussion?.id).toBe('one')
    expect(store.error).toBeNull()
    expect(store.source).toBe('live')
  })

  it.each(['resolved', 'rejected'])(
    'cancels superseded live comments after their snapshot write is %s',
    async (writeResult) => {
      mocks.getComments
        .mockResolvedValueOnce(page([comment('older-comment', 'older')], 'older-cursor'))
        .mockResolvedValueOnce(page([comment('current-comment', 'current')]))
      const snapshot = holdSnapshotWrite()
      const store = useDiscussionsStore()
      const pending = store.fetchComments('older', true)
      await snapshot.started

      await expect(store.fetchComments('current', true)).resolves.toBe(true)
      if (writeResult === 'resolved') snapshot.resolve()
      else snapshot.reject(new Error('snapshot write failed'))

      await expect(pending).resolves.toBe(false)
      expect(store.currentComments.map((item) => item.id)).toEqual(['current-comment'])
      expect(store.commentsTotal).toBe(1)
      expect(store.hasMoreComments).toBe(false)
      expect(store.commentsLoading).toBe(false)
      expect(store.error).toBeNull()
      expect(store.source).toBe('live')
    }
  )

  it.each([
    {
      name: 'discussion like',
      method: 'likeDiscussion' as const,
      request: 'like' as const,
      prepare: (store: ReturnType<typeof useDiscussionsStore>) => {
        store.items = [discussion('one')]
      },
      resolve: { message: 'ok', like_count: 1 },
      read: (store: ReturnType<typeof useDiscussionsStore>) => store.items[0]?.is_liked,
    },
    {
      name: 'discussion unlike',
      method: 'unlikeDiscussion' as const,
      request: 'unlike' as const,
      prepare: (store: ReturnType<typeof useDiscussionsStore>) => {
        store.items = [{ ...discussion('one'), is_liked: true, likes_count: 1, like_count: 1 }]
      },
      resolve: { message: 'ok', like_count: 0 },
      read: (store: ReturnType<typeof useDiscussionsStore>) => store.items[0]?.is_liked,
    },
    {
      name: 'comment like',
      method: 'likeComment' as const,
      request: 'likeComment' as const,
      prepare: (store: ReturnType<typeof useDiscussionsStore>) => {
        store.currentComments = [comment('comment', 'one')]
      },
      resolve: undefined,
      read: (store: ReturnType<typeof useDiscussionsStore>) => store.currentComments[0]?.is_liked,
    },
    {
      name: 'comment unlike',
      method: 'unlikeComment' as const,
      request: 'unlikeComment' as const,
      prepare: (store: ReturnType<typeof useDiscussionsStore>) => {
        store.currentComments = [{ ...comment('comment', 'one'), is_liked: true, like_count: 1 }]
      },
      resolve: undefined,
      read: (store: ReturnType<typeof useDiscussionsStore>) => store.currentComments[0]?.is_liked,
    },
  ])('does not apply a stale $name mutation after private state reset', async (scenario) => {
    const pending = Promise.withResolvers<unknown>()
    mocks[scenario.request].mockReturnValueOnce(pending.promise)
    const store = useDiscussionsStore()
    scenario.prepare(store)
    const mutation = store[scenario.method](scenario.method.includes('Comment') ? 'comment' : 'one')

    store.$reset()
    scenario.prepare(store)
    pending.resolve(scenario.resolve)

    await expect(mutation).resolves.toEqual({ success: true })
    expect(scenario.read(store)).toBe(
      scenario.method === 'unlikeDiscussion' || scenario.method === 'unlikeComment'
        ? true
        : undefined
    )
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

  it('ignores an externally signaled detail request after private state reset', async () => {
    const pending = Promise.withResolvers<Discussion>()
    const controller = new AbortController()
    mocks.get.mockReturnValueOnce(pending.promise)
    const store = useDiscussionsStore()

    const request = store.fetchDiscussion('previous-session', { signal: controller.signal })
    store.$reset()
    pending.resolve({ ...discussion('previous-session'), is_liked: true })

    await expect(request).resolves.toBeNull()
    expect(controller.signal.aborted).toBe(false)
    expect(store.currentDiscussion).toBeNull()
  })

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
