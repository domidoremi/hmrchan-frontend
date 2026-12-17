import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  getMediaStreamUrl,
  getMediaThumbnailUrl,
  getMediaThumbnailSrcset,
  getThumbnailSrcset,
  isMediaThumbnailUrl,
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
