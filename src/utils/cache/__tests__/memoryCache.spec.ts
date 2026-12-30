import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryCache } from '../memoryCache'

const CAPACITY = 150

function fillCache(start = 0): void {
  for (let index = start; index < CAPACITY; index++) {
    memoryCache.set(`key-${index}`, index)
  }
}

describe('memoryCache', () => {
  beforeAll(() => memoryCache.stopCleanupTimer())

  beforeEach(() => {
    vi.useFakeTimers()
    memoryCache.clear()
  })

  afterEach(() => {
    vi.useRealTimers()
    memoryCache.clear()
  })

  it('keeps unrelated entries when a key is repeatedly updated at capacity', () => {
    fillCache()

    memoryCache.set('key-149', 'updated')
    memoryCache.set('key-149', 'updated again')

    expect(memoryCache.size()).toBe(CAPACITY)
    expect(memoryCache.get('key-0')).toBe(0)
    expect(memoryCache.get('key-149')).toBe('updated again')
  })

  it.each([2, CAPACITY])('refreshes write recency when updating among %i entries', (size) => {
    for (let index = 0; index < size; index++) {
      memoryCache.set(`key-${index}`, index)
    }
    memoryCache.set('key-0', 'updated')
    fillCache(size)

    memoryCache.set('new-key', 'new')

    expect(memoryCache.size()).toBe(CAPACITY)
    expect(memoryCache.get('key-0')).toBe('updated')
    expect(memoryCache.get('key-1')).toBeUndefined()
    expect(memoryCache.get('new-key')).toBe('new')
  })

  it('evicts the least recently read entry when adding a new key at capacity', () => {
    fillCache()
    expect(memoryCache.get('key-0')).toBe(0)

    memoryCache.set('new-key', 'new')

    expect(memoryCache.size()).toBe(CAPACITY)
    expect(memoryCache.get('key-0')).toBe(0)
    expect(memoryCache.get('key-1')).toBeUndefined()
  })

  it('evicts an empty string key when it is the oldest entry', () => {
    memoryCache.set('', 'oldest')
    fillCache(1)

    memoryCache.set('new-key', 'new')

    expect(memoryCache.size()).toBe(CAPACITY)
    expect(memoryCache.get('')).toBeUndefined()
    expect(memoryCache.get('key-1')).toBe(1)
  })

  it('uses the updated timestamp and ttl when replacing an entry', () => {
    memoryCache.set('key', 'old', 10)
    vi.advanceTimersByTime(8)

    memoryCache.set('key', 'updated', 20)
    vi.advanceTimersByTime(15)
    expect(memoryCache.get('key')).toBe('updated')
    vi.advanceTimersByTime(6)
    expect(memoryCache.get('key')).toBeUndefined()
  })
})
