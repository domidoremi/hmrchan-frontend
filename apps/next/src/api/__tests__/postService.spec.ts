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

  it.each([
    { id: 'other-post', media_files: [{ id: 'other-image' }] },
    { id: 'POST-1', files: [] },
    { id: 1 },
    { id: '' },
    { id: null },
    { title: 'No identifier' },
    null,
  ])('rejects details that do not identify the requested post: %j', async (raw) => {
    clientMocks.get.mockResolvedValueOnce(raw)

    await expect(postService.getPost('post-1')).rejects.toThrow('Unexpected post detail')
  })

  it('allows UUIDv7 case differences while preserving exact opaque post IDs', async () => {
    const id = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
    clientMocks.get.mockResolvedValueOnce({ id }).mockResolvedValueOnce({ id: 'post-1' })

    await expect(postService.getPost(id.toUpperCase())).resolves.toMatchObject({
      id: id.toUpperCase(),
    })
    await expect(postService.getPost('post-1')).resolves.toMatchObject({ id: 'post-1' })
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
    })
    await expect(postService.getPost(id)).resolves.toMatchObject({ external_links: externalLinks })
    await expect(postService.getPost(id)).resolves.toMatchObject({ external_links: [] })
  })

  it.each(['files', 'media_files'])(
    'keeps auxiliary roles distinct from MIME types in %s and counts only visual items',
    async (field) => {
      const id = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
      clientMocks.get.mockResolvedValueOnce({
        id,
        [field]: [
          { id: 'cover', file_type: ' Thumbnail ', media_type: 'image/jpeg' },
          { id: 'captions', file_type: 'SUBTITLE', media_type: 'video/mp4' },
          { id: 'meta', file_type: 'metadata', media_type: 'image/jpeg' },
          { id: 'photo', media_type: 'image/jpeg' },
        ],
        subtitles: [{ language: 'en', url: '/captions.vtt' }],
      })

      const post = await postService.getPost(id)
      expect(post.media_files?.map((file) => file.file_type)).toEqual(
        field === 'files'
          ? ['thumbnail', 'subtitle', 'image']
          : ['thumbnail', 'subtitle', 'metadata', 'image']
      )
      expect(post.media_files?.every((file) => !file.subtitles)).toBe(true)
      expect(post.media_count).toBe(1)
    }
  )

  it.each(['files', 'media_files'])(
    'uses supported types without mistaking audio for an image in %s',
    async (field) => {
      const id = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
      const subtitles = [{ language: 'en', url: '/clip.vtt' }]
      clientMocks.get.mockResolvedValueOnce({
        id,
        platform: 'twitter',
        [field]: [
          { id: 'clip', file_type: 'video/webm', media_type: '  ' },
          { id: 'photo', file_type: 'media', media_type: 'unknown', mime_type: 'IMAGE/PNG' },
          { id: 'audio', mime_type: 'audio/mpeg' },
          { id: 'cover', file_type: 'thumbnail', mime_type: 'image/png' },
        ],
        subtitles,
      })

      const post = await postService.getPost(id)
      expect(post.media_files?.map((file) => file.file_type)).toEqual([
        'video',
        'image',
        'unknown',
        'thumbnail',
      ])
      expect(post.media_files?.[0]?.subtitles).toEqual(subtitles)
      expect(post.media_count).toBe(2)
    }
  )

  it('preserves a top-level video when media_files only contains its cover', async () => {
    const id = '01890f47-6a35-7cc4-8a2d-7f5b56c9e001'
    clientMocks.get.mockResolvedValueOnce({
      id,
      media_type_legacy: 'video/mp4',
      stream_url: '/uploads/clip.mp4',
      media_files: [{ id: 'cover', file_type: 'thumbnail', media_type: 'image/jpeg' }],
    })

    await expect(postService.getPost(id)).resolves.toMatchObject({
      media_type: 'video/mp4',
      stream_url: '/uploads/clip.mp4',
      media_count: 1,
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
