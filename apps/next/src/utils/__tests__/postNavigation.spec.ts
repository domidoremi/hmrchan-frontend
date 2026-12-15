import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPostNavigationContext,
  getPostNavigationContext,
  getPostNavigationSummary,
  storePostNavigationContext,
  updatePostNavigationIndex,
} from '../postNavigation'

const posts = [
  { id: 'post-1', platform: 'twitter', title: 'First post' },
  { id: 'post-2', platform: 'twitter', title: 'Second post' },
]

describe('post navigation hints', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    sessionStorage.clear()
  })

  it('permits opening and leaving details when the storage getter is denied', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })

    expect(() => storePostNavigationContext(posts, 'post-1', 'search')).not.toThrow()
    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('post-1')).toBeNull()
    expect(() => updatePostNavigationIndex(1)).not.toThrow()
    expect(() => clearPostNavigationContext()).not.toThrow()
  })

  it('preserves the adjacent-post context and normalized summaries with working storage', () => {
    storePostNavigationContext(posts, 'post-1', 'search')
    updatePostNavigationIndex(1)

    expect(getPostNavigationContext()).toMatchObject({
      ids: ['post-1', 'post-2'],
      index: 1,
      source: 'search',
    })
    expect(getPostNavigationSummary('post-2')).toMatchObject({
      id: 'post-2',
      title: 'Second post',
      platform: 'twitter',
    })

    clearPostNavigationContext()
    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('post-2')).toBeNull()
  })

  it('keeps a fresh list when replacing expired summaries', () => {
    vi.useFakeTimers()
    storePostNavigationContext(posts, 'post-1', 'search')
    vi.advanceTimersByTime(30 * 60 * 1000 + 1)

    const nextPosts = [{ id: 'post-3', title: 'Third post' }, ...posts.slice(1)]
    storePostNavigationContext(nextPosts, 'post-2', 'author')

    expect(getPostNavigationContext()).toMatchObject({
      ids: ['post-3', 'post-2'],
      index: 1,
      source: 'author',
    })
    expect(getPostNavigationSummary('post-1')).toBeNull()
    expect(getPostNavigationSummary('post-3')?.title).toBe('Third post')
  })

  it('keeps the renewed navigation index when an older fallback summary expires', () => {
    vi.useFakeTimers()
    storePostNavigationContext(posts, 'post-1', 'search')
    vi.advanceTimersByTime(20 * 60 * 1000)
    updatePostNavigationIndex(1)
    vi.advanceTimersByTime(10 * 60 * 1000 + 1)

    expect(getPostNavigationSummary('post-2')).toBeNull()
    expect(getPostNavigationContext()?.index).toBe(1)
  })

  it('expires both the adjacent-post context and its summaries', () => {
    vi.useFakeTimers()
    storePostNavigationContext(posts, 'post-1', 'search')
    vi.advanceTimersByTime(30 * 60 * 1000 + 1)

    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('post-1')).toBeNull()
  })
})
