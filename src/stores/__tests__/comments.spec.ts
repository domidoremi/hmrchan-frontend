import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type CommentListResponse } from '@/api'
import type { Comment } from '@/types'
import { commentRateLimiter } from '@/utils/security'
import { useCommentsStore } from '../comments'

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

const commentServiceMocks = vi.hoisted(() => ({
  favoriteComment: vi.fn(),
  likeComment: vi.fn(),
  reportComment: vi.fn(),
  unfavoriteComment: vi.fn(),
  unlikeComment: vi.fn(),
}))

vi.mock('@/utils/security', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/security')>()),
  validateComment: () => ({ valid: true }),
  commentRateLimiter: {
    canProceed: () => true,
    getRemainingTime: () => 0,
    record: vi.fn(),
  },
}))

vi.mock('@/api/client', () => {
  class MockApiError extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  }

  return {
    ApiError: MockApiError,
    apiClient: {
      get: apiMocks.get,
      post: apiMocks.post,
      delete: apiMocks.delete,
    },
  }
})

vi.mock('@/api', async () => {
  const [{ ApiError, apiClient }, { commentService }] = await Promise.all([
    import('@/api/client'),
    import('@/api/commentService'),
  ])
  return {
    ApiError,
    apiClient,
    commentService: { ...commentService, ...commentServiceMocks },
  }
})

function commentFixture(id: string, content: string, overrides: Partial<Comment> = {}): Comment {
  return {
    id,
    content,
    parent_id: null,
    like_count: 0,
    reply_count: 0,
    is_liked: false,
    is_favorited: false,
    created_at: '2026-04-10T00:00:00.000Z',
    user: { id: 'user-1', username: 'reader' },
    ...overrides,
  }
}

describe('comments store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    apiMocks.get.mockReset()
    apiMocks.post.mockReset()
    apiMocks.delete.mockReset()
    vi.mocked(commentRateLimiter.record).mockClear()
    commentServiceMocks.favoriteComment.mockReset()
    commentServiceMocks.likeComment.mockReset()
    commentServiceMocks.reportComment.mockReset()
    commentServiceMocks.unfavoriteComment.mockReset()
    commentServiceMocks.unlikeComment.mockReset()
  })

  it('preserves punctuation and URL text when creating a post comment', async () => {
    const store = useCommentsStore()
    const content = "Tom & Jerry's page: https://example.com/a?x=1&y=2"
    apiMocks.post.mockResolvedValueOnce(commentFixture('plain-text-comment', content))

    const result = await store.addComment('post-1', { content })

    expect(result.success).toBe(true)
    expect(apiMocks.post).toHaveBeenCalledWith(
      '/posts/post-1/comments',
      { content, parent_id: null, image_ids: undefined },
      { skipErrorToast: true }
    )
    expect(store.getCommentsByPostId('post-1')[0]?.content).toBe(content)
  })

  it('keeps a confirmed comment when optional image lookups have invalid or missing data', async () => {
    const store = useCommentsStore()
    const comment = commentFixture('new', 'Photos')
    const image = { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001', url: '/photos/available.jpg' }
    const imageIds = ['empty', 'missing', 'failed', 'mismatch', 'blank-url', image.id.toUpperCase()]
    apiMocks.post.mockResolvedValueOnce(comment)
    apiMocks.get
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('Image unavailable'))
      .mockResolvedValueOnce({ id: 'unrelated', url: '/photos/unrelated.jpg' })
      .mockResolvedValueOnce({ id: 'blank-url', url: ' ' })
      .mockResolvedValueOnce(image)

    const result = await store.addComment('post-1', {
      content: comment.content,
      image_ids: imageIds,
    })

    const expected = { id: comment.id, image_ids: imageIds, images: [image] }
    expect(result).toMatchObject({ success: true, data: expected })
    expect(apiMocks.get.mock.calls).toEqual(
      imageIds.map((id) => [`/comment-images/${id}`, { skipErrorToast: true }])
    )
    expect(apiMocks.post).toHaveBeenCalledTimes(1)
    expect(store.getCommentsByPostId('post-1')).toMatchObject([expected])
    expect(store.getCommentsCount('post-1')).toBe(1)
    expect(store.error).toBeNull()
  })

  it('preserves the first page order and normalizes nested comments', async () => {
    const store = useCommentsStore()

    apiMocks.get.mockResolvedValue({
      items: [
        {
          id: 'comment-2',
          content: 'Second',
          created_at: '2026-04-10T00:00:00.000Z',
          likes_count: 1,
          replies: [],
        },
        {
          id: 'comment-1',
          content: 'First',
          created_at: '2026-04-12T00:00:00.000Z',
          like_count: 3,
          replies_count: 1,
          replies: [
            {
              id: 'reply-1',
              content: 'Reply',
              created_at: '2026-04-12T01:00:00.000Z',
              likes_count: 2,
            },
          ],
        },
      ],
      next_cursor: null,
      has_more: false,
    })

    const result = await store.fetchComments('post-1', 'newest')

    expect(result.success).toBe(true)
    expect(store.getCommentsByPostId('post-1').map((comment) => comment.id)).toEqual([
      'comment-2',
      'comment-1',
    ])
    expect(store.getCommentsByPostId('post-1')[0]?.like_count).toBe(1)
    expect(store.getCommentsByPostId('post-1')[1]?.replies_count).toBe(1)
    expect(store.getCommentsCount('post-1')).toBe(3)
  })

  it.each([
    { scenario: 'omits the confirmed root', overlap: false, deleted: false },
    { scenario: 'contains the same root', overlap: true, deleted: false },
    { scenario: 'contains a root since deleted', overlap: true, deleted: true },
  ])(
    'reconciles a late reset page that $scenario without retaining old cached rows',
    async ({ overlap, deleted }) => {
      const store = useCommentsStore()
      const page = Promise.withResolvers<CommentListResponse>()
      const root = commentFixture('confirmed-root', 'Just submitted')
      const first = commentFixture('server-first', 'First by server order', { like_count: 12 })
      const second = commentFixture('server-second', 'Second by server order', { like_count: 7 })
      const serverRows = [first, second]
      const cursor = 'reset+/=opaque'
      apiMocks.get
        .mockResolvedValueOnce({
          items: [{ id: 'old-cache', content: 'From the previous read' }],
          has_more: true,
          next_cursor: 'old-cursor',
        })
        .mockReturnValueOnce(page.promise)
        .mockResolvedValueOnce({ items: [], has_more: false })
      apiMocks.post.mockResolvedValueOnce(root)
      apiMocks.delete.mockResolvedValueOnce(undefined)

      await store.fetchComments('post-1', 'newest')
      expect(store.getNextCommentsCursor('post-1', 'newest')).toBe('old-cursor')
      const pending = store.fetchComments('post-1', 'popular')
      expect(store.getNextCommentsCursor('post-1', 'popular')).toBeNull()
      await expect(store.addComment('post-1', { content: root.content })).resolves.toMatchObject({
        success: true,
        data: root,
      })
      expect(store.getCommentsByPostId('post-1').map(({ id }) => id)).toEqual([
        root.id,
        'old-cache',
      ])
      const deletion = deleted ? await store.deleteComment('post-1', root.id) : null
      expect(deletion).toEqual(deleted ? { success: true } : null)

      page.resolve({
        items: overlap ? [first, root, second] : serverRows,
        has_more: true,
        next_cursor: cursor,
      })
      await expect(pending).resolves.toMatchObject({ success: true })
      expect(store.isLoading).toBe(false)
      expect(store.getNextCommentsCursor('post-1', 'newest')).toBeNull()
      expect(store.getNextCommentsCursor('post-1', 'popular')).toBe(cursor)

      const comments = store.getCommentsByPostId('post-1')
      expect(comments.filter(({ id }) => id !== root.id)).toMatchObject(serverRows)
      expect(comments.filter(({ id }) => id === root.id)).toMatchObject(deleted ? [] : [root])

      await expect(store.loadMoreComments('post-1', 'popular')).resolves.toMatchObject({
        success: true,
      })
      expect(apiMocks.get).toHaveBeenLastCalledWith(
        '/posts/post-1/comments?limit=20&cursor=reset%2B%2F%3Dopaque&sort=popular',
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect(store.getNextCommentsCursor('post-1', 'popular')).toBeNull()
    }
  )

  it.each([
    { scenario: 'omits the new reply', echoed: false, deleted: false },
    { scenario: 'includes the new reply', echoed: true, deleted: false },
    { scenario: 'includes the since-deleted reply', echoed: true, deleted: true },
  ])('reconciles a late sort result that $scenario', async ({ echoed, deleted }) => {
    const store = useCommentsStore()
    const root = commentFixture('root', 'Parent')
    const submitted = commentFixture('reply', 'Just submitted', { parent_id: root.id })
    const serverReply = { ...submitted, like_count: 2 }
    const page = Promise.withResolvers<CommentListResponse>()
    const submission = Promise.withResolvers<Comment>()
    apiMocks.get
      .mockResolvedValueOnce({ items: [root], has_more: false })
      .mockReturnValueOnce(page.promise)
    apiMocks.post.mockReturnValueOnce(submission.promise)
    await store.fetchComments('post-1')
    const sending = store.addComment('post-1', { content: submitted.content, parent_id: root.id })
    const sorting = store.fetchComments('post-1', 'popular')
    submission.resolve(submitted)
    await expect(sending).resolves.toMatchObject({ success: true })
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([submitted])
    if (deleted) await store.deleteComment('post-1', submitted.id)

    page.resolve({
      items: [
        {
          ...root,
          like_count: 3,
          replies: echoed ? [serverReply] : [],
          reply_count: echoed ? 1 : 0,
        },
      ],
      has_more: false,
    })
    await expect(sorting).resolves.toMatchObject({ success: true })
    const expected = deleted ? [] : [echoed ? serverReply : submitted]
    expect(store.getCommentsByPostId('post-1')).toMatchObject([
      {
        id: root.id,
        like_count: 3,
        reply_count: expected.length,
        replies_count: expected.length,
        replies: expected,
      },
    ])
  })

  it.each([2, 3])(
    'keeps the new reply after a partial preview reporting %i replies',
    async (total) => {
      const store = useCommentsStore()
      const root = commentFixture('root', 'Parent', { reply_count: 2 })
      const preview = commentFixture('first', 'First reply', { parent_id: root.id })
      const missing = commentFixture('second', 'Older reply', { parent_id: root.id })
      const submitted = commentFixture('third', 'Just submitted', { parent_id: root.id })
      const page = Promise.withResolvers<CommentListResponse>()
      apiMocks.get
        .mockResolvedValueOnce({
          items: [{ ...root, replies: [preview, missing] }],
          has_more: false,
        })
        .mockReturnValueOnce(page.promise)
        .mockResolvedValueOnce({ items: [preview, missing, submitted], has_more: false })
      apiMocks.post.mockResolvedValueOnce(submitted)
      await store.fetchComments('post-1')
      const sorting = store.fetchComments('post-1', 'oldest')
      await store.addComment('post-1', { content: submitted.content, parent_id: root.id })
      page.resolve({
        items: [{ ...root, replies: [preview], reply_count: total }],
        has_more: false,
      })
      await sorting
      expect(store.getCommentsByPostId('post-1')[0]).toMatchObject({
        replies: [preview, submitted],
        reply_count: 3,
        replies_count: 3,
      })
      await store.fetchReplies(root.id, 'post-1')
      expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([
        preview,
        missing,
        submitted,
      ])
    }
  )

  it('keeps the first-page position and richer row when a root POST confirms later', async () => {
    const store = useCommentsStore()
    const root = commentFixture('confirmed-root', 'Just submitted')
    const first = commentFixture('server-first', 'First by server order')
    const second = commentFixture('server-last', 'Last by server order')
    const richerRoot = {
      ...root,
      like_count: 4,
      is_liked: true,
      is_favorited: true,
      reply_count: 1,
      replies_count: 1,
      replies: [
        commentFixture('server-reply', 'Already replied', { parent_id: root.id, like_count: 2 }),
      ],
    }
    const submission = Promise.withResolvers<typeof root>()
    const page = Promise.withResolvers<CommentListResponse>()
    apiMocks.post.mockReturnValueOnce(submission.promise)
    apiMocks.get.mockReturnValueOnce(page.promise)

    const pendingPost = store.addComment('post-1', { content: root.content })
    const pendingPage = store.fetchComments('post-1', 'oldest')
    page.resolve({ items: [first, richerRoot, second], has_more: true, next_cursor: 'page-2' })
    await expect(pendingPage).resolves.toMatchObject({ success: true })
    expect(store.isLoading).toBe(true)
    expect(store.getCommentsByPostId('post-1')).toMatchObject([first, richerRoot, second])

    submission.resolve(root)
    await expect(pendingPost).resolves.toMatchObject({ success: true, data: root })
    expect(store.isLoading).toBe(false)

    expect(store.getCommentsByPostId('post-1')).toMatchObject([first, richerRoot, second])
    expect(store.getNextCommentsCursor('post-1', 'oldest')).toBe('page-2')
  })

  it.each([
    { kind: 'root', parentId: null, deleted: true },
    { kind: 'reply', parentId: 'parent', deleted: true },
    { kind: 'root', parentId: null, deleted: false },
    { kind: 'reply', parentId: 'parent', deleted: false },
  ])(
    'reconciles a late $kind submission after the first page and deletion (confirmed: $deleted)',
    async ({ parentId, deleted }) => {
      const store = useCommentsStore()
      const comment = { id: 'submitted', content: 'Just submitted', parent_id: parentId }
      const serverComment = { ...comment, like_count: 2 }
      const parent = { id: 'parent', content: 'Parent' }
      const serverParent = { ...parent, replies: [serverComment], reply_count: 1 }
      const other = { id: 'other', content: 'Keep this comment' }
      const submission = Promise.withResolvers<typeof comment>()
      apiMocks.post.mockReturnValueOnce(submission.promise)
      apiMocks.get.mockResolvedValueOnce({
        items: parentId ? [serverParent, other] : [other, serverComment],
        has_more: true,
        next_cursor: 'page-2',
      })
      if (deleted) apiMocks.delete.mockResolvedValueOnce(undefined)
      else apiMocks.delete.mockRejectedValueOnce(new Error('delete failed'))

      const pending = store.addComment('post-1', {
        content: comment.content,
        ...(parentId ? { parent_id: parentId } : {}),
      })
      await expect(store.fetchComments('post-1', 'oldest')).resolves.toMatchObject({
        success: true,
      })
      await expect(store.deleteComment('post-1', comment.id)).resolves.toMatchObject({
        success: deleted,
      })

      const expected = parentId
        ? [deleted ? { ...parent, replies: [], reply_count: 0 } : serverParent, other]
        : deleted
          ? [other]
          : [other, serverComment]
      expect(store.getCommentsByPostId('post-1')).toMatchObject(expected)

      submission.resolve(comment)
      await expect(pending).resolves.toMatchObject({ success: true, data: comment })

      expect(store.getCommentsByPostId('post-1')).toMatchObject(expected)
      expect(store.getNextCommentsCursor('post-1', 'oldest')).toBe('page-2')
    }
  )

  it('accepts a different pending comment after a confirmed deletion on the same post', async () => {
    const store = useCommentsStore()
    const removed = { id: 'removed', content: 'Deleted while waiting' }
    const retained = { id: 'retained', content: 'Another submission' }
    const removedSubmission = Promise.withResolvers<typeof removed>()
    const retainedSubmission = Promise.withResolvers<typeof retained>()
    apiMocks.post
      .mockReturnValueOnce(removedSubmission.promise)
      .mockReturnValueOnce(retainedSubmission.promise)
    apiMocks.get.mockResolvedValueOnce({ items: [removed], has_more: false })
    apiMocks.delete.mockResolvedValueOnce(undefined)

    const pendingRemoved = store.addComment('post-1', { content: removed.content })
    const pendingRetained = store.addComment('post-1', { content: retained.content })
    await store.fetchComments('post-1')
    await expect(store.deleteComment('post-1', removed.id)).resolves.toEqual({ success: true })

    removedSubmission.resolve(removed)
    retainedSubmission.resolve(retained)
    await Promise.all([pendingRemoved, pendingRetained])

    expect(store.getCommentsByPostId('post-1')).toMatchObject([retained])
  })

  it('accepts an empty first page from the canonical endpoint', async () => {
    const store = useCommentsStore()
    apiMocks.get.mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })

    await expect(store.fetchComments('post-1', 'newest')).resolves.toEqual({
      success: true,
      data: [],
    })
    expect(apiMocks.get).toHaveBeenCalledExactlyOnceWith(
      '/posts/post-1/comments?limit=20&sort=newest',
      { skipErrorToast: true, signal: expect.any(AbortSignal) }
    )
  })

  it('reports a missing post as a failed read without clearing cached comments', async () => {
    const store = useCommentsStore()
    const cachedComments = [commentFixture('comment-1', 'First')]
    const error = new ApiError('Post not found', 404)
    store.comments.set('post-1', cachedComments)
    apiMocks.get.mockRejectedValueOnce(error)

    await expect(store.fetchComments('post-1', 'popular')).resolves.toEqual({
      success: false,
      error,
    })
    expect(store.getCommentsByPostId('post-1')).toEqual(cachedComments)
  })

  it('rejects a successful response without items rather than treating it as empty', async () => {
    const store = useCommentsStore()
    const cachedComments = [commentFixture('comment-1', 'First')]
    store.comments.set('post-1', cachedComments)
    apiMocks.get.mockResolvedValueOnce({ has_more: false })

    await expect(store.fetchComments('post-1')).resolves.toMatchObject({ success: false })
    expect(store.getCommentsByPostId('post-1')).toEqual(cachedComments)
  })

  it.each([400, 422])('makes no fallback request on status %i', async (status) => {
    const store = useCommentsStore()
    const controller = new AbortController()
    const error = new ApiError('Invalid request', status)
    apiMocks.get.mockRejectedValueOnce(error).mockResolvedValueOnce({ items: [], has_more: false })

    const result = await store.fetchComments('post-1', 'oldest', { signal: controller.signal })

    expect(apiMocks.get).toHaveBeenCalledTimes(1)
    expect(apiMocks.get).toHaveBeenCalledWith('/posts/post-1/comments?limit=20&sort=oldest', {
      signal: controller.signal,
      skipErrorToast: true,
    })
    expect(result).toEqual({ success: false, error })
  })

  it('discards a late response after all comment state is cleared', async () => {
    const store = useCommentsStore()
    const controller = new AbortController()
    const oldPage = Promise.withResolvers<CommentListResponse>()
    apiMocks.get.mockReturnValueOnce(oldPage.promise)

    const pending = store.fetchComments('post-1', 'popular', { signal: controller.signal })
    store.clearAllComments()
    oldPage.resolve({ items: [commentFixture('old-comment', 'Old')], has_more: false })

    await expect(pending).resolves.toEqual({ success: false, error: 'aborted' })
    expect(store.getCommentsByPostId('post-1')).toEqual([])
    expect(store.isLoading).toBe(false)
  })

  it('keeps an old session root submission out of the replacement session cache', async () => {
    const store = useCommentsStore()
    const oldRoot = { id: 'old-session-root', content: 'From the old session', parent_id: null }
    const newRoot = commentFixture('new-session-root', 'From the replacement session')
    const submission = Promise.withResolvers<typeof oldRoot>()
    const page = Promise.withResolvers<CommentListResponse>()
    apiMocks.post.mockReturnValueOnce(submission.promise)
    apiMocks.get.mockReturnValueOnce(page.promise)

    const pendingPost = store.addComment('post-1', { content: oldRoot.content })
    store.clearAllComments()
    const pendingGet = store.fetchComments('post-1', 'newest')

    submission.resolve(oldRoot)
    await pendingPost
    const idsBeforeGet = store.getCommentsByPostId('post-1').map(({ id }) => id)

    page.resolve({ items: [newRoot], has_more: false })
    await expect(pendingGet).resolves.toMatchObject({ success: true })

    expect(idsBeforeGet).toEqual([])
    expect(store.getCommentsByPostId('post-1')).toMatchObject([newRoot])
  })

  it('removes a confirmed deletion from the replacement session cache', async () => {
    const store = useCommentsStore()
    const deletion = Promise.withResolvers<void>()
    const root = { id: 'deleted-root', content: 'Deleted root' }
    const other = { id: 'other-root', content: 'Other root' }
    const replacementOther = { ...other, like_count: 3, is_liked: false }
    apiMocks.get
      .mockResolvedValueOnce({
        items: [root, { ...other, like_count: 5, is_liked: true }],
        has_more: false,
      })
      .mockResolvedValueOnce({ items: [root, replacementOther], has_more: false })
    apiMocks.delete.mockReturnValueOnce(deletion.promise)

    await store.fetchComments('post-1', 'newest')
    const pendingDelete = store.deleteComment('post-1', root.id)
    expect(apiMocks.delete).toHaveBeenCalledExactlyOnceWith('/comments/deleted-root', {
      skipErrorToast: true,
      verificationAction: 'delete_content',
    })
    store.clearAllComments()
    await expect(store.fetchComments('post-1', 'newest')).resolves.toMatchObject({ success: true })
    expect(store.getCommentsByPostId('post-1')).toMatchObject([root, replacementOther])

    deletion.resolve(undefined)
    await expect(pendingDelete).resolves.toEqual({ success: true })

    expect(store.getCommentsByPostId('post-1')).toMatchObject([replacementOther])
  })

  it('retains the scoped cursor and appends only new rows to the latest cache', async () => {
    const store = useCommentsStore()
    const controller = new AbortController()
    const legacyRow = { id: 'new-remote', content: 'Next', likes_count: 2 }
    const secondPage = Promise.withResolvers<
      Omit<CommentListResponse, 'items'> & { items: (Comment | typeof legacyRow)[] }
    >()
    apiMocks.get.mockResolvedValueOnce({
      items: [{ id: 'existing', content: 'First', like_count: 0 }],
      has_more: true,
      next_cursor: 'opaque+/=',
    })

    await store.fetchComments('post-1', 'oldest')
    expect(store.getNextCommentsCursor('post-1', 'oldest')).toBe('opaque+/=')
    expect(store.getNextCommentsCursor('post-1', 'popular')).toBeNull()
    expect(store.getNextCommentsCursor('post-2', 'oldest')).toBeNull()
    apiMocks.get.mockReturnValueOnce(secondPage.promise)

    const pending = store.loadMoreComments('post-1', 'oldest', { signal: controller.signal })
    expect(apiMocks.get).toHaveBeenLastCalledWith(
      '/posts/post-1/comments?limit=20&cursor=opaque%2B%2F%3D&sort=oldest',
      { signal: controller.signal, skipErrorToast: true }
    )
    expect(store.isLoading).toBe(false)
    await expect(store.loadMoreComments('post-1', 'oldest')).resolves.toEqual({
      success: false,
      error: 'aborted',
    })
    expect(apiMocks.get).toHaveBeenCalledTimes(2)

    commentServiceMocks.likeComment.mockResolvedValueOnce(undefined)
    await store.likeComment('existing')
    apiMocks.post.mockResolvedValueOnce({ id: 'new-local', content: 'Just submitted' })
    await store.addComment('post-1', { content: 'Just submitted' })
    secondPage.resolve({
      items: [
        commentFixture('existing', 'Stale response'),
        commentFixture('new-local', 'Server duplicate'),
        legacyRow,
        commentFixture('new-remote', 'Repeated item'),
      ],
      has_more: false,
    })

    await expect(pending).resolves.toEqual({ success: true, firstAddedId: 'new-remote' })
    expect(store.getCommentsByPostId('post-1')).toMatchObject([
      { id: 'new-local', content: 'Just submitted' },
      { id: 'existing', content: 'First', like_count: 1, is_liked: true },
      { id: 'new-remote', content: 'Next', like_count: 2 },
    ])
    expect(store.getNextCommentsCursor('post-1', 'oldest')).toBeNull()
  })

  it('does not reappend a root deleted while the next page was in flight', async () => {
    const store = useCommentsStore()
    const secondPage = Promise.withResolvers<CommentListResponse>()
    apiMocks.get
      .mockResolvedValueOnce({
        items: [{ id: 'old-root', content: 'Deleted' }],
        has_more: true,
        next_cursor: 'page-2',
      })
      .mockReturnValueOnce(secondPage.promise)
    apiMocks.delete.mockResolvedValueOnce(undefined)
    await store.fetchComments('post-1', 'popular')

    const pending = store.loadMoreComments('post-1', 'popular')
    await expect(store.deleteComment('post-1', 'old-root')).resolves.toEqual({ success: true })
    expect(store.getCommentsByPostId('post-1')).toEqual([])
    secondPage.resolve({
      items: [commentFixture('old-root', 'Stale overlap'), commentFixture('new-root', 'New')],
      has_more: false,
    })

    const result = await pending
    expect(store.getCommentsByPostId('post-1').map((item) => item.id)).toEqual(['new-root'])
    expect(result).toEqual({ success: true, firstAddedId: 'new-root' })
  })

  it('does not reappend a root created and deleted during the same continuation', async () => {
    const store = useCommentsStore()
    const secondPage = Promise.withResolvers<CommentListResponse>()
    const first = commentFixture('first-root', 'First')
    const submitted = commentFixture('submitted-root', 'Just submitted')
    const next = commentFixture('next-root', 'Next')
    apiMocks.get
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2' })
      .mockReturnValueOnce(secondPage.promise)
    apiMocks.post.mockResolvedValueOnce(submitted)
    apiMocks.delete.mockResolvedValueOnce(undefined)
    await store.fetchComments('post-1', 'oldest')

    const pending = store.loadMoreComments('post-1', 'oldest')
    const created = await store.addComment('post-1', { content: submitted.content })
    expect(created.success).toBe(true)
    expect(store.getCommentsByPostId('post-1').map(({ id }) => id)).toContain(submitted.id)
    await expect(store.deleteComment('post-1', submitted.id)).resolves.toEqual({ success: true })
    expect(store.getCommentsByPostId('post-1').map(({ id }) => id)).toEqual([first.id])

    secondPage.resolve({ items: [submitted, next], has_more: false })
    const result = await pending

    expect({
      result,
      ids: store.getCommentsByPostId('post-1').map(({ id }) => id),
      cursor: store.getNextCommentsCursor('post-1', 'oldest'),
    }).toEqual({
      result: { success: true, firstAddedId: next.id },
      ids: [first.id, next.id],
      cursor: null,
    })
  })

  it('appends an unseen root once when deletion fails during the continuation', async () => {
    const store = useCommentsStore()
    const secondPage = Promise.withResolvers<CommentListResponse>()
    const first = commentFixture('first-root', 'First')
    const unseen = commentFixture('unseen-root', 'Not yet loaded')
    const next = commentFixture('next-root', 'Next')
    apiMocks.get
      .mockResolvedValueOnce({ items: [first], has_more: true, next_cursor: 'page-2' })
      .mockReturnValueOnce(secondPage.promise)
    apiMocks.delete.mockRejectedValueOnce(new ApiError('Unavailable', 503))
    await store.fetchComments('post-1', 'oldest')

    const pending = store.loadMoreComments('post-1', 'oldest')
    await expect(store.deleteComment('post-1', unseen.id)).resolves.toEqual({
      success: false,
      error: 'comment.error.deleteFailed',
    })
    secondPage.resolve({ items: [unseen, unseen, next], has_more: false })

    await expect(pending).resolves.toEqual({ success: true, firstAddedId: unseen.id })
    expect(store.getCommentsByPostId('post-1').map(({ id }) => id)).toEqual([
      first.id,
      unseen.id,
      next.id,
    ])
    expect(store.getNextCommentsCursor('post-1', 'oldest')).toBeNull()
  })

  it('retries the same cursor on failure and advances a duplicate-only page', async () => {
    const store = useCommentsStore()
    const error = new ApiError('Unavailable', 503)
    apiMocks.get.mockResolvedValueOnce({
      items: [{ id: 'existing', content: 'First' }],
      has_more: true,
      next_cursor: 'page-2',
    })
    await store.fetchComments('post-1', 'popular')
    store.error = 'comment.error.addFailed'
    store.isLoading = true
    apiMocks.get.mockRejectedValueOnce(error).mockResolvedValueOnce({
      items: [{ id: 'existing', content: 'Duplicate' }],
      has_more: true,
      next_cursor: 'page-3',
    })

    await expect(store.loadMoreComments('post-1', 'popular')).resolves.toEqual({
      success: false,
      error,
    })
    expect(store.getNextCommentsCursor('post-1', 'popular')).toBe('page-2')
    expect(store.isLoading).toBe(true)
    expect(store.error).toBe('comment.error.addFailed')
    await expect(store.loadMoreComments('post-1', 'popular')).resolves.toEqual({
      success: true,
      firstAddedId: null,
    })
    const pageUrl = '/posts/post-1/comments?limit=20&cursor=page-2&sort=popular'
    expect(apiMocks.get).toHaveBeenNthCalledWith(2, pageUrl, expect.anything())
    expect(apiMocks.get).toHaveBeenNthCalledWith(3, pageUrl, expect.anything())
    expect(store.getNextCommentsCursor('post-1', 'popular')).toBe('page-3')
    expect(store.getCommentsByPostId('post-1')).toMatchObject([
      { id: 'existing', content: 'First' },
    ])

    apiMocks.get.mockResolvedValueOnce({ items: [], has_more: false })
    await expect(store.loadMoreComments('post-1', 'popular')).resolves.toEqual({
      success: true,
      firstAddedId: null,
    })
    expect(apiMocks.get).toHaveBeenLastCalledWith(
      '/posts/post-1/comments?limit=20&cursor=page-3&sort=popular',
      expect.anything()
    )
    expect(store.getNextCommentsCursor('post-1', 'popular')).toBeNull()
  })

  it('does not replace cached rows if the first page promises more but has no cursor', async () => {
    const store = useCommentsStore()
    store.comments.set('post-1', [commentFixture('existing', 'First')])
    apiMocks.get.mockResolvedValueOnce({ items: [], has_more: true })

    await expect(store.fetchComments('post-1', 'popular')).resolves.toMatchObject({
      success: false,
    })
    expect(store.getCommentsByPostId('post-1')).toMatchObject([{ id: 'existing' }])
    expect(store.getNextCommentsCursor('post-1', 'popular')).toBeNull()
  })

  it.each([undefined, 'page-2', 'page-3'])(
    'rejects a missing, looping, or unchanged continuation cursor (%s)',
    async (nextCursor) => {
      const store = useCommentsStore()
      apiMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2' })
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-3' })
        .mockResolvedValueOnce({
          items: [{ id: 'ignored', content: 'Invalid page' }],
          has_more: true,
          next_cursor: nextCursor,
        })

      await store.fetchComments('post-1', 'popular')
      await store.loadMoreComments('post-1', 'popular')
      await expect(store.loadMoreComments('post-1', 'popular')).resolves.toMatchObject({
        success: false,
      })
      expect(store.getNextCommentsCursor('post-1', 'popular')).toBe('page-3')
      expect(store.getCommentsByPostId('post-1')).toEqual([])
    }
  )

  it.each([
    ['post-1', 'popular'],
    ['post-1', 'oldest'],
    ['post-2', 'popular'],
  ] as const)(
    'invalidates a late page when another first read starts (%s, %s)',
    async (postId, sort) => {
      const store = useCommentsStore()
      const stalePage = Promise.withResolvers<CommentListResponse>()
      const nextFirstPage = Promise.withResolvers<CommentListResponse>()
      apiMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'old-cursor' })
        .mockReturnValueOnce(stalePage.promise)
        .mockReturnValueOnce(nextFirstPage.promise)
      await store.fetchComments('post-1', 'popular')
      const pendingMore = store.loadMoreComments('post-1', 'popular')
      const pendingFirst = store.fetchComments(postId, sort)

      expect(store.getNextCommentsCursor('post-1', 'popular')).toBeNull()
      await expect(store.loadMoreComments('post-1', 'popular')).resolves.toEqual({
        success: false,
        error: 'aborted',
      })
      stalePage.resolve({
        items: [commentFixture('late', 'Late')],
        has_more: true,
        next_cursor: 'late-cursor',
      })
      await expect(pendingMore).resolves.toEqual({ success: false, error: 'aborted' })
      expect(store.getCommentsByPostId('post-1')).toEqual([])
      expect(store.isLoading).toBe(true)

      nextFirstPage.resolve({ items: [], has_more: true, next_cursor: 'current-cursor' })
      await expect(pendingFirst).resolves.toMatchObject({ success: true })
      expect(store.getNextCommentsCursor(postId, sort)).toBe('current-cursor')
    }
  )

  it.each(['abort signal', 'clear post', 'clear all'])(
    'ignores a late result after %s',
    async (invalidator) => {
      const store = useCommentsStore()
      const controller = new AbortController()
      const pendingPage = Promise.withResolvers<CommentListResponse>()
      apiMocks.get
        .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2' })
        .mockReturnValueOnce(pendingPage.promise)
      await store.fetchComments('post-1', 'popular')
      const pending = store.loadMoreComments('post-1', 'popular', { signal: controller.signal })

      if (invalidator === 'abort signal') controller.abort()
      else if (invalidator === 'clear post') store.clearPostComments('post-1')
      else store.clearAllComments()
      pendingPage.resolve({
        items: [commentFixture('late', 'Late')],
        has_more: true,
        next_cursor: 'late-cursor',
      })

      await expect(pending).resolves.toEqual({ success: false, error: 'aborted' })
      expect(store.getCommentsByPostId('post-1')).toEqual([])
      expect(store.getNextCommentsCursor('post-1', 'popular')).toBe(
        invalidator === 'abort signal' ? 'page-2' : null
      )
    }
  )

  it('evicts a post cursor with its cached list', async () => {
    const store = useCommentsStore()
    apiMocks.get.mockResolvedValue({ items: [], has_more: true, next_cursor: 'page-2' })
    await store.fetchComments('first-post', 'popular')
    expect(store.getNextCommentsCursor('first-post', 'popular')).toBe('page-2')

    for (let index = 0; index < 20; index += 1) {
      await store.fetchComments(`later-post-${index}`, 'popular')
    }
    expect(store.comments.has('first-post')).toBe(false)
    expect(store.getNextCommentsCursor('first-post', 'popular')).toBeNull()
    expect(store.getNextCommentsCursor('later-post-19', 'popular')).toBe('page-2')
  })

  it('keeps reply previews and current likes while preserving server order and deduplicating', async () => {
    const store = useCommentsStore()
    const preview = { id: 'preview', content: 'Preview', like_count: 4, is_liked: false }
    const first = { id: 'reply-z', content: 'First server reply' }
    const second = { id: 'reply-a', content: 'Second server reply' }
    apiMocks.get
      .mockResolvedValueOnce({
        items: [{ id: 'root', content: 'Root', replies: [preview] }],
        has_more: false,
      })
      .mockResolvedValueOnce({
        items: [preview, first, first, second],
        has_more: true,
        next_cursor: 'replies+/=',
      })
    commentServiceMocks.likeComment.mockResolvedValueOnce(undefined)
    await store.fetchComments('post-1')
    await store.likeComment(preview.id)

    const result = await store.fetchReplies('root', 'post-1')

    expect(apiMocks.get).toHaveBeenLastCalledWith(
      '/comments/root/replies?limit=20',
      expect.any(Object)
    )
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([
      { ...preview, like_count: 5, is_liked: true },
      first,
      second,
    ])
    expect(result).toEqual({ success: true, nextCursor: 'replies+/=', firstAddedId: first.id })
  })

  it.each([
    { page: 'the first page', split: false },
    { page: 'a continuation', split: true },
  ])('places a missing reply before a locally confirmed reply read on $page', async ({ split }) => {
    const store = useCommentsStore()
    const previews = [1, 2, 3].map((index) => ({ id: `R${index}`, content: `Preview ${index}` }))
    const fourth = { id: 'R4', content: 'Older missing reply' }
    const submitted = {
      id: 'R5',
      content: 'Confirmed local reply',
      parent_id: 'root',
      user: { id: 'local-author', username: 'author' },
    }
    const echoed = {
      ...submitted,
      content: 'Stale server copy',
      user: { id: 'stale-author', username: 'stale' },
    }
    const cursor = 'older-replies+/='
    apiMocks.post.mockResolvedValueOnce(submitted)
    apiMocks.get
      .mockResolvedValueOnce({
        items: [{ id: 'root', content: 'Root', reply_count: 4, replies: previews }],
        has_more: false,
      })
      .mockResolvedValueOnce({
        items: split ? previews : [...previews, fourth, echoed],
        has_more: split,
        next_cursor: split ? cursor : null,
      })
    if (split) apiMocks.get.mockResolvedValueOnce({ items: [fourth, echoed], has_more: false })

    await store.fetchComments('post-1')
    await expect(
      store.addComment('post-1', { content: submitted.content, parent_id: 'root' })
    ).resolves.toMatchObject({ success: true, data: submitted })
    const readReplies = () => store.getCommentsByPostId('post-1')[0]?.replies
    expect(readReplies()).toMatchObject([...previews, submitted])
    await store.likeComment(submitted.id)
    const liked = { ...submitted, is_liked: true, like_count: 1 }

    const firstPage = await store.fetchReplies('root', 'post-1')
    expect(firstPage).toEqual({
      success: true,
      nextCursor: split ? cursor : null,
      firstAddedId: split ? null : fourth.id,
    })
    expect(readReplies()).toMatchObject(split ? [...previews, liked] : [...previews, fourth, liked])

    const result = split
      ? await store.fetchReplies('root', 'post-1', { cursor, seenCursors: new Set([cursor]) })
      : firstPage
    expect(result).toEqual({ success: true, nextCursor: null, firstAddedId: fourth.id })
    expect(readReplies()).toMatchObject([...previews, fourth, liked])
  })

  it('does not restore a reply deleted while its page was in flight', async () => {
    const store = useCommentsStore()
    const removed = commentFixture('removed', 'Previously visible reply', { parent_id: 'root' })
    const fresh = commentFixture('fresh', 'New reply', { parent_id: 'root' })
    const page = Promise.withResolvers<CommentListResponse>()
    apiMocks.get
      .mockResolvedValueOnce({
        items: [{ id: 'root', content: 'Root', replies: [removed] }],
        has_more: false,
      })
      .mockReturnValueOnce(page.promise)
    apiMocks.delete.mockResolvedValueOnce(undefined)
    await store.fetchComments('post-1')

    const pending = store.fetchReplies('root', 'post-1')
    await expect(store.deleteComment('post-1', removed.id)).resolves.toEqual({ success: true })
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toEqual([])
    page.resolve({ items: [removed, fresh], has_more: false })

    await expect(pending).resolves.toEqual({
      success: true,
      nextCursor: null,
      firstAddedId: fresh.id,
    })
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([fresh])
  })

  it('sends the opaque reply cursor unchanged and appends only new IDs', async () => {
    const store = useCommentsStore()
    const cursor = 'replies+/=a%2Fb&z=2'
    const existing = { id: 'existing', content: 'Already loaded', like_count: 3, is_liked: true }
    const fresh = { id: 'fresh', content: 'New reply' }
    apiMocks.get
      .mockResolvedValueOnce({
        items: [{ id: 'root', content: 'Root', replies: [existing] }],
        has_more: false,
      })
      .mockResolvedValueOnce({
        items: [{ ...existing, like_count: 0, is_liked: false }, fresh, fresh],
        has_more: false,
      })
    await store.fetchComments('post-1')

    const result = await store.fetchReplies('root', 'post-1', {
      cursor,
      seenCursors: new Set([cursor]),
    })

    const requestPath = apiMocks.get.mock.lastCall?.[0] as string
    const url = new URL(requestPath, 'https://example.invalid')
    expect(url.pathname).toBe('/comments/root/replies')
    expect(url.searchParams.get('cursor')).toBe(cursor)
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([existing, fresh])
    expect(result).toEqual({ success: true, nextCursor: null, firstAddedId: fresh.id })
  })

  it.each([undefined, 'seen-cursor'])(
    'rejects a reply page with invalid next cursor %s',
    async (nextCursor) => {
      const store = useCommentsStore()
      const preview = { id: 'preview', content: 'Preview' }
      apiMocks.get
        .mockResolvedValueOnce({
          items: [{ id: 'root', content: 'Root', replies: [preview] }],
          has_more: false,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'untrusted-reply', content: 'Must not be appended' }],
          has_more: true,
          next_cursor: nextCursor,
        })
      await store.fetchComments('post-1')

      const result = await store.fetchReplies('root', 'post-1', {
        cursor: 'current-cursor',
        seenCursors: new Set(['seen-cursor', 'current-cursor']),
      })

      expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([preview])
      expect(result.success).toBe(false)
    }
  )

  it('discards a stale reply read when the same post and parent reopen after session reset', async () => {
    const store = useCommentsStore()
    const root = { id: 'root', content: 'Root' }
    const preview = { id: 'current-preview', content: 'New session preview' }
    const fresh = commentFixture('current-reply', 'New session reply', { parent_id: 'root' })
    const oldPage = Promise.withResolvers<CommentListResponse>()
    const currentPage = Promise.withResolvers<CommentListResponse>()
    const oldStarted = Promise.withResolvers<void>()
    const currentStarted = Promise.withResolvers<void>()
    apiMocks.get
      .mockResolvedValueOnce({ items: [root], has_more: false })
      .mockImplementationOnce(() => {
        oldStarted.resolve()
        return oldPage.promise
      })
      .mockResolvedValueOnce({ items: [{ ...root, replies: [preview] }], has_more: false })
      .mockImplementationOnce(() => {
        currentStarted.resolve()
        return currentPage.promise
      })

    await store.fetchComments('post-1')
    const stale = store.fetchReplies('root', 'post-1', { signal: new AbortController().signal })
    await oldStarted.promise
    store.clearAllComments()
    await store.fetchComments('post-1')
    const current = store.fetchReplies('root', 'post-1', { signal: new AbortController().signal })
    await currentStarted.promise

    oldPage.resolve({
      items: [commentFixture('stale-reply', 'Old session reply', { parent_id: 'root' })],
      has_more: false,
    })
    const staleResult = await stale
    const idsBeforeCurrent = store.getCommentsByPostId('post-1')[0]?.replies?.map(({ id }) => id)
    currentPage.resolve({ items: [fresh], has_more: false })
    const currentResult = await current

    expect(idsBeforeCurrent).toEqual([preview.id])
    expect(staleResult).toEqual({ success: false, error: 'aborted' })
    expect(currentResult).toEqual({ success: true, nextCursor: null, firstAddedId: fresh.id })
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([preview, fresh])
  })

  it('updates like state locally for like and unlike actions', async () => {
    const store = useCommentsStore()

    store.comments.set('post-1', [
      commentFixture('comment-1', 'First', {
        like_count: 1,
        likes_count: 1,
        reply_count: 1,
        replies: [
          commentFixture('reply-1', 'Reply', {
            parent_id: 'comment-1',
            likes_count: 0,
          }),
        ],
      }),
    ])

    commentServiceMocks.likeComment.mockResolvedValue(undefined)
    commentServiceMocks.unlikeComment.mockResolvedValue(undefined)

    await expect(store.likeComment('reply-1')).resolves.toEqual({ success: true })
    expect(commentServiceMocks.likeComment).toHaveBeenCalledWith('reply-1', {
      skipErrorToast: true,
    })
    expect(store.getCommentsByPostId('post-1')[0]?.replies?.[0]?.is_liked).toBe(true)
    expect(store.getCommentsByPostId('post-1')[0]?.replies?.[0]?.like_count).toBe(1)

    await expect(store.unlikeComment('reply-1')).resolves.toEqual({ success: true })
    expect(commentServiceMocks.unlikeComment).toHaveBeenCalledWith('reply-1', {
      skipErrorToast: true,
    })
    expect(store.getCommentsByPostId('post-1')[0]?.replies?.[0]?.is_liked).toBe(false)
    expect(store.getCommentsByPostId('post-1')[0]?.replies?.[0]?.like_count).toBe(0)
  })

  it.each([
    {
      action: 'likeComment',
      service: commentServiceMocks.likeComment,
      currentState: { is_liked: false, like_count: 4, likes_count: 4 },
    },
    {
      action: 'unlikeComment',
      service: commentServiceMocks.unlikeComment,
      currentState: { is_liked: true, like_count: 4, likes_count: 4 },
    },
    {
      action: 'favoriteComment',
      service: commentServiceMocks.favoriteComment,
      currentState: { is_favorited: false },
    },
    {
      action: 'unfavoriteComment',
      service: commentServiceMocks.unfavoriteComment,
      currentState: { is_favorited: true },
    },
  ] as const)(
    'does not apply a stale $action result after comments are reset',
    async ({ action, service, currentState }) => {
      const store = useCommentsStore()
      const mutation = Promise.withResolvers<void>()
      const oldSessionComment = commentFixture('comment-1', 'Old session')
      const replacementComment = commentFixture('comment-1', 'New session', currentState)
      apiMocks.get
        .mockResolvedValueOnce({ items: [oldSessionComment], has_more: false })
        .mockResolvedValueOnce({ items: [replacementComment], has_more: false })
      service.mockReturnValueOnce(mutation.promise)

      await store.fetchComments('post-1')
      const pendingMutation = store[action]('comment-1')

      store.clearAllComments()
      await store.fetchComments('post-1')
      const currentSessionComment = structuredClone(store.getCommentsByPostId('post-1')[0])
      expect(currentSessionComment).toMatchObject(currentState)

      mutation.resolve()
      await expect(pendingMutation).resolves.toEqual({ success: false, error: 'aborted' })

      expect(store.getCommentsByPostId('post-1')[0]).toEqual(currentSessionComment)
    }
  )

  it.each(['likeComment', 'unlikeComment'] as const)(
    'does not count %s twice when a sorted page already includes it',
    async (action) => {
      const store = useCommentsStore()
      const liked = action === 'likeComment'
      const initial = commentFixture('root', 'Root', { like_count: 5, is_liked: !liked })
      const current = { ...initial, is_liked: liked, like_count: liked ? 6 : 4 }
      const reaction = Promise.withResolvers<void>()
      commentServiceMocks[action].mockReturnValueOnce(reaction.promise)
      apiMocks.get
        .mockResolvedValueOnce({ items: [initial], has_more: false })
        .mockResolvedValueOnce({ items: [current], has_more: false })
      await store.fetchComments('post-1')
      const sending = store[action](initial.id)
      await store.fetchComments('post-1', 'popular')
      reaction.resolve()
      await expect(sending).resolves.toEqual({ success: true })
      expect(store.getCommentsByPostId('post-1')).toMatchObject([
        { ...current, likes_count: current.like_count },
      ])
    }
  )

  it('keeps reactions confirmed during a sort without replacing fresh fields or later reads', async () => {
    const store = useCommentsStore()
    const reply = commentFixture('reply', 'Reply', {
      parent_id: 'root',
      like_count: 5,
      is_liked: true,
      is_favorited: true,
    })
    const root = commentFixture('root', 'Root', { replies: [reply], reply_count: 1 })
    const newerReply = { ...reply, content: 'Updated reply', like_count: 10 }
    const newerRoot = { ...root, content: 'Updated root', like_count: 8, replies: [newerReply] }
    const page = Promise.withResolvers<CommentListResponse>()
    apiMocks.get
      .mockResolvedValueOnce({ items: [root], has_more: false })
      .mockReturnValueOnce(page.promise)
      .mockResolvedValueOnce({ items: [newerRoot], has_more: false })
    await store.fetchComments('post-1')
    const reactions = Promise.all([
      store.likeComment(root.id),
      store.favoriteComment(root.id),
      store.unfavoriteComment(reply.id),
      store.unlikeComment(reply.id),
    ])
    const sorting = store.fetchComments('post-1', 'popular')
    await reactions

    page.resolve({ items: [newerRoot], has_more: false })
    await expect(sorting).resolves.toMatchObject({ success: true })
    expect(store.getCommentsByPostId('post-1')).toMatchObject([
      {
        ...newerRoot,
        is_liked: true,
        is_favorited: true,
        like_count: 9,
        likes_count: 9,
        replies: [
          { ...newerReply, is_liked: false, is_favorited: false, like_count: 9, likes_count: 9 },
        ],
      },
    ])

    await store.fetchComments('post-1', 'oldest')
    expect(store.getCommentsByPostId('post-1')).toMatchObject([newerRoot])
  })

  it('keeps server totals and other flags when a sort already reflects a confirmed like', async () => {
    const store = useCommentsStore()
    const root = commentFixture('root', 'Root')
    const current = { ...root, is_liked: true, like_count: 12, is_favorited: true }
    const page = Promise.withResolvers<CommentListResponse>()
    apiMocks.get
      .mockResolvedValueOnce({ items: [root], has_more: false })
      .mockReturnValueOnce(page.promise)
    await store.fetchComments('post-1')
    const sending = store.likeComment(root.id)
    const sorting = store.fetchComments('post-1', 'popular')
    await sending
    page.resolve({ items: [current], has_more: false })
    await sorting
    expect(store.getCommentsByPostId('post-1')).toMatchObject([{ ...current, likes_count: 12 }])
  })

  it.each([
    ['likeComment', 'comment.error.likeFailed'],
    ['unlikeComment', 'comment.error.unlikeFailed'],
    ['favoriteComment', 'comment.error.favoriteFailed'],
    ['unfavoriteComment', 'comment.error.unfavoriteFailed'],
  ] as const)('keeps %s results scoped to the initiating session', async (action, error) => {
    const store = useCommentsStore()
    const reply = commentFixture('reply', 'Reply', {
      parent_id: 'root',
      like_count: 5,
      likes_count: 5,
      is_liked: action === 'unlikeComment',
      is_favorited: action === 'unfavoriteComment',
    })
    const page = { items: [commentFixture('root', 'Root', { replies: [reply] })], has_more: false }
    apiMocks.get.mockResolvedValue(page)
    const pending = Promise.withResolvers<void>()
    commentServiceMocks[action].mockReturnValueOnce(pending.promise)
    await store.fetchComments('post-1')
    const stale = store[action](reply.id)
    store.clearAllComments()
    await store.fetchComments('post-1')

    pending.resolve()
    await expect(stale).resolves.toEqual({ success: false, error: 'aborted' })
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([reply])

    commentServiceMocks[action].mockRejectedValueOnce(new Error('offline'))
    await expect(store[action](reply.id)).resolves.toEqual({ success: false, error })
    expect(store.getCommentsByPostId('post-1')[0]?.replies).toMatchObject([reply])
  })

  it('discards a late reaction error after a session reset', async () => {
    const store = useCommentsStore()
    const pending = Promise.withResolvers<void>()
    commentServiceMocks.likeComment.mockReturnValueOnce(pending.promise)
    const stale = store.likeComment('comment-1')
    store.clearAllComments()
    pending.reject(new Error('offline'))
    await expect(stale).resolves.toEqual({ success: false, error: 'aborted' })
  })

  it('delegates favorite actions and reports through the comment service', async () => {
    const store = useCommentsStore()

    store.comments.set('post-1', [commentFixture('comment-1', 'First')])

    commentServiceMocks.favoriteComment.mockResolvedValue(undefined)
    commentServiceMocks.unfavoriteComment.mockResolvedValue(undefined)
    commentServiceMocks.reportComment.mockResolvedValue(undefined)

    await expect(store.favoriteComment('comment-1')).resolves.toEqual({ success: true })
    expect(commentServiceMocks.favoriteComment).toHaveBeenCalledWith('comment-1', {
      skipErrorToast: true,
    })
    expect(store.getCommentsByPostId('post-1')[0]?.is_favorited).toBe(true)

    await expect(store.unfavoriteComment('comment-1')).resolves.toEqual({ success: true })
    expect(commentServiceMocks.unfavoriteComment).toHaveBeenCalledWith('comment-1', {
      skipErrorToast: true,
    })
    expect(store.getCommentsByPostId('post-1')[0]?.is_favorited).toBe(false)

    await expect(store.reportComment('comment-1', 'spam', 'duplicate')).resolves.toEqual({
      success: true,
    })
    expect(commentServiceMocks.reportComment).toHaveBeenCalledWith(
      'comment-1',
      'spam',
      'duplicate',
      { skipErrorToast: true }
    )
  })

  it('forwards report cancellation while keeping errors handled by the caller', async () => {
    const store = useCommentsStore()
    const signal = new AbortController().signal
    commentServiceMocks.reportComment.mockResolvedValueOnce(undefined)
    await expect(
      store.reportComment('comment-1', 'spam', 'duplicate', { signal, skipErrorToast: false })
    ).resolves.toEqual({ success: true })
    expect(commentServiceMocks.reportComment).toHaveBeenCalledWith(
      'comment-1',
      'spam',
      'duplicate',
      { signal, skipErrorToast: true }
    )
  })

  it('skips an already cancelled submission without changing the current error', async () => {
    const store = useCommentsStore()
    store.error = 'comment.error.fetchFailed'
    const controller = new AbortController()
    controller.abort()
    await expect(
      store.addComment('post-1', { content: 'Draft' }, { signal: controller.signal })
    ).resolves.toEqual({ success: false, error: 'aborted' })
    expect(apiMocks.post).not.toHaveBeenCalled()
    expect(store.error).toBe('comment.error.fetchFailed')
    expect(store.isLoading).toBe(false)
  })

  it.each(['success', 'failure'])(
    'ignores a late create %s after cancellation',
    async (outcome) => {
      const store = useCommentsStore()
      const submission = Promise.withResolvers<Comment>()
      apiMocks.post.mockReturnValueOnce(submission.promise)
      const controller = new AbortController()
      const pending = store.addComment(
        'post-1',
        { content: 'Draft', image_ids: ['image-1'] },
        { signal: controller.signal }
      )
      expect(apiMocks.post.mock.lastCall?.[2]?.signal).toBe(controller.signal)
      controller.abort()
      if (outcome === 'success') submission.resolve(commentFixture('stale', 'Draft'))
      else submission.reject(new Error('Request interrupted'))

      await expect(pending).resolves.toEqual({ success: false, error: 'aborted' })
      expect(apiMocks.get).not.toHaveBeenCalled()
      expect(store.getCommentsByPostId('post-1')).toEqual([])
      expect(store.error).toBeNull()
      expect(store.isLoading).toBe(false)
      expect(commentRateLimiter.record).not.toHaveBeenCalled()
    }
  )

  it('cancels image lookups without applying a stale comment or ending a newer submission', async () => {
    const store = useCommentsStore()
    const controller = new AbortController()
    const image = Promise.withResolvers<{ id: string; url: string }>()
    const next = Promise.withResolvers<Comment>()
    apiMocks.post
      .mockResolvedValueOnce(commentFixture('old', 'Old'))
      .mockReturnValueOnce(next.promise)
    apiMocks.get.mockReturnValueOnce(image.promise)
    const pending = store.addComment(
      'post-1',
      { content: 'Old', image_ids: ['image-1'] },
      { signal: controller.signal }
    )
    await vi.waitFor(() => expect(apiMocks.get).toHaveBeenCalledOnce())
    expect(apiMocks.get).toHaveBeenCalledWith('/comment-images/image-1', {
      signal: controller.signal,
      skipErrorToast: true,
    })
    expect(apiMocks.get.mock.lastCall?.[1]?.signal).toBe(controller.signal)
    controller.abort()
    const current = store.addComment('post-1', { content: 'New' })
    image.resolve({ id: 'image-1', url: '/old.png' })
    await expect(pending).resolves.toEqual({ success: false, error: 'aborted' })
    expect(store.isLoading).toBe(true)
    expect(store.getCommentsByPostId('post-1')).toEqual([])
    expect(commentRateLimiter.record).not.toHaveBeenCalled()

    next.resolve(commentFixture('new', 'New'))
    await expect(current).resolves.toMatchObject({ success: true })
    expect(store.isLoading).toBe(false)
    expect(store.getCommentsByPostId('post-1')).toMatchObject([{ id: 'new' }])
    expect(commentRateLimiter.record).toHaveBeenCalledOnce()
  })

  it.each([
    [{}, false],
    [{ success: true }, true],
    [{ id: '  ' }, false],
    [{ id: 42 }, true],
  ] as const)('rejects an unusable online comment receipt (%j)', async (receipt, reply) => {
    const store = useCommentsStore()
    const root = commentFixture('root', 'Original')
    store.comments.set('post-1', [root])
    const form = {
      content: 'Draft',
      image_ids: ['image-1'],
      ...(reply ? { parent_id: root.id } : {}),
    }
    apiMocks.post.mockResolvedValueOnce(receipt)

    await expect(store.addComment('post-1', form)).resolves.toEqual({
      success: false,
      error: 'comment.error.addFailed',
    })
    expect(apiMocks.post).toHaveBeenCalledOnce()
    expect(apiMocks.get).not.toHaveBeenCalled()
    expect(store.getCommentsByPostId('post-1')).toEqual([commentFixture('root', 'Original')])
    expect(commentRateLimiter.record).not.toHaveBeenCalled()
    expect(store.isLoading).toBe(false)

    apiMocks.post.mockResolvedValueOnce(commentFixture('created', form.content))
    apiMocks.get.mockResolvedValueOnce({ id: 'image-1', url: '/photo.png' })
    await expect(store.addComment('post-1', form)).resolves.toMatchObject({
      success: true,
      data: { id: 'created', images: [{ id: 'image-1' }] },
    })
    expect(store.error).toBeNull()
    expect(commentRateLimiter.record).toHaveBeenCalledOnce()
  })

  it('keeps the submitted comment and available images when one image lookup fails', async () => {
    const store = useCommentsStore()
    const image = { id: 'image-2', url: '/second.png', width: 100 }
    apiMocks.post.mockResolvedValueOnce(commentFixture('new', 'With images'))
    apiMocks.get.mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValueOnce(image)
    const imageIds = ['image-1', 'image-2']
    const result = await store.addComment('post-1', {
      content: 'With images',
      image_ids: imageIds,
    })

    expect(result.success).toBe(true)
    expect(store.getCommentsByPostId('post-1')).toMatchObject([
      { id: 'new', image_ids: imageIds, images: [image] },
    ])
    expect(store.error).toBeNull()
    expect(commentRateLimiter.record).toHaveBeenCalledOnce()
  })

  it('keeps a successful submission when image lookups return empty or mismatched data', async () => {
    const store = useCommentsStore()
    const imageIds = ['empty', 'missing', 'wrong', 'no-url', 'blank', 'invalid', 'valid']
    const image = { id: 'valid', url: '/photo.png', width: 100 }
    apiMocks.post.mockResolvedValueOnce(commentFixture('new', 'With images'))
    apiMocks.get
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ id: 'other', url: '/other.png' })
      .mockResolvedValueOnce({ id: 'no-url' })
      .mockResolvedValueOnce({ id: 'blank', url: '  ' })
      .mockResolvedValueOnce({ id: 'invalid', url: 42 })
      .mockResolvedValueOnce(image)

    const result = await store.addComment('post-1', {
      content: 'With images',
      image_ids: imageIds,
    })

    const created = { id: 'new', image_ids: imageIds, images: [image] }
    expect(result).toMatchObject({ success: true, data: created })
    expect(store.getCommentsByPostId('post-1')).toMatchObject([created])
    expect(apiMocks.post).toHaveBeenCalledOnce()
    expect(commentRateLimiter.record).toHaveBeenCalledOnce()
    expect(store.error).toBeNull()
    expect(store.isLoading).toBe(false)
  })

  it('prepends a newly created top-level comment to local state after the api succeeds', async () => {
    const store = useCommentsStore()

    store.comments.set('post-1', [
      {
        id: 'existing-comment',
        content: 'Existing',
        parent_id: null,
        like_count: 1,
        likes_count: 1,
        reply_count: 0,
        replies_count: 0,
        is_liked: false,
        is_favorited: false,
        created_at: '2026-04-13T00:00:00.000Z',
        user: {
          id: 'user-1',
          username: 'alice',
        },
        replies: [],
      },
    ])

    apiMocks.post.mockResolvedValue({
      id: 'new-comment',
      content: 'New comment',
      parent_id: null,
      like_count: 0,
      is_liked: false,
      is_favorited: false,
      created_at: '2026-04-14T00:00:00.000Z',
      updated_at: '2026-04-14T00:00:00.000Z',
      user: {
        id: 'user-2',
        username: 'domi',
      },
    })

    const result = await store.addComment('post-1', {
      content: 'New comment',
    })

    expect(result.success).toBe(true)
    expect(apiMocks.post).toHaveBeenCalledWith(
      '/posts/post-1/comments',
      {
        content: 'New comment',
        parent_id: null,
        image_ids: undefined,
      },
      { skipErrorToast: true }
    )
    expect(store.getCommentsByPostId('post-1').map((comment) => comment.id)).toEqual([
      'new-comment',
      'existing-comment',
    ])
    expect(store.getCommentsByPostId('post-1')[0]).toMatchObject({
      id: 'new-comment',
      like_count: 0,
      likes_count: 0,
      reply_count: 0,
      replies_count: 0,
      replies: undefined,
    })
  })

  it('clears individual post caches and advances the read version only on a full reset', () => {
    const store = useCommentsStore()

    store.comments.set('post-1', [commentFixture('comment-1', 'First')])
    store.comments.set('post-2', [commentFixture('comment-2', 'Second')])
    store.error = 'comment.error.fetchFailed'
    store.isLoading = true

    store.clearPostComments('post-1')
    expect(store.getCommentsByPostId('post-1')).toEqual([])
    expect(store.getCommentsByPostId('post-2')).toHaveLength(1)
    expect(store.commentReadVersion).toBe(0)

    store.clearAllComments()
    expect(store.getCommentsByPostId('post-2')).toEqual([])
    expect(store.error).toBeNull()
    expect(store.isLoading).toBe(false)
    expect(store.commentReadVersion).toBe(1)
  })
})
