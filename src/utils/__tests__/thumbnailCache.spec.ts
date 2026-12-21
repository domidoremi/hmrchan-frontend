import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { stopThumbnailCacheCleanup, thumbnailCache } from '../thumbnailCache'

afterEach(() => thumbnailCache.clear())
afterAll(() => stopThumbnailCacheCleanup())

describe('thumbnail cache capacity', () => {
  it.each(['small', 'medium', 'large'] as const)(
    'keeps other entries when refreshing a full cache (%s)',
    (size) => {
      for (let i = 0; i < 100; i++) thumbnailCache.set(String(i), `/thumbnail/${i}.webp`, size)

      thumbnailCache.set('1', '/thumbnail/updated.webp', size)

      expect(thumbnailCache.get('0', size)).toBe('/thumbnail/0.webp')
      expect(thumbnailCache.get('1', size)).toBe('/thumbnail/updated.webp')
      expect(thumbnailCache.get('99', size)).toBe('/thumbnail/99.webp')
    }
  )

  it('still evicts the oldest entry when adding a new key after a refresh', () => {
    for (let i = 0; i < 100; i++) thumbnailCache.set(String(i), `/thumbnail/${i}.webp`)

    thumbnailCache.set('1', '/thumbnail/updated.webp')
    thumbnailCache.set('new', '/thumbnail/new.webp')

    expect(thumbnailCache.get('0')).toBeNull()
    expect(thumbnailCache.get('1')).toBe('/thumbnail/updated.webp')
    expect(thumbnailCache.get('2')).toBe('/thumbnail/2.webp')
    expect(thumbnailCache.get('new')).toBe('/thumbnail/new.webp')

    thumbnailCache.set('another', '/thumbnail/another.webp')

    expect(thumbnailCache.get('1')).toBeNull()
    expect(thumbnailCache.get('2')).toBe('/thumbnail/2.webp')
    expect(thumbnailCache.get('another')).toBe('/thumbnail/another.webp')
  })
})
