import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref, type Ref } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { ApiError } from '@/api/client'

const mocks = vi.hoisted(() => ({
  route: {
    name: 'search',
    query: { q: 'editorial' } as Record<string, unknown>,
    fullPath: '/search?q=editorial',
  },
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
  routerBack: vi.fn(),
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
  isAuthenticated: null as unknown as Ref<boolean>,
  pageSize: null as unknown as Ref<number>,
}))

enableAutoUnmount(afterEach)

const routeState = reactive(mocks.route)
const authState = ref(false)
const accountId = ref('account-a')
const translations = ref<Record<string, string>>({})
const pageSizeState = ref(20)

mocks.isAuthenticated = authState
mocks.pageSize = pageSizeState

vi.mock('vue-router', () => ({
  useRoute: () => routeState,
  useRouter: () => ({
    afterEach: () => vi.fn(),
    onError: () => vi.fn(),
    push: mocks.routerPush,
    replace: mocks.routerReplace,
    back: mocks.routerBack,
  }),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')

  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => translations.value[key] ?? key,
    }),
  }
})

vi.mock('pinia', () => ({
  storeToRefs: (store: { isAuthenticated: { value: boolean; __v_isRef: true } }) => ({
    isAuthenticated: store.isAuthenticated,
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    isAuthenticated: mocks.isAuthenticated,
    get user() {
      return mocks.isAuthenticated.value ? { id: accountId.value } : null
    },
  }),
  useToastStore: () => ({
    error: mocks.toastError,
    success: mocks.toastSuccess,
  }),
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
  usePreferredPageSize: () => mocks.pageSize,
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

async function flushAsync() {
  await nextTick()
  await Promise.resolve()
  await Promise.resolve()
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

function mountAuthorSearch() {
  const { state, wrapper } = mountSearchState()
  state.activeTab.value = 'authors'
  return { state, wrapper }
}

describe('useSearchPageState', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    transitionAuthSessionScope(null)
    routeState.name = 'search'
    routeState.query = { q: 'editorial' }
    routeState.fullPath = '/search?q=editorial'
    mocks.routerPush.mockReset()
    mocks.routerReplace.mockReset()
    mocks.routerBack.mockReset()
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
    accountId.value = 'account-a'
    translations.value = {}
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
    vi.restoreAllMocks()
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

  describe('returning to a cached query', () => {
    it('keeps both paginated lists, continuation validation and the recorded search', async () => {
      authState.value = true
      mocks.searchPosts
        .mockResolvedValueOnce({
          items: [{ id: 'post-1' }],
          next_cursor: 'posts-two',
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'post-2' }],
          next_cursor: 'posts-three',
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'invalid-post' }],
          next_cursor: 'posts-two',
          has_more: true,
        })
        .mockResolvedValueOnce({ items: [{ id: 'post-3' }], has_more: false })
      mocks.searchAuthors
        .mockResolvedValueOnce({
          items: [{ id: 'author-1' }],
          next_cursor: 'authors-two',
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'author-2' }],
          next_cursor: 'authors-three',
          has_more: true,
        })
        .mockResolvedValueOnce({
          items: [{ id: 'invalid-author' }],
          next_cursor: 'authors-two',
          has_more: true,
        })
        .mockResolvedValueOnce({ items: [{ id: 'author-3' }], has_more: false })
      const { state, wrapper } = mountSearchState()

      try {
        await flushAsync()
        await state.loadMoreManually()
        await state.loadMoreAuthorsManually()
        state.activeTab.value = 'authors'
        routeState.name = 'post-detail'
        routeState.query = {}
        await flushAsync()

        routeState.name = 'search'
        routeState.query = { q: 'editorial' }
        await flushAsync()

        expect(state.results.value.map(({ id }) => id)).toEqual(['post-1', 'post-2'])
        expect(state.authors.value.map(({ id }) => id)).toEqual(['author-1', 'author-2'])
        expect(state.total.value).toBe(2)
        expect(state.authorTotal.value).toBe(2)
        expect(state.activeTab.value).toBe('authors')
        expect(state.hasMore.value).toBe(true)
        expect(state.hasMoreAuthors.value).toBe(true)
        expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
        expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
        expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
          'editorial',
          'posts',
          1,
          {
            tab: 'posts',
          },
          { signal: expect.any(AbortSignal) }
        )

        await state.loadMoreManually()
        await state.loadMoreAuthorsManually()
        expect(state.loadMoreError.value).toBe('common.error')
        expect(state.authorLoadMoreError.value).toBe('common.error')
        expect(state.results.value.map(({ id }) => id)).toEqual(['post-1', 'post-2'])
        expect(state.authors.value.map(({ id }) => id)).toEqual(['author-1', 'author-2'])

        await state.loadMoreManually()
        await state.loadMoreAuthorsManually()
        expect(mocks.searchPosts.mock.calls.map(([params]) => params.cursor)).toEqual([
          null,
          'posts-two',
          'posts-three',
          'posts-three',
        ])
        expect(mocks.searchAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
          null,
          'authors-two',
          'authors-three',
          'authors-three',
        ])
        expect(state.results.value.map(({ id }) => id)).toEqual(['post-1', 'post-2', 'post-3'])
        expect(state.authors.value.map(({ id }) => id)).toEqual([
          'author-1',
          'author-2',
          'author-3',
        ])
        expect(mocks.recordSearch).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
      }
    })

    it.each(['posts', 'authors'] as const)(
      'cancels pending %s pagination on leave and retries its saved cursor on return',
      async (tab) => {
        const pending = Promise.withResolvers<unknown>()
        mocks.searchPosts.mockResolvedValueOnce({
          items: [{ id: 'first-post' }],
          next_cursor: 'posts-two',
          has_more: true,
        })
        mocks.searchAuthors.mockResolvedValueOnce({
          items: [{ id: 'first-author' }],
          next_cursor: 'authors-two',
          has_more: true,
        })
        const service = tab === 'posts' ? mocks.searchPosts : mocks.searchAuthors
        service
          .mockReturnValueOnce(pending.promise)
          .mockResolvedValueOnce({ items: [{ id: 'second' }], has_more: false })
        const { state, wrapper } = mountSearchState()
        const items = tab === 'posts' ? state.results : state.authors
        const hasMore = tab === 'posts' ? state.hasMore : state.hasMoreAuthors
        const loadNext = () =>
          tab === 'posts' ? state.loadMoreManually() : state.loadMoreAuthorsManually()
        const firstId = tab === 'posts' ? 'first-post' : 'first-author'

        try {
          await flushAsync()
          const loading = loadNext()
          const signal = service.mock.lastCall?.[1].signal
          expect(signal?.aborted).toBe(false)
          routeState.name = 'post-detail'
          await flushAsync()

          expect(signal?.aborted).toBe(true)
          pending.resolve({ items: [{ id: 'late' }], next_cursor: 'late', has_more: true })
          await loading
          expect(items.value.map(({ id }) => id)).toEqual([firstId])
          expect(hasMore.value).toBe(true)

          routeState.name = 'search'
          await flushAsync()
          expect(service).toHaveBeenCalledTimes(2)
          expect(items.value.map(({ id }) => id)).toEqual([firstId])
          await loadNext()
          expect(service).toHaveBeenLastCalledWith(
            { q: 'editorial', limit: 20, cursor: `${tab}-two` },
            expect.objectContaining({ signal: expect.any(AbortSignal) })
          )
          expect(items.value.map(({ id }) => id)).toEqual([firstId, 'second'])
          expect(hasMore.value).toBe(false)
        } finally {
          pending.resolve(undefined)
          wrapper.unmount()
        }
      }
    )

    it.each(['posts', 'authors'] as const)(
      'retries an interrupted %s first page without repeating the completed search',
      async (tab) => {
        authState.value = true
        const pending = Promise.withResolvers<unknown>()
        const service = tab === 'posts' ? mocks.searchPosts : mocks.searchAuthors
        const completedService = tab === 'posts' ? mocks.searchAuthors : mocks.searchPosts
        service
          .mockReturnValueOnce(pending.promise)
          .mockResolvedValueOnce({ items: [{ id: 'current' }], has_more: false })
        const { state, wrapper } = mountSearchState()
        const items = tab === 'posts' ? state.results : state.authors

        try {
          await flushAsync()
          const signal = service.mock.lastCall?.[1].signal
          routeState.name = 'post-detail'
          await flushAsync()
          expect(signal?.aborted).toBe(true)

          routeState.name = 'search'
          await flushAsync()
          expect(service).toHaveBeenCalledTimes(2)
          expect(completedService).toHaveBeenCalledOnce()
          expect(items.value.map(({ id }) => id)).toEqual(['current'])
          expect(mocks.recordSearch).toHaveBeenCalledOnce()

          pending.resolve({ items: [{ id: 'late' }], next_cursor: 'late', has_more: true })
          await flushAsync()
          expect(items.value.map(({ id }) => id)).toEqual(['current'])
          expect(state.isLoading.value).toBe(false)
          expect(state.isLoadingAuthors.value).toBe(false)
        } finally {
          pending.resolve(undefined)
          wrapper.unmount()
        }
      }
    )

    it.each(['query', 'post limit', 'author limit', 'account'] as const)(
      'refreshes only stale results after the %s changes while away',
      async (change) => {
        authState.value = true
        mocks.searchPosts
          .mockResolvedValueOnce({
            items: [{ id: 'old-post' }],
            next_cursor: 'posts-two',
            has_more: true,
          })
          .mockResolvedValueOnce({ items: [{ id: 'new-post' }], has_more: false })
        mocks.searchAuthors
          .mockResolvedValueOnce({
            items: [{ id: 'old-author' }],
            next_cursor: 'authors-two',
            has_more: true,
          })
          .mockResolvedValueOnce({ items: [{ id: 'new-author' }], has_more: false })
        const { state, wrapper } = mountSearchState()

        try {
          await flushAsync()
          routeState.name = 'post-detail'
          await flushAsync()
          if (change === 'query') routeState.query = { q: 'updated' }
          if (change === 'post limit') pageSizeState.value = 30
          if (change === 'author limit') pageSizeState.value = 10
          if (change === 'account') accountId.value = 'account-b'
          await flushAsync()
          expect(mocks.searchPosts).toHaveBeenCalledOnce()
          expect(mocks.searchAuthors).toHaveBeenCalledOnce()

          routeState.name = 'search'
          await flushAsync()
          const q = change === 'query' ? 'updated' : 'editorial'
          expect(mocks.searchPosts).toHaveBeenCalledTimes(2)
          expect(mocks.searchPosts).toHaveBeenLastCalledWith(
            { q, limit: pageSizeState.value, cursor: null },
            expect.anything()
          )
          expect(state.results.value.map(({ id }) => id)).toEqual(['new-post'])
          expect(state.hasMore.value).toBe(false)
          const keepsAuthors = change === 'post limit'
          expect(mocks.searchAuthors).toHaveBeenCalledTimes(keepsAuthors ? 1 : 2)
          expect(mocks.searchAuthors).toHaveBeenLastCalledWith(
            { q, limit: Math.min(pageSizeState.value, 20), cursor: null },
            expect.anything()
          )
          expect(state.authors.value.map(({ id }) => id)).toEqual([
            keepsAuthors ? 'old-author' : 'new-author',
          ])
          expect(state.hasMoreAuthors.value).toBe(keepsAuthors)
          expect(mocks.recordSearch).toHaveBeenCalledTimes(change === 'query' ? 2 : 1)
        } finally {
          wrapper.unmount()
        }
      }
    )

    it('replaces account-bound results and rejects pending pages after an active account switch', async () => {
      authState.value = true
      const pending = Promise.withResolvers<unknown>()
      for (const service of [mocks.searchPosts, mocks.searchAuthors]) {
        service
          .mockResolvedValueOnce({ items: [{ id: 'old' }], next_cursor: 'two', has_more: true })
          .mockReturnValueOnce(pending.promise)
          .mockResolvedValueOnce({ items: [{ id: 'current' }], has_more: false })
      }
      const { state, wrapper } = mountSearchState()

      try {
        await flushAsync()
        const postsLoading = state.loadMoreManually()
        const authorsLoading = state.loadMoreAuthorsManually()
        const postsSignal = mocks.searchPosts.mock.lastCall?.[1].signal
        const authorsSignal = mocks.searchAuthors.mock.lastCall?.[1].signal
        accountId.value = 'account-b'
        await flushAsync()

        expect(postsSignal?.aborted).toBe(true)
        expect(authorsSignal?.aborted).toBe(true)
        expect(state.results.value.map(({ id }) => id)).toEqual(['current'])
        expect(state.authors.value.map(({ id }) => id)).toEqual(['current'])
        pending.resolve({ items: [{ id: 'late' }], next_cursor: 'late', has_more: true })
        await Promise.all([postsLoading, authorsLoading])
        expect(state.results.value.map(({ id }) => id)).toEqual(['current'])
        expect(state.authors.value.map(({ id }) => id)).toEqual(['current'])
        expect(state.hasMore.value).toBe(false)
        expect(state.hasMoreAuthors.value).toBe(false)
        expect(mocks.recordSearch).toHaveBeenCalledOnce()
      } finally {
        pending.resolve(undefined)
        wrapper.unmount()
      }
    })
  })

  it.each([
    ['a repeated query', ['first', 'second']],
    ['a bare query', null],
  ])('opens discovery for %s and resumes search for a single term', async (_label, q) => {
    mocks.isAuthenticated.value = true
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

  it('counts unique posts from the first page in results and search history', async () => {
    authState.value = true
    const firstPost = { id: 'post-1', thumbnail_url: 'first.jpg' }
    const secondPost = { id: 'post-2' }
    mocks.searchPosts.mockResolvedValueOnce({
      items: [firstPost, secondPost, { id: 'post-1', thumbnail_url: 'duplicate.jpg' }],
      next_cursor: 'cursor-2',
      has_more: true,
    })
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      expect(state.results.value).toEqual([firstPost, secondPost])
      expect(state.total.value).toBe(2)
      expect(state.hasMore.value).toBe(true)
      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
        'editorial',
        'posts',
        2,
        {
          tab: 'posts',
        },
        { signal: expect.any(AbortSignal) }
      )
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

    await state.loadMoreManually()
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

  it('keeps loaded posts and cursor available when loading the next page fails', async () => {
    mocks.searchPosts
      .mockResolvedValueOnce({
        items: [{ id: 'post-1', platform: 'youtube' }],
        next_cursor: 'cursor-2',
        has_more: true,
      })
      .mockRejectedValueOnce(new Error('load more failed'))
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

    try {
      await flushAsync()
      await state.loadMoreManually()

      expect(state.results.value.map((post) => post.id)).toEqual(['post-1'])
      expect(state.loadMoreError.value).toBe('common.error')
      expect(state.isLoadingMore.value).toBe(false)

      await state.loadMoreManually()

      expect(mocks.searchPosts.mock.calls[1]?.[0]).toMatchObject({
        q: 'editorial',
        cursor: 'cursor-2',
      })
      expect(mocks.searchPosts.mock.calls[2]?.[0]).toMatchObject({
        q: 'editorial',
        cursor: 'cursor-2',
      })
      expect(state.results.value.map((post) => post.id)).toEqual(['post-1', 'post-2'])
      expect(state.loadMoreError.value).toBeNull()
      expect(state.hasMore.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['cursor-2', 'cursor-3', '  ', null])(
    'rejects an invalid next cursor (%s) before merging and retries the current page',
    async (invalidCursor) => {
      mocks.searchPosts
        .mockResolvedValueOnce({ items: [{ id: 'one' }], next_cursor: 'cursor-2', has_more: true })
        .mockResolvedValueOnce({ items: [{ id: 'two' }], next_cursor: 'cursor-3', has_more: true })
        .mockResolvedValueOnce({
          items: [{ id: 'invalid' }],
          next_cursor: invalidCursor,
          has_more: true,
        })
        .mockResolvedValueOnce({ items: [{ id: 'three' }], next_cursor: null, has_more: false })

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
        await state.loadMoreManually()
        await state.loadMoreManually()
        expect(state.results.value.map((post) => post.id)).toEqual(['one', 'two'])
        expect(state.total.value).toBe(2)
        expect(state.loadMoreError.value).toBe('common.error')
        await state.loadMoreManually()
        expect(mocks.searchPosts.mock.calls[3]?.[0].cursor).toBe('cursor-3')
        expect(state.results.value.map((post) => post.id)).toEqual(['one', 'two', 'three'])
        expect(state.loadMoreError.value).toBeNull()
        expect(state.hasMore.value).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['first page', 'next page'])(
    'ignores late %s visibility headers after a new query',
    async (page) => {
      const pending = Promise.withResolvers<unknown>()
      if (page === 'next page') {
        mocks.searchPosts.mockResolvedValueOnce({
          items: [{ id: 'one' }],
          next_cursor: 'cursor-2',
          has_more: true,
        })
      }
      mocks.searchPosts
        .mockReturnValueOnce(pending.promise)
        .mockImplementationOnce(async (_, config) => {
          config.onResponseHeaders(
            new Headers({ 'X-Content-Tier': 'guest', 'X-Content-Limit': '1' })
          )
          return { items: [{ id: 'current' }], has_more: false }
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
      try {
        await flushAsync()
        const loading = page === 'next page' ? state.loadMoreManually() : undefined
        const staleConfig = mocks.searchPosts.mock.lastCall?.[1]
        routeState.query = { q: 'current' }
        await flushAsync()
        expect(state.mayHaveMoreResults.value).toBe(true)

        staleConfig.onResponseHeaders(
          new Headers({ 'X-Content-Tier': 'guest', 'X-Content-Limit': '50' })
        )
        pending.resolve({ items: [{ id: 'old' }], has_more: false })
        await loading
        await flushAsync()
        expect(state.results.value.map((post) => post.id)).toEqual(['current'])
        expect(state.mayHaveMoreResults.value).toBe(true)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps author pages separate from post pages and retries an invalid continuation', async () => {
    mocks.searchPosts.mockResolvedValueOnce({
      items: [{ id: 'post' }],
      next_cursor: 'two',
      has_more: true,
    })
    mocks.searchAuthors
      .mockResolvedValueOnce({
        items: [{ id: 'one' }, { id: 'one' }],
        next_cursor: 'two',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [{ id: 'two' }], next_cursor: 'three', has_more: true })
      .mockResolvedValueOnce({ items: [{ id: 'invalid' }], next_cursor: 'two', has_more: true })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [{ id: 'three' }], next_cursor: null, has_more: false })
    const { state, wrapper } = mountAuthorSearch()
    try {
      await flushAsync()
      expect(state.authorTotal.value).toBe(1)
      await state.loadMoreAuthorsManually()
      for (let attempt = 0; attempt < 2; attempt++) {
        await state.loadMoreAuthorsManually()
        expect(state.authors.value.map(({ id }) => id)).toEqual(['one', 'two'])
        expect(state.authorLoadMoreError.value).toBe('common.error')
        expect(state.authorError.value).toBeNull()
        expect(state.hasMoreAuthors.value).toBe(true)
      }
      await state.loadMoreAuthorsManually()
      await state.loadMoreAuthorsManually()
      expect(mocks.searchAuthors.mock.calls.map(([params]) => params.cursor)).toEqual([
        null,
        'two',
        'three',
        'three',
        'three',
      ])
      expect(state.authorLoadMoreError.value).toBeNull()
      expect(state.hasMoreAuthors.value).toBe(false)
      expect(state.authorTotal.value).toBe(3)
      expect(state.hasMore.value).toBe(true)
      expect(state.total.value).toBe(1)
      expect(mocks.searchPosts).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['query', 'limit', 'clear', 'unmount'] as const)(
    'cancels pending author pagination on %s and ignores a late result',
    async (change) => {
      const pending = Promise.withResolvers<unknown>()
      mocks.searchAuthors
        .mockResolvedValueOnce({ items: [{ id: 'old' }], next_cursor: 'two', has_more: true })
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({ items: [{ id: 'fresh' }], has_more: false })
      const { state, wrapper } = mountAuthorSearch()
      try {
        await flushAsync()
        const loading = state.loadMoreAuthorsManually()
        await state.loadMoreAuthorsManually()
        expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
        const signal = mocks.searchAuthors.mock.lastCall?.[1].signal
        expect(signal?.aborted).toBe(false)
        if (change === 'query') routeState.query = { q: 'updated' }
        if (change === 'limit') pageSizeState.value = 10
        if (change === 'clear') routeState.query = {}
        if (change === 'unmount') wrapper.unmount()
        await flushAsync()
        expect(signal?.aborted).toBe(true)
        pending.resolve({ items: [{ id: 'late' }], next_cursor: 'three', has_more: true })
        await loading
        const expected = { query: ['fresh'], limit: ['fresh'], clear: [], unmount: ['old'] }
        expect(state.authors.value.map(({ id }) => id)).toEqual(expected[change])
        expect(state.hasMoreAuthors.value).toBe(false)
        expect(state.isLoadingAuthors.value).toBe(false)
      } finally {
        pending.resolve(undefined)
        if (change !== 'unmount') wrapper.unmount()
      }
    }
  )

  it('does not repeat a completed empty author search when opening its tab', async () => {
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
      expect(state.authors.value).toEqual([])
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()

      state.activeTab.value = 'authors'
      await flushAsync()

      expect(mocks.searchAuthors).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it('updates the author count from the posts tab only when the author limit changes', async () => {
    mocks.searchAuthors
      .mockResolvedValueOnce({ items: [{ id: 'first' }, { id: 'second' }] })
      .mockResolvedValueOnce({ items: [{ id: 'new' }] })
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
      expect(state.authorTotal.value).toBe(2)
      pageSizeState.value = 30
      await flushAsync()
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()

      pageSizeState.value = 10
      await flushAsync()
      expect(mocks.searchAuthors).toHaveBeenLastCalledWith(
        { q: 'editorial', limit: 10, cursor: null },
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
      expect(state.authorTotal.value).toBe(1)
      state.activeTab.value = 'authors'
      await flushAsync()
      expect(state.authors.value.map((author) => author.id)).toEqual(['new'])
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it('preserves loaded author results and their cursor when only the post limit changes', async () => {
    mocks.searchAuthors
      .mockResolvedValueOnce({ items: [{ id: 'first' }], next_cursor: 'page-two', has_more: true })
      .mockResolvedValueOnce({
        items: [{ id: 'second' }],
        next_cursor: 'page-three',
        has_more: true,
      })
      .mockResolvedValueOnce({ items: [{ id: 'third' }], next_cursor: null, has_more: false })
    const { state, wrapper } = mountAuthorSearch()

    try {
      await flushAsync()
      await state.loadMoreAuthorsManually()

      pageSizeState.value = 30
      await flushAsync()

      expect(state.authors.value.map((author) => author.id)).toEqual(['first', 'second'])
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
      expect(mocks.searchPosts).toHaveBeenLastCalledWith(
        { q: 'editorial', limit: 30, cursor: null },
        expect.anything()
      )

      await state.loadMoreAuthorsManually()
      expect(mocks.searchAuthors).toHaveBeenLastCalledWith(
        { q: 'editorial', limit: 20, cursor: 'page-three' },
        expect.anything()
      )
      expect(state.authors.value.map((author) => author.id)).toEqual(['first', 'second', 'third'])
      expect(state.hasMoreAuthors.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('replaces pending post and author searches when their limits change', async () => {
    const older = Promise.withResolvers<unknown>()
    mocks.searchPosts
      .mockResolvedValueOnce({ items: [] })
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ items: [{ id: 'current-post' }] })
    mocks.searchAuthors
      .mockResolvedValueOnce({ items: [] })
      .mockReturnValueOnce(older.promise)
      .mockResolvedValueOnce({ items: [{ id: 'current' }] })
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
      routeState.query = { q: 'revised' }
      await flushAsync()
      const previousPosts = mocks.searchPosts.mock.lastCall?.[1]?.signal
      const previous = mocks.searchAuthors.mock.lastCall?.[1]?.signal
      expect(previousPosts?.aborted).toBe(false)
      expect(previous?.aborted).toBe(false)
      pageSizeState.value = 10
      await flushAsync()
      expect(previousPosts?.aborted).toBe(true)
      expect(previous?.aborted).toBe(true)
      expect(state.isLoading.value).toBe(false)
      expect(state.isLoadingAuthors.value).toBe(false)

      older.resolve({ items: [{ id: 'outdated' }] })
      await flushAsync()
      expect(state.results.value.map((post) => post.id)).toEqual(['current-post'])
      expect(state.authors.value.map((author) => author.id)).toEqual(['current'])
      expect(state.authorTotal.value).toBe(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps a settled author error on tab changes but allows an explicit retry', async () => {
    mocks.searchAuthors.mockRejectedValueOnce(new Error('authors failed'))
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
      expect(state.authorError.value).toBe('common.error')
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()

      state.activeTab.value = 'authors'
      await flushAsync()
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()

      await state.searchAuthors()
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(2)
      expect(state.authorError.value).toBeNull()
    } finally {
      wrapper.unmount()
    }
  })

  it('records the linked tab before either list resolves and switches the same term without a new request', async () => {
    routeState.query = { q: 'Ocean', tab: 'authors' }
    authState.value = true
    mocks.searchPosts.mockResolvedValue({ items: [{ id: 'post' }] })
    mocks.searchAuthors.mockResolvedValue({ items: [{ id: 'one' }, { id: 'two' }] })
    const { state } = mountSearchState()
    expect(state.activeTab.value).toBe('authors')
    await flushAsync()
    expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
      'Ocean',
      'authors',
      2,
      { tab: 'authors' },
      { signal: expect.any(AbortSignal) }
    )
    routeState.query = { q: 'Ocean', tab: 'posts' }
    await flushAsync()
    expect(state.activeTab.value).toBe('posts')
    expect(mocks.searchPosts).toHaveBeenCalledOnce()
    expect(mocks.searchAuthors).toHaveBeenCalledOnce()
    expect(mocks.recordSearch).toHaveBeenCalledOnce()
    routeState.query = { q: 'Wave', tab: 'authors' }
    await flushAsync()
    expect(state.activeTab.value).toBe('authors')
    expect(mocks.recordSearch).toHaveBeenLastCalledWith(
      'Wave',
      'authors',
      2,
      { tab: 'authors' },
      { signal: expect.any(AbortSignal) }
    )
    expect(mocks.recordSearch).toHaveBeenCalledTimes(2)
  })

  it.each([{ tab: ['authors', 'posts'] }, { tab: 'unknown' }, { tab: null }])(
    'ignores an invalid search tab $tab',
    ({ tab }) => {
      routeState.query = { q: 'Ocean', tab }
      const { state } = mountSearchState()
      expect(state.activeTab.value).toBe('posts')
    }
  )

  it('records only the starting tab and its own result count when switching tabs mid-search', async () => {
    authState.value = true
    const posts = Promise.withResolvers<unknown>()
    const authors = Promise.withResolvers<unknown>()
    mocks.searchPosts.mockReturnValueOnce(posts.promise).mockResolvedValue({ items: [] })
    mocks.searchAuthors.mockResolvedValueOnce({ items: [] }).mockReturnValueOnce(authors.promise)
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
      state.activeTab.value = 'authors'
      await flushAsync()
      expect(mocks.recordSearch).not.toHaveBeenCalled()
      posts.resolve({ items: [{ id: 'first' }, { id: 'second' }] })
      await flushAsync()
      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
        'editorial',
        'posts',
        2,
        {
          tab: 'posts',
        },
        { signal: expect.any(AbortSignal) }
      )

      mocks.recordSearch.mockClear()
      routeState.query = { q: 'artist' }
      await flushAsync()
      expect(mocks.recordSearch).not.toHaveBeenCalled()
      state.activeTab.value = 'posts'
      authors.resolve({ items: [{ id: 'author' }] })
      await flushAsync()
      await state.searchAuthors()
      expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
        'artist',
        'authors',
        1,
        {
          tab: 'authors',
        },
        { signal: expect.any(AbortSignal) }
      )
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['login', 'switch', 'sign in again'] as const)(
    'does not record a previous search after %s and records the next query normally',
    async (change) => {
      authState.value = change !== 'login'
      const posts = Promise.withResolvers<unknown>()
      mocks.searchPosts.mockReturnValueOnce(posts.promise)
      const { state, wrapper } = mountSearchState()
      try {
        if (change === 'switch') accountId.value = 'account-b'
        if (change === 'sign in again') authState.value = false
        authState.value = true
        posts.resolve({ items: [{ id: 'old' }] })
        await flushAsync()
        await state.search()
        expect(mocks.recordSearch).not.toHaveBeenCalled()

        routeState.query = { q: 'new search' }
        await flushAsync()
        expect(mocks.recordSearch).toHaveBeenCalledExactlyOnceWith(
          'new search',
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
    }
  )

  it('keeps a repeated query recorded when an earlier write for the same term fails late', async () => {
    authState.value = true
    const firstWrite = Promise.withResolvers<void>()
    mocks.recordSearch.mockReturnValueOnce(firstWrite.promise)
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
      routeState.query = { q: 'artist' }
      await flushAsync()
      routeState.query = { q: 'editorial' }
      await flushAsync()
      firstWrite.reject(new Error('Earlier write failed'))
      await flushAsync()
      await state.search()
      expect(mocks.recordSearch.mock.calls.map(([term]) => term)).toEqual([
        'editorial',
        'artist',
        'editorial',
      ])
    } finally {
      wrapper.unmount()
    }
  })

  it('records authenticated searches once and routes post, author, login, and back actions correctly', async () => {
    mocks.isAuthenticated.value = true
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

    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: '/explore?q=art' })
    state.goBack()
    expect(mocks.routerBack).toHaveBeenCalledTimes(1)
    expect(mocks.routerReplace).not.toHaveBeenCalled()

    wrapper.unmount()
  })

  it('returns a direct search entry to home with only forward history', async () => {
    vi.spyOn(window.history, 'state', 'get').mockReturnValue({ back: null, forward: '/explore' })
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      state.goBack()
      expect(mocks.routerReplace).toHaveBeenCalledExactlyOnceWith('/')
      expect(mocks.routerBack).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['post', 'author', 'login'])(
    'reports a failed %s navigation once and allows retry',
    async (target) => {
      mocks.routerPush
        .mockRejectedValueOnce(new Error('Navigation failed'))
        .mockResolvedValueOnce(undefined)
      const { state, wrapper } = mountSearchState()
      const open = () => {
        if (target === 'post') return state.goToPost('post-1', null)
        if (target === 'author') return state.goToAuthor('author-1')
        return state.goToLogin()
      }
      try {
        await flushAsync()
        await open()
        expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('toast.actionFailed', undefined, {
          title: 'common.search',
        })
        await open()
        expect(mocks.routerPush).toHaveBeenCalledTimes(2)
        expect(mocks.toastError).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['new navigation', 'switch tab', 'clear query'])(
    'ignores a late post navigation failure after %s',
    async (change) => {
      const pending = Promise.withResolvers<void>()
      mocks.routerPush.mockReturnValueOnce(pending.promise)
      const { state, wrapper } = mountSearchState()
      try {
        await flushAsync()
        const first = state.goToPost('post-1', null)
        expect(mocks.routerPush).toHaveBeenCalledOnce()
        if (change === 'new navigation') await state.goToLogin()
        if (change === 'switch tab') state.activeTab.value = 'authors'
        if (change === 'clear query') routeState.query = {}
        await nextTick()
        pending.reject(new Error('Previous navigation failed'))
        await first
        expect(mocks.toastError).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps a failed history search available for retry and reports the failure once', async () => {
    routeState.query = {}
    authState.value = true
    const history = [{ id: 'h1', query: 'cats', created_at: '2026-04-15T00:00:00Z' }]
    mocks.getSearchHistory.mockResolvedValueOnce({ items: history })
    mocks.routerPush
      .mockRejectedValueOnce(new Error('Navigation failed'))
      .mockResolvedValueOnce(undefined)
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      await state.runSearch('cats')
      expect(state.searchHistory.value).toEqual(history)
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('toast.actionFailed', undefined, {
        title: 'common.search',
      })

      await state.runSearch('cats')
      expect(mocks.routerPush).toHaveBeenCalledTimes(2)
      expect(mocks.routerPush).toHaveBeenLastCalledWith({ name: 'search', query: { q: 'cats' } })
      expect(mocks.toastError).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['another term', 'account change', 'route change', 'unmount'])(
    'ignores a late history navigation failure after %s',
    async (change) => {
      routeState.query = {}
      authState.value = true
      const navigation = Promise.withResolvers<void>()
      mocks.routerPush.mockReturnValueOnce(navigation.promise)
      const { state, wrapper } = mountSearchState()
      try {
        await flushAsync()
        const first = state.runSearch('cats')
        expect(mocks.routerPush).toHaveBeenCalledOnce()
        if (change === 'another term') await state.runSearch('dogs')
        if (change === 'account change') accountId.value = 'account-b'
        if (change === 'route change') {
          routeState.name = 'authors'
          await nextTick()
          routeState.name = 'search'
          await nextTick()
        }
        if (change === 'unmount') wrapper.unmount()
        navigation.reject(new Error('Previous navigation failed'))
        await first
        expect(mocks.toastError).not.toHaveBeenCalled()
      } finally {
        if (change !== 'unmount') wrapper.unmount()
      }
    }
  )

  it('loads discover and history data for authenticated empty queries and supports history mutations', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    mocks.isAuthenticated.value = true
    mocks.listPosts.mockResolvedValue({
      items: [
        { id: 'discover-1', created_at: '2026-04-15T00:00:00Z' },
        { id: 'discover-1', created_at: '2026-04-15T00:00:00Z' },
      ],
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
      expect.objectContaining({ signal: expect.any(AbortSignal) })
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

  it('shows recent searches before stats finish and keeps them available when stats fail', async () => {
    routeState.query = {}
    authState.value = true
    const history = [{ id: 'history-1', query: 'cats', created_at: '2026-04-15T00:00:00Z' }]
    const stats = Promise.withResolvers<never>()
    mocks.getSearchHistory.mockResolvedValue({ items: history })
    mocks.getStats.mockReturnValueOnce(stats.promise)
    const { state, wrapper } = mountSearchState()
    await flushAsync()

    expect(state.searchHistory.value).toEqual(history)
    expect(state.isHistoryLoading.value).toBe(false)
    expect(state.isStatsLoading.value).toBe(true)
    stats.reject(new Error('stats failed'))
    await flushAsync()

    expect(state.isStatsLoading.value).toBe(false)
    expect(state.historyError.value).toBeNull()
    expect(state.searchStats.value).toBeNull()
    expect(state.topSearchQueries.value).toEqual([{ query: 'cats', count: 0 }])

    mocks.getStats.mockResolvedValueOnce({ top_searches: [{ query: 'cats', count: 3 }] })
    await state.fetchSearchInsights()
    expect(state.topSearchQueries.value).toEqual([{ query: 'cats', count: 3 }])
    wrapper.unmount()
  })

  it('allows clearing the remaining history while the previous deletion stats are pending', async () => {
    routeState.query = {}
    authState.value = true
    const first = { id: 'h1', query: 'cats' }
    const second = { id: 'h2', query: 'dogs' }
    const stats = Promise.withResolvers<{ top_searches: { query: string; count: number }[] }>()
    mocks.getSearchHistory
      .mockResolvedValueOnce({ items: [first, second] })
      .mockResolvedValueOnce({ items: [second] })
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      mocks.getStats.mockReturnValueOnce(stats.promise)
      const deletion = state.deleteSearchHistoryItem(first.id)
      await flushAsync()
      expect(state.searchHistory.value).toEqual([second])
      expect(state.isStatsLoading.value).toBe(true)
      expect(state.isHistoryMutating.value).toBe(false)

      await state.clearSearchHistory()
      expect(mocks.clearSearchHistory).toHaveBeenCalledOnce()
      expect(mocks.getStats.mock.calls[1]?.[0].signal.aborted).toBe(true)
      expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith('search.historyCleared')
      stats.resolve({ top_searches: [{ query: 'dogs', count: 1 }] })
      await deletion
      await flushAsync()
      expect(state.searchHistory.value).toEqual([])
      expect(state.topSearchQueries.value).toEqual([])
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps stats independent when history fails and accepts their current response', async () => {
    routeState.query = {}
    authState.value = true
    const stats = Promise.withResolvers<{ top_searches: { query: string; count: number }[] }>()
    mocks.getStats.mockReturnValueOnce(stats.promise)
    mocks.getSearchHistory.mockRejectedValueOnce(new Error('history failed'))
    const { state, wrapper } = mountSearchState()
    await flushAsync()
    expect(mocks.getStats.mock.calls[0]?.[0].signal.aborted).toBe(false)
    expect(state.historyError.value).toBe('search.historyLoadFailed')
    expect(state.isHistoryLoading.value).toBe(false)
    expect(state.isStatsLoading.value).toBe(true)
    stats.resolve({ top_searches: [{ query: 'current', count: 9 }] })
    await flushAsync()
    expect(state.isStatsLoading.value).toBe(false)
    expect(state.historyError.value).toBe('search.historyLoadFailed')
    expect(state.topSearchQueries.value).toEqual([{ query: 'current', count: 9 }])
    wrapper.unmount()
  })

  it('keeps remaining history after a deletion refresh fails without carrying it to another account', async () => {
    routeState.query = {}
    authState.value = true
    const first = { id: 'h1', query: 'cats' }
    const second = { id: 'h2', query: 'dogs' }
    const refreshed = { id: 'h3', query: 'birds' }
    mocks.getSearchHistory
      .mockResolvedValueOnce({ items: [first, second] })
      .mockRejectedValueOnce(new Error('refresh failed'))
      .mockResolvedValueOnce({ items: [second, refreshed] })
      .mockRejectedValueOnce(new Error('new account load failed'))
    mocks.getStats.mockResolvedValue({ top_searches: [{ query: 'cats', count: 1 }] })
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      await state.deleteSearchHistoryItem(first.id)
      await flushAsync()

      expect(state.historyError.value).toBe('search.historyLoadFailed')
      expect(state.searchHistory.value).toEqual([second])
      expect(state.searchStats.value).toEqual({ top_searches: [{ query: 'cats', count: 1 }] })
      expect(state.topSearchQueries.value).toEqual([
        { query: 'cats', count: 1 },
        { query: 'dogs', count: 0 },
      ])

      await state.fetchSearchInsights()
      expect(state.historyError.value).toBeNull()
      expect(state.searchHistory.value).toEqual([second, refreshed])

      accountId.value = 'account-b'
      await flushAsync()
      expect(state.historyError.value).toBe('search.historyLoadFailed')
      expect(state.searchHistory.value).toEqual([])
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['clear', 'delete'] as const)(
    'drops a pending %s after an account change without disturbing a newer mutation',
    async (action) => {
      routeState.query = {}
      authState.value = true
      const oldMutation = Promise.withResolvers<void>()
      const newMutation = Promise.withResolvers<void>()
      const first = action === 'clear' ? mocks.clearSearchHistory : mocks.deleteSearchHistory
      first.mockReturnValueOnce(oldMutation.promise)
      mocks.deleteSearchHistory.mockReturnValueOnce(newMutation.promise)
      const newItems = [{ id: 'new', query: 'dogs' }]
      mocks.getSearchHistory
        .mockResolvedValueOnce({ items: [{ id: 'old', query: 'cats' }] })
        .mockResolvedValueOnce({ items: newItems })
      const { state, wrapper } = mountSearchState()
      try {
        await flushAsync()
        const pending =
          action === 'clear' ? state.clearSearchHistory() : state.deleteSearchHistoryItem('old')
        expect(state.isHistoryMutating.value).toBe(true)

        accountId.value = 'account-b'
        await flushAsync()
        expect(state.searchHistory.value).toEqual(newItems)
        expect(first.mock.calls[0]?.at(-1).signal.aborted).toBe(true)
        expect(state.isHistoryMutating.value).toBe(false)

        const current = state.deleteSearchHistoryItem('new')
        if (action === 'clear') oldMutation.resolve()
        else oldMutation.reject(new Error('old request failed'))
        await pending
        expect(state.searchHistory.value).toEqual(newItems)
        expect(state.isHistoryMutating.value).toBe(true)
        expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)
        expect(mocks.toastSuccess).not.toHaveBeenCalled()
        expect(mocks.toastError).not.toHaveBeenCalled()

        newMutation.resolve()
        await current
        expect(state.isHistoryMutating.value).toBe(false)
        expect(state.searchHistory.value).toEqual([])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('does not refresh history or notify after a pending delete completes on an unmounted page', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    mocks.isAuthenticated.value = true
    const pendingDelete = Promise.withResolvers<void>()
    mocks.deleteSearchHistory.mockReturnValueOnce(pendingDelete.promise)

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
    const deletion = state.deleteSearchHistoryItem('history-1')
    wrapper.unmount()
    expect(mocks.deleteSearchHistory.mock.calls[0]?.[1].signal.aborted).toBe(true)
    pendingDelete.resolve()
    await deletion

    expect(mocks.getSearchHistory).not.toHaveBeenCalled()
    expect(mocks.getStats).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('does not refresh history or notify after a pending clear completes on an unmounted page', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    mocks.isAuthenticated.value = true
    const pendingClear = Promise.withResolvers<void>()
    mocks.clearSearchHistory.mockReturnValueOnce(pendingClear.promise)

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
    const clearing = state.clearSearchHistory()
    wrapper.unmount()
    expect(mocks.clearSearchHistory.mock.calls[0]?.[0].signal.aborted).toBe(true)
    pendingClear.resolve()
    await clearing

    expect(mocks.getSearchHistory).not.toHaveBeenCalled()
    expect(mocks.getStats).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('stops history work off the search route and resumes an empty search exactly once', async () => {
    routeState.query = {}
    authState.value = true
    const pending = Promise.withResolvers<void>()
    mocks.clearSearchHistory.mockReturnValueOnce(pending.promise)
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      const clearing = state.clearSearchHistory()
      routeState.name = 'authors'
      await flushAsync()
      expect(mocks.clearSearchHistory.mock.calls[0]?.[0].signal.aborted).toBe(true)

      accountId.value = 'account-b'
      pageSizeState.value = 30
      pending.resolve()
      await clearing
      await flushAsync()
      expect(mocks.listPosts).toHaveBeenCalledOnce()
      expect(mocks.getSearchHistory).toHaveBeenCalledOnce()
      expect(mocks.toastSuccess).not.toHaveBeenCalled()

      routeState.name = 'search'
      await flushAsync()
      expect(mocks.listPosts).toHaveBeenCalledTimes(2)
      expect(mocks.getSearchHistory).toHaveBeenCalledTimes(2)
      expect(mocks.getSearchHistory).toHaveBeenLastCalledWith({ limit: 30 }, expect.anything())
    } finally {
      wrapper.unmount()
    }
  })

  it('cancels history requests when the route switches to a query', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    mocks.isAuthenticated.value = true
    const pendingHistory = Promise.withResolvers<{
      items: never[]
      next_cursor: null
      has_more: false
      suggestions: never[]
    }>()
    const pendingStats = Promise.withResolvers<{ top_searches: never[] }>()
    mocks.getSearchHistory.mockReturnValueOnce(pendingHistory.promise)
    mocks.getStats.mockReturnValueOnce(pendingStats.promise)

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
    const historyConfig = mocks.getSearchHistory.mock.calls[0]?.[1]
    const statsConfig = mocks.getStats.mock.calls[0]?.[0]
    expect(historyConfig?.signal).toBeInstanceOf(AbortSignal)
    expect(statsConfig?.signal).toBeInstanceOf(AbortSignal)

    routeState.query = { q: 'editorial' }
    routeState.fullPath = '/search?q=editorial'
    await flushAsync()

    expect(historyConfig?.signal?.aborted).toBe(true)
    expect(statsConfig?.signal?.aborted).toBe(true)
    pendingHistory.resolve({ items: [], next_cursor: null, has_more: false, suggestions: [] })
    pendingStats.resolve({ top_searches: [] })
    await flushAsync()

    expect(state.searchHistory.value).toEqual([])
    expect(state.searchStats.value).toBeNull()
    wrapper.unmount()
  })

  it('updates search and pagination errors in the new language without refetching', async () => {
    const first = { items: [{ id: 'one' }], next_cursor: 'next', has_more: true }
    for (const request of [mocks.searchPosts, mocks.searchAuthors]) {
      request
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(first)
        .mockRejectedValueOnce(new Error('offline'))
    }
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      expect(state.error.value).toBe('common.error')
      expect(state.authorError.value).toBe('common.error')
      translations.value = { 'common.error': '読み込みに失敗しました' }
      await flushAsync()
      expect(state.error.value).toBe('読み込みに失敗しました')
      expect(state.authorError.value).toBe('読み込みに失敗しました')
      expect(mocks.searchPosts).toHaveBeenCalledOnce()
      expect(mocks.searchAuthors).toHaveBeenCalledOnce()

      await Promise.all([state.search(), state.searchAuthors()])
      await Promise.all([state.loadMoreManually(), state.loadMoreAuthorsManually()])
      expect(state.loadMoreError.value).toBe('読み込みに失敗しました')
      expect(state.authorLoadMoreError.value).toBe('読み込みに失敗しました')
      translations.value = { 'common.error': '加载失败' }
      await flushAsync()
      expect(state.loadMoreError.value).toBe('加载失败')
      expect(state.authorLoadMoreError.value).toBe('加载失败')
      expect(state.error.value).toBeNull()
      expect(state.authorError.value).toBeNull()
      expect(mocks.searchPosts).toHaveBeenCalledTimes(3)
      expect(mocks.searchAuthors).toHaveBeenCalledTimes(3)
    } finally {
      wrapper.unmount()
    }
  })

  it('surfaces discover, post, author, and history errors without crashing the state machine', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    mocks.isAuthenticated.value = true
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
    translations.value = {
      'common.error': '加载失败',
      'search.historyLoadFailed': '无法加载历史记录',
    }
    await flushAsync()
    expect(state.discoverError.value).toBe('加载失败')
    expect(state.historyError.value).toBe('无法加载历史记录')
    expect(mocks.listPosts).toHaveBeenCalledOnce()
    expect(mocks.getSearchHistory).toHaveBeenCalledOnce()
    expect(mocks.getStats).toHaveBeenCalledOnce()

    wrapper.unmount()
    translations.value = {}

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

    routeState.query = {}
    routeState.fullPath = '/search'
    await flushAsync()
    mocks.deleteSearchHistory.mockRejectedValueOnce(new Error('delete failed'))
    await queryState.deleteSearchHistoryItem('history-1')
    expect(mocks.toastError).toHaveBeenCalledWith('common.error')

    mocks.clearSearchHistory.mockRejectedValueOnce(new Error('clear failed'))
    await queryState.clearSearchHistory()
    expect(mocks.toastError).toHaveBeenCalledWith('common.error')

    queryWrapper.unmount()
  })

  it('searches once per resource when the query and page size change together', async () => {
    const { wrapper } = mountSearchState()
    try {
      await flushAsync()
      mocks.searchPosts.mockClear()
      mocks.searchAuthors.mockClear()

      routeState.query = { q: 'revised' }
      pageSizeState.value = 10
      await flushAsync()

      for (const service of [mocks.searchPosts, mocks.searchAuthors]) {
        expect(service).toHaveBeenCalledExactlyOnceWith(
          { q: 'revised', limit: 10, cursor: null },
          expect.anything()
        )
      }
    } finally {
      wrapper.unmount()
    }
  })

  it('refreshes discovery once when clearing a query and changing page size together', async () => {
    authState.value = true
    const { wrapper } = mountSearchState()
    try {
      await flushAsync()
      pageSizeState.value = 10
      routeState.query = {}
      await flushAsync()

      expect(mocks.listPosts).toHaveBeenCalledExactlyOnceWith({ limit: 10 }, expect.anything())
      expect(mocks.getSearchHistory).toHaveBeenCalledExactlyOnceWith(
        { limit: 10 },
        expect.anything()
      )
      expect(mocks.getStats).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it('re-runs searches when page size changes and refreshes discover/history when the query is empty', async () => {
    mocks.isAuthenticated.value = true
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

    pageSizeState.value = 10
    await flushAsync()
    await nextTick()

    expect(mocks.searchPosts).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'editorial', limit: 10 }),
      expect.anything()
    )
    expect(mocks.searchAuthors).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'editorial', limit: 10 }),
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

    expect(mocks.listPosts).not.toHaveBeenCalled()
    expect(mocks.getSearchHistory).toHaveBeenCalledWith(
      { limit: 28 },
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(mocks.getStats).toHaveBeenCalledTimes(1)

    emptyWrapper.unmount()
    void emptyState
  })

  it('cancels pending requests across page size changes, clearing and resuming a search', async () => {
    const pending = Promise.withResolvers<unknown>()
    mocks.searchPosts.mockResolvedValueOnce({ items: [] }).mockReturnValueOnce(pending.promise)
    mocks.listPosts.mockReturnValue(pending.promise)
    const wrapper = mount(
      defineComponent({
        setup() {
          useSearchPageState()
          return () => h('div')
        },
      })
    )

    try {
      await flushAsync()
      pageSizeState.value = 10
      await flushAsync()
      const search = mocks.searchPosts.mock.lastCall?.[1]?.signal
      expect(search?.aborted).toBe(false)

      routeState.query = {}
      await flushAsync()
      expect(search?.aborted).toBe(true)
      const discovery = mocks.listPosts.mock.lastCall?.[1]?.signal
      expect(discovery?.aborted).toBe(false)

      pageSizeState.value = 20
      await flushAsync()
      expect(discovery?.aborted).toBe(true)
      const resized = mocks.listPosts.mock.lastCall?.[1]?.signal
      expect(resized?.aborted).toBe(false)

      routeState.query = { q: 'revised' }
      await flushAsync()
      expect(resized?.aborted).toBe(true)
    } finally {
      pending.resolve({ items: [] })
      wrapper.unmount()
    }
  })

  it('replaces an in-flight discover request when page size changes', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    const older = Promise.withResolvers<{
      items: { id: string; created_at: string }[]
      next_cursor: null
      has_more: false
    }>()
    mocks.listPosts.mockReturnValueOnce(older.promise).mockResolvedValueOnce({
      items: [{ id: 'fresh-discover', created_at: '2026-04-15T00:00:00Z' }],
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

    try {
      await flushAsync()
      expect(state.isDiscoverLoading.value).toBe(true)
      expect(mocks.listPosts).toHaveBeenCalledOnce()

      pageSizeState.value = 30
      await flushAsync()

      expect(mocks.listPosts).toHaveBeenCalledTimes(2)
      expect(mocks.listPosts.mock.calls[0]?.[1]).toEqual({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(mocks.listPosts.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      expect(state.discoverPosts.value[0]?.id).toBe('fresh-discover')
      expect(state.isDiscoverLoading.value).toBe(false)

      older.resolve({
        items: [{ id: 'stale-discover', created_at: '2026-04-14T00:00:00Z' }],
        next_cursor: null,
        has_more: false,
      })
      await flushAsync()

      expect(state.discoverPosts.value[0]?.id).toBe('fresh-discover')
      expect(state.isDiscoverLoading.value).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it('clears discovery posts when the server withdraws access', async () => {
    routeState.query = {}
    mocks.listPosts
      .mockResolvedValueOnce({ items: [{ id: 'existing' }] })
      .mockRejectedValueOnce(new ApiError('Access denied', 403))
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      expect(state.discoverPosts.value.map(({ id }) => id)).toEqual(['existing'])

      await state.fetchDiscoverPosts()
      expect(state.discoverPosts.value).toEqual([])
      expect(state.discoverError.value).toBe('common.error')
    } finally {
      wrapper.unmount()
    }
  })

  it('does not retain discovery posts or accept a stale refresh across accounts', async () => {
    routeState.query = {}
    authState.value = true
    const refresh = Promise.withResolvers<{ items: { id: string }[] }>()
    mocks.listPosts
      .mockResolvedValueOnce({ items: [{ id: 'account-a-post' }] })
      .mockReturnValueOnce(refresh.promise)
      .mockRejectedValueOnce(new Error('Offline'))
    const { state, wrapper } = mountSearchState()
    try {
      await flushAsync()
      expect(state.discoverPosts.value.map(({ id }) => id)).toEqual(['account-a-post'])
      const refreshing = state.fetchDiscoverPosts()

      accountId.value = 'account-b'
      expect(state.discoverPosts.value).toEqual([])
      refresh.resolve({ items: [{ id: 'stale-post' }] })
      await refreshing
      await flushAsync()

      expect(mocks.listPosts).toHaveBeenCalledTimes(3)
      expect(state.discoverPosts.value).toEqual([])
      expect(state.discoverError.value).toBe('common.error')
    } finally {
      wrapper.unmount()
    }
  })

  it('reacts to auth state changes, supports route helpers, and deduplicates load-more results', async () => {
    routeState.query = {}
    routeState.fullPath = '/search'
    mocks.isAuthenticated.value = false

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
      expect.objectContaining({ signal: expect.any(AbortSignal) })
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
    mocks.isAuthenticated.value = true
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
      expect(state.accountHistoryTerms.value).toEqual([{ term: 'cats' }])
      expect(state.isHistoryLoading.value).toBe(false)
      expect(state.isStatsLoading.value).toBe(true)
      stats.reject(new Error('stats unavailable'))
      await flushAsync()
      expect(state.statsError.value).toBeTruthy()
      expect(state.historyError.value).toBeNull()
      expect(state.accountHistoryTerms.value).toEqual([{ term: 'cats' }])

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
      expect(state.accountHistoryTerms.value).toEqual([{ term: 'cats' }])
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
