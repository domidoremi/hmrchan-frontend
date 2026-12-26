import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearPostNavigationContext,
  getPostNavigationContext,
  getPostNavigationSummary,
  storePostNavigationContext,
  updatePostNavigationIndex,
} from '../postNavigation'

const firstPost = { id: 'post-1', platform: 'twitter', title: 'First post' }
const posts = [firstPost, { id: 'post-2', platform: 'twitter', title: 'Second post' }]
const contextStorageKey = 'post-navigation-context-v2'
const summaryStorageKey = 'post-navigation-summaries-v2'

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

  it('finds the current mixed-case UUID without changing the list IDs', () => {
    const id = '0195FE30-6F9D-7F31-9E6F-C9A5C478A336'
    storePostNavigationContext([...posts, { id }], id.toLowerCase(), 'search')
    expect(getPostNavigationContext()).toMatchObject({
      ids: ['post-1', 'post-2', id],
      index: 2,
    })
  })

  it('reuses and refreshes a legacy UUID summary under either spelling', () => {
    const id = '0195FE30-6F9D-7F31-9E6F-C9A5C478A336'
    const routeId = id.toLowerCase()
    sessionStorage.setItem(
      summaryStorageKey,
      JSON.stringify({ timestamp: Date.now(), items: { [id]: { id, title: 'Older' } } })
    )
    expect(getPostNavigationSummary(routeId)).toMatchObject({ id: routeId, title: 'Older' })

    const latest = { id: routeId, title: 'Updated' }
    storePostNavigationContext([latest], routeId, 'author')
    expect(getPostNavigationSummary(id)).toMatchObject({ id, title: 'Updated' })
    expect(getPostNavigationSummary(routeId)).toMatchObject(latest)
  })

  it('keeps navigation and summary keys case-sensitive for non-UUID IDs', () => {
    storePostNavigationContext(posts, 'POST-1', 'search')
    expect(getPostNavigationContext()).toBeNull()
    storePostNavigationContext(posts, 'post-1', 'search')
    expect(getPostNavigationSummary('POST-1')).toBeNull()
  })

  it.each(['{', 'null'])(
    'replaces malformed cached summaries (%s) and keeps merging later lists',
    (raw) => {
      sessionStorage.setItem(summaryStorageKey, raw)

      storePostNavigationContext(posts, 'post-2', 'search')

      expect(getPostNavigationContext()).toMatchObject({
        ids: ['post-1', 'post-2'],
        index: 1,
        source: 'search',
      })
      for (const post of posts) {
        expect(getPostNavigationSummary(post.id)).toMatchObject(post)
      }

      const nextPosts = [{ id: 'post-3', title: 'Third post' }]
      storePostNavigationContext(nextPosts, 'post-3', 'author')

      expect(getPostNavigationContext()).toMatchObject({
        ids: ['post-3'],
        index: 0,
        source: 'author',
      })
      expect(getPostNavigationSummary('post-1')?.title).toBe('First post')
      expect(getPostNavigationSummary('post-3')?.title).toBe('Third post')
    }
  )

  it('normalizes stored summary fields before rendering a fallback detail', () => {
    sessionStorage.setItem(
      summaryStorageKey,
      JSON.stringify({
        timestamp: Date.now(),
        items: {
          'post-1': { id: 'post-1', title: 42, content: 'Still readable' },
          'post-2': { id: 'post-2', title: 42 },
          'post-3': { id: 'post-4', title: 'Other post' },
        },
      })
    )
    const summary = getPostNavigationSummary('post-1')
    expect(summary?.content).toBe('Still readable')
    expect(summary?.title).toBeUndefined()
    expect(getPostNavigationSummary('post-2')).toBeNull()
    expect(getPostNavigationSummary('post-3')).toBeNull()
  })

  it.each([
    { ids: ['post-1', 42], index: 0 },
    { ids: ['post-1', '  '], index: 0 },
    { ids: ['post-1', 'post-2'], index: 0.5 },
  ])('discards corrupt navigation ($ids at $index) without losing valid summaries', (context) => {
    storePostNavigationContext(posts, 'post-1', 'search')
    sessionStorage.setItem(contextStorageKey, JSON.stringify({ ...context, timestamp: Date.now() }))
    expect(getPostNavigationContext()).toBeNull()
    expect(sessionStorage.getItem(contextStorageKey)).toBeNull()
    expect(getPostNavigationSummary('post-1')).toMatchObject(firstPost)
  })

  it.each([undefined, 'unknown', Number.MAX_SAFE_INTEGER])(
    'does not revive untimed or future hints (%s)',
    (timestamp) => {
      sessionStorage.setItem(
        contextStorageKey,
        JSON.stringify({ ids: ['post-1'], index: 0, timestamp })
      )
      sessionStorage.setItem(
        summaryStorageKey,
        JSON.stringify({ items: { 'post-1': firstPost }, timestamp })
      )
      expect(getPostNavigationSummary('post-1')).toBeNull()
      expect(getPostNavigationContext()).toBeNull()
    }
  )

  it.each(['{', 'null', '[]'])(
    'removes an unreadable navigation context (%s) independently',
    (raw) => {
      storePostNavigationContext(posts, 'post-1')
      sessionStorage.setItem(contextStorageKey, raw)
      expect(getPostNavigationContext()).toBeNull()
      expect(sessionStorage.getItem(contextStorageKey)).toBeNull()
      expect(getPostNavigationSummary('post-1')).toMatchObject(firstPost)
    }
  )

  it('rejects an array of summaries even when the array index matches a post ID', () => {
    sessionStorage.setItem(
      summaryStorageKey,
      JSON.stringify({
        timestamp: Date.now(),
        items: [{ id: '0', title: 'Wrong shape' }],
      })
    )
    expect(getPostNavigationSummary('0')).toBeNull()
    expect(sessionStorage.getItem(summaryStorageKey)).toBeNull()
  })

  it('ignores fractional navigation index updates', () => {
    storePostNavigationContext(posts, 'post-1', 'search')
    updatePostNavigationIndex(0.5)
    expect(getPostNavigationContext()?.index).toBe(0)
  })

  it('discards a malformed summary cache without clearing the navigation context', () => {
    storePostNavigationContext(posts, 'post-2', 'search')
    sessionStorage.setItem(summaryStorageKey, '{')

    expect(getPostNavigationSummary('post-1')).toBeNull()
    expect(sessionStorage.getItem(summaryStorageKey)).toBeNull()
    expect(getPostNavigationContext()).toMatchObject({
      ids: ['post-1', 'post-2'],
      index: 1,
      source: 'search',
    })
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

  it('bounds summaries across lists while keeping the full current navigation window', () => {
    const firstList = Array.from({ length: 200 }, (_, index) => ({
      id: `first-${index}`,
      title: `First list post ${index}`,
    }))
    const nextList = Array.from({ length: 400 }, (_, index) => ({
      id: `next-${index}`,
      title: `Next list post ${index}`,
    }))
    storePostNavigationContext(firstList, 'first-0', 'search')
    storePostNavigationContext(nextList, 'next-250', 'author')

    const context = getPostNavigationContext()
    expect(context).toMatchObject({ index: 100, source: 'author' })
    expect(context?.ids).toEqual(nextList.slice(150, 350).map((post) => post.id))
    expect(context?.ids.every((id) => getPostNavigationSummary(id)?.id === id)).toBe(true)
    expect(firstList.filter((post) => getPostNavigationSummary(post.id))).toHaveLength(0)
    expect(getPostNavigationSummary('next-149')).toBeNull()
    expect(getPostNavigationSummary('next-350')).toBeNull()
  })

  it.each([
    { count: 2, currentIndex: 0, start: 0, end: 2, outsideId: 'post-2' },
    { count: 400, currentIndex: 250, start: 150, end: 350, outsideId: 'post-149' },
    { count: 400, currentIndex: 399, start: 200, end: 400, outsideId: 'post-199' },
  ])(
    'keeps summaries aligned after filtering missing IDs ($count posts, index $currentIndex)',
    ({ count, currentIndex, start, end, outsideId }) => {
      const validPosts = Array.from({ length: count }, (_, index) => ({
        id: `post-${index}`,
        title: `Post ${index}`,
      }))
      const mixedPosts: { id?: string; title: string }[] = [
        { title: 'Missing ID' },
        ...validPosts.slice(0, 1),
        { id: '', title: 'Empty ID' },
        { id: '  ', title: 'Blank ID' },
        ...validPosts.slice(1),
      ]
      storePostNavigationContext(mixedPosts, `post-${currentIndex}`, 'search')

      const expectedPosts = validPosts.slice(start, end)
      expect(getPostNavigationContext()).toMatchObject({
        ids: expectedPosts.map((post) => post.id),
        index: currentIndex - start,
        source: 'search',
      })
      for (const post of expectedPosts) {
        expect(getPostNavigationSummary(post.id)).toMatchObject(post)
      }
      expect(getPostNavigationSummary(outsideId)).toBeNull()
    }
  )

  it('refreshes an existing summary before evicting the oldest entries', () => {
    const initialList = Array.from({ length: 200 }, (_, index) => ({
      id: `post-${index}`,
      title: `Post ${index}`,
    }))
    const updatedList = [
      { id: 'post-0', title: 'Updated first post' },
      { id: 'post-200', title: 'New post' },
    ]
    const latestList = [{ id: 'post-201', title: 'Newest post' }]
    storePostNavigationContext(initialList, 'post-0', 'search')
    storePostNavigationContext(updatedList, 'post-0', 'author')
    storePostNavigationContext(latestList, 'post-201', 'home')

    expect(getPostNavigationSummary('post-0')?.title).toBe('Updated first post')
    expect(getPostNavigationSummary('post-1')).toBeNull()
    expect(getPostNavigationSummary('post-2')).toBeNull()
    expect(getPostNavigationSummary('post-3')?.title).toBe('Post 3')
    expect(getPostNavigationSummary('post-200')?.title).toBe('New post')
    expect(getPostNavigationSummary('post-201')?.title).toBe('Newest post')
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
