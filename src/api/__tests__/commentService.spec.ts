import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    patch: clientMocks.patch,
    post: clientMocks.post,
    delete: clientMocks.delete,
  },
}))

import { commentService } from '../commentService'

describe('commentService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds cursor-based post comments queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await commentService.getPostComments(
      'post-1',
      {
        limit: 50,
        cursor: 'cursor-1',
        sort: 'popular',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/posts/post-1/comments?limit=50&cursor=cursor-1&sort=popular',
      { skipErrorToast: true }
    )
  })

  it('defaults post comments prefetch to limit-based query without page params', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await commentService.getPostComments('post-2')

    expect(clientMocks.get).toHaveBeenCalledWith('/posts/post-2/comments?limit=20', undefined)
  })

  it('builds cursor-based comment replies queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await commentService.getCommentReplies(
      'comment-1',
      {
        limit: 10,
        cursor: 'reply-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/comments/comment-1/replies?limit=10&cursor=reply-cursor-1',
      { skipErrorToast: true }
    )
  })

  it('defaults comment replies queries to cursor limit without page params', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await commentService.getCommentReplies('comment-2')

    expect(clientMocks.get).toHaveBeenCalledWith('/comments/comment-2/replies?limit=20', undefined)
  })

  it('forwards cancellation and toast preferences and preserves the comment thread', async () => {
    const response = {
      post_id: 'post-1',
      depth: 1,
      root_comment: { id: 'root' },
      thread: [{ id: 'reply', parent_id: 'root' }],
    }
    clientMocks.get.mockResolvedValueOnce(response)
    const config = { signal: new AbortController().signal, skipErrorToast: true }

    const result = await commentService.getCommentThread('reply', config)

    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith('/comments/reply/thread', config)
    expect(result).toEqual(response)
  })

  it('reads a comment thread without a separate root or request config', async () => {
    const response = { post_id: 'post-1', depth: 0, thread: [{ id: 'root' }] }
    clientMocks.get.mockResolvedValueOnce(response)

    await expect(commentService.getCommentThread('root')).resolves.toStrictEqual(response)
    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith('/comments/root/thread', undefined)
  })

  it('keeps deletion verification when callers handle their own error messages', async () => {
    await commentService.deleteComment('first')
    await commentService.deleteComment('second', { skipErrorToast: true })

    expect(clientMocks.delete).toHaveBeenNthCalledWith(1, '/comments/first', {
      verificationAction: 'delete_content',
    })
    expect(clientMocks.delete).toHaveBeenNthCalledWith(2, '/comments/second', {
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  })

  it('preserves image deletion verification and lets callers suppress duplicate error toasts', async () => {
    await commentService.deleteImage('image-1')
    await commentService.deleteImage('image-2', { skipErrorToast: true })

    expect(clientMocks.delete).toHaveBeenNthCalledWith(1, '/comment-images/image-1', {
      verificationAction: 'delete_content',
    })
    expect(clientMocks.delete).toHaveBeenNthCalledWith(2, '/comment-images/image-2', {
      skipErrorToast: true,
      verificationAction: 'delete_content',
    })
  })

  it('passes request config through comment mutation helpers', async () => {
    vi.mocked(clientMocks.post).mockResolvedValue({})
    vi.mocked(clientMocks.delete).mockResolvedValue({})

    await commentService.likeComment('comment-1', { skipErrorToast: true })
    await commentService.unlikeComment('comment-1', { skipErrorToast: true })
    await commentService.favoriteComment('comment-1', { skipErrorToast: true })
    await commentService.unfavoriteComment('comment-1', { skipErrorToast: true })
    await commentService.reportComment('comment-1', 'spam', 'duplicate', {
      skipErrorToast: true,
    })

    expect(clientMocks.post).toHaveBeenNthCalledWith(1, '/comments/comment-1/like', null, {
      skipErrorToast: true,
    })
    expect(clientMocks.delete).toHaveBeenNthCalledWith(1, '/comments/comment-1/like', {
      skipErrorToast: true,
    })
    expect(clientMocks.post).toHaveBeenNthCalledWith(2, '/comments/comment-1/favorite', null, {
      skipErrorToast: true,
    })
    expect(clientMocks.delete).toHaveBeenNthCalledWith(2, '/comments/comment-1/favorite', {
      skipErrorToast: true,
    })
    expect(clientMocks.post).toHaveBeenNthCalledWith(
      3,
      '/comments/comment-1/report',
      {
        reason: 'spam',
        description: 'duplicate',
      },
      { skipErrorToast: true }
    )
  })

  it('forwards a stable idempotency key for offline comment creation', async () => {
    vi.mocked(clientMocks.post).mockResolvedValueOnce({})

    await commentService.createComment(
      'post-1',
      { content: 'saved while offline' },
      { idempotencyKey: 'offline-comment-1' }
    )

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/posts/post-1/comments',
      { content: 'saved while offline' },
      { idempotencyKey: 'offline-comment-1' }
    )
  })
})
