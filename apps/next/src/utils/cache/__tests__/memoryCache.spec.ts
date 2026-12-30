import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CACHE_LIMITS } from '../config'

describe('memory cache capacity', () => {
  const capacity = CACHE_LIMITS.MEMORY_MAX_SIZE
  let cache: typeof import('../memoryCache').memoryCache

  beforeEach(async () => {
    vi.useFakeTimers()
    vi.resetModules()
    cache = (await import('../memoryCache')).memoryCache
    for (let i = 0; i < capacity; i++) cache.set(String(i), i)
  })

  afterEach(() => {
    cache.stopCleanupTimer()
    cache.clear()
    vi.useRealTimers()
  })

  it('does not evict another entry when refreshing a full cache', () => {
    cache.set('1', 'updated')

    expect(cache.size()).toBe(capacity)
    expect(cache.get('0')).toBe(0)
    expect(cache.get('1')).toBe('updated')
  })

  it('evicts the least recently used entries before a recent write or read', () => {
    cache.set('1', 'updated')
    cache.get('2')
    cache.set('new-a', 'a')
    cache.set('new-b', 'b')

    expect(cache.get('0')).toBeUndefined()
    expect(cache.get('1')).toBe('updated')
    expect(cache.get('2')).toBe(2)
    expect(cache.get('3')).toBeUndefined()
  })

  it('trims the oldest entries as soon as the cleanup timer lowers capacity', () => {
    cache.get('0')
    for (let i = 0; i < 100; i++) cache.get('missing')
    vi.advanceTimersByTime(60_000)

    expect(cache.size()).toBe(100)
    expect(cache.get('0')).toBe(0)
    expect(cache.get('50')).toBeUndefined()
    expect(cache.get('51')).toBe(51)
    cache.set('new', 'new')
    expect(cache.size()).toBe(100)
    expect(cache.get('52')).toBeUndefined()
  })
})
