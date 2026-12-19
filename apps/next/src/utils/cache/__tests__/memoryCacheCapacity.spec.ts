import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const CLEANUP_INTERVAL = 60_000
let cache: (typeof import('../memoryCache'))['memoryCache']

function fillCache(start: number, end: number) {
  for (let index = start; index < end; index++) {
    cache.set(`key-${index}`, index, 10 * CLEANUP_INTERVAL)
  }
}

function missRepeatedly() {
  for (let index = 0; index < 100; index++) cache.get('missing')
}

describe('memoryCache adaptive capacity', () => {
  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    cache = (await import('../memoryCache')).memoryCache
  })

  afterEach(() => {
    cache.stopCleanupTimer()
    vi.useRealTimers()
  })

  it('evicts the least recently used entries when reducing capacity', () => {
    cache.set('', 'oldest')
    fillCache(0, 149)
    expect(cache.get('key-1')).toBe(1)
    cache.set('key-0', 'updated')
    missRepeatedly()

    vi.advanceTimersByTime(CLEANUP_INTERVAL)

    expect(cache.size()).toBe(100)
    expect(cache.get('')).toBeUndefined()
    expect(cache.get('key-50')).toBeUndefined()
    expect(cache.get('key-1')).toBe(1)
    expect(cache.get('key-0')).toBe('updated')
    expect(cache.get('key-148')).toBe(148)

    cache.set('new-key', 'new')

    expect(cache.size()).toBe(100)
    expect(cache.get('key-51')).toBeUndefined()
    expect(cache.get('key-52')).toBe(52)
    expect(cache.get('new-key')).toBe('new')
  })

  it('preserves all entries and their expiration when already below the reduced capacity', () => {
    fillCache(0, 40)
    cache.set('key-0', 'expires soon', CLEANUP_INTERVAL + 1)
    missRepeatedly()

    vi.advanceTimersByTime(CLEANUP_INTERVAL)

    expect(cache.size()).toBe(40)
    expect(cache.get('key-0')).toBe('expires soon')
    for (let index = 1; index < 40; index++) expect(cache.get(`key-${index}`)).toBe(index)

    vi.advanceTimersByTime(2)

    expect(cache.get('key-0')).toBeUndefined()
    expect(cache.size()).toBe(39)
  })

  it('shrinks an expanded cache in steps without dropping below the minimum capacity', () => {
    fillCache(0, 150)
    for (let index = 0; index < 100; index++) cache.get('key-0')
    vi.advanceTimersByTime(CLEANUP_INTERVAL)
    fillCache(150, 200)
    expect(cache.size()).toBe(200)

    for (const capacity of [150, 100, 100]) {
      missRepeatedly()
      vi.advanceTimersByTime(CLEANUP_INTERVAL)
      expect(cache.size()).toBe(capacity)
      expect(cache.get('key-0')).toBe(0)
      expect(cache.get('key-199')).toBe(199)
    }

    expect(cache.get('key-100')).toBeUndefined()
    expect(cache.get('key-101')).toBe(101)
  })
})
