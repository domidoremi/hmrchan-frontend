import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stopThumbnailCacheCleanup, thumbnailCache } from '../thumbnailCache'

afterEach(() => {
  thumbnailCache.clear()
  vi.restoreAllMocks()
})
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

describe('thumbnail cache expiry and retry', () => {
  let now: number

  beforeEach(() => {
    now = Date.UTC(2026, 0, 1)
    vi.spyOn(Date, 'now').mockImplementation(() => now)
  })

  it.each(['small', 'medium', 'large'] as const)(
    'expires a cached URL after thirty minutes (%s)',
    (size) => {
      thumbnailCache.set('media', '/thumbnail/cached.webp', size)

      now += 30 * 60 * 1000
      expect(thumbnailCache.get('media', size)).toBe('/thumbnail/cached.webp')

      now += 1
      expect(thumbnailCache.get('media', size)).toBeNull()
    }
  )

  it('invalidates a failed URL and permits retry after five minutes', () => {
    thumbnailCache.set('media', '/thumbnail/failed.webp')
    thumbnailCache.set('media', '/thumbnail/small.webp', 'small')
    thumbnailCache.markFailure('media')

    expect(thumbnailCache.get('media')).toBeNull()
    expect(thumbnailCache.isFailed('media')).toBe(true)
    expect(thumbnailCache.isFailed('media', 'small')).toBe(false)
    expect(thumbnailCache.get('media', 'small')).toBe('/thumbnail/small.webp')

    now += 5 * 60 * 1000
    expect(thumbnailCache.isFailed('media')).toBe(true)

    now += 1
    expect(thumbnailCache.isFailed('media')).toBe(false)
    expect(thumbnailCache.get('media')).toBeNull()
  })

  it('restarts the retry wait when the same thumbnail fails again', () => {
    thumbnailCache.markFailure('media')
    now += 4 * 60 * 1000
    thumbnailCache.markFailure('media')

    now += 60 * 1000 + 1
    expect(thumbnailCache.isFailed('media')).toBe(true)

    now += 4 * 60 * 1000
    expect(thumbnailCache.isFailed('media')).toBe(false)
  })

  it('clears only the successful size failure and starts a fresh cache lifetime', () => {
    thumbnailCache.set('media', '/thumbnail/old.webp')
    thumbnailCache.markFailure('media')
    thumbnailCache.markFailure('media', 'small')
    now += 4 * 60 * 1000

    thumbnailCache.set('media', '/thumbnail/recovered.webp')

    expect(thumbnailCache.isFailed('media')).toBe(false)
    expect(thumbnailCache.isFailed('media', 'small')).toBe(true)
    expect(thumbnailCache.get('media')).toBe('/thumbnail/recovered.webp')

    now += 30 * 60 * 1000
    expect(thumbnailCache.get('media')).toBe('/thumbnail/recovered.webp')

    now += 1
    expect(thumbnailCache.get('media')).toBeNull()
  })
})
