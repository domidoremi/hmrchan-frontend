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

  it('keeps content verification for callers deleting a comment without request config', async () => {
    clientMocks.delete.mockResolvedValueOnce(undefined)

    await commentService.deleteComment('comment-1')

    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/comments/comment-1', {
      verificationAction: 'delete_content',
    })
  })

  it.each([undefined, 'existing_action'])(
    'forwards delete cancellation and feedback config while retaining content verification with %s',
    async (verificationAction) => {
      clientMocks.delete.mockResolvedValueOnce(undefined)
      const controller = new AbortController()
      const config = {
        signal: controller.signal,
        skipErrorToast: true,
        ...(verificationAction === undefined ? {} : { verificationAction }),
      }

      await commentService.deleteComment('comment-2', config)

      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/comments/comment-2', {
        signal: controller.signal,
        skipErrorToast: true,
        verificationAction: 'delete_content',
      })
      expect(config.verificationAction).toBe(verificationAction)
    }
  )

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

  it('keeps content verification when deleting an image without request config', async () => {
    clientMocks.delete.mockResolvedValueOnce(undefined)

    await commentService.deleteImage('image-1')

    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/comment-images/image-1', {
      verificationAction: 'delete_content',
    })
  })

  it.each([undefined, 'existing_action'])(
    'forwards image deletion config while retaining content verification with %s',
    async (verificationAction) => {
      clientMocks.delete.mockResolvedValueOnce(undefined)
      const controller = new AbortController()
      const config = {
        signal: controller.signal,
        skipErrorToast: true,
        ...(verificationAction === undefined ? {} : { verificationAction }),
      }

      await commentService.deleteImage('image-2', config)

      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/comment-images/image-2', {
        signal: controller.signal,
        skipErrorToast: true,
        verificationAction: 'delete_content',
      })
      expect(config.verificationAction).toBe(verificationAction)
    }
  )

  it('forwards image upload cancellation and feedback config', async () => {
    const image = { id: 'image-3', url: '/images/image.png' }
    clientMocks.post.mockResolvedValueOnce({ images: [image] })
    const file = new File(['image'], 'image.png', { type: 'image/png' })
    const controller = new AbortController()

    await expect(
      commentService.uploadImage(file, { signal: controller.signal, skipErrorToast: true })
    ).resolves.toEqual(image)

    expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
      '/comment-images',
      expect.any(FormData),
      { signal: controller.signal, skipErrorToast: true, headers: {} }
    )
    expect((clientMocks.post.mock.calls[0]?.[1] as FormData).getAll('files')).toEqual([file])
  })
})
