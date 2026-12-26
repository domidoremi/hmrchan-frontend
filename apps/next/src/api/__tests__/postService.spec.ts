import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    post: clientMocks.post,
    delete: clientMocks.delete,
  },
  ApiError: class extends Error {
    status: number

    constructor(message: string, status: number) {
      super(message)
      this.status = status
    }
  },
}))

import { normalizePostExternalLinks, postService } from '../postService'

describe('postService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([null, {}, { id: 123 }, { id: 'POST-1' }, { id: 'post-2', media_files: [{}] }])(
    'rejects details that do not identify the requested post: %j',
    async (response) => {
      clientMocks.get.mockResolvedValueOnce(response)
      await expect(postService.getPost('post-1')).rejects.toThrow('Invalid post item')
    }
  )

  it('keeps the requested UUID spelling when the server returns a different case', async () => {
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a003'
    clientMocks.get.mockResolvedValueOnce({ id, title: 'Matched post' })
    await expect(postService.getPost(id.toUpperCase())).resolves.toMatchObject({
      id: id.toUpperCase(),
      title: 'Matched post',
    })
  })

  it('builds cursor-based post list queries for explore feed loading', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-1',
      has_more: true,
    })

    await postService.listPosts(
      {
        limit: 12,
        cursor: 'cursor-0',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith('/posts?limit=12&cursor=cursor-0', {
      skipErrorToast: true,
    })
  })

  it.each([
    { items: null, has_more: false },
    { items: [{ id: 'valid' }, {}], has_more: false },
    { items: [{ id: 123 }], has_more: false },
    { items: [{ id: '  ' }], has_more: false },
    { items: [], has_more: 'false', next_cursor: 'next' },
    { items: [], has_more: 0 },
    { items: [], has_more: null },
    { items: [], has_more: true, next_cursor: 1 },
    { items: [], next_cursor: 'next' },
    { items: [] },
  ])(
    'rejects malformed continuation pages instead of ending or advancing the feed: %j',
    async (page) => {
      clientMocks.get.mockResolvedValueOnce(page)
      await expect(postService.listPosts({ cursor: 'current' })).rejects.toThrow(
        'Invalid feed page'
      )
    }
  )

  it.each([
    { platform: 42 },
    { tags: 'one' },
    { tags: ['one', 2] },
    { post_type: true },
    { media_type: [] },
    { thumbnail_url: 1 },
    { stream_url: {} },
    { author_avatar_url: false },
    { title: ['title'] },
    { like_count: '1' },
    { view_count: Infinity },
  ])('rejects malformed post card fields before advancing a page: %j', async (fields) => {
    clientMocks.get.mockResolvedValueOnce({
      items: [{ id: 'first' }, { id: 'second', ...fields }],
      next_cursor: 'third',
      has_more: true,
    })
    await expect(postService.listPosts({ cursor: 'second' })).rejects.toThrow('Invalid post item')
  })

  it('keeps sparse, nullable and custom post card fields on legacy pages', async () => {
    const items = [
      { id: 'first' },
      { id: 'second', platform: null, tags: null, thumbnail_url: null },
      { id: 'third', platform: 'custom-source', tags: ['#tag', ''] },
    ]
    clientMocks.get.mockResolvedValueOnce({ items })
    await expect(postService.listPosts()).resolves.toMatchObject({ items, has_more: false })
  })

  it('preserves cursor pagination fields from the normalized post list response', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [
        {
          id: 'post-1',
          platform: 'youtube',
          view_count: 0,
          like_count: 0,
          comment_count: 0,
          media_count: 0,
        },
      ],
      next_cursor: 'cursor-2',
      has_more: true,
    })

    await expect(postService.listPosts({ limit: 10 })).resolves.toMatchObject({
      items: [{ id: 'post-1' }],
      next_cursor: 'cursor-2',
      has_more: true,
    })
  })

  it('strictly normalizes external links and optional target ids', () => {
    const currentId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
    const targetId = '01890f47-6a35-7cc4-8a2d-7f5b56c9e002'
    const acceptedHosts = [
      ['tiktok', 'tiktok.com'],
      ['tiktok', 'www.tiktok.com'],
      ['tiktok', 'm.tiktok.com'],
      ['tiktok', 'vm.tiktok.com'],
      ['tiktok', 'vt.tiktok.com'],
      ['youtube', 'youtube.com'],
      ['youtube', 'www.youtube.com'],
      ['youtube', 'm.youtube.com'],
      ['youtube', 'music.youtube.com'],
      ['youtube', 'youtu.be'],
    ] as const
    const invalid = [
      { platform: 'youtube', url: 'https://tiktok.com/video/1' },
      { platform: 'youtube', url: 'https://evil.youtube.com/watch?v=1' },
      { platform: 'youtube', url: 'https://youtube.com.evil.test/watch?v=1' },
      { platform: 'youtube', url: 'http://youtube.com/watch?v=1' },
      { platform: 'youtube', url: '/watch?v=1' },
      { platform: 'youtube', url: 'https://user@youtube.com/watch?v=1' },
      { platform: 'youtube', url: 'https://youtube.com:444/watch?v=1' },
      { platform: 'youtube', url: 'https://youtube.com\\watch?v=1' },
      { platform: 'youtube', url: 'https://youtube.com/\nwatch?v=1' },
      { platform: 'vimeo', url: 'https://youtube.com/watch?v=1' },
    ]

    const normalized = normalizePostExternalLinks(
      [
        ...acceptedHosts.map(([platform, host]) => ({
          platform,
          url: `https://${host}/post`,
          platform_post_id: 7,
          target_post_id: targetId,
        })),
        { platform: 'youtube', url: 'https://youtu.be/self', target_post_id: currentId },
        { platform: 'youtube', url: 'https://youtu.be/invalid', target_post_id: 'not-a-uuid' },
        ...invalid,
      ],
      currentId
    )

    expect(normalized).toHaveLength(12)
    expect(normalized.slice(0, 10).map((link) => link.url)).toEqual(
      acceptedHosts.map(([, host]) => `https://${host}/post`)
    )
    expect(normalized[0]).toMatchObject({ target_post_id: targetId })
    expect(normalized[0]).not.toHaveProperty('platform_post_id')
    expect(normalized[10]).not.toHaveProperty('target_post_id')
    expect(normalized[11]).not.toHaveProperty('target_post_id')
    expect(normalizePostExternalLinks(undefined)).toEqual([])
    expect(normalizePostExternalLinks({})).toEqual([])
  })

  it('normalizes external links in list and both detail response shapes', async () => {
    const id = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
    const externalLinks = [{ platform: 'youtube', url: 'https://youtu.be/video' }]
    vi.mocked(clientMocks.get)
      .mockResolvedValueOnce({
        items: [
          {
            id,
            platform: 'youtube',
            view_count: 0,
            like_count: 0,
            comment_count: 0,
            media_count: 0,
            external_links: externalLinks,
          },
        ],
      })
      .mockResolvedValueOnce({
        id,
        platform: 'youtube',
        view_count: 0,
        like_count: 0,
        comment_count: 0,
        media_count: 1,
        created_at: '',
        media_files: [
          { id: 'media', file_path: '', file_type: 'image', is_downloaded: true, created_at: '' },
        ],
        external_links: externalLinks,
      })
      .mockResolvedValueOnce({
        id,
        platform: 'youtube',
        view_count: 0,
        like_count: 0,
        comment_count: 0,
        files: [],
      })

    await expect(postService.listPosts()).resolves.toMatchObject({
      items: [{ external_links: externalLinks }],
      has_more: false,
      next_cursor: null,
    })
    await expect(postService.getPost(id)).resolves.toMatchObject({ external_links: externalLinks })
    await expect(postService.getPost(id)).resolves.toMatchObject({ external_links: [] })
  })

  it('recognizes video MIME types and attaches post subtitles only to video files', async () => {
    const subtitles = [{ language: 'en', url: '/captions.vtt' }]
    clientMocks.get.mockResolvedValueOnce({
      id: 'post-1',
      platform: 'twitter',
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      files: [
        { id: 'clip', mime_type: ' VIDEO/MP4 ', stream_url: '/uploads/clip.mp4' },
        { id: 'movie', file_type: 'video/webm' },
        { id: 'photo', mime_type: 'image/png' },
        { id: 'legacy' },
        { id: 'cover', file_type: 'thumbnail', mime_type: 'image/png' },
        { id: 'meta', file_type: 'metadata' },
      ],
      subtitles,
    })

    const post = await postService.getPost('post-1')
    expect(post.media_files).toMatchObject([
      { id: 'clip', file_type: 'video', stream_url: '/uploads/clip.mp4', subtitles },
      { id: 'movie', file_type: 'video', subtitles },
      { id: 'photo', file_type: 'image' },
      { id: 'legacy', file_type: 'image' },
      { id: 'cover', file_type: 'thumbnail' },
    ])
    expect(post.media_files?.slice(2).every((file) => !file.subtitles)).toBe(true)
  })

  it('keeps per-video captions when merging post subtitles into media_files', async () => {
    const local = { language: 'en', url: '/local.vtt' }
    const extra = { language: 'fr', url: '/fr.vtt' }
    const video = {
      id: 'clip',
      file_type: 'video/mp4',
      stream_url: '/uploads/video.mp4',
      file_path: '',
      is_downloaded: true,
      created_at: '',
      subtitles: [local],
    }
    clientMocks.get.mockResolvedValueOnce({
      id: 'post-1',
      platform: 'twitter',
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      media_files: [video],
      subtitles: [{ language: 'en', url: '/global.vtt' }, extra],
    })

    const post = await postService.getPost('post-1')
    expect(post.media_files).toMatchObject([
      { file_type: 'video', stream_url: '/uploads/video.mp4', subtitles: [local, extra] },
    ])
    expect(video.subtitles).toEqual([local])
  })

  it.each([
    [{ stream_url: '/uploads/clip.mp4' }, 1],
    [{ media_id: 'clip', file_count: 2 }, 2],
    [{ stream_url: '   ', media_id: '  ', file_count: 2 }, 0],
    [{ stream_url: '/uploads/clip.mp4', media_count: 0 }, 0],
  ] as const)('preserves top-level video metadata without file rows: %o', async (source, count) => {
    const subtitles = [{ language: 'en', url: '/captions.vtt' }]
    clientMocks.get.mockResolvedValueOnce({
      id: 'post-1',
      platform: 'twitter',
      media_type_legacy: ' VIDEO/MP4 ',
      files: [],
      subtitles,
      ...source,
    })

    await expect(postService.getPost('post-1')).resolves.toMatchObject({
      media_count: count,
      media_files: [],
      subtitles,
    })
  })

  it('calls the post like and unlike endpoints with request config', async () => {
    vi.mocked(clientMocks.post).mockResolvedValueOnce(undefined)
    vi.mocked(clientMocks.delete).mockResolvedValueOnce(undefined)
    const config = { skipErrorToast: true }

    await postService.likePost('post-1', config)
    await postService.unlikePost('post-1', config)

    expect(clientMocks.post).toHaveBeenCalledWith('/posts/post-1/like', null, config)
    expect(clientMocks.delete).toHaveBeenCalledWith('/posts/post-1/like', config)
  })

  describe('normalizePostDetail media_count semantics', () => {
    const basePost = {
      id: '01890f47-6a35-7cc4-8a2d-7f5b56c9e001',
      platform: 'twitter',
      view_count: 0,
      like_count: 0,
      comment_count: 0,
    }

    it('treats a text-only post with file_count but no files as having no media', async () => {
      vi.mocked(clientMocks.get).mockResolvedValueOnce({
        ...basePost,
        title: 'text post',
        media_type: 'text',
        file_count: 1,
        files: [],
      })

      const result = await postService.getPost(basePost.id)
      expect(result.media_count).toBe(0)
      expect(result.media_files).toEqual([])
    })

    it('treats a text-only post without any files field as having no media', async () => {
      vi.mocked(clientMocks.get).mockResolvedValueOnce({
        ...basePost,
        title: 'text post',
        media_type: 'text',
        file_count: 1,
      })

      const result = await postService.getPost(basePost.id)
      expect(result.media_count).toBe(0)
    })

    it('falls back to file_count for an image post with a resolvable thumbnail', async () => {
      vi.mocked(clientMocks.get).mockResolvedValueOnce({
        ...basePost,
        media_type: 'image',
        thumbnail_url: '/api/v1/media/media-1/thumbnail',
        file_count: 2,
        files: [],
      })

      const result = await postService.getPost(basePost.id)
      expect(result.media_count).toBe(2)
    })

    it('ignores file_count when no media source resolves', async () => {
      vi.mocked(clientMocks.get).mockResolvedValueOnce({
        ...basePost,
        media_type: 'image',
        file_count: 3,
        files: [],
      })

      const result = await postService.getPost(basePost.id)
      expect(result.media_count).toBe(0)
    })

    it('counts actual media files when present', async () => {
      vi.mocked(clientMocks.get).mockResolvedValueOnce({
        ...basePost,
        media_type: 'image',
        file_count: 9,
        files: [
          { id: 'm1', file_name: 'a.jpg', file_type: 'image' },
          { id: 'm2', file_name: 'b.jpg', file_type: 'image' },
        ],
      })

      const result = await postService.getPost(basePost.id)
      expect(result.media_count).toBe(2)
      expect(result.media_files).toHaveLength(2)
    })

    it('respects an explicit media_count from the payload', async () => {
      vi.mocked(clientMocks.get).mockResolvedValueOnce({
        ...basePost,
        media_type: 'image',
        media_count: 4,
        thumbnail_url: '/api/v1/media/media-1/thumbnail',
        files: [],
      })

      const result = await postService.getPost(basePost.id)
      expect(result.media_count).toBe(4)
    })
  })
})
