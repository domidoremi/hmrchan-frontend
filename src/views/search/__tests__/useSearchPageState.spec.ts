import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref, type Ref } from 'vue'
import { mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  route: {
    query: { q: 'editorial' } as Record<string, unknown>,
    fullPath: '/search?q=editorial',
  },
  routerPush: vi.fn(),
  routerBack: vi.fn(),
  routerReplace: vi.fn(),
  searchPosts: vi.fn(),
  searchAuthors: vi.fn(),
  listPosts: vi.fn(),
  getSearchHistory: vi.fn(),
  getStats: vi.fn(),
  recordSearch: vi.fn(),
  deleteSearchHistory: vi.fn(),
  clearSearchHistory: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  storePostNavigationContext: vi.fn(),
  cachePostThumbnailPreview: vi.fn(),
}))

const routeState = reactive(mocks.route)
const authState = ref(false)
const pageSizeState = ref(20)

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({
    push: mocks.routerPush,
    back: mocks.routerBack,
    replace: mocks.routerReplace,
  }),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')

  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
    }),
  }
})

vi.mock('pinia', () => ({
  storeToRefs: (store: { isAuthenticated: Ref<boolean> }) => ({
    isAuthenticated: store.isAuthenticated,
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    isAuthenticated: authState,
  }),
  useToastStore: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
  }),
}))

vi.mock('@/api/publicVisibility', () => ({
  DEFAULT_PUBLIC_VISIBILITY_SCOPE: { tier: 'guest', limit: null },
  readPublicVisibilityHeaders: () => ({ tier: 'guest', limit: null }),
}))

vi.mock('@/api/searchService', () => ({
  searchService: {
    searchPosts: (...args: unknown[]) => mocks.searchPosts(...args),
    searchAuthors: (...args: unknown[]) => mocks.searchAuthors(...args),
  },
}))

vi.mock('@/api/postService', () => ({
  postService: {
    listPosts: (...args: unknown[]) => mocks.listPosts(...args),
  },
}))

vi.mock('@/api/historyService', () => ({
  historyService: {
    getSearchHistory: (...args: unknown[]) => mocks.getSearchHistory(...args),
    getStats: (...args: unknown[]) => mocks.getStats(...args),
    recordSearch: (...args: unknown[]) => mocks.recordSearch(...args),
    deleteSearchHistory: (...args: unknown[]) => mocks.deleteSearchHistory(...args),
    clearSearchHistory: (...args: unknown[]) => mocks.clearSearchHistory(...args),
  },
}))

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSizeState,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: (value: string) => value,
}))

vi.mock('@/utils/postNavigation', () => ({
  storePostNavigationContext: (...args: unknown[]) => mocks.storePostNavigationContext(...args),
}))

vi.mock('@/utils/thumbnailPresentation', () => ({
  cachePostThumbnailPreview: (...args: unknown[]) => mocks.cachePostThumbnailPreview(...args),
}))

import { useSearchPageState } from '../useSearchPageState'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

function mountSearchState() {
  let state!: ReturnType<typeof useSearchPageState>
  const wrapper = mount(
    defineComponent({
      setup() {
        state = useSearchPageState()
        return () => h('div')
      },
    })
  )
  return { state, wrapper }
}

async function flushAsync() {
  await nextTick()
  await Promise.resolve()
  await Promise.resolve()
}

describe('useSearchPageState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    transitionAuthSessionScope(null)
    routeState.query = { q: 'editorial' }
    routeState.fullPath = '/search?q=editorial'
    mocks.searchPosts.mockReset()
    mocks.searchAuthors.mockReset()
    mocks.listPosts.mockReset()
    mocks.getSearchHistory.mockReset()
    mocks.getStats.mockReset()
    mocks.recordSearch.mockReset()
    mocks.deleteSearchHistory.mockReset()
    mocks.clearSearchHistory.mockReset()
    mocks.toastError.mockReset()
    mocks.toastSuccess.mockReset()
    mocks.storePostNavigationContext.mockReset()
    mocks.cachePostThumbnailPreview.mockReset()
    authState.value = false
    pageSizeState.value = 20

    mocks.searchPosts.mockResolvedValue({ items: [], next_cursor: null, has_more: false })
    mocks.searchAuthors.mockResolvedValue({ items: [], next_cursor: null, has_more: false })
    mocks.listPosts.mockResolvedValue({ items: [], next_cursor: null, has_more: false })
    mocks.getSearchHistory.mockResolvedValue({
      items: [],
      next_cursor: null,
      has_more: false,
      suggestions: [],
    })
    mocks.getStats.mockResolvedValue({ top_searches: [] })
    mocks.recordSearch.mockResolvedValue(undefined)
    mocks.deleteSearchHistory.mockResolvedValue(undefined)
    mocks.clearSearchHistory.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('runs the initial post search once for a query route', async () => {
    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()
    expect(mocks.searchPosts).toHaveBeenCalledTimes(1)
    expect(mocks.searchPosts).toHaveBeenLastCalledWith(
      expect.objectContaining({
        q: 'editorial',
        cursor: null,
        limit: 20,
      }),
      expect.anything()
    )

    wrapper.unmount()
    void state
  })

  it.each([
    ['a repeated query', ['first', 'second']],
    ['a bare query', null],
  ])('opens discovery for %s and resumes search for a single term', async (_label, q) => {
    authState.value = true
    routeState.query = { q }
    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    try {
      await flushAsync()

      expect(state.query.value).toBe('')
      expect(mocks.listPosts).toHaveBeenCalledTimes(1)
      expect(mocks.searchPosts).not.toHaveBeenCalled()
      expect(mocks.searchAuthors).not.toHaveBeenCalled()
      expect(mocks.recordSearch).not.toHaveBeenCalled()

      routeState.query = { q: 'editorial' }
      await flushAsync()

      expect(state.query.value).toBe('editorial')
      expect(mocks.searchPosts).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ q: 'editorial' }),
        expect.anything()
      )
      expect(mocks.searchAuthors).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ q: 'editorial' }),
        expect.anything()
      )
      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith('editorial', 'posts', 0, {
        tab: 'posts',
      })
    } finally {
      wrapper.unmount()
    }
  })

  it('loads more post search results with cursor pagination and closes hasMore when exhausted', async () => {
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [{ id: 'post-1', platform: 'youtube' }],
        next_cursor: 'cursor-2',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [{ id: 'post-2', platform: 'tiktok' }],
        next_cursor: null,
        has_more: false,
      })

    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()

    expect(state.results.value.map((post) => post.id)).toEqual(['post-1'])
    expect(state.hasMore.value).toBe(true)

    await state.loadMore()
    await flushAsync()

    expect(mocks.searchPosts).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        q: 'editorial',
        cursor: 'cursor-2',
        limit: 20,
      }),
      expect.anything()
    )
    expect(state.results.value.map((post) => post.id)).toEqual(['post-1', 'post-2'])
    expect(state.hasMore.value).toBe(false)

    wrapper.unmount()
  })

  it.each(['query', 'clear', 'page-size', 'refresh'])(
    'clears a failed next-page hint when starting a new search through %s',
    async (action) => {
      mocks.searchPosts
        .mockResolvedValueOnce({
          items: [{ id: 'post-1' }],
          next_cursor: 'page-2',
          has_more: true,
        })
        .mockRejectedValueOnce(new Error('Next page unavailable'))
        .mockResolvedValueOnce({ items: [{ id: 'post-new' }], has_more: false })
      const { state, wrapper } = mountSearchState()

      try {
        await flushAsync()
        await state.loadMore()
        expect(state.paginationFailed.value).toBe(true)
        expect(state.results.value.map((post) => post.id)).toEqual(['post-1'])
        expect(state.hasMore.value).toBe(true)

        if (action === 'query') routeState.query = { q: 'new query' }
        else if (action === 'clear') routeState.query = {}
        else if (action === 'page-size') pageSizeState.value = 24
        else await state.search()
        await flushAsync()

        expect(state.paginationFailed.value).toBe(false)
        expect(state.results.value.map((post) => post.id)).toEqual(
          action === 'clear' ? [] : ['post-new']
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['query', 'unmount'])(
    'does not show a failed next-page hint after %s cancels the request',
    async (action) => {
      const pending = deferred<unknown>()
      mocks.searchPosts
        .mockResolvedValueOnce({
          items: [{ id: 'post-1' }],
          next_cursor: 'page-2',
          has_more: true,
        })
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({ items: [{ id: 'post-new' }], has_more: false })
      const { state, wrapper } = mountSearchState()

      try {
        await flushAsync()
        const loadMore = state.loadMore()
        const signal = mocks.searchPosts.mock.calls[1]?.[1].signal as AbortSignal
        if (action === 'query') routeState.query = { q: 'new query' }
        else wrapper.unmount()
        await flushAsync()

        expect(signal.aborted).toBe(true)
        pending.reject(new Error('Old page failed after cancellation'))
        await loadMore
        expect(state.paginationFailed.value).toBe(false)
        expect(state.isLoadingMore.value).toBe(false)
        expect(state.results.value.map((post) => post.id)).toEqual(
          action === 'query' ? ['post-new'] : ['post-1']
        )
      } finally {
        if (action !== 'unmount') wrapper.unmount()
      }
    }
  )

  it('records authenticated searches once and routes post, author, login, and back actions correctly', async () => {
    authState.value = true
    mocks.searchPosts.mockResolvedValue({
      items: [
        {
          id: 'post-1',
          platform: 'youtube',
          created_at: '2026-04-15T00:00:00Z',
          thumbnail_url: 'thumb.jpg',
        },
      ],
      next_cursor: null,
      has_more: false,
    })
    mocks.searchAuthors.mockResolvedValue({
      items: [{ id: 'author-1' }],
      next_cursor: null,
      has_more: false,
    })

    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()

    expect(mocks.recordSearch).toHaveBeenCalledWith('editorial', 'posts', 1, { tab: 'posts' })

    mocks.recordSearch.mockClear()
    await state.search()
    await flushAsync()
    expect(mocks.recordSearch).not.toHaveBeenCalled()

    state.goToPost('post-1', 'thumb.jpg')
    expect(mocks.storePostNavigationContext).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ id: 'post-1' })]),
      'post-1',
      'search'
    )
    expect(mocks.cachePostThumbnailPreview).toHaveBeenCalledWith('post-1', 'thumb.jpg')
    expect(mocks.routerPush).toHaveBeenCalledWith('/post/post-1')

    state.goToAuthor('author-1')
    expect(mocks.routerPush).toHaveBeenCalledWith({
      name: 'author-detail',
      params: { id: 'author-1' },
    })

    state.goToLogin()
    expect(mocks.routerPush).toHaveBeenCalledWith({
      path: '/login',
      query: { redirect: '/search?q=editorial' },
    })

    vi.stubGlobal('history', { state: { back: '/community' } })
    state.goBack()
    expect(mocks.routerBack).toHaveBeenCalledTimes(1)
    expect(mocks.routerReplace).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('loads discover and history data for authenticated empty queries and supports history mutations', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    authState.value = true
    mocks.listPosts.mockResolvedValue({
      items: [{ id: 'discover-1', created_at: '2026-04-15T00:00:00Z' }],
      next_cursor: null,
      has_more: false,
    })
    mocks.getSearchHistory.mockResolvedValue({
      items: [{ id: 'history-1', query: 'cats', created_at: '2026-04-15T00:00:00Z' }],
      next_cursor: null,
      has_more: false,
      suggestions: [],
    })
    mocks.getStats.mockResolvedValue({
      search_history_count: 1,
      browsing_history_count: 2,
      top_searches: [],
      recent_browsing_trend: [],
    })

    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()

    expect(mocks.listPosts).toHaveBeenCalledTimes(1)
    expect(mocks.getSearchHistory).toHaveBeenCalledWith(
      { limit: 20 },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(mocks.getStats).toHaveBeenCalledTimes(1)
    expect(state.discoverPosts.value).toHaveLength(1)
    expect(state.searchHistory.value).toHaveLength(1)

    await state.deleteSearchHistoryItem('history-1')
    await flushAsync()
    expect(mocks.deleteSearchHistory).toHaveBeenCalledWith('history-1', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)

    await state.clearSearchHistory()
    await flushAsync()
    expect(mocks.clearSearchHistory).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).toHaveBeenCalledWith('search.historyCleared')

    wrapper.unmount()
  })

  it('surfaces discover, post, author, and history errors without crashing the state machine', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    authState.value = true
    mocks.listPosts.mockRejectedValue(new Error('discover failed'))
    mocks.getSearchHistory.mockRejectedValue(new Error('history failed'))
    mocks.getStats.mockRejectedValue(new Error('history failed'))

    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()

    expect(state.discoverError.value).toBe('common.error')
    expect(state.historyError.value).toBe('search.historyLoadFailed')

    wrapper.unmount()

    routeState.query = { q: 'editorial' }
    routeState.fullPath = '/search?q=editorial'
    mocks.searchPosts.mockRejectedValue(new Error('search failed'))
    mocks.searchAuthors.mockRejectedValue(new Error('authors failed'))

    let queryState!: ReturnType<typeof useSearchPageState>

    const queryWrapper = mount(
      defineComponent({
        setup() {
          queryState = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()

    expect(queryState.error.value).toBe('common.error')
    expect(queryState.authorError.value).toBe('common.error')
    expect(queryState.results.value).toEqual([])
    expect(queryState.authors.value).toEqual([])

    mocks.deleteSearchHistory.mockRejectedValueOnce(new Error('delete failed'))
    await queryState.deleteSearchHistoryItem('history-1')
    expect(mocks.toastError).toHaveBeenCalledWith('common.error')

    mocks.clearSearchHistory.mockRejectedValueOnce(new Error('clear failed'))
    await queryState.clearSearchHistory()
    expect(mocks.toastError).toHaveBeenCalledWith('common.error')

    queryWrapper.unmount()
  })

  it('re-runs searches when page size changes and refreshes discover/history when the query is empty', async () => {
    authState.value = true
    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()
    mocks.searchPosts.mockClear()
    mocks.searchAuthors.mockClear()

    state.activeTab.value = 'authors'
    await flushAsync()
    mocks.searchAuthors.mockClear()

    pageSizeState.value = 30
    await flushAsync()
    await nextTick()

    expect(mocks.searchPosts).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'editorial', limit: 30 }),
      expect.anything()
    )
    expect(mocks.searchAuthors).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'editorial', limit: 20 }),
      expect.anything()
    )

    wrapper.unmount()

    routeState.query = {}
    routeState.fullPath = '/search'
    pageSizeState.value = 24

    let emptyState!: ReturnType<typeof useSearchPageState>
    const emptyWrapper = mount(
      defineComponent({
        setup() {
          emptyState = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()
    mocks.listPosts.mockClear()
    mocks.getSearchHistory.mockClear()
    mocks.getStats.mockClear()

    pageSizeState.value = 28
    await flushAsync()
    await nextTick()

    expect(mocks.listPosts).toHaveBeenCalledTimes(1)
    expect(mocks.getSearchHistory).toHaveBeenCalledWith(
      { limit: 28 },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(mocks.getStats).toHaveBeenCalledTimes(1)

    emptyWrapper.unmount()
    void emptyState
  })

  it('reacts to auth state changes, supports route helpers, and deduplicates load-more results', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    authState.value = false

    let state!: ReturnType<typeof useSearchPageState>
    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()
    mocks.getSearchHistory.mockClear()
    mocks.getStats.mockClear()

    authState.value = true
    await flushAsync()

    expect(mocks.getSearchHistory).toHaveBeenCalledWith(
      { limit: 20 },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )
    expect(mocks.getStats).toHaveBeenCalledTimes(1)

    state.searchHistory.value = [
      { id: 'history-1', query: 'cats', created_at: '2026-04-15' } as never,
    ]
    state.searchStats.value = { top_searches: [{ query: 'cats', count: 1 }] } as never

    authState.value = false
    await flushAsync()

    expect(state.searchHistory.value).toEqual([])
    expect(state.searchStats.value).toBeNull()
    expect(state.historyError.value).toBeNull()

    expect(state.formatHistoryTime('2026-04-15T00:00:00Z')).toBe('2026-04-15T00:00:00Z')
    state.runSearch('idol')
    expect(mocks.routerPush).toHaveBeenCalledWith({ name: 'search', query: { q: 'idol' } })

    wrapper.unmount()

    routeState.query = { q: 'editorial' }
    routeState.fullPath = '/search?q=editorial'
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [{ id: 'post-1', platform: 'youtube' }],
        next_cursor: 'cursor-2',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [
          { id: 'post-1', platform: 'youtube' },
          { id: 'post-2', platform: 'tiktok' },
        ],
        next_cursor: null,
        has_more: false,
      })

    let queryState!: ReturnType<typeof useSearchPageState>
    const queryWrapper = mount(
      defineComponent({
        setup() {
          queryState = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()
    await queryState.loadMore()
    await flushAsync()

    expect(queryState.results.value.map((post) => post.id)).toEqual(['post-1', 'post-2'])

    queryWrapper.unmount()
  })

  it('does not fetch insights for non-empty queries and resets query-driven state when the route clears', async () => {
    authState.value = true
    let state!: ReturnType<typeof useSearchPageState>

    const wrapper = mount(
      defineComponent({
        setup() {
          state = useSearchPageState()
          return () => h('div')
        },
      })
    )

    await flushAsync()

    mocks.getSearchHistory.mockClear()
    mocks.getStats.mockClear()
    await state.fetchSearchInsights()
    await flushAsync()
    expect(mocks.getSearchHistory).not.toHaveBeenCalled()
    expect(mocks.getStats).not.toHaveBeenCalled()

    state.results.value = [{ id: 'post-1' } as never]
    state.authors.value = [{ id: 'author-1' } as never]
    state.total.value = 1
    state.authorTotal.value = 1
    state.activeTab.value = 'authors'

    routeState.query = {}
    routeState.fullPath = '/search'
    await flushAsync()

    expect(state.results.value).toEqual([])
    expect(state.authors.value).toEqual([])
    expect(state.total.value).toBe(0)
    expect(state.authorTotal.value).toBe(0)
    expect(state.activeTab.value).toBe('posts')

    wrapper.unmount()
  })

  it('cancels stale author pages on query changes and unmount', async () => {
    type AuthorPage = {
      items: Array<{ id: string }>
      next_cursor: string | null
      has_more: boolean
    }
    const previousPage = deferred<AuthorPage>()
    const currentPage = deferred<AuthorPage>()
    mocks.searchAuthors.mockImplementation(
      ({ q, cursor }: { q: string; cursor: string | null }) => {
        if (cursor === 'previous-page') return previousPage.promise
        if (cursor === 'current-page') return currentPage.promise
        const isCurrentQuery = q === 'new'
        return Promise.resolve({
          items: [{ id: isCurrentQuery ? 'current-author' : 'previous-author' }],
          next_cursor: isCurrentQuery ? 'current-page' : 'previous-page',
          has_more: true,
        })
      }
    )
    const { state, wrapper } = mountSearchState()

    await flushAsync()
    const previousLoad = state.loadMoreAuthors()
    const previousSignal = mocks.searchAuthors.mock.calls.at(-1)?.[1].signal as AbortSignal

    routeState.query = { q: 'new' }
    await flushAsync()
    expect(previousSignal.aborted).toBe(true)
    expect(state.authors.value.map((author) => author.id)).toEqual(['current-author'])

    const currentLoad = state.loadMoreAuthors()
    const currentSignal = mocks.searchAuthors.mock.calls.at(-1)?.[1].signal as AbortSignal
    previousPage.resolve({ items: [{ id: 'stale' }], next_cursor: null, has_more: false })
    await previousLoad
    expect(state.authors.value.map((author) => author.id)).toEqual(['current-author'])
    expect(state.isLoadingMoreAuthors.value).toBe(true)

    wrapper.unmount()
    expect(currentSignal.aborted).toBe(true)
    currentPage.resolve({ items: [{ id: 'after-unmount' }], next_cursor: null, has_more: false })
    await currentLoad
    expect(state.authors.value.map((author) => author.id)).toEqual(['current-author'])
  })

  it('replaces an in-flight discovery request when the page size changes', async () => {
    routeState.query = {}
    pageSizeState.value = 10
    const first = deferred<{ items: Array<{ id: string }> }>()
    const replacement = deferred<{ items: Array<{ id: string }> }>()
    mocks.listPosts.mockReturnValueOnce(first.promise).mockReturnValueOnce(replacement.promise)
    const { state, wrapper } = mountSearchState()

    try {
      const firstSignal = mocks.listPosts.mock.calls[0]?.[1].signal as AbortSignal
      pageSizeState.value = 12
      await flushAsync()

      expect(firstSignal.aborted).toBe(true)
      expect(mocks.listPosts).toHaveBeenNthCalledWith(2, { limit: 12 }, expect.anything())

      replacement.resolve({ items: [{ id: 'replacement' }] })
      await flushAsync()
      expect(state.isDiscoverLoading.value).toBe(false)
      expect(state.discoverPosts.value.map((post) => post.id)).toEqual(['replacement'])

      first.resolve({ items: [{ id: 'stale' }] })
      await flushAsync()
      expect(state.discoverPosts.value.map((post) => post.id)).toEqual(['replacement'])
      expect(state.discoverError.value).toBeNull()
      expect(state.isDiscoverLoading.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the replacement discovery loading when the older request fails', async () => {
    routeState.query = {}
    const first = deferred<{ items: Array<{ id: string }> }>()
    const replacement = deferred<{ items: Array<{ id: string }> }>()
    mocks.listPosts.mockReturnValueOnce(first.promise).mockReturnValueOnce(replacement.promise)
    const { state, wrapper } = mountSearchState()

    try {
      const replacementLoad = state.fetchDiscoverPosts()
      first.reject(new Error('stale request failed'))
      await flushAsync()
      expect(state.isDiscoverLoading.value).toBe(true)
      expect(state.discoverError.value).toBeNull()

      replacement.reject(new Error('current request failed'))
      await replacementLoad
      expect(state.isDiscoverLoading.value).toBe(false)
      expect(state.discoverError.value).toBe('common.error')

      mocks.listPosts.mockResolvedValueOnce({ items: [{ id: 'retried' }] })
      await state.fetchDiscoverPosts()
      expect(state.discoverPosts.value.map((post) => post.id)).toEqual(['retried'])
      expect(state.discoverError.value).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['logout', 'query change', 'unmount'] as const)(
    'discards private history that completes after %s',
    async (transition) => {
      routeState.query = {}
      authState.value = true
      transitionAuthSessionScope('user-a')
      const history = deferred<{ items: Array<{ id: string; query: string }> }>()
      mocks.getSearchHistory.mockReturnValueOnce(history.promise)
      const { state, wrapper } = mountSearchState()

      try {
        const signal = mocks.getSearchHistory.mock.calls[0]?.[1].signal as AbortSignal
        if (transition === 'logout') authState.value = false
        if (transition === 'query change') routeState.query = { q: 'editorial' }
        if (transition === 'unmount') wrapper.unmount()
        await flushAsync()

        expect(signal.aborted).toBe(true)
        expect(state.isHistoryLoading.value).toBe(false)
        history.resolve({ items: [{ id: 'history-a', query: 'private query' }] })
        await flushAsync()

        expect(state.searchHistory.value).toEqual([])
        expect(state.searchStats.value).toBeNull()
        expect(state.historyError.value).toBeNull()
      } finally {
        if (transition !== 'unmount') wrapper.unmount()
      }
    }
  )

  it('refreshes history on an account change without an authentication boolean change', async () => {
    routeState.query = {}
    authState.value = true
    transitionAuthSessionScope('user-a')
    const oldHistory = deferred<{ items: Array<{ id: string; query: string }> }>()
    mocks.getSearchHistory
      .mockReturnValueOnce(oldHistory.promise)
      .mockResolvedValueOnce({ items: [{ id: 'history-b', query: 'new account' }] })
    const { state, wrapper } = mountSearchState()

    try {
      const oldSignal = mocks.getSearchHistory.mock.calls[0]?.[1].signal as AbortSignal
      transitionAuthSessionScope('user-b')
      expect(oldSignal.aborted).toBe(true)
      await flushAsync()

      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)
      expect(state.searchHistory.value.map((item) => item.id)).toEqual(['history-b'])
      oldHistory.resolve({ items: [{ id: 'history-a', query: 'old account' }] })
      await flushAsync()
      expect(state.searchHistory.value.map((item) => item.id)).toEqual(['history-b'])
      expect(state.isHistoryLoading.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps search history usable while stats are pending and retries only failed stats', async () => {
    routeState.query = {}
    authState.value = true
    const stats = deferred<never>()
    mocks.getStats.mockReturnValueOnce(stats.promise)
    mocks.getSearchHistory.mockResolvedValueOnce({ items: [{ id: 'h1', query: 'cats' }] })
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(state.accountHistoryTerms.value).toEqual(['cats'])
      expect(state.isHistoryLoading.value).toBe(false)
      expect(state.isStatsLoading.value).toBe(true)
      stats.reject(new Error('stats unavailable'))
      await flushAsync()
      expect(state.statsError.value).toBeTruthy()
      expect(state.historyError.value).toBeNull()
      expect(state.accountHistoryTerms.value).toEqual(['cats'])

      mocks.getStats.mockResolvedValueOnce({ top_searches: [], search_history_count: 1 })
      await state.fetchSearchStats()
      expect(state.searchStats.value?.search_history_count).toBe(1)
      expect(state.statsError.value).toBeNull()
      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps stats available when recent history stalls or fails, including during retry', async () => {
    routeState.query = {}
    authState.value = true
    const history = deferred<never>()
    mocks.getSearchHistory.mockReturnValueOnce(history.promise)
    mocks.getStats.mockResolvedValueOnce({ top_searches: [], search_history_count: 7 })
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(state.searchStats.value?.search_history_count).toBe(7)
      expect(state.isStatsLoading.value).toBe(false)
      expect(state.isHistoryLoading.value).toBe(true)
      history.reject(new Error('history unavailable'))
      await flushAsync()
      expect(state.historyError.value).toBe('search.historyLoadFailed')
      expect(state.statsError.value).toBeNull()
      expect(state.searchStats.value?.search_history_count).toBe(7)

      mocks.getSearchHistory.mockResolvedValueOnce({ items: [{ id: 'h1', query: 'cats' }] })
      await state.fetchSearchHistory()
      expect(state.accountHistoryTerms.value).toEqual(['cats'])
      expect(state.historyError.value).toBeNull()
      expect(mocks.getStats).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('releases history actions after a deletion without waiting for stats or restoring deleted data', async () => {
    routeState.query = {}
    authState.value = true
    const stats = deferred<never>()
    mocks.getSearchHistory
      .mockResolvedValueOnce({ items: [{ id: 'h1', query: 'cats' }] })
      .mockRejectedValueOnce(new Error('history unavailable'))
    mocks.getStats
      .mockResolvedValueOnce({
        top_searches: [{ query: 'cats', count: 1 }],
        search_history_count: 1,
      })
      .mockReturnValueOnce(stats.promise)
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      const mutation = state.deleteSearchHistoryItem('h1')
      await flushAsync()
      expect(state.isHistoryMutating.value).toBe(false)
      expect(state.isStatsLoading.value).toBe(true)
      expect(state.searchStats.value).toBeNull()
      expect(state.accountHistoryTerms.value).toEqual([])
      expect(state.topSearchQueries.value).toEqual([])
      stats.reject(new Error('stats unavailable'))
      await mutation
      await flushAsync()
      expect(state.statsError.value).toBeTruthy()
      expect(state.historyError.value).toBeTruthy()
    } finally {
      wrapper.unmount()
    }
  })

  it('discards late stats without unlocking the next account’s pending request', async () => {
    routeState.query = {}
    authState.value = true
    transitionAuthSessionScope('user-a')
    const oldStats = deferred<{ top_searches: []; search_history_count: number }>()
    const newStats = deferred<{ top_searches: []; search_history_count: number }>()
    mocks.getStats.mockReturnValueOnce(oldStats.promise).mockReturnValueOnce(newStats.promise)
    const { state, wrapper } = mountSearchState()

    try {
      const signal = mocks.getStats.mock.calls[0]?.[0].signal as AbortSignal
      transitionAuthSessionScope('user-b')
      expect(signal.aborted).toBe(true)
      await flushAsync()
      oldStats.resolve({ top_searches: [], search_history_count: 8 })
      await flushAsync()
      expect(state.searchStats.value).toBeNull()
      expect(state.isStatsLoading.value).toBe(true)
      expect(state.statsError.value).toBeNull()
      newStats.resolve({ top_searches: [], search_history_count: 3 })
      await flushAsync()
      expect(state.searchStats.value?.search_history_count).toBe(3)
      expect(state.isStatsLoading.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps current history when an older page-size request fails', async () => {
    routeState.query = {}
    authState.value = true
    const oldHistory = deferred<{ items: Array<{ id: string; query: string }> }>()
    mocks.getSearchHistory
      .mockReturnValueOnce(oldHistory.promise)
      .mockResolvedValueOnce({ items: [{ id: 'current-history', query: 'current' }] })
    const { state, wrapper } = mountSearchState()

    try {
      pageSizeState.value = 24
      await flushAsync()
      oldHistory.reject(new Error('outdated history unavailable'))
      await flushAsync()

      expect(state.searchHistory.value.map((item) => item.id)).toEqual(['current-history'])
      expect(state.historyError.value).toBeNull()
      expect(state.isHistoryLoading.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['delete', 'clear'] as const)(
    'ignores a failed history %s after logout',
    async (operation) => {
      routeState.query = {}
      authState.value = true
      const pending = deferred<void>()
      const service = operation === 'delete' ? mocks.deleteSearchHistory : mocks.clearSearchHistory
      service.mockReturnValueOnce(pending.promise)
      const { state, wrapper } = mountSearchState()

      try {
        await flushAsync()
        const mutation =
          operation === 'delete'
            ? state.deleteSearchHistoryItem('history-a')
            : state.clearSearchHistory()
        const config = service.mock.calls[0]?.[operation === 'delete' ? 1 : 0]
        authState.value = false
        await flushAsync()
        expect(config.signal.aborted).toBe(true)
        expect(state.isHistoryMutating.value).toBe(false)

        pending.reject(new Error('old account mutation failed'))
        await mutation
        expect(mocks.toastError).not.toHaveBeenCalled()
        expect(mocks.toastSuccess).not.toHaveBeenCalled()
        expect(mocks.getSearchHistory).toHaveBeenCalledTimes(1)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('prevents an old clear operation from clearing the next account or releasing its busy state', async () => {
    routeState.query = {}
    authState.value = true
    transitionAuthSessionScope('user-a')
    const oldClear = deferred<void>()
    const newClear = deferred<void>()
    mocks.clearSearchHistory
      .mockReturnValueOnce(oldClear.promise)
      .mockReturnValueOnce(newClear.promise)
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      const oldMutation = state.clearSearchHistory()
      transitionAuthSessionScope('user-b')
      mocks.getSearchHistory.mockResolvedValueOnce({
        items: [{ id: 'history-b', query: 'new account' }],
      })
      await flushAsync()
      const newMutation = state.clearSearchHistory()

      oldClear.resolve()
      await oldMutation
      expect(state.searchHistory.value.map((item) => item.id)).toEqual(['history-b'])
      expect(state.isHistoryMutating.value).toBe(true)
      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)
      expect(mocks.toastSuccess).not.toHaveBeenCalled()

      newClear.resolve()
      await newMutation
      expect(state.isHistoryMutating.value).toBe(false)
      expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith('search.historyCleared')
    } finally {
      wrapper.unmount()
    }
  })

  it('suppresses a clear success message when its refresh finishes after unmount', async () => {
    routeState.query = {}
    authState.value = true
    const refresh = deferred<{ items: Array<{ id: string; query: string }> }>()
    mocks.getSearchHistory.mockResolvedValueOnce({ items: [] }).mockReturnValueOnce(refresh.promise)
    const { state, wrapper } = mountSearchState()
    await flushAsync()
    const mutation = state.clearSearchHistory()
    await flushAsync()
    const signal = mocks.getSearchHistory.mock.calls[1]?.[1].signal as AbortSignal
    wrapper.unmount()
    expect(signal.aborted).toBe(true)
    refresh.resolve({ items: [{ id: 'stale-history', query: 'stale' }] })
    await mutation

    expect(state.searchHistory.value).toEqual([])
    expect(state.isHistoryMutating.value).toBe(false)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
