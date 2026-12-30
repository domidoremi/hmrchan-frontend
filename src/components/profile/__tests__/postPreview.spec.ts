import { describe, expect, it } from 'vitest'
import { buildFavoritePostPreview, buildHistoryPostPreview } from '../postPreview'

describe('profile post preview adapters', () => {
  it('prefers favorite post thumbnail metadata and derives mediaId target hints', () => {
    const preview = buildFavoritePostPreview({
      id: 'fav-1',
      post_id: 'post-1',
      post: {
        id: 'post-1',
        title: 'Favorite title',
        thumbnail_url:
          'https://momichan.com/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
        author_name: 'alice',
      },
    } as never)

    expect(preview).toMatchObject({
      id: 'fav-1',
      postId: 'post-1',
      title: 'Favorite title',
      authorName: 'alice',
      thumbnailUrl:
        'https://momichan.com/api/v1/media/123e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
      mediaId: '123e4567-e89b-12d3-a456-426614174000',
      target: '/post/post-1?mediaId=123e4567-e89b-12d3-a456-426614174000',
    })
  })

  it('uses fallback title and placeholder target when favorite preview metadata is missing', () => {
    const preview = buildFavoritePostPreview(
      {
        id: 'fav-2',
        post_id: 'post-2',
        post: {
          id: 'post-2',
          title: '',
          thumbnail_url: null,
          author_name: '',
        },
      } as never,
      'Unknown favorite'
    )

    expect(preview).toMatchObject({
      id: 'fav-2',
      postId: 'post-2',
      title: 'Unknown favorite',
      authorName: undefined,
      thumbnailUrl: null,
      mediaId: null,
      target: '/post/post-2',
    })
  })

  it.each([
    { linkedPostId: 'post-1', nestedPostId: 'post-2', usePreview: false },
    {
      linkedPostId: '01900000-0000-7000-8000-000000000abc',
      nestedPostId: '01900000-0000-7000-8000-000000000ABC',
      usePreview: true,
    },
    { linkedPostId: undefined, nestedPostId: 'post-2', usePreview: true },
  ])(
    'uses only preview metadata from the linked post',
    ({ linkedPostId, nestedPostId, usePreview }) => {
      const mediaId = '123e4567-e89b-12d3-a456-426614174000'
      const thumbnail = 'https://momichan.com/api/v1/media/' + mediaId + '/thumbnail?size=medium'
      const preview = buildFavoritePostPreview(
        {
          id: 'favorite-1',
          post_id: linkedPostId,
          post: {
            id: nestedPostId,
            title: 'Preview title',
            author_name: 'Preview author',
            thumbnail_url: thumbnail,
          },
        } as never,
        'Unknown favorite'
      )

      const postId = linkedPostId ?? nestedPostId
      const target = '/post/' + postId
      expect(preview).toMatchObject({
        postId,
        title: usePreview ? 'Preview title' : 'Unknown favorite',
        authorName: usePreview ? 'Preview author' : undefined,
        thumbnailUrl: usePreview ? thumbnail : null,
        mediaId: usePreview ? mediaId : null,
        target: usePreview ? target + '?mediaId=' + mediaId : target,
      })
    }
  )

  it('prefers history preview thumbnail/title fields before post-level fallbacks', () => {
    const record = buildHistoryPostPreview(
      {
        id: 42,
        content_uuid: 'post-42',
        post_id: 'post-42',
        post_title: 'Older title',
        post_thumbnail_url:
          'https://momichan.com/api/v1/media/223e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
        author_name: 'fallback-author',
        created_at: '2026-04-14T10:00:00Z',
        content_preview: {
          title: 'Preview title',
          thumbnail_url:
            'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
          author_name: 'preview-author',
        },
      } as never,
      'Unknown history'
    )

    expect(record).toMatchObject({
      id: '42',
      viewedAt: '2026-04-14T10:00:00Z',
      preview: {
        id: '42',
        postId: 'post-42',
        title: 'Preview title',
        authorName: 'preview-author',
        thumbnailUrl:
          'https://momichan.com/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail?size=medium',
        mediaId: '323e4567-e89b-12d3-a456-426614174000',
        target: '/post/post-42?mediaId=323e4567-e89b-12d3-a456-426614174000',
      },
    })
  })

  it('builds an author target without borrowing post metadata or media hints', () => {
    const record = buildHistoryPostPreview({
      id: 'visit-1',
      content_type: 'author',
      content_uuid: 'artist-42',
      created_at: '2026-04-14T10:00:00Z',
      post_id: 'post-1',
      post_title: 'Old post',
      author_name: 'Earlier name',
      content_preview: {
        author_name: '  Artist  ',
        thumbnail_url: '/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail',
      },
    })

    expect(record.preview).toEqual({
      id: 'visit-1',
      authorId: 'artist-42',
      title: 'Artist',
      thumbnailUrl: '/api/v1/media/323e4567-e89b-12d3-a456-426614174000/thumbnail',
      target: '/author/artist-42',
    })
  })

  it('falls back to the author name when the preview has no usable name', () => {
    const record = buildHistoryPostPreview({
      id: 'visit-2',
      content_type: 'author',
      content_uuid: 'artist-2',
      created_at: '2026-04-14T10:00:00Z',
      author_name: '  Artist 2  ',
      content_preview: { author_name: ' ' },
    })

    expect(record.preview.title).toBe('Artist 2')
  })

  it('falls back to post-level history fields and keeps plain post target when no thumbnail exists', () => {
    const record = buildHistoryPostPreview(
      {
        id: 7,
        content_uuid: 'post-7',
        post_id: 'post-7',
        post_title: '',
        post_thumbnail_url: null,
        author_name: 'history-author',
        viewed_at: '2026-04-14T11:00:00Z',
        content_preview: null,
      } as never,
      'Unknown history'
    )

    expect(record).toMatchObject({
      id: '7',
      viewedAt: '2026-04-14T11:00:00Z',
      preview: {
        id: '7',
        postId: 'post-7',
        title: 'Unknown history',
        authorName: 'history-author',
        thumbnailUrl: null,
        mediaId: null,
        target: '/post/post-7',
      },
    })
  })

  it('keeps reserved characters in legacy media IDs in one history target parameter', () => {
    const id = 'local + image & detail#1'
    const record = buildHistoryPostPreview({
      id: '9',
      content_type: 'post',
      content_uuid: 'post-image',
      created_at: '2026-04-14T12:00:00Z',
      post_media_id: id,
      post_media_type: 'image',
    })
    const target = new URL(record.preview.target, 'https://example.test')
    expect([...target.searchParams]).toEqual([['mediaId', id]])
    expect(target.hash).toBe('')
  })

  it('restores an image stream preview and target from legacy history media fields', () => {
    const record = buildHistoryPostPreview({
      id: '9',
      content_type: 'post',
      content_uuid: 'post-image',
      created_at: '2026-04-14T12:00:00Z',
      post_media_id: '423e4567-e89b-12d3-a456-426614174000',
      post_media_type: 'image',
      post_stream_url:
        'https://momichan.com/api/v1/media/423e4567-e89b-12d3-a456-426614174000/stream',
      post_thumbnail_url: null,
    })

    expect(record.preview).toMatchObject({
      mediaId: '423e4567-e89b-12d3-a456-426614174000',
      thumbnailUrl: expect.stringContaining('/media/423e4567-e89b-12d3-a456-426614174000/stream'),
      target: '/post/post-image?mediaId=423e4567-e89b-12d3-a456-426614174000',
    })
  })

  it('builds a video poster and media target from nested history media metadata', () => {
    const record = buildHistoryPostPreview({
      id: '10',
      content_type: 'post',
      content_uuid: 'post-video',
      created_at: '2026-04-14T12:00:00Z',
      post_media_id: '523e4567-e89b-12d3-a456-426614174000',
      post_media_type: 'image',
      content_preview: {
        media_id: '623e4567-e89b-12d3-a456-426614174000',
        media_type: 'video',
        stream_url: 'https://momichan.com/api/v1/media/623e4567-e89b-12d3-a456-426614174000/stream',
      },
    })

    expect(record.preview).toMatchObject({
      mediaId: '623e4567-e89b-12d3-a456-426614174000',
      thumbnailUrl: expect.stringContaining(
        '/media/623e4567-e89b-12d3-a456-426614174000/thumbnail?size=large'
      ),
      target: '/post/post-video?mediaId=623e4567-e89b-12d3-a456-426614174000',
    })
  })

  it.each([
    { stream_url: '/api/v1/media/newer/stream' },
    { thumbnail_url: '/api/v1/media/newer/thumbnail' },
    { media_id: 'newer' },
  ])('keeps the newer history preview and target together for %j', (media) => {
    const record = buildHistoryPostPreview({
      id: '10',
      content_type: 'post',
      content_uuid: 'post-photo',
      created_at: '2026-04-14T12:00:00Z',
      post_media_id: 'older',
      post_media_type: 'image',
      post_stream_url: '/api/v1/media/older/stream',
      post_thumbnail_url: '/api/v1/media/older/thumbnail',
      content_preview: { media_type: 'image', ...media },
    })
    expect(record.preview).toMatchObject({
      mediaId: 'newer',
      thumbnailUrl: expect.stringContaining('/media/newer/stream'),
      target: '/post/post-photo?mediaId=newer',
    })
  })

  it('does not select a separate video poster as the history target', () => {
    const record = buildHistoryPostPreview({
      id: '11',
      content_type: 'post',
      content_uuid: 'post-video',
      created_at: '2026-04-14T12:00:00Z',
      content_preview: { media_type: 'video', thumbnail_url: '/api/v1/media/cover/thumbnail' },
    })
    expect(record.preview).toMatchObject({
      mediaId: null,
      streamUrl: null,
      thumbnailUrl: '/api/v1/media/cover/thumbnail',
      target: '/post/post-video',
    })
  })

  it('falls back to top-level history media fields when nested values are blank', () => {
    const record = buildHistoryPostPreview({
      id: '11',
      content_type: 'post',
      content_uuid: 'post-image-fallback',
      created_at: '2026-04-14T12:00:00Z',
      post_media_id: '723e4567-e89b-12d3-a456-426614174000',
      post_media_type: 'image',
      post_stream_url:
        'https://momichan.com/api/v1/media/723e4567-e89b-12d3-a456-426614174000/stream',
      content_preview: {
        media_id: ' ',
        media_type: '  ',
        stream_url: '',
        thumbnail_url: ' ',
      },
    })

    expect(record.preview).toMatchObject({
      mediaId: '723e4567-e89b-12d3-a456-426614174000',
      thumbnailUrl: expect.stringContaining('/media/723e4567-e89b-12d3-a456-426614174000/stream'),
      target: '/post/post-image-fallback?mediaId=723e4567-e89b-12d3-a456-426614174000',
    })
  })
})
