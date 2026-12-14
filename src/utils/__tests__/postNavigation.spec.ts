import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPostNavigationContext,
  getPostNavigationContext,
  getPostNavigationSummary,
  storePostNavigationContext,
  updatePostNavigationIndex,
} from '../postNavigation'

const posts = [
  { id: 'first', title: 'First post' },
  { id: 'second', title: 'Second post' },
]

describe('post navigation cache', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    clearPostNavigationContext()
  })

  it.each([
    ['store context', () => storePostNavigationContext(posts, 'first', 'search'), undefined],
    ['read context', getPostNavigationContext, null],
    ['read summary', () => getPostNavigationSummary('first'), null],
    ['update index', () => updatePostNavigationIndex(1), undefined],
    ['clear context', clearPostNavigationContext, undefined],
  ] as const)('handles a denied session storage getter during %s', (_, operation, expected) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })
    expect(operation()).toBe(expected)
  })

  it('stores summaries, updates the active post and clears both caches', () => {
    storePostNavigationContext(posts, 'first', 'search')
    expect(getPostNavigationContext()).toMatchObject({
      ids: ['first', 'second'],
      index: 0,
      source: 'search',
    })
    updatePostNavigationIndex(1)
    expect(getPostNavigationContext()?.index).toBe(1)
    expect(getPostNavigationSummary('second')).toMatchObject(posts[1])

    clearPostNavigationContext()
    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('second')).toBeNull()
  })
})
