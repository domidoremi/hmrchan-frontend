import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  getMediaThumbnailSrcset,
  getThumbnailSrcset,
  hasRenderableMedia,
  isMediaThumbnailUrl,
  resolveMediaSources,
} from '../mediaOptimizer'

describe('mediaOptimizer srcset helpers', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null)
  })

  afterAll(() => {
    vi.restoreAllMocks()
  })

  it('builds a thumbnail srcset directly from a media id', () => {
    const srcset = getMediaThumbnailSrcset('media-123')

    expect(srcset).toContain('/media/media-123/thumbnail?size=small')
    expect(srcset).toContain('/media/media-123/thumbnail?size=medium')
    expect(srcset).toContain('/media/media-123/thumbnail?size=large')
    expect(srcset).toContain('200w')
    expect(srcset).toContain('400w')
    expect(srcset).toContain('800w')
  })

  it('extracts the media id from a stream url before building srcset', () => {
    const mediaId = '2d43c52e-83d6-46a1-a125-707f54119a2f'
    const srcset = getThumbnailSrcset(`https://momichan.com/api/v1/media/${mediaId}/stream`)

    expect(srcset).toContain(`/media/${mediaId}/thumbnail?size=small`)
    expect(srcset).toContain(`/media/${mediaId}/thumbnail?size=medium`)
    expect(srcset).toContain(`/media/${mediaId}/thumbnail?size=large`)
  })

  it('detects proxied media thumbnail urls', () => {
    expect(isMediaThumbnailUrl('/api/v1/media/media-123/thumbnail?size=medium')).toBe(true)
    expect(isMediaThumbnailUrl('https://momichan.com/api/v1/media/media-123/stream')).toBe(false)
    expect(isMediaThumbnailUrl('/api/v1/posts')).toBe(false)
  })
})

describe('visual file sources', () => {
  const poster = '/api/v1/media/cover/thumbnail?size=large'

  it('keeps the original photo by ID ahead of a stale file when the stream is a cover', () => {
    const original = '/api/v1/media/item/stream'
    expect(
      resolveMediaSources({
        media_id: 'item',
        media_type: 'image',
        stream_url: poster,
        file_path: 'uploads/old.jpg',
      })
    ).toMatchObject({
      streamUrl: original,
      displayUrl: original,
      imageCandidates: [original, '/uploads/old.jpg'],
    })
  })

  it('skips a thumbnail in a video stream slot before trying the file URL and ID', () => {
    const file = { media_id: 'item', media_type: 'video', stream_url: poster }
    expect(resolveMediaSources({ ...file, file_path: 'uploads/original' }).streamUrl).toBe(
      '/uploads/original'
    )
    expect(resolveMediaSources({ ...file, file_path: poster }).streamUrl).toBe(
      '/api/v1/media/item/stream'
    )
  })

  it.each(['stream_url', 'file_path', 'thumbnail_url'])(
    'never infers a playable video from the cover ID in %s',
    (key) => {
      expect(resolveMediaSources({ media_type: 'video/mp4', [key]: poster })).toMatchObject({
        mediaId: null,
        streamUrl: null,
        posterUrl: poster,
        displayUrl: poster,
      })
    }
  )

  it('keeps a playable video URL ahead of its fallback and its independent cover', () => {
    const stream = '/api/v1/media/movie/stream?version=2'
    expect(
      resolveMediaSources({
        media_type: 'video',
        stream_url: stream,
        thumbnail_url: poster,
        file_path: '/uploads/original.mp4',
      })
    ).toMatchObject({
      mediaId: 'movie',
      streamUrl: stream,
      posterUrl: poster,
    })
  })
})

describe('hasRenderableMedia', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null)
  })

  it('returns false for text-only, missing, empty, or invalid media', () => {
    expect(hasRenderableMedia(null)).toBe(false)
    expect(hasRenderableMedia(undefined)).toBe(false)
    expect(hasRenderableMedia({})).toBe(false)
    expect(hasRenderableMedia({ media_type: 'text', media_id: 'media-1' })).toBe(false)
    expect(hasRenderableMedia({ media_type: 'image', stream_url: '' })).toBe(false)
    expect(hasRenderableMedia({ media_type: 'image', file_path: '   ' })).toBe(false)
    expect(hasRenderableMedia({ media_type: 'video', thumbnail_url: null })).toBe(false)
  })

  it('returns true when a genuine image or video source resolves', () => {
    expect(hasRenderableMedia({ media_type: 'image', media_id: 'media-1' })).toBe(true)
    expect(
      hasRenderableMedia({ media_type: 'image', thumbnail_url: 'https://img.example.com/a.jpg' })
    ).toBe(true)
    expect(
      hasRenderableMedia({ media_type: 'video', file_path: 'https://cdn.example.com/a.mp4' })
    ).toBe(true)
    expect(
      hasRenderableMedia({
        file_type: 'video',
        stream_url: 'https://momichan.com/api/v1/media/media-1/stream',
      })
    ).toBe(true)
  })
})
