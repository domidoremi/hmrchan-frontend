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
    null,
    {},
    { id: 123 },
    { id: '' },
    { title: 'No identifier' },
    { id: 'POST-1' },
    { id: 'POST-1', files: [] },
    { id: 'post-2', media_files: [{}] },
    { id: 'other-post', media_files: [{ id: 'other-image' }] },
  ])('rejects details that do not identify the requested post: %j', async (response) => {
    clientMocks.get.mockResolvedValueOnce(response)
    await expect(postService.getPost('post-1')).rejects.toThrow('Invalid post item')
  })

  it('keeps the requested UUID spelling when the server returns a different case', async () => {
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a003'
    clientMocks.get.mockResolvedValueOnce({ id, title: 'Matched post' })
    await expect(postService.getPost(id.toUpperCase())).resolves.toMatchObject({
      id: id.toUpperCase(),
      title: 'Matched post',
    })
  })

  it('preserves an exact opaque post ID', async () => {
    clientMocks.get.mockResolvedValueOnce({ id: 'post-1' })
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
        { id: 'clip', mime_type: ' VIDEO/MP4 ' },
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
      { id: 'clip', file_type: 'video', subtitles },
      { id: 'movie', file_type: 'video', subtitles },
      { id: 'photo', file_type: 'image' },
      { id: 'legacy', file_type: 'image' },
      { id: 'cover', file_type: 'thumbnail' },
    ])
    expect(post.media_files?.slice(2).every((file) => !file.subtitles)).toBe(true)
  })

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

  it('keeps per-video captions when merging post subtitles into media_files', async () => {
    const local = { language: 'en', url: '/local.vtt' }
    const extra = { language: 'fr', url: '/fr.vtt' }
    const video = {
      id: 'clip',
      file_type: 'video/mp4',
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
    expect(post.media_files).toMatchObject([{ file_type: 'video', subtitles: [local, extra] }])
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
})

describe('normalizePostDetail media_count semantics', () => {
  const baseRaw = {
    id: '01a09c33-5207-7c02-9b88-da5d3c3112cc',
    platform: 'twitter',
    view_count: 10,
    like_count: 5,
    comment_count: 0,
    created_at: '2026-04-01T00:00:00Z',
  }

  it('derives media_count 0 for a text-only post whose file_count counts a metadata record', async () => {
    // Real production shape: { content, media_type: 'text', file_count: 1, files: [] }
    clientMocks.get.mockResolvedValueOnce({
      ...baseRaw,
      title: 'hello',
      content: 'hello',
      media_type: 'text',
      file_count: 1,
      files: [],
    })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_files).toEqual([])
    expect(post.media_count).toBe(0)
  })

  it('derives media_count 0 when files contain only metadata records', async () => {
    clientMocks.get.mockResolvedValueOnce({
      ...baseRaw,
      title: 'hello',
      file_count: 2,
      files: [{ id: 'meta-1', file_type: 'metadata', file_name: 'tweet.json' }],
    })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_count).toBe(0)
  })

  it('normalizes a missing media field as no media rather than a fallback', async () => {
    clientMocks.get.mockResolvedValueOnce({ ...baseRaw, title: 'plain' })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_count).toBe(0)
    expect(post.media_files ?? []).toEqual([])
  })

  it('treats an empty stream url as no media instead of defaulting to a generated url', async () => {
    clientMocks.get.mockResolvedValueOnce({
      ...baseRaw,
      media_type: 'image',
      stream_url: '',
      thumbnail_url: null,
      file_count: 1,
      files: [],
    })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_count).toBe(0)
  })

  it('keeps a real file_count for posts with a resolvable top-level media source', async () => {
    const mediaId = '2d43c52e-83d6-46a1-a125-707f54119a2f'
    clientMocks.get.mockResolvedValueOnce({
      ...baseRaw,
      media_id: mediaId,
      media_type: 'image',
      file_count: 1,
      files: [],
    })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_count).toBe(1)
  })

  it('derives media_count from actual media files and keeps them renderable', async () => {
    clientMocks.get.mockResolvedValueOnce({
      ...baseRaw,
      media_type: 'video',
      file_count: 3,
      files: [
        { id: 'video-1', file_type: 'video', file_name: 'a.mp4' },
        { id: 'image-1', file_type: 'image', file_name: 'b.jpg' },
      ],
    })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_count).toBe(2)
    expect(post.media_files).toHaveLength(2)
    expect(post.media_files?.[0]?.file_type).toBe('video')
  })

  it('respects an explicit media_count from the api', async () => {
    clientMocks.get.mockResolvedValueOnce({
      ...baseRaw,
      media_count: 4,
      media_files: [
        { id: 'media-1', file_path: '', file_type: 'image', is_downloaded: true, created_at: '' },
      ],
      external_links: [],
    })

    const post = await postService.getPost(baseRaw.id)
    expect(post.media_count).toBe(4)
    expect(post.media_files).toHaveLength(1)
  })
})
