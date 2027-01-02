import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetPrivateSessionState } from '@/services/privateSessionState'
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

function visitFromList(...args: Parameters<typeof storePostNavigationContext>) {
  const state = storePostNavigationContext(...args)
  if (state && getPostNavigationContext(state.postList)) return state
  return undefined
}

function makePosts(start: number, count = 200) {
  return Array.from({ length: count }, (_, offset) => ({
    id: String(start + offset),
    title: `Post ${start + offset}`,
  }))
}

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
    visitFromList(posts, 'first', 'search')
    expect(getPostNavigationContext()).toMatchObject({
      ids: ['first', 'second'],
      index: 0,
      source: 'search',
    })
    updatePostNavigationIndex(1)
    expect(getPostNavigationContext()?.index).toBe(1)
    expect(getPostNavigationSummary('second')).toMatchObject(posts[1]!)

    clearPostNavigationContext()
    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('second')).toBeNull()
  })

  it.each([-1, 0.5, 1.5, 2, null, '0'])(
    'rejects a restored navigation index that is not a valid array position (%s)',
    (index) => {
      sessionStorage.setItem(
        'post-navigation-context',
        JSON.stringify({ ids: ['first', 'second'], index, timestamp: Date.now() })
      )

      expect(getPostNavigationContext()).toBeNull()
    }
  )

  it.each([
    { ids: [] },
    { ids: ['first', ''] },
    { ids: ['first', '   '] },
    { ids: ['first', null] },
    { ids: ['first', 42] },
    { ids: ['first', {}] },
  ])('rejects a restored list with unusable post IDs ($ids)', ({ ids }) => {
    sessionStorage.setItem(
      'post-navigation-context',
      JSON.stringify({ ids, index: 0, timestamp: Date.now() })
    )

    expect(getPostNavigationContext()).toBeNull()
  })

  it.each([42, { page: 'search' }, ['search']])(
    'keeps usable navigation while ignoring an invalid optional source (%j)',
    (source) => {
      const timestamp = Date.now()
      sessionStorage.setItem(
        'post-navigation-context',
        JSON.stringify({ ids: ['first', 'second'], index: 0, source, timestamp })
      )

      expect(getPostNavigationContext()).toEqual({
        ids: ['first', 'second'],
        index: 0,
        timestamp,
      })
    }
  )

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0.5, -1, 2])(
    'preserves the current cache when an invalid index update is requested (%s)',
    (index) => {
      const clock = vi.spyOn(Date, 'now').mockReturnValue(60_000)
      visitFromList(posts, 'first', 'search')
      const original = sessionStorage.getItem('post-navigation-context')
      clock.mockReturnValue(61_000)

      updatePostNavigationIndex(index)

      expect(sessionStorage.getItem('post-navigation-context')).toBe(original)
      expect(getPostNavigationContext()?.index).toBe(0)
    }
  )

  it('only saves the latest request on reaching its own detail entry', () => {
    const original = visitFromList(posts, 'first', 'search')!
    const abandoned = storePostNavigationContext(makePosts(3, 1), '3')!
    const current = storePostNavigationContext(makePosts(4, 1), '4')!
    expect(getPostNavigationContext()?.source).toBe('search')
    expect(getPostNavigationContext(abandoned.postList)).toBeNull()
    expect(getPostNavigationContext(original.postList)?.ids).toEqual(['first', 'second'])
    expect(getPostNavigationSummary('3')).toBeNull()
    expect(getPostNavigationSummary('4')).toBeNull()
    expect(getPostNavigationContext(current.postList)?.ids).toEqual(['4'])
    expect(getPostNavigationSummary('4')?.title).toBe('Post 4')
  })

  it('drops unvisited orders and summaries on a session reset or expiration', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    const previous = storePostNavigationContext(posts, 'first')!
    resetPrivateSessionState()
    expect(getPostNavigationContext(previous.postList)).toBeNull()
    const delayed = storePostNavigationContext(posts, 'second')!
    clock.mockReturnValue(30 * 60_000 + 1)
    expect(getPostNavigationContext(delayed.postList)).toBeNull()
    expect(getPostNavigationSummary('first')).toBeNull()
    expect(sessionStorage.getItem('post-navigation-context')).toBeNull()
  })

  it('keeps overlapping lists distinct even for visits in the same millisecond', () => {
    vi.spyOn(Date, 'now').mockReturnValue(42_000)
    const search = visitFromList(posts, 'first', 'search')!
    const author = visitFromList([{ id: 'first' }, { id: 'third' }], 'first', 'author')!

    expect(search).toEqual({ postList: expect.any(String) })
    expect(author.postList).not.toBe(search.postList)
    expect(getPostNavigationContext(search.postList)?.ids).toEqual(['first', 'second'])
    expect(getPostNavigationContext(author.postList)?.ids).toEqual(['first', 'third'])
    expect(getPostNavigationContext('missing')).toBeNull()
    updatePostNavigationIndex(1, 'missing')
    updatePostNavigationIndex(1, search.postList)
    expect(getPostNavigationContext(search.postList)?.index).toBe(1)
    expect(getPostNavigationContext(author.postList)?.index).toBe(0)
    expect(getPostNavigationContext()?.source).toBe('author')
    resetPrivateSessionState()
    expect(getPostNavigationContext(search.postList)).toBeNull()
    expect(getPostNavigationContext(author.postList)).toBeNull()
    expect(getPostNavigationSummary('first')).toBeNull()
  })

  it('replaces a broken reading order and skips unusable windows without losing the good ones', () => {
    const key = 'post-navigation-context'
    sessionStorage.setItem(key, '{')
    const state = visitFromList(posts, 'first')!
    const saved = JSON.parse(sessionStorage.getItem(key)!)
    sessionStorage.setItem(key, JSON.stringify([null, { postList: 'bad', ids: [] }, ...saved]))
    expect(getPostNavigationContext('bad')).toBeNull()
    expect(getPostNavigationContext(state.postList)?.ids).toEqual(['first', 'second'])
  })

  it('expires each reading order independently without substituting newer results', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    const first = visitFromList(posts, 'first', 'search')!
    clock.mockReturnValue(60_000)
    const later = visitFromList(posts, 'second', 'search')!
    clock.mockReturnValue(30 * 60_000 + 1)
    expect(getPostNavigationContext(first.postList)).toBeNull()
    expect(getPostNavigationContext(later.postList)?.index).toBe(1)
    expect(storePostNavigationContext(posts, 'unrelated', 'search')).toBeUndefined()
  })

  it('drops the oldest window instead of growing the history cache indefinitely', () => {
    const visits = Array.from({ length: 5 }, () => visitFromList(posts, 'first')!)
    expect(getPostNavigationContext(visits[0]!.postList)).toBeNull()
    for (const visit of visits.slice(1)) {
      expect(getPostNavigationContext(visit.postList)?.ids).toEqual(['first', 'second'])
    }
  })

  it('invalidates the previous list when writing the new navigation context fails', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    visitFromList([{ id: 'a' }, { id: 'b' }], 'b', 'author')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })
    expect(visitFromList([{ id: 'b' }, { id: 'c' }], 'b', 'explore')).toBeUndefined()
    expect(getPostNavigationContext()).toBeNull()
  })

  it('preserves the new context when only its summaries fail to persist', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    visitFromList(posts, 'first', 'author')
    const setItem = Storage.prototype.setItem
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === 'post-navigation-summaries')
        throw new DOMException('Storage full', 'QuotaExceededError')
      setItem.call(this, key, value)
    })
    const state = visitFromList(posts, 'second', 'explore')!
    expect(getPostNavigationContext(state.postList)).toMatchObject({
      ids: ['first', 'second'],
      index: 1,
      source: 'explore',
    })
  })

  it('uses the same 200 valid posts for navigation and summaries at the end of a list', () => {
    const results = makePosts(1, 201)
    visitFromList([{ id: '' }, ...results], '201', 'search')

    expect(getPostNavigationContext()).toMatchObject({
      ids: results.slice(1).map(({ id }) => id),
      index: 199,
    })
    expect(getPostNavigationSummary('1')).toBeNull()
    expect(getPostNavigationSummary('2')?.title).toBe('Post 2')
    expect(getPostNavigationSummary('201')?.title).toBe('Post 201')
  })

  it('keeps new navigation when the previous summaries have expired', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    visitFromList(posts, 'first')
    clock.mockReturnValue(31 * 60_000)
    visitFromList(makePosts(1, 2), '2')

    expect(getPostNavigationContext()).toMatchObject({ ids: ['1', '2'], index: 1 })
    expect(getPostNavigationSummary('first')).toBeNull()
    expect(getPostNavigationSummary('2')?.title).toBe('Post 2')
  })

  it.each([
    ['context', getPostNavigationContext, 'post-navigation-context'],
    ['summary', () => getPostNavigationSummary('first'), 'post-navigation-summaries'],
  ] as const)('discards a stored %s after the clock moves backwards', (_, read, key) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(60_000)
    visitFromList(posts, 'first')
    clock.mockReturnValue(59_000)

    expect(read()).toBeNull()
    expect(sessionStorage.getItem(key)).toBeNull()

    visitFromList(makePosts(1, 2), '1')
    expect(getPostNavigationContext()?.ids).toEqual(['1', '2'])
    expect(getPostNavigationSummary('1')?.title).toBe('Post 1')
    expect(getPostNavigationSummary('first')).toBeNull()
  })

  it.each([undefined, '60000'])(
    'discards a navigation context with an unusable timestamp (%s)',
    (timestamp) => {
      vi.spyOn(Date, 'now').mockReturnValue(60_000)
      sessionStorage.setItem(
        'post-navigation-context',
        JSON.stringify({ ids: ['first'], index: 0, timestamp })
      )

      expect(getPostNavigationContext()).toBeNull()
      expect(sessionStorage.getItem('post-navigation-context')).toBeNull()
    }
  )

  it('keeps fresh summaries while ignoring entries from a later clock reading', () => {
    vi.spyOn(Date, 'now').mockReturnValue(60_000)
    sessionStorage.setItem(
      'post-navigation-summaries',
      JSON.stringify({
        timestamp: 60_000,
        items: {
          first: { ...posts[0], cachedAt: 61_000 },
          second: { ...posts[1], cachedAt: 59_000 },
        },
      })
    )

    expect(getPostNavigationSummary('first')).toBeNull()
    expect(getPostNavigationSummary('second')?.title).toBe('Second post')
  })

  it('preserves the deadline of a legacy summary when navigating from favorites', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(20 * 60_000)
    sessionStorage.setItem(
      'post-navigation-summaries',
      JSON.stringify({ timestamp: 0, items: { first: posts[0] } })
    )
    visitFromList([{ post_id: 'first' }], 'first', 'favorites')
    expect(getPostNavigationSummary('first')).toMatchObject({ title: 'First post' })
    expect(getPostNavigationSummary('first')).not.toHaveProperty('cachedAt')

    clock.mockReturnValue(31 * 60_000)
    expect(getPostNavigationSummary('first')).toBeNull()
    expect(getPostNavigationContext()?.ids).toEqual(['first'])
  })

  it('replaces a broken summary cache without losing the new navigation', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sessionStorage.setItem('post-navigation-summaries', '{')
    visitFromList(posts, 'second')

    expect(getPostNavigationContext()?.index).toBe(1)
    expect(getPostNavigationSummary('second')?.title).toBe('Second post')
  })

  it('expires old summaries without clearing an updated index or renewing unrelated posts', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    visitFromList(posts, 'first')
    clock.mockReturnValue(20 * 60_000)
    visitFromList(makePosts(1, 2), '1')
    clock.mockReturnValue(30 * 60_000)
    expect(getPostNavigationSummary('first')?.title).toBe('First post')
    updatePostNavigationIndex(1)

    clock.mockReturnValue(31 * 60_000)
    expect(getPostNavigationSummary('first')).toBeNull()
    expect(getPostNavigationSummary('2')?.title).toBe('Post 2')
    clock.mockReturnValue(51 * 60_000)
    expect(getPostNavigationSummary('2')).toBeNull()
    expect(getPostNavigationContext()?.index).toBe(1)
  })

  it('retains the latest two windows even when newer posts have smaller numeric IDs', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    visitFromList(makePosts(401), '401')
    clock.mockReturnValue(1000)
    visitFromList(makePosts(201), '201')
    clock.mockReturnValue(2000)
    visitFromList(makePosts(1), '1')

    expect(getPostNavigationSummary('600')).toBeNull()
    expect(getPostNavigationSummary('401')).toBeNull()
    expect(getPostNavigationSummary('201')?.title).toBe('Post 201')
    expect(getPostNavigationSummary('1')?.title).toBe('Post 1')
    expect(getPostNavigationSummary('200')?.title).toBe('Post 200')
  })

  it('prioritizes existing summaries for ID-only items in the current window', () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0)
    visitFromList(posts, 'first')
    clock.mockReturnValue(1000)
    visitFromList(makePosts(1), '1')
    clock.mockReturnValue(2000)
    visitFromList([{ post_id: 'first' }, ...makePosts(201, 199)], 'first')

    expect(getPostNavigationSummary('first')?.title).toBe('First post')
    expect(getPostNavigationSummary('second')).toBeNull()
    visitFromList([{ post_id: 'first' }], 'first', 'favorites')
    expect(getPostNavigationSummary('first')?.title).toBe('First post')
    expect(getPostNavigationContext()?.source).toBe('favorites')
  })
})

const targetPosts = [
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

    expect(() => storePostNavigationContext(targetPosts, 'post-1', 'search')).not.toThrow()
    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('post-1')).toBeNull()
    expect(() => updatePostNavigationIndex(1)).not.toThrow()
    expect(() => clearPostNavigationContext()).not.toThrow()
  })

  it('preserves the adjacent-post context and normalized summaries with working storage', () => {
    visitFromList(targetPosts, 'post-1', 'search')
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

  it('expires both the adjacent-post context and its summaries', () => {
    vi.useFakeTimers()
    visitFromList(targetPosts, 'post-1', 'search')
    vi.advanceTimersByTime(30 * 60 * 1000 + 1)

    expect(getPostNavigationContext()).toBeNull()
    expect(getPostNavigationSummary('post-1')).toBeNull()
  })
})
