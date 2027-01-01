import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizePostDetailGallery } from '@/utils/mediaGallery'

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

import { postService } from '../postService'

describe('postService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('keeps the requested UUID spelling when the server returns a different case', async () => {
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a003'
    clientMocks.get.mockResolvedValueOnce({ id, title: 'Matched post' })
    await expect(postService.getPost(id.toUpperCase())).resolves.toMatchObject({
      id: id.toUpperCase(),
      title: 'Matched post',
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
    expect(normalizePostDetailGallery(post).media_files?.map((file) => file.id)).toEqual([
      'clip',
      'movie',
      'photo',
      'legacy',
    ])
  })

  it('preserves auxiliary roles and per-video captions in mixed media_files', async () => {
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
      media_files: [
        { id: 'cover', file_type: 'thumbnail', media_type: 'image/jpeg' },
        { id: 'photo', file_type: 'upload', media_type: ' IMAGE/PNG ' },
        { id: 'captions', file_type: 'subtitle', media_type: 'video/mp4' },
        { id: 'meta', file_type: ' Metadata ', media_type: 'image/jpeg' },
        video,
      ],
      subtitles: [{ language: 'en', url: '/global.vtt' }, extra],
    })

    const post = await postService.getPost('post-1')
    expect(post.media_files?.map((file) => file.file_type)).toEqual([
      'thumbnail',
      'image',
      'subtitle',
      'metadata',
      'video',
    ])
    expect(normalizePostDetailGallery(post).media_files).toMatchObject([
      { id: 'photo', file_type: 'image' },
      { id: 'clip', file_type: 'video', subtitles: [local, extra] },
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
