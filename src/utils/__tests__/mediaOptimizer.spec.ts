import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  extractMediaIdFromUrl,
  getMediaStreamUrl,
  getMediaThumbnailUrl,
  getMediaThumbnailSrcset,
  getThumbnailSrcset,
  isMediaThumbnailUrl,
  normalizeToThumbnailUrl,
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

describe('media API base URLs', () => {
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['/api/v1/', '/ignored', '/api/v1'],
    ['  https://api.example.com/api/v1///  ', '/ignored', 'https://api.example.com/api/v1'],
    ['', '/api/', '/api/v1'],
    ['   ', '  /backend///  ', '/backend/v1'],
    ['', '   ', '/api/v1'],
  ])('normalizes endpoint %j and base URL %j', (endpoint, base, expected) => {
    vi.stubEnv('VITE_API_ENDPOINT', endpoint)
    vi.stubEnv('VITE_API_URL', base)
    expect(getMediaStreamUrl('media-id')).toBe(`${expected}/media/media-id/stream`)
    expect(getMediaThumbnailUrl('media-id')).toMatch(
      new RegExp(`^${expected}/media/media-id/thumbnail\\?size=medium&format=(webp|jpeg)&v=2$`)
    )
  })
})

describe('media URL recognition with configured API bases', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => null)
  })

  afterAll(() => vi.restoreAllMocks())
  afterEach(() => vi.unstubAllEnvs())

  it.each([
    ['', '/backend', '/backend/v1'],
    ['https://api.example.com/backend/v2', '/ignored', 'https://api.example.com/backend/v2'],
  ])('recognizes URLs with endpoint %j and base %j', (endpoint, base, expected) => {
    vi.stubEnv('VITE_API_ENDPOINT', endpoint)
    vi.stubEnv('VITE_API_URL', base)
    const mediaId = '2d43c52e-83d6-46a1-a125-707f54119a2f'
    const streamUrl = getMediaStreamUrl(mediaId)
    const thumbnailUrl = getMediaThumbnailUrl(mediaId, 'small')
    const srcset = getMediaThumbnailSrcset(mediaId)

    expect(streamUrl).toBe(`${expected}/media/${mediaId}/stream`)
    expect(thumbnailUrl).toContain(`${expected}/media/${mediaId}/thumbnail?size=small&format=`)
    expect(srcset).toContain(`${expected}/media/${mediaId}/thumbnail?size=small&format=`)
    expect(srcset).toContain(`${expected}/media/${mediaId}/thumbnail?size=medium&format=`)
    expect(srcset).toContain(`${expected}/media/${mediaId}/thumbnail?size=large&format=`)

    const sources = [
      [streamUrl, false],
      [thumbnailUrl, true],
      [`/api/v1/media/${mediaId}/stream`, false],
      [`https://momichan.com/api/v1/media/${mediaId}/thumbnail?size=medium`, true],
    ] as const

    for (const [source, isThumbnail] of sources) {
      expect(extractMediaIdFromUrl(source)).toBe(mediaId)
      expect(normalizeToThumbnailUrl(source, 'small')).toBe(thumbnailUrl)
      expect(getThumbnailSrcset(source)).toBe(srcset)
      expect(isMediaThumbnailUrl(source)).toBe(isThumbnail)
    }
  })

  it.each([
    ['?source=', '/api/v1'],
    ['#', '/api/v1'],
    ['?source=', '/backend/v2'],
    ['#', '/backend/v2'],
  ])('ignores embedded media URLs after %s for API base %s', (marker, apiBase) => {
    vi.stubEnv('VITE_API_ENDPOINT', '/backend/v2')
    const mediaId = '2d43c52e-83d6-46a1-a125-707f54119a2f'
    const source = `https://images.example/cover.png${marker}${apiBase}/media/${mediaId}/thumbnail`

    expect(extractMediaIdFromUrl(source)).toBeNull()
    expect(normalizeToThumbnailUrl(source)).toBe(source)
    expect(getThumbnailSrcset(source)).toBeNull()
    expect(isMediaThumbnailUrl(source)).toBe(false)
  })

  it.each(['?source=', '#'])(
    'uses the pathname media ID when %s references the configured API base',
    (marker) => {
      vi.stubEnv('VITE_API_ENDPOINT', '/backend/v2')
      const mediaId = '2d43c52e-83d6-46a1-a125-707f54119a2f'
      const referencedMediaId = '123e4567-e89b-12d3-a456-426614174010'
      const source = `/api/v1/media/${mediaId}/thumbnail${marker}/backend/v2/media/${referencedMediaId}/stream`

      expect(extractMediaIdFromUrl(source)).toBe(mediaId)
      expect(normalizeToThumbnailUrl(source, 'small')).toBe(getMediaThumbnailUrl(mediaId, 'small'))
      expect(getThumbnailSrcset(source)).toBe(getMediaThumbnailSrcset(mediaId))
      expect(isMediaThumbnailUrl(source)).toBe(true)
    }
  )

  it.each(['streaming', 'thumbnail-preview.webp', 'stream/preview.webp', 'thumbnail/preview.webp'])(
    'preserves image paths that only start with a media endpoint name: %s',
    (resource) => {
      const mediaId = '2d43c52e-83d6-46a1-a125-707f54119a2f'
      const source = `/api/v1/media/${mediaId}/${resource}`

      expect(extractMediaIdFromUrl(source)).toBeNull()
      expect(normalizeToThumbnailUrl(source)).toBe(source)
      expect(getThumbnailSrcset(source)).toBeNull()
      expect(isMediaThumbnailUrl(source)).toBe(false)
    }
  )
})
