import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useDiscussionsStore } from '../discussions'
import { ApiError } from '@/api/client'
import { COMMUNITY_FALLBACK_DISCUSSIONS } from '@/fallbacks/communityFallback'
import type { Discussion, DiscussionComment } from '@/api/discussionService'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  getComments: vi.fn(),
  getSummary: vi.fn(),
  snapshot: vi.fn(),
  setSnapshot: vi.fn().mockResolvedValue(undefined),
  deleteSnapshot: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/api/discussionService', () => ({ discussionService: mocks }))
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: mocks.snapshot,
  setPublicSnapshot: mocks.setSnapshot,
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
const comment = (id: string): DiscussionComment => ({
  id,
  discussion_id: 'post-1',
  content: id,
  user: { id: 'author', username: 'author' },
  like_count: 0,
  reply_count: 0,
  created_at: '2026-11-08T00:00:00Z',
})

describe('public discussion counts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    mocks.list.mockReset()
    mocks.get.mockReset()
    mocks.getComments.mockReset()
    mocks.snapshot.mockReset()
    mocks.setSnapshot.mockReset().mockResolvedValue(undefined)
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

  describe.each(['live', 'cached'] as const)('%s discussion pagination', (source) => {
    function respondWith(
      pages: Array<{
        items: Discussion[]
        next_cursor?: string | null
        has_more: boolean
      }>
    ) {
      if (source === 'live') {
        pages.forEach((page) => mocks.list.mockResolvedValueOnce(page))
      } else {
        mocks.list.mockRejectedValue(new Error('service unavailable'))
        pages.forEach((page) => mocks.snapshot.mockResolvedValueOnce(page))
      }
    }

    it.each(['page-two', 'page-three'])(
      'rejects a repeated %s cursor without changing the last accepted page and allows retry',
      async (repeated) => {
        respondWith([
          { items: [discussion('one')], next_cursor: 'page-two', has_more: true },
          { items: [discussion('two')], next_cursor: 'page-three', has_more: true },
          { items: [discussion('invalid')], next_cursor: repeated, has_more: true },
          { items: [discussion('three')], next_cursor: 'ignored', has_more: false },
        ])
        const store = useDiscussionsStore()
        expect(await store.fetchDiscussions(true)).toBe(true)
        expect(await store.loadMore()).toBe(true)
        const savedPages = mocks.setSnapshot.mock.calls.length

        await expect(store.loadMore()).resolves.toBe(false)
        expect(store.items.map(({ id }) => id)).toEqual(['one', 'two'])
        expect(store.nextCursor).toBe('page-three')
        expect(store.hasMore).toBe(true)
        expect(store.total).toBeNull()
        expect(store.source).toBe(source)
        expect(store.error).toBe('community.error.fetchFailed')
        expect(store.isLoading).toBe(false)
        expect(mocks.setSnapshot).toHaveBeenCalledTimes(savedPages)

        await expect(store.loadMore()).resolves.toBe(true)
        expect(mocks.list.mock.calls[3]?.[0]).toEqual({ limit: 20, cursor: 'page-three' })
        expect(store.items.map(({ id }) => id)).toEqual(['one', 'two', 'three'])
        expect(store.nextCursor).toBeNull()
        expect(store.hasMore).toBe(false)
        expect(store.total).toBe(3)
        expect(store.error).toBeNull()
      }
    )

    it.each([undefined, '   '])(
      'rejects a reset with invalid cursor %s without replacing the current feed',
      async (next_cursor) => {
        respondWith([
          { items: [discussion('one')], has_more: false },
          { items: [discussion('invalid')], next_cursor, has_more: true },
        ])
        const store = useDiscussionsStore()
        expect(await store.fetchDiscussions(true)).toBe(true)
        const savedPages = mocks.setSnapshot.mock.calls.length

        await expect(store.fetchDiscussions(true)).resolves.toBe(false)
        expect(store.items.map(({ id }) => id)).toEqual(['one'])
        expect(store.total).toBe(1)
        expect(store.nextCursor).toBeNull()
        expect(store.hasMore).toBe(false)
        expect(store.error).toBe('community.error.fetchFailed')
        expect(mocks.setSnapshot).toHaveBeenCalledTimes(savedPages)
      }
    )
  })

  it('starts a fresh cursor history after a successful reset', async () => {
    mocks.list
      .mockResolvedValueOnce({
        items: [discussion('old')],
        next_cursor: 'page-two',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [discussion('old-more')],
        next_cursor: 'page-three',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [discussion('fresh')],
        next_cursor: 'page-two',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [discussion('fresh-more')],
        next_cursor: 'page-three',
        has_more: true,
      })
    const store = useDiscussionsStore()
    expect(await store.fetchDiscussions(true)).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(await store.fetchDiscussions(true)).toBe(true)
    expect(await store.loadMore()).toBe(true)
    expect(store.items.map(({ id }) => id)).toEqual(['fresh', 'fresh-more'])
    expect(store.nextCursor).toBe('page-three')
  })

  it('clears cursor history when the store is reset', async () => {
    mocks.list
      .mockResolvedValueOnce({
        items: [discussion('old')],
        next_cursor: 'page-two',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [discussion('fresh')],
        next_cursor: 'page-two',
        has_more: true,
      })
    const store = useDiscussionsStore()
    expect(await store.fetchDiscussions(true)).toBe(true)
    store.$reset()
    expect(await store.fetchDiscussions()).toBe(true)
    expect(store.items.map(({ id }) => id)).toEqual(['fresh'])
    expect(store.nextCursor).toBe('page-two')
  })

  describe.each(['live', 'cached'] as const)('%s discussion comment pagination', (source) => {
    function respondWith(
      pages: Array<{
        items: DiscussionComment[]
        next_cursor?: string | null
        has_more: boolean
      }>
    ) {
      if (source === 'live') {
        pages.forEach((page) => mocks.getComments.mockResolvedValueOnce(page))
      } else {
        mocks.getComments.mockRejectedValue(new Error('service unavailable'))
        pages.forEach((page) => mocks.snapshot.mockResolvedValueOnce(page))
      }
    }

    it.each(['page-two', 'page-three'])(
      'rejects a repeated %s cursor without changing accepted comments and allows retry',
      async (repeated) => {
        respondWith([
          { items: [comment('one')], next_cursor: 'page-two', has_more: true },
          { items: [comment('two')], next_cursor: 'page-three', has_more: true },
          { items: [comment('invalid')], next_cursor: repeated, has_more: true },
          { items: [comment('three')], next_cursor: 'ignored', has_more: false },
        ])
        const store = useDiscussionsStore()
        expect(await store.fetchComments('post-1', true)).toBe(true)
        expect(await store.loadMoreComments('post-1')).toBe(true)
        const savedPages = mocks.setSnapshot.mock.calls.length

        await expect(store.loadMoreComments('post-1')).resolves.toBe(false)
        expect(store.currentComments.map(({ id }) => id)).toEqual(['one', 'two'])
        expect(store.commentsTotal).toBe(2)
        expect(store.hasMoreComments).toBe(true)
        expect(store.commentsLoading).toBe(false)
        expect(store.source).toBe(source)
        expect(mocks.setSnapshot).toHaveBeenCalledTimes(savedPages)

        await expect(store.loadMoreComments('post-1')).resolves.toBe(true)
        expect(mocks.getComments.mock.calls[3]?.[1]).toEqual({
          limit: 20,
          cursor: 'page-three',
        })
        expect(store.currentComments.map(({ id }) => id)).toEqual(['one', 'two', 'three'])
        expect(store.commentsTotal).toBe(3)
        expect(store.hasMoreComments).toBe(false)
        await expect(store.loadMoreComments('post-1')).resolves.toBe(false)
        expect(mocks.getComments).toHaveBeenCalledTimes(4)
      }
    )

    it.each([undefined, '   '])(
      'rejects a reset with invalid comment cursor %s without replacing accepted comments',
      async (next_cursor) => {
        respondWith([
          { items: [comment('one')], has_more: false },
          { items: [comment('invalid')], next_cursor, has_more: true },
        ])
        const store = useDiscussionsStore()
        expect(await store.fetchComments('post-1', true)).toBe(true)
        const savedPages = mocks.setSnapshot.mock.calls.length

        await expect(store.fetchComments('post-1', true)).resolves.toBe(false)
        expect(store.currentComments.map(({ id }) => id)).toEqual(['one'])
        expect(store.commentsTotal).toBe(1)
        expect(store.hasMoreComments).toBe(false)
        expect(store.commentsLoading).toBe(false)
        expect(mocks.setSnapshot).toHaveBeenCalledTimes(savedPages)
      }
    )

    it('starts fresh comment cursor history after successful refreshes and store resets', async () => {
      respondWith([
        { items: [comment('old')], next_cursor: 'page-two', has_more: true },
        { items: [comment('old-more')], next_cursor: 'page-three', has_more: true },
        { items: [comment('fresh')], next_cursor: 'page-two', has_more: true },
        { items: [comment('fresh-more')], next_cursor: 'page-three', has_more: true },
        { items: [comment('after-reset')], next_cursor: 'page-two', has_more: true },
      ])
      const store = useDiscussionsStore()
      expect(await store.fetchComments('post-1', true)).toBe(true)
      expect(await store.loadMoreComments('post-1')).toBe(true)
      expect(await store.fetchComments('post-1', true)).toBe(true)
      expect(await store.loadMoreComments('post-1')).toBe(true)
      expect(store.currentComments.map(({ id }) => id)).toEqual(['fresh', 'fresh-more'])

      store.$reset()
      expect(await store.fetchComments('post-1')).toBe(true)
      expect(store.currentComments.map(({ id }) => id)).toEqual(['after-reset'])
      expect(store.hasMoreComments).toBe(true)
    })
  })

  it('deduplicates comments within each page and across accepted pages', async () => {
    mocks.getComments
      .mockResolvedValueOnce({
        items: [comment('one'), comment('one')],
        next_cursor: 'page-two',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [comment('one'), comment('two'), comment('two')],
        has_more: false,
      })
    const store = useDiscussionsStore()
    expect(await store.fetchComments('post-1', true)).toBe(true)
    expect(store.currentComments.map(({ id }) => id)).toEqual(['one'])
    expect(await store.loadMoreComments('post-1')).toBe(true)
    expect(store.currentComments.map(({ id }) => id)).toEqual(['one', 'two'])
    expect(store.commentsTotal).toBe(2)
  })

  it('clears the detail error after a successful retry', async () => {
    mocks.get
      .mockRejectedValueOnce(new Error('request rejected'))
      .mockResolvedValueOnce(discussion('one'))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('one')
    expect(store.error).toBe('community.error.fetchFailed')
    expect(store.discussionError).toBe('community.error.fetchFailed')
    await store.fetchDiscussion('one')
    expect(store.currentDiscussion?.id).toBe('one')
    expect(store.error).toBeNull()
    expect(store.discussionError).toBeNull()
  })

  it('isolates the detail result from a list failure during snapshot persistence', async () => {
    const list = Promise.withResolvers<never>()
    const persistence = Promise.withResolvers<void>()
    mocks.list.mockReturnValueOnce(list.promise)
    mocks.get.mockResolvedValueOnce(discussion('one'))
    mocks.setSnapshot.mockReturnValueOnce(persistence.promise)
    const store = useDiscussionsStore()

    const listRequest = store.fetchDiscussions(true)
    const detailRequest = store.fetchDiscussion('one')
    await vi.waitFor(() => expect(mocks.setSnapshot).toHaveBeenCalledOnce())
    list.reject(new Error('list request failed'))
    await expect(listRequest).resolves.toBe(false)
    persistence.resolve()

    await expect(detailRequest).resolves.toMatchObject({ id: 'one' })
    expect(store.discussionError).toBeNull()
    expect(store.error).toBe('community.error.fetchFailed')
  })

  it('preserves a missing detail error when a list refresh succeeds', async () => {
    mocks.get.mockRejectedValueOnce(new ApiError('Discussion not found', 404))
    mocks.list.mockResolvedValueOnce({ items: [discussion('other')], has_more: false })
    const store = useDiscussionsStore()

    await expect(store.fetchDiscussion('missing')).resolves.toBeNull()
    await expect(store.fetchDiscussions(true)).resolves.toBe(true)

    expect(store.discussionError).toBe('common.notFound')
    expect(store.error).toBeNull()
    expect(store.currentDiscussion).toBeNull()
    store.$reset()
    expect(store.discussionError).toBeNull()
  })

  it('clears a previous detail error after loading a cached discussion', async () => {
    mocks.get
      .mockRejectedValueOnce(new ApiError('Discussion not found', 404))
      .mockRejectedValueOnce(new Error('service unavailable'))
    mocks.snapshot.mockResolvedValueOnce(discussion('one'))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('missing')

    await expect(store.fetchDiscussion('one')).resolves.toMatchObject({ id: 'one' })
    expect(store.discussionError).toBeNull()
    expect(store.source).toBe('cached')
  })

  it('does not display a different discussion from a snapshot and recovers on retry', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    mocks.get
      .mockResolvedValueOnce(discussion('previous'))
      .mockRejectedValue(new ApiError('Unavailable', 503))
    mocks.snapshot.mockResolvedValueOnce(discussion('other')).mockResolvedValueOnce(discussion(id))
    const store = useDiscussionsStore()
    await store.fetchDiscussion('previous')

    await expect(store.fetchDiscussion(id)).resolves.toBeNull()
    expect(store.currentDiscussion).toBeNull()
    expect(store.discussionError).toBe('community.error.fetchFailed')
    await expect(store.fetchDiscussion(id.toUpperCase())).resolves.toMatchObject({ id })
    expect(store.discussionError).toBeNull()
    expect(store.source).toBe('cached')
    expect(mocks.setSnapshot).toHaveBeenCalledOnce()
  })

  it('uses the matching bundled discussion instead of an unrelated or malformed snapshot', async () => {
    const { id } = COMMUNITY_FALLBACK_DISCUSSIONS[0]!
    mocks.get.mockRejectedValue(new ApiError('Unavailable', 503))
    mocks.snapshot.mockResolvedValueOnce(discussion('other')).mockResolvedValueOnce({ id: [id] })
    const store = useDiscussionsStore()

    await expect(store.fetchDiscussion(id)).resolves.toMatchObject({ id })
    expect(store.source).toBe('fallback')
    await expect(store.fetchDiscussion(id)).resolves.toMatchObject({ id })
    expect(store.source).toBe('fallback')
  })

  it('does not restore an older snapshot of a confirmed deletion after a session change', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    mocks.get.mockRejectedValue(new ApiError('Unavailable', 503))
    mocks.snapshot.mockResolvedValue(discussion(id))
    const store = useDiscussionsStore()
    await store.invalidateDeletedDiscussion(id)
    store.$reset()

    await expect(store.fetchDiscussion(id.toUpperCase())).resolves.toBeNull()
    expect(store.currentDiscussion).toBeNull()
    expect(store.discussionError).toBe('community.error.fetchFailed')
  })

  it.each(['deleted', 'not found'] as const)(
    'does not restore a %s discussion during a subsequent outage',
    async (reason) => {
      const snapshots = new Map<string, Discussion>()
      mocks.setSnapshot.mockImplementation((scope, { id }, data) => snapshots.set(scope + id, data))
      mocks.snapshot.mockImplementation((scope, { id }) => snapshots.get(scope + id))
      mocks.deleteSnapshot.mockImplementation((scope, { id }) => snapshots.delete(scope + id))
      const target = '019ab001-0000-7000-8000-000000000001'
      mocks.get.mockResolvedValueOnce(discussion('other')).mockResolvedValueOnce(discussion(target))
      const store = useDiscussionsStore()
      await store.fetchDiscussion('other')
      await store.fetchDiscussion(target.toUpperCase())
      expect(store.currentDiscussion?.id).toBe(target)
      if (reason === 'deleted') {
        await store.invalidateDeletedDiscussion(target)
      } else {
        mocks.get.mockRejectedValueOnce(new ApiError('Discussion not found', 404))
        await store.fetchDiscussion(target)
      }
      expect(store.currentDiscussion).toBeNull()
      expect(store.discussionError).toBe('common.notFound')

      mocks.get.mockRejectedValue(new ApiError('Unavailable', 503))
      await expect(store.fetchDiscussion(target.toUpperCase())).resolves.toBeNull()
      expect(store.discussionError).toBe('community.error.fetchFailed')
      await expect(store.fetchDiscussion('other')).resolves.toMatchObject({ id: 'other' })
      expect(store.source).toBe('cached')
    }
  )

  it.each([
    { id: 'deleted', expected: null, error: 'common.notFound', writes: 0 },
    { id: 'other', expected: 'other', error: null, writes: 1 },
  ])(
    'only invalidates pending detail reads for the deleted discussion (reading $id)',
    async ({ id, expected, error, writes }) => {
      const response = Promise.withResolvers<Discussion>()
      mocks.get.mockReturnValueOnce(response.promise)
      const store = useDiscussionsStore()
      const controller = new AbortController()
      const pending = store.fetchDiscussion(id, { signal: controller.signal })
      await store.invalidateDeletedDiscussion('deleted')
      response.resolve(discussion(id))
      await pending

      expect(controller.signal.aborted).toBe(false)
      expect(store.currentDiscussion?.id ?? null).toBe(expected)
      expect(store.discussionError).toBe(error)
      expect(mocks.setSnapshot).toHaveBeenCalledTimes(writes)
    }
  )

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

  it('removes a confirmed deletion without dropping the pending next page', async () => {
    const response = Promise.withResolvers<{
      items: Discussion[]
      next_cursor: string
      has_more: boolean
    }>()
    mocks.list
      .mockResolvedValueOnce({
        items: [discussion('deleted'), discussion('kept')],
        next_cursor: 'second',
        has_more: true,
      })
      .mockReturnValueOnce(response.promise)
      .mockResolvedValueOnce({ items: [discussion('last')], has_more: false })
    const store = useDiscussionsStore()
    await store.fetchDiscussions(true)
    const nextPage = store.loadMore()

    await store.invalidateDeletedDiscussion('DELETED')
    expect(store.items.map(({ id }) => id)).toEqual(['kept'])
    expect(store.total).toBeNull()
    response.resolve({
      items: [discussion('deleted'), discussion('late')],
      next_cursor: 'third',
      has_more: true,
    })
    await expect(nextPage).resolves.toBe(true)
    expect(store.items.map(({ id }) => id)).toEqual(['kept', 'late'])

    await expect(store.loadMore()).resolves.toBe(true)
    expect(mocks.list).toHaveBeenLastCalledWith({ limit: 20, cursor: 'third' }, expect.any(Object))
    expect(store.items.map(({ id }) => id)).toEqual(['kept', 'late', 'last'])
    expect(store.total).toBe(3)
  })

  it('keeps a confirmed deletion out of an older offline snapshot', async () => {
    const cachedPage = { items: [discussion('deleted'), discussion('kept')], has_more: false }
    mocks.list.mockResolvedValueOnce(cachedPage).mockRejectedValueOnce(new ApiError('Offline', 503))
    mocks.snapshot.mockResolvedValueOnce(cachedPage)
    const store = useDiscussionsStore()
    await store.fetchDiscussions(true)

    await store.invalidateDeletedDiscussion('deleted')
    expect(store.total).toBe(1)
    store.$reset()
    await expect(store.fetchDiscussions(true)).resolves.toBe(true)

    expect(store.items.map(({ id }) => id)).toEqual(['kept'])
    expect(store.total).toBe(1)
    expect(store.source).toBe('cached')
  })

  it('does not apply a stale list snapshot after a newer request completes', async () => {
    const staleSnapshot = Promise.withResolvers<{
      items: Discussion[]
      next_cursor?: string | null
      has_more: boolean
    }>()
    mocks.list
      .mockRejectedValueOnce(new Error('service unavailable'))
      .mockResolvedValueOnce({ items: [discussion('fresh')], has_more: false })
    mocks.snapshot.mockReturnValueOnce(staleSnapshot.promise)

    const store = useDiscussionsStore()
    const staleRequest = store.fetchDiscussions(true)
    await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledOnce())

    const freshRequest = store.fetchDiscussions(true)
    await expect(freshRequest).resolves.toBe(true)
    staleSnapshot.resolve({ items: [discussion('stale')], has_more: false })

    await expect(staleRequest).resolves.toBe(false)
    expect(store.items.map((item) => item.id)).toEqual(['fresh'])
    expect(store.source).toBe('live')
  })

  it.each(['live', 'cached'] as const)(
    'keeps reset detail state when an externally controlled %s request completes',
    async (source) => {
      const response = Promise.withResolvers<Discussion>()
      if (source === 'live') {
        mocks.get.mockReturnValueOnce(response.promise)
      } else {
        mocks.get.mockRejectedValueOnce(new Error('service unavailable'))
        mocks.snapshot.mockReturnValueOnce(response.promise)
      }
      const store = useDiscussionsStore()
      const controller = new AbortController()
      const request = store.fetchDiscussion('stale', { signal: controller.signal })
      await vi.waitFor(() =>
        expect(mocks.snapshot).toHaveBeenCalledTimes(source === 'cached' ? 1 : 0)
      )

      store.$reset()
      expect(controller.signal.aborted).toBe(false)
      response.resolve(discussion('stale'))

      await expect(request).resolves.toBeNull()
      expect(store.currentDiscussion).toBeNull()
      expect(store.discussionError).toBeNull()
      expect(store.error).toBeNull()
      expect(store.source).toBe('live')
      expect(mocks.setSnapshot).not.toHaveBeenCalled()
    }
  )

  it('keeps reset detail errors clear when an externally controlled request fails', async () => {
    const response = Promise.withResolvers<Discussion>()
    mocks.get.mockReturnValueOnce(response.promise)
    const store = useDiscussionsStore()
    const controller = new AbortController()
    const request = store.fetchDiscussion('missing', { signal: controller.signal })

    store.$reset()
    response.reject(new ApiError('Discussion not found', 404))

    await expect(request).resolves.toBeNull()
    expect(controller.signal.aborted).toBe(false)
    expect(store.currentDiscussion).toBeNull()
    expect(store.discussionError).toBeNull()
    expect(store.error).toBeNull()
    expect(mocks.snapshot).not.toHaveBeenCalled()
    expect(mocks.deleteSnapshot).not.toHaveBeenCalled()
  })

  it('does not apply a stale detail snapshot after a newer request completes', async () => {
    const staleSnapshot = Promise.withResolvers<Discussion>()
    mocks.get
      .mockRejectedValueOnce(new Error('service unavailable'))
      .mockResolvedValueOnce(discussion('fresh'))
    mocks.snapshot.mockReturnValueOnce(staleSnapshot.promise)

    const store = useDiscussionsStore()
    const staleRequest = store.fetchDiscussion('stale')
    await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledOnce())

    await expect(store.fetchDiscussion('fresh')).resolves.toMatchObject({ id: 'fresh' })
    staleSnapshot.resolve(discussion('stale'))

    await expect(staleRequest).resolves.toBeNull()
    expect(store.currentDiscussion?.id).toBe('fresh')
    expect(store.source).toBe('live')
  })

  it('does not apply a stale comment snapshot after a newer request completes', async () => {
    const staleSnapshot = Promise.withResolvers<{
      items: DiscussionComment[]
      next_cursor?: string | null
      has_more: boolean
    }>()
    mocks.getComments
      .mockRejectedValueOnce(new Error('service unavailable'))
      .mockResolvedValueOnce({ items: [comment('fresh')], has_more: false })
    mocks.snapshot.mockReturnValueOnce(staleSnapshot.promise)

    const store = useDiscussionsStore()
    const staleRequest = store.fetchComments('post-1', true)
    await vi.waitFor(() => expect(mocks.snapshot).toHaveBeenCalledOnce())

    const freshRequest = store.fetchComments('post-1', true)
    await expect(freshRequest).resolves.toBe(true)
    staleSnapshot.resolve({ items: [comment('stale')], has_more: false })

    await expect(staleRequest).resolves.toBe(false)
    expect(store.currentComments.map((item) => item.id)).toEqual(['fresh'])
    expect(store.source).toBe('live')
  })
})
