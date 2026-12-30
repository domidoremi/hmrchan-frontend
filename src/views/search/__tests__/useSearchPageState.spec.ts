import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, KeepAlive, nextTick, reactive, ref, type Ref } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'

const mocks = vi.hoisted(() => ({
  route: {
    name: 'search',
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

enableAutoUnmount(afterEach)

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

function mountKeepAliveSearchState() {
  let state!: ReturnType<typeof useSearchPageState>
  const isVisible = ref(true)
  const SearchState = defineComponent({
    setup() {
      state = useSearchPageState()
      return () => h('div')
    },
  })
  const wrapper = mount(
    defineComponent({
      setup() {
        return () =>
          h(KeepAlive, null, {
            default: () => (isVisible.value ? h(SearchState) : null),
          })
      },
    })
  )
  return { state, wrapper, isVisible }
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
    routeState.name = 'search'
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

  it.each([false, true])(
    'shows discovery for whitespace-only query routes (authenticated: %s)',
    async (authenticated) => {
      routeState.query = { q: ' \t\u3000 ' }
      authState.value = authenticated
      const { state, wrapper } = mountSearchState()

      try {
        await flushAsync()

        expect(state.query.value).toBe('')
        expect(mocks.searchPosts).not.toHaveBeenCalled()
        expect(mocks.searchAuthors).not.toHaveBeenCalled()
        expect(mocks.listPosts).toHaveBeenCalledTimes(1)
        expect(mocks.getSearchHistory).toHaveBeenCalledTimes(authenticated ? 1 : 0)
        expect(mocks.getStats).toHaveBeenCalledTimes(authenticated ? 1 : 0)
        expect(mocks.recordSearch).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('trims surrounding query whitespace and reuses results when only that whitespace changes', async () => {
    routeState.query = { q: '  midnight blue  ' }
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(state.query.value).toBe('midnight blue')
      for (const request of [mocks.searchPosts, mocks.searchAuthors]) {
        expect(request).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ q: 'midnight blue' }),
          expect.anything()
        )
      }

      routeState.query = { q: 'midnight blue' }
      await flushAsync()
      expect(mocks.searchPosts).toHaveBeenCalledTimes(1)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(1)
      expect(mocks.listPosts).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['posts', 'authors'] as const)(
    'retries only the interrupted %s search on activation',
    async (tab) => {
      const request = tab === 'posts' ? mocks.searchPosts : mocks.searchAuthors
      const completedRequest = tab === 'posts' ? mocks.searchAuthors : mocks.searchPosts
      const pending = deferred<{ items: Array<{ id: string }> }>()
      request
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({ items: [{ id: 'current' }] })
      const { state, wrapper, isVisible } = mountKeepAliveSearchState()
      const items = tab === 'posts' ? state.results : state.authors
      const loading = tab === 'posts' ? state.isLoading : state.isLoadingAuthors

      try {
        await flushAsync()
        const oldSignal = request.mock.calls[0]?.[1].signal as AbortSignal
        expect(loading.value).toBe(true)

        routeState.name = 'other'
        isVisible.value = false
        await flushAsync()

        expect(oldSignal.aborted).toBe(true)
        expect(loading.value).toBe(false)

        pending.resolve({ items: [{ id: 'stale' }] })
        await flushAsync()
        expect(items.value).toEqual([])

        routeState.name = 'search'
        isVisible.value = true
        await flushAsync()

        expect(request).toHaveBeenCalledTimes(2)
        expect(completedRequest).toHaveBeenCalledTimes(1)
        expect(items.value.map(({ id }) => id)).toEqual(['current'])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps the first occurrence of each discovered post and replaces the list on refresh', async () => {
    routeState.query = {}
    const first = { id: '019AB001-0000-7000-8000-000000000001', title: 'First' }
    const second = { id: 'b', title: 'Second' }
    const updated = { ...second, title: 'Updated' }
    const third = { id: 'c', title: 'Third' }
    mocks.listPosts
      .mockResolvedValueOnce({
        items: [
          first,
          second,
          { ...first, title: 'Duplicate' },
          { id: first.id.toLowerCase(), title: 'Alias' },
        ],
      })
      .mockResolvedValueOnce({ items: [updated, second, third] })
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(state.discoverPosts.value).toEqual([first, second])
      await state.fetchDiscoverPosts()
      expect(state.discoverPosts.value).toEqual([updated, third])
      state.goToPost(third.id, null)
      expect(mocks.storePostNavigationContext).toHaveBeenCalledExactlyOnceWith(
        [updated, third],
        third.id,
        'search'
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps failed searches retryable after returning from another page', async () => {
    mocks.searchPosts.mockRejectedValueOnce(new Error('posts failed'))
    mocks.searchAuthors.mockRejectedValueOnce(new Error('authors failed'))
    const { state, wrapper, isVisible } = mountKeepAliveSearchState()
    try {
      await flushAsync()
      routeState.name = 'other'
      isVisible.value = false
      await flushAsync()
      routeState.name = 'search'
      isVisible.value = true
      await flushAsync()

      expect(state.error.value).toBe('common.error')
      expect(state.authorError.value).toBe('common.error')
      expect(mocks.searchPosts).toHaveBeenCalledTimes(1)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(1)
      await Promise.all([state.search(), state.searchAuthors()])
      expect(state.error.value).toBeNull()
      expect(state.authorError.value).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps a failed discovery retryable when returning to the same search', async () => {
    routeState.query = {}
    mocks.listPosts.mockRejectedValueOnce(new Error('discover failed'))
    const { state, wrapper, isVisible } = mountKeepAliveSearchState()

    try {
      await flushAsync()
      expect(state.discoverError.value).toBe('common.error')

      routeState.name = 'other'
      isVisible.value = false
      await flushAsync()
      routeState.name = 'search'
      isVisible.value = true
      await flushAsync()

      expect(mocks.listPosts).toHaveBeenCalledTimes(1)
      expect(state.discoverError.value).toBe('common.error')
      mocks.listPosts.mockResolvedValueOnce({ items: [{ id: 'recovered' }] })
      await state.fetchDiscoverPosts()
      expect(state.discoverError.value).toBeNull()
      expect(state.discoverPosts.value).toEqual([{ id: 'recovered' }])
    } finally {
      wrapper.unmount()
    }
  })

  it('retries an interrupted discovery request after activation', async () => {
    routeState.query = {}
    const interrupted = deferred<{ items: Array<{ id: string }> }>()
    const resumed = deferred<{ items: Array<{ id: string }> }>()
    mocks.listPosts.mockReturnValueOnce(interrupted.promise).mockReturnValueOnce(resumed.promise)
    const { state, wrapper, isVisible } = mountKeepAliveSearchState()

    try {
      await flushAsync()
      const interruptedSignal = mocks.listPosts.mock.calls[0]?.[1].signal as AbortSignal
      expect(state.isDiscoverLoading.value).toBe(true)

      routeState.name = 'other'
      isVisible.value = false
      await flushAsync()

      expect(interruptedSignal.aborted).toBe(true)
      expect(state.isDiscoverLoading.value).toBe(false)

      interrupted.resolve({ items: [{ id: 'stale-discover-post' }] })
      await flushAsync()
      expect(state.discoverPosts.value).toEqual([])

      routeState.name = 'search'
      isVisible.value = true
      await flushAsync()

      expect(mocks.listPosts).toHaveBeenCalledTimes(2)
      resumed.resolve({ items: [{ id: 'current-discover-post' }] })
      await flushAsync()
      expect(state.discoverPosts.value.map((post) => post.id)).toEqual(['current-discover-post'])
    } finally {
      wrapper.unmount()
    }
  })

  it('reloads cleared history on activation while reusing completed discovery', async () => {
    routeState.query = {}
    authState.value = true
    transitionAuthSessionScope('user-a')
    mocks.getSearchHistory
      .mockResolvedValueOnce({ items: [{ id: 'before', query: 'before' }] })
      .mockResolvedValueOnce({ items: [{ id: 'after', query: 'after' }] })
    const { state, wrapper, isVisible } = mountKeepAliveSearchState()

    try {
      await flushAsync()
      expect(state.searchHistory.value.map(({ id }) => id)).toEqual(['before'])

      routeState.name = 'other'
      isVisible.value = false
      await flushAsync()
      expect(state.searchHistory.value).toEqual([])

      routeState.name = 'search'
      isVisible.value = true
      await flushAsync()
      expect(state.searchHistory.value.map(({ id }) => id)).toEqual(['after'])
      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)
      expect(mocks.getStats).toHaveBeenCalledTimes(2)
      expect(mocks.listPosts).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['posts', 'authors'] as const)(
    'preserves the %s cursor after pagination is interrupted by deactivation',
    async (tab) => {
      const request = tab === 'posts' ? mocks.searchPosts : mocks.searchAuthors
      const interrupted = deferred<{
        items: Array<{ id: string }>
        has_more: boolean
        next_cursor: string | null
      }>()
      request
        .mockResolvedValueOnce({
          items: [{ id: 'first' }],
          has_more: true,
          next_cursor: 'cursor-2',
        })
        .mockReturnValueOnce(interrupted.promise)
        .mockResolvedValueOnce({ items: [{ id: 'second' }], has_more: false, next_cursor: null })
      const { state, wrapper, isVisible } = mountKeepAliveSearchState()
      const load = tab === 'posts' ? state.loadMore : state.loadMoreAuthors
      const items = tab === 'posts' ? state.results : state.authors
      const loading = tab === 'posts' ? state.isLoadingMore : state.isLoadingMoreAuthors
      const hasMore = tab === 'posts' ? state.hasMore : state.hasMoreAuthors

      try {
        await flushAsync()
        const pagination = load()
        const signal = request.mock.calls[1]?.[1].signal as AbortSignal
        expect(loading.value).toBe(true)

        routeState.name = 'other'
        isVisible.value = false
        await flushAsync()
        expect(signal.aborted).toBe(true)
        expect(loading.value).toBe(false)
        interrupted.resolve({ items: [{ id: 'stale' }], has_more: false, next_cursor: null })
        await pagination
        expect(items.value.map(({ id }) => id)).toEqual(['first'])
        expect(hasMore.value).toBe(true)

        routeState.name = 'search'
        isVisible.value = true
        await flushAsync()
        expect(request).toHaveBeenCalledTimes(2)

        await load()
        expect(request.mock.calls.map(([params]) => params.cursor)).toEqual([
          null,
          'cursor-2',
          'cursor-2',
        ])
        expect(items.value.map(({ id }) => id)).toEqual(['first', 'second'])
        expect(hasMore.value).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('discards results from an abandoned search route and records only the replacement request', async () => {
    authState.value = true
    const request = deferred<{ items: Array<{ id: string }> }>()
    mocks.searchPosts.mockReturnValueOnce(request.promise)
    const { state, wrapper } = mountSearchState()

    try {
      routeState.name = 'other'
      routeState.query = {}
      await flushAsync()
      request.resolve({ items: [{ id: 'cached-post' }] })
      await flushAsync()

      expect(state.results.value).toEqual([])
      expect(mocks.recordSearch).not.toHaveBeenCalled()

      mocks.searchPosts.mockResolvedValueOnce({
        items: [{ id: 'current-post' }],
        has_more: false,
        next_cursor: null,
      })
      routeState.name = 'search'
      routeState.query = { q: 'editorial' }
      await flushAsync()

      expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
      expect(state.results.value.map(({ id }) => id)).toEqual(['current-post'])
      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
        'editorial',
        'posts',
        1,
        {
          tab: 'posts',
        },
        { signal: expect.any(AbortSignal) }
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('records a pending post search as posts after switching to the authors tab', async () => {
    authState.value = true
    const request = deferred<{
      items: Array<{ id: string }>
      next_cursor: string | null
      has_more: boolean
    }>()
    mocks.searchPosts.mockReturnValueOnce(request.promise)
    const { state, wrapper } = mountSearchState()

    try {
      expect(mocks.searchPosts).toHaveBeenCalledTimes(1)
      state.activeTab.value = 'authors'
      await flushAsync()

      request.resolve({ items: [{ id: 'post-result' }], next_cursor: null, has_more: false })
      await flushAsync()

      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
        'editorial',
        'posts',
        1,
        {
          tab: 'posts',
        },
        { signal: expect.any(AbortSignal) }
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('aborts a pending search-history write when the authenticated account changes', async () => {
    authState.value = true
    transitionAuthSessionScope('user-a')
    const pendingRecord = deferred<void>()
    mocks.recordSearch.mockReturnValueOnce(pendingRecord.promise)
    const { wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(mocks.recordSearch).toHaveBeenCalledTimes(1)
      const requestSignal = mocks.recordSearch.mock.calls[0]?.[4]?.signal as AbortSignal
      expect(requestSignal).toBeInstanceOf(AbortSignal)
      expect(requestSignal.aborted).toBe(false)

      transitionAuthSessionScope('user-b')
      await flushAsync()

      expect(requestSignal.aborted).toBe(true)
      expect(mocks.recordSearch).toHaveBeenCalledTimes(2)
    } finally {
      pendingRecord.resolve()
      wrapper.unmount()
      await flushAsync()
    }
  })

  it.each(['previous', 'current'] as const)(
    'only retries a failed current history write after repeating a query (%s write fails)',
    async (failed) => {
      authState.value = true
      transitionAuthSessionScope('user-a')
      pageSizeState.value = 30
      const previous = deferred<void>()
      const current = deferred<void>()
      mocks.recordSearch.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
      const { wrapper } = mountSearchState()

      try {
        await flushAsync()
        expect(mocks.recordSearch).toHaveBeenCalledTimes(1)
        routeState.query = {}
        routeState.fullPath = '/search'
        await flushAsync()
        routeState.query = { q: 'editorial' }
        routeState.fullPath = '/search?q=editorial'
        await flushAsync()
        expect(mocks.recordSearch).toHaveBeenCalledTimes(2)

        if (failed === 'previous') current.resolve()
        else current.reject(new Error('Current write failed'))
        await flushAsync()
        if (failed === 'previous') previous.reject(new Error('Previous write failed'))
        else previous.resolve()
        await flushAsync()

        pageSizeState.value = 20
        await flushAsync()
        expect(mocks.searchPosts).toHaveBeenCalledTimes(3)
        expect(mocks.recordSearch).toHaveBeenCalledTimes(failed === 'previous' ? 2 : 3)
      } finally {
        previous.resolve()
        current.resolve()
        wrapper.unmount()
      }
    }
  )

  it('refreshes history and stats when a search is recorded after returning to discovery', async () => {
    authState.value = true
    transitionAuthSessionScope('user-a')
    const pending = deferred<void>()
    mocks.recordSearch.mockReturnValueOnce(pending.promise)
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(mocks.recordSearch).toHaveBeenCalledTimes(1)
      routeState.query = {}
      routeState.fullPath = '/search'
      await flushAsync()
      expect(state.searchHistory.value).toEqual([])
      expect(state.searchStats.value?.top_searches).toEqual([])

      const item = { id: 'new-search', query: 'editorial' }
      const stats = { top_searches: [{ query: 'editorial', count: 1 }] }
      mocks.getSearchHistory.mockResolvedValueOnce({ items: [item] })
      mocks.getStats.mockResolvedValueOnce(stats)
      pending.resolve()
      await flushAsync()
      expect(state.searchHistory.value).toEqual([item])
      expect(state.searchStats.value).toEqual(stats)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['account change', 'unmount'])('ignores a late search write after %s', async (reason) => {
    authState.value = true
    transitionAuthSessionScope('user-a')
    const pending = deferred<void>()
    mocks.recordSearch.mockReturnValueOnce(pending.promise)
    const { wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(mocks.recordSearch).toHaveBeenCalledTimes(1)
      routeState.query = {}
      routeState.fullPath = '/search'
      await flushAsync()
      if (reason === 'unmount') wrapper.unmount()
      else transitionAuthSessionScope('user-b')
      await flushAsync()

      mocks.getSearchHistory.mockClear()
      mocks.getStats.mockClear()
      pending.resolve()
      await flushAsync()
      expect(mocks.getSearchHistory).not.toHaveBeenCalled()
      expect(mocks.getStats).not.toHaveBeenCalled()
    } finally {
      if (reason !== 'unmount') wrapper.unmount()
    }
  })

  it('clears cached results and cancels pagination when the account changes off the search route', async () => {
    authState.value = true
    transitionAuthSessionScope('user-a')
    const pagination = deferred<{ items: Array<{ id: string }> }>()
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [{ id: 'old-post' }],
        next_cursor: 'old-cursor',
        has_more: true,
      })
      .mockReturnValueOnce(pagination.promise)
      .mockResolvedValueOnce({ items: [{ id: 'new-post' }] })
    mocks.searchAuthors
      .mockResolvedValueOnce({ items: [{ id: 'old-author' }] })
      .mockResolvedValueOnce({ items: [{ id: 'new-author' }] })
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      const load = state.loadMore()
      const signal = mocks.searchPosts.mock.calls[1]?.[1].signal as AbortSignal
      routeState.name = 'other'
      routeState.query = {}
      await flushAsync()

      transitionAuthSessionScope('user-b')
      expect(signal.aborted).toBe(true)
      expect(state.results.value).toEqual([])
      expect(state.authors.value).toEqual([])
      expect(state.hasMore.value).toBe(false)
      pagination.resolve({ items: [{ id: 'stale-post' }] })
      await load
      expect(state.results.value).toEqual([])
      expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(1)

      routeState.name = 'search'
      routeState.query = { q: 'editorial' }
      await flushAsync()

      expect(mocks.searchPosts).toHaveBeenCalledTimes(3)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
      expect(state.results.value.map((post) => post.id)).toEqual(['new-post'])
      expect(state.authors.value.map((author) => author.id)).toEqual(['new-author'])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the initial author request when the authors tab opens', async () => {
    const request = deferred<{ items: Array<{ id: string }> }>()
    mocks.searchAuthors.mockReturnValueOnce(request.promise)
    const { state, wrapper } = mountSearchState()

    try {
      const signal = mocks.searchAuthors.mock.calls[0]?.[1].signal as AbortSignal
      state.activeTab.value = 'authors'
      await flushAsync()

      expect(mocks.searchAuthors).toHaveBeenCalledTimes(1)
      expect(signal.aborted).toBe(false)
      expect(state.isLoadingAuthors.value).toBe(true)

      request.resolve({ items: [{ id: 'initial-author' }] })
      await flushAsync()

      expect(state.authors.value.map((author) => author.id)).toEqual(['initial-author'])
      expect(state.authorTotal.value).toBe(1)
      expect(state.isLoadingAuthors.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('reuses an empty author result across tab switches until the query changes', async () => {
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      for (const tab of ['authors', 'posts', 'authors'] as const) {
        state.activeTab.value = tab
        await flushAsync()
      }
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()
      expect(state.authors.value).toEqual([])
      expect(state.authorError.value).toBeNull()

      mocks.searchAuthors.mockResolvedValueOnce({ items: [{ id: 'new-author' }] })
      routeState.query = { q: 'new query' }
      await flushAsync()
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
      expect(state.authors.value.map((author) => author.id)).toEqual(['new-author'])
    } finally {
      wrapper.unmount()
    }
  })

  it('retries a failed author request once through rapid tab switches', async () => {
    mocks.searchAuthors.mockRejectedValueOnce(new Error('offline'))
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(state.authorError.value).not.toBeNull()
      const request = deferred<{ items: Array<{ id: string }> }>()
      mocks.searchAuthors.mockReturnValueOnce(request.promise)
      state.activeTab.value = 'authors'
      await flushAsync()
      const signal = mocks.searchAuthors.mock.calls[1]?.[1].signal as AbortSignal

      state.activeTab.value = 'posts'
      await nextTick()
      state.activeTab.value = 'authors'
      await flushAsync()

      expect(signal.aborted).toBe(false)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
      expect(state.isLoadingAuthors.value).toBe(true)

      request.resolve({ items: [{ id: 'retried-author' }] })
      await flushAsync()

      expect(state.authors.value.map((author) => author.id)).toEqual(['retried-author'])
      expect(state.isLoadingAuthors.value).toBe(false)
      expect(state.authorError.value).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('refreshes author pagination when the page size changes on the posts tab', async () => {
    const oldPage = deferred<{
      items: Array<{ id: string }>
      next_cursor: string | null
      has_more: boolean
    }>()
    mocks.searchAuthors
      .mockResolvedValueOnce({
        items: [{ id: 'old-author' }],
        next_cursor: 'old-cursor',
        has_more: true,
      })
      .mockReturnValueOnce(oldPage.promise)
      .mockResolvedValueOnce({
        items: [{ id: 'current-author' }],
        next_cursor: 'current-cursor',
        has_more: true,
      })
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      state.activeTab.value = 'authors'
      await nextTick()
      const pagination = state.loadMoreAuthors()
      const signal = mocks.searchAuthors.mock.calls[1]?.[1].signal as AbortSignal
      state.activeTab.value = 'posts'
      await nextTick()

      pageSizeState.value = 10
      await flushAsync()

      expect(signal.aborted).toBe(true)
      expect(mocks.searchAuthors).toHaveBeenNthCalledWith(
        3,
        { q: 'editorial', limit: 10, cursor: null },
        expect.anything()
      )
      expect(state.isLoadingMoreAuthors.value).toBe(false)
      expect(state.authors.value.map((author) => author.id)).toEqual(['current-author'])

      oldPage.resolve({ items: [{ id: 'stale-next-author' }], next_cursor: null, has_more: false })
      await pagination
      state.activeTab.value = 'authors'
      await flushAsync()

      expect(state.authors.value.map((author) => author.id)).toEqual(['current-author'])
      expect(state.hasMoreAuthors.value).toBe(true)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(3)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps an author retry in flight when only the post limit changes', async () => {
    pageSizeState.value = 30
    const retry = deferred<{ items: Array<{ id: string }> }>()
    mocks.searchAuthors
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
    const { state, wrapper } = mountSearchState()
    try {
      state.activeTab.value = 'authors'
      await flushAsync()
      expect(state.authorError.value).toBe('common.error')
      const pending = state.searchAuthors()
      const signal = mocks.searchAuthors.mock.calls[1]?.[1].signal as AbortSignal
      pageSizeState.value = 20
      await flushAsync()
      expect(signal.aborted).toBe(false)
      expect(state.isLoadingAuthors.value).toBe(true)
      retry.resolve({ items: [{ id: 'retried' }] })
      await pending
      expect(state.authorError.value).toBeNull()
      expect(state.authors.value.map(({ id }) => id)).toEqual(['retried'])
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps a pending author search when a new page size has the same capped limit', async () => {
    const request = deferred<{ items: Array<{ id: string }> }>()
    mocks.searchAuthors.mockReturnValueOnce(request.promise)
    const { state, wrapper } = mountSearchState()

    try {
      state.activeTab.value = 'authors'
      await flushAsync()
      const signal = mocks.searchAuthors.mock.calls[0]?.[1].signal as AbortSignal

      pageSizeState.value = 50
      await flushAsync()

      expect(signal.aborted).toBe(false)
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()
      expect(state.isLoadingAuthors.value).toBe(true)

      request.resolve({ items: [{ id: 'author-result' }] })
      await flushAsync()
      expect(state.authors.value.map((author) => author.id)).toEqual(['author-result'])
      expect(state.isLoadingAuthors.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['query', 'page size'] as const)(
    'replaces a pending author request when the %s changes',
    async (condition) => {
      const first = deferred<{ items: Array<{ id: string }> }>()
      const replacement = deferred<{ items: Array<{ id: string }> }>()
      mocks.searchAuthors
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(replacement.promise)
      const { state, wrapper } = mountSearchState()

      try {
        const firstSignal = mocks.searchAuthors.mock.calls[0]?.[1].signal as AbortSignal
        state.activeTab.value = 'authors'
        await flushAsync()

        if (condition === 'query') routeState.query = { q: 'updated' }
        else pageSizeState.value = 10
        await flushAsync()

        expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
        expect(mocks.searchAuthors).toHaveBeenLastCalledWith(
          {
            q: condition === 'query' ? 'updated' : 'editorial',
            limit: condition === 'page size' ? 10 : 20,
            cursor: null,
          },
          expect.anything()
        )
        expect(firstSignal.aborted).toBe(true)

        first.resolve({ items: [{ id: 'stale-author' }] })
        await flushAsync()
        expect(state.authors.value).toEqual([])
        expect(state.isLoadingAuthors.value).toBe(true)

        replacement.resolve({ items: [{ id: 'current-author' }] })
        await flushAsync()
        expect(state.authors.value.map((author) => author.id)).toEqual(['current-author'])
        expect(state.isLoadingAuthors.value).toBe(false)
        expect(state.authorError.value).toBeNull()
      } finally {
        wrapper.unmount()
      }
    }
  )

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
      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
        'editorial',
        'posts',
        0,
        {
          tab: 'posts',
        },
        { signal: expect.any(AbortSignal) }
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps manual retry available when opening an empty author page with a missing cursor', async () => {
    mocks.searchAuthors.mockResolvedValueOnce({ items: [], next_cursor: null, has_more: true })
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      state.activeTab.value = 'authors'
      await flushAsync()
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(1)
      expect(state.hasMoreAuthors.value).toBe(true)
      expect(state.authorsPaginationFailed.value).toBe(true)
    } finally {
      wrapper.unmount()
    }
  })

  describe.each(['posts', 'authors'] as const)('%s cursor recovery', (tab) => {
    function setupPagination() {
      const { state, wrapper } = mountSearchState()
      const posts = tab === 'posts'
      return {
        wrapper,
        items: posts ? state.results : state.authors,
        count: posts ? state.total : state.authorTotal,
        failed: posts ? state.paginationFailed : state.authorsPaginationFailed,
        hasMore: posts ? state.hasMore : state.hasMoreAuthors,
        load: posts ? state.loadMore : state.loadMoreAuthors,
        retry: posts ? state.loadMoreManually : state.loadMoreAuthorsManually,
      }
    }

    const request = tab === 'posts' ? mocks.searchPosts : mocks.searchAuthors
    it('restores a missing first cursor retry after leaving during recovery', async () => {
      const pending = deferred<{ items: Array<{ id: string }> }>()
      request
        .mockResolvedValueOnce({ items: [{ id: 'old' }], next_cursor: null, has_more: true })
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({ items: [{ id: 'new' }], next_cursor: null, has_more: false })
      const { state, wrapper, isVisible } = mountKeepAliveSearchState()
      const retry = tab === 'posts' ? state.loadMoreManually : state.loadMoreAuthorsManually
      const items = tab === 'posts' ? state.results : state.authors
      const failed = tab === 'posts' ? state.paginationFailed : state.authorsPaginationFailed
      const more = tab === 'posts' ? state.hasMore : state.hasMoreAuthors
      try {
        await flushAsync()
        const recovery = retry()
        isVisible.value = false
        await flushAsync()
        isVisible.value = true
        await flushAsync()
        pending.resolve({ items: [{ id: 'stale' }] })
        await recovery
        expect(items.value.map(({ id }) => id)).toEqual(['old'])
        expect(failed.value).toBe(true)
        expect(more.value).toBe(true)
        await retry()
        expect(items.value.map(({ id }) => id)).toEqual(['new'])
        expect(more.value).toBe(false)
      } finally {
        wrapper.unmount()
      }
    })

    it.each([null, '  '])(
      'retries an unusable first cursor %j without losing results',
      async (next) => {
        request
          .mockResolvedValueOnce({ items: [{ id: 'old' }], next_cursor: next, has_more: true })
          .mockRejectedValueOnce(new Error('offline'))
          .mockResolvedValueOnce({ items: [{ id: 'new' }], next_cursor: 'A', has_more: true })
          .mockResolvedValueOnce({ items: [{ id: 'last' }], next_cursor: null, has_more: false })
        const page = setupPagination()
        try {
          await flushAsync()
          expect(page.failed.value).toBe(true)
          expect(page.hasMore.value).toBe(true)
          await page.load()
          expect(request).toHaveBeenCalledTimes(1)
          await page.retry()
          expect(page.items.value.map(({ id }) => id)).toEqual(['old'])
          expect(page.failed.value).toBe(true)
          await page.retry()
          expect(page.items.value.map(({ id }) => id)).toEqual(['new'])
          expect(page.failed.value).toBe(false)
          await page.load()
          expect(page.items.value.map(({ id }) => id)).toEqual(['new', 'last'])
          expect(page.hasMore.value).toBe(false)
          expect(request.mock.calls.map(([params]) => params.cursor)).toEqual([
            null,
            null,
            null,
            'A',
          ])
        } finally {
          page.wrapper.unmount()
        }
      }
    )

    it.each([null, '  ', 'A', 'B'])(
      'retries the last good cursor after receiving %j',
      async (next) => {
        request
          .mockResolvedValueOnce({ items: [{ id: 'first' }], next_cursor: 'A', has_more: true })
          .mockResolvedValueOnce({ items: [{ id: 'second' }], next_cursor: 'B', has_more: true })
          .mockResolvedValueOnce({ items: [{ id: 'invalid' }], next_cursor: next, has_more: true })
          .mockResolvedValueOnce({ items: [{ id: 'last' }], next_cursor: null, has_more: false })
        const page = setupPagination()
        try {
          await flushAsync()
          await page.load()
          await page.load()
          expect(page.items.value.map(({ id }) => id)).toEqual(['first', 'second'])
          expect(page.count.value).toBe(2)
          expect(page.hasMore.value).toBe(true)
          expect(page.failed.value).toBe(true)
          await page.load()
          expect(request).toHaveBeenCalledTimes(3)
          await page.retry()
          expect(request.mock.calls.map(([params]) => params.cursor)).toEqual([null, 'A', 'B', 'B'])
          expect(page.items.value.map(({ id }) => id)).toEqual(['first', 'second', 'last'])
          expect(page.hasMore.value).toBe(false)
          expect(page.failed.value).toBe(false)
        } finally {
          page.wrapper.unmount()
        }
      }
    )
  })

  it('counts equivalent UUIDs once per tab while preserving distinct legacy IDs', async () => {
    authState.value = true
    const first = { id: '019AB001-0000-7000-8000-000000000001', title: 'First' }
    const alias = { id: first.id.toLowerCase(), title: 'Duplicate' }
    for (const request of [mocks.searchPosts, mocks.searchAuthors]) {
      request
        .mockResolvedValueOnce({
          items: [first, alias, { id: 'A' }],
          next_cursor: 'next',
          has_more: true,
        })
        .mockResolvedValueOnce({ items: [alias, { id: 'a' }], next_cursor: null, has_more: false })
    }
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      expect(state.total.value).toBe(2)
      expect(state.authorTotal.value).toBe(2)
      expect(mocks.recordSearch.mock.calls[0]?.[2]).toBe(2)
      await Promise.all([state.loadMore(), state.loadMoreAuthors()])
      const distinct = [first, { id: 'A' }, { id: 'a' }]
      expect(state.results.value).toEqual(distinct)
      expect(state.authors.value).toEqual(distinct)
      expect(state.total.value).toBe(3)
      expect(state.authorTotal.value).toBe(3)
    } finally {
      wrapper.unmount()
    }
  })

  it('tracks cursors independently per tab and query and counts distinct results', async () => {
    authState.value = true
    for (const request of [mocks.searchPosts, mocks.searchAuthors]) {
      request
        .mockResolvedValueOnce({
          items: [{ id: 'first' }, { id: 'first' }],
          next_cursor: 'A',
          has_more: true,
        })
        .mockResolvedValueOnce({ items: [{ id: 'new' }], next_cursor: 'A', has_more: true })
        .mockResolvedValueOnce({
          items: [{ id: 'new' }, { id: 'last' }],
          next_cursor: 'A',
          has_more: false,
        })
    }
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      expect(state.total.value).toBe(1)
      expect(state.authorTotal.value).toBe(1)
      expect(mocks.recordSearch.mock.calls[0]?.[2]).toBe(1)
      routeState.query = { q: 'another' }
      await flushAsync()
      expect(state.paginationFailed.value).toBe(false)
      expect(state.authorsPaginationFailed.value).toBe(false)
      await Promise.all([state.loadMore(), state.loadMoreAuthors()])
      expect(mocks.searchPosts.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        null,
        'A',
      ])
      expect(mocks.searchAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        null,
        'A',
      ])
      expect(state.results.value.map(({ id }) => id)).toEqual(['new', 'last'])
      expect(state.authors.value.map(({ id }) => id)).toEqual(['new', 'last'])
      expect(state.hasMore.value).toBe(false)
      expect(state.hasMoreAuthors.value).toBe(false)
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

  it('retains post results and pauses load-more after failure until the user retries', async () => {
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [{ id: 'post-1', platform: 'youtube' }],
        next_cursor: 'cursor-2',
        has_more: true,
      })
      .mockRejectedValueOnce(new Error('page unavailable'))
      .mockResolvedValueOnce({
        items: [{ id: 'post-2', platform: 'tiktok' }],
        next_cursor: null,
        has_more: false,
      })

    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      await state.loadMore()

      expect(state.results.value.map((post) => post.id)).toEqual(['post-1'])
      expect(state.hasMore.value).toBe(true)
      expect(state.paginationFailed.value).toBe(true)
      expect(mocks.searchPosts).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ cursor: 'cursor-2' }),
        expect.anything()
      )

      await state.loadMore()
      expect(mocks.searchPosts).toHaveBeenCalledTimes(2)

      await state.loadMoreManually()
      expect(mocks.searchPosts).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ cursor: 'cursor-2' }),
        expect.anything()
      )
      expect(state.results.value.map((post) => post.id)).toEqual(['post-1', 'post-2'])
      expect(state.hasMore.value).toBe(false)
      expect(state.paginationFailed.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('loads additional author search results with the returned cursor and deduplicates rows', async () => {
    mocks.searchAuthors
      .mockResolvedValueOnce({
        items: [{ id: 'author-1' }],
        next_cursor: 'author-cursor-2',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [{ id: 'author-1' }, { id: 'author-2' }],
        next_cursor: null,
        has_more: false,
      })

    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      expect(state.authors.value.map((author) => author.id)).toEqual(['author-1'])
      expect(state.hasMoreAuthors.value).toBe(true)

      await state.loadMoreAuthors()

      expect(mocks.searchAuthors).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ q: 'editorial', cursor: 'author-cursor-2', limit: 20 }),
        expect.anything()
      )
      expect(state.authors.value.map((author) => author.id)).toEqual(['author-1', 'author-2'])
      expect(state.authorTotal.value).toBe(2)
      expect(state.hasMoreAuthors.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('retains author results and retries a failed next page with the same cursor', async () => {
    mocks.searchAuthors
      .mockResolvedValueOnce({
        items: [{ id: 'author-1' }],
        next_cursor: 'author-cursor-2',
        has_more: true,
      })
      .mockRejectedValueOnce(new Error('author page unavailable'))
      .mockResolvedValueOnce({
        items: [{ id: 'author-2' }],
        next_cursor: null,
        has_more: false,
      })

    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      await state.loadMoreAuthors()

      expect(state.authors.value.map((author) => author.id)).toEqual(['author-1'])
      expect(state.hasMoreAuthors.value).toBe(true)
      expect(state.authorsPaginationFailed.value).toBe(true)

      await state.loadMoreAuthors()
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)

      await state.loadMoreAuthorsManually()
      expect(mocks.searchAuthors).toHaveBeenNthCalledWith(
        3,
        expect.objectContaining({ q: 'editorial', cursor: 'author-cursor-2', limit: 20 }),
        expect.anything()
      )
      expect(state.authors.value.map((author) => author.id)).toEqual(['author-1', 'author-2'])
      expect(state.authorTotal.value).toBe(2)
      expect(state.hasMoreAuthors.value).toBe(false)
      expect(state.authorsPaginationFailed.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['query change', 'query clearing', 'page size', 'unmount'] as const)(
    'invalidates pending author pagination after %s',
    async (transition) => {
      const oldPage = deferred<{
        items: Array<{ id: string }>
        next_cursor: string | null
        has_more: boolean
      }>()
      mocks.searchAuthors
        .mockResolvedValueOnce({
          items: [{ id: 'old-author' }],
          next_cursor: 'old-cursor',
          has_more: true,
        })
        .mockReturnValueOnce(oldPage.promise)
        .mockResolvedValueOnce({
          items: [{ id: 'current-author' }],
          next_cursor: 'current-cursor',
          has_more: true,
        })
      const { state, wrapper } = mountSearchState()
      let unmounted = false

      try {
        await flushAsync()
        state.activeTab.value = 'authors'
        await nextTick()
        const pagination = state.loadMoreAuthors()
        const signal = mocks.searchAuthors.mock.calls[1]?.[1].signal as AbortSignal
        expect(state.isLoadingMoreAuthors.value).toBe(true)
        await state.loadMoreAuthors()
        expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)

        if (transition === 'query change') routeState.query = { q: 'updated' }
        else if (transition === 'query clearing') routeState.query = {}
        else if (transition === 'page size') pageSizeState.value = 10
        else {
          wrapper.unmount()
          unmounted = true
        }
        await flushAsync()

        const expectedAuthors =
          transition === 'query clearing'
            ? []
            : transition === 'unmount'
              ? ['old-author']
              : ['current-author']
        expect(signal.aborted).toBe(true)
        expect(state.authors.value.map((author) => author.id)).toEqual(expectedAuthors)
        expect(state.isLoadingMoreAuthors.value).toBe(false)

        oldPage.resolve({
          items: [{ id: 'stale-next-author' }],
          next_cursor: null,
          has_more: false,
        })
        await pagination

        expect(state.authors.value.map((author) => author.id)).toEqual(expectedAuthors)
        expect(state.hasMoreAuthors.value).toBe(
          transition !== 'query clearing' && transition !== 'unmount'
        )
        expect(state.authorsPaginationFailed.value).toBe(false)
      } finally {
        if (!unmounted) wrapper.unmount()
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

    expect(mocks.recordSearch).toHaveBeenCalledWith(
      'editorial',
      'posts',
      1,
      { tab: 'posts' },
      { signal: expect.any(AbortSignal) }
    )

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

  it('updates search and history page sizes while reusing discovery at the same limit', async () => {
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
    expect(mocks.searchAuthors).not.toHaveBeenCalled()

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

    expect(mocks.listPosts).not.toHaveBeenCalled()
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

  it('defers the history refresh after a deletion completes off the search route', async () => {
    routeState.query = {}
    authState.value = true
    const deletion = deferred<void>()
    mocks.deleteSearchHistory.mockReturnValueOnce(deletion.promise)
    mocks.getSearchHistory
      .mockResolvedValueOnce({ items: [{ id: 'history-a', query: 'old search' }] })
      .mockResolvedValueOnce({ items: [] })
    const { state, wrapper } = mountSearchState()

    try {
      await flushAsync()
      const mutation = state.deleteSearchHistoryItem('history-a')
      routeState.name = 'other'
      await flushAsync()
      deletion.resolve()
      await mutation

      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(1)
      expect(mocks.getStats).toHaveBeenCalledTimes(1)

      routeState.name = 'search'
      await flushAsync()

      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)
      expect(mocks.getStats).toHaveBeenCalledTimes(2)
      expect(state.searchHistory.value).toEqual([])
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
