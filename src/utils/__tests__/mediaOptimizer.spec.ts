import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  getMediaThumbnailSrcset,
  getThumbnailSrcset,
  hasRenderableMedia,
  isMediaStreamUrl,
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

  it.each(['?poster=', '#preview='])(
    'keeps playable URLs with a nested cover in %s intact',
    (separator) => {
      const url = '/uploads/clip.mp4' + separator + '/api/v1/media/cover/thumbnail'
      const video = { file_type: 'video', stream_url: url }
      expect(resolveMediaSources(video)).toMatchObject({ streamUrl: url, mediaId: null })
      expect(resolveMediaSources({ ...video, media_id: 'clip' }).streamUrl).toBe(url)
      expect(isMediaStreamUrl('/uploads/image.png' + separator + '/api/v1/media/clip/stream')).toBe(
        false
      )
    }
  )

  it('resolves a file when media_type is unusable and skips non-gallery attachments', () => {
    const clip = { media_type: '  ', file_type: 'video/webm', media_id: 'clip' }
    expect(resolveMediaSources(clip)).toMatchObject({
      kind: 'video',
      streamUrl: '/api/v1/media/clip/stream',
    })
    expect(hasRenderableMedia(clip)).toBe(true)
    const cover = { ...clip, file_type: ' Thumbnail ', media_type: 'image/jpeg' }
    expect(hasRenderableMedia(cover)).toBe(false)
    expect(resolveMediaSources(cover).kind).toBe('unknown')
  })

  it.each(['thumbnail_url', 'stream_url', 'file_path'])(
    'does not play a standalone cover supplied as %s',
    (field) => {
      const poster = '/api/v1/media/cover/thumbnail?size=medium'
      const video = { media_type: 'video', [field]: poster }
      expect(resolveMediaSources(video)).toMatchObject({
        mediaId: null,
        streamUrl: null,
        posterUrl: poster,
      })
      expect(resolveMediaSources({ ...video, media_id: 'clip' })).toMatchObject({
        mediaId: 'clip',
        streamUrl: '/api/v1/media/clip/stream',
        posterUrl: poster,
      })
    }
  )

  it('uses the configured API path to distinguish the cover from the clip', () => {
    vi.stubEnv('VITE_API_ENDPOINT', '/backend/v2/')
    try {
      const cover = '/backend/v2/media/cover/thumbnail?size=medium'
      const video = { media_id: 'clip', media_type: 'video', stream_url: cover }
      expect(resolveMediaSources(video)).toMatchObject({
        streamUrl: '/backend/v2/media/clip/stream',
        posterUrl: cover,
      })
      expect(isMediaThumbnailUrl('/uploads/clip.mp4?poster=' + cover)).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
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
