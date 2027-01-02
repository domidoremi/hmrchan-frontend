import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { getAuthorMemo, getPostMemo } from '../search/searchPageModel'

type SearchState = ReturnType<typeof createDefaultSearchState>

const mocks = vi.hoisted(() => ({
  state: null as SearchState | null,
}))

vi.mock('vue-i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-i18n')>()
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
    }),
  }
})

vi.mock('../search/useSearchPageState', () => ({
  useSearchPageState: () => mocks.state,
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: {
    template: '<span class="animated-icon-stub"><slot /></span>',
  },
}))

vi.mock('@/components/business/AuthorCard.vue', () => ({
  default: {
    props: ['author'],
    emits: ['click'],
    template:
      '<button class="author-card-stub" :data-verified="author.is_verified" @click="$emit(\'click\', author.id)">{{ author.id }}</button>',
  },
}))

vi.mock('@/components/business/SearchBar.vue', () => ({
  default: {
    template: '<div class="search-bar-stub" />',
  },
}))

vi.mock('@/components/appearance', () => ({
  ControlButton: {
    props: ['pressed', 'disabled'],
    emits: ['click'],
    template:
      '<button type="button" class="control-button-stub" :disabled="disabled" @click="$emit(\'click\')"><slot name="start" /><slot /><slot name="end" /></button>',
  },
  ControlGroup: {
    template: '<div class="control-group-stub"><slot /></div>',
  },
  PageHeroShell: {
    template:
      '<section class="page-hero-shell-stub"><slot name="heading" /><slot name="actions" /><slot /><slot name="meta" /></section>',
  },
  PageMetaChip: {
    template: '<span class="page-meta-chip-stub"><slot /></span>',
  },
  PageMetaRow: {
    template: '<div class="page-meta-row-stub"><slot /></div>',
  },
  PageToolbar: {
    template: '<section class="page-toolbar-stub"><slot /></section>',
  },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant', 'description'],
    emits: ['action'],
    template:
      '<button type="button" class="state-indicator-stub" @click="$emit(\'action\')">{{ variant }}:{{ description }}</button>',
  },
}))

vi.mock('@/components/ui/Select.vue', () => ({
  default: {
    props: ['modelValue'],
    emits: ['update:modelValue'],
    template:
      '<select class="select-stub" :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><slot /></select>',
  },
}))

vi.mock('@/components/business/PostCard.vue', () => ({
  default: {
    props: ['post'],
    emits: ['click'],
    template:
      '<button class="post-card-stub" :data-title="post.title" :data-media-type="post.media_type" @click="$emit(\'click\', post.id, post.thumbnail_url ?? null)">{{ post.id }}</button>',
  },
}))

vi.mock('@/components/business/PostCardSkeleton.vue', () => ({
  default: {
    template: '<div class="post-card-skeleton-stub" />',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

import SearchPage from '../SearchPage.vue'

function createDefaultSearchState() {
  return {
    query: ref(''),
    activeTab: ref<'posts' | 'authors'>('posts'),
    isAuthenticated: ref(false),
    results: ref<Array<Record<string, unknown>>>([]),
    discoverPosts: ref<Array<Record<string, unknown>>>([]),
    authors: ref<Array<Record<string, unknown>>>([]),
    searchHistory: ref<Array<Record<string, unknown>>>([]),
    searchStats: ref<Record<string, unknown> | null>(null),
    total: ref(0),
    authorTotal: ref(0),
    isLoading: ref(false),
    isLoadingMore: ref(false),
    isLoadingAuthors: ref(false),
    isLoadingMoreAuthors: ref(false),
    isDiscoverLoading: ref(false),
    isHistoryLoading: ref(false),
    isStatsLoading: ref(false),
    isHistoryMutating: ref(false),
    error: ref<string | null>(null),
    authorError: ref<string | null>(null),
    paginationFailed: ref(false),
    authorsPaginationFailed: ref(false),
    discoverError: ref<string | null>(null),
    historyError: ref<string | null>(null),
    statsError: ref<string | null>(null),
    hasMore: ref(false),
    hasMoreAuthors: ref(false),
    loadMoreTotal: ref(0),
    topSearchQueries: ref<Array<{ query: string; count: number }>>([]),
    mayHaveMoreResults: ref(false),
    goBack: vi.fn(),
    fetchDiscoverPosts: vi.fn(),
    search: vi.fn(),
    searchAuthors: vi.fn(),
    loadMore: vi.fn(),
    loadMoreManually: vi.fn(),
    loadMoreAuthorsManually: vi.fn(),
    goToPost: vi.fn(),
    goToAuthor: vi.fn(),
    goToLogin: vi.fn(),
    formatHistoryTime: vi.fn((value: string) => `relative:${value}`),
    runSearch: vi.fn(),
    fetchSearchInsights: vi.fn(),
    fetchSearchHistory: vi.fn(),
    fetchSearchStats: vi.fn(),
    deleteSearchHistoryItem: vi.fn(),
    clearSearchHistory: vi.fn(),
    getPostMemo: vi.fn(getPostMemo),
    getAuthorMemo: vi.fn(getAuthorMemo),
  }
}

function createSearchState(overrides: Partial<SearchState> = {}): SearchState {
  return { ...createDefaultSearchState(), ...overrides }
}

function mountSearchPage(attachTo?: HTMLElement) {
  return mount(SearchPage, {
    ...(attachTo ? { attachTo } : {}),
    global: {
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
}

describe('SearchPage', () => {
  beforeEach(() => {
    mocks.state = createSearchState()
  })

  it('renders authenticated discovery/history sections and wires their actions', async () => {
    mocks.state = createSearchState({
      isAuthenticated: ref(true),
      searchHistory: ref([
        {
          id: 'history-1',
          query: 'cats',
          search_type: 'authors',
          created_at: '2026-04-15T00:00:00Z',
        },
        { id: 'history-2', query: 'dogs', created_at: '2026-04-14T00:00:00Z' },
      ]),
      searchStats: ref({
        search_history_count: 12,
        browsing_history_count: 8,
      }),
      topSearchQueries: ref([
        { query: 'cats', count: 4 },
        { query: 'dogs', count: 2 },
      ]),
      discoverPosts: ref([
        { id: 'discover-1', thumbnail_url: null },
        { id: 'discover-2', thumbnail_url: null },
      ]),
    })

    const wrapper = mountSearchPage()
    await flushPromises()

    expect(wrapper.text()).toContain('search.history')
    expect(wrapper.findAll('.search-history-item')).toHaveLength(2)
    expect(wrapper.findAll('.post-card-stub')).toHaveLength(2)

    await wrapper.find('.search-history-action').trigger('click')
    expect(mocks.state.fetchSearchInsights).toHaveBeenCalledTimes(1)

    mocks.state.isHistoryMutating.value = true
    await flushPromises()
    const deleteButtons = wrapper.findAll('.search-history-item__delete:disabled')
    expect(deleteButtons.map((button) => button.attributes('aria-label'))).toEqual([
      'search.deleteHistoryItem cats · search.tab.authors',
      'search.deleteHistoryItem dogs',
    ])
    await wrapper.get('.search-history-item__delete').trigger('click')
    expect(mocks.state.deleteSearchHistoryItem).not.toHaveBeenCalled()
    await wrapper.find('.search-history-item__main').trigger('click')
    expect(mocks.state.runSearch).toHaveBeenCalledWith('cats', 'authors')

    mocks.state.isHistoryMutating.value = false
    await flushPromises()
    await wrapper.get('.search-history-item__delete').trigger('click')
    expect(mocks.state.deleteSearchHistoryItem).toHaveBeenCalledExactlyOnceWith('history-1')

    await wrapper.find('.search-history-actions .control-button-stub:last-child').trigger('click')
    expect(mocks.state.clearSearchHistory).toHaveBeenCalledTimes(1)

    await wrapper.find('.discover-refresh').trigger('click')
    expect(mocks.state.fetchDiscoverPosts).toHaveBeenCalledTimes(1)

    await wrapper.find('.post-card-stub').trigger('click')
    expect(mocks.state.goToPost).toHaveBeenCalledWith('discover-1', null)
  })

  it('renders post search results, load-more flow, and guest login hint actions', async () => {
    mocks.state = createSearchState({
      query: ref('cats'),
      results: ref([
        { id: 'post-1', thumbnail_url: null },
        { id: 'post-2', thumbnail_url: null },
      ]),
      total: ref(2),
      hasMore: ref(true),
      paginationFailed: ref(true),
      loadMoreTotal: ref(22),
      mayHaveMoreResults: ref(true),
    })

    const wrapper = mountSearchPage()
    await flushPromises()

    expect(wrapper.text()).toContain('search.resultsFor')
    expect(wrapper.findAll('.post-card-stub')).toHaveLength(2)
    expect(wrapper.get('.load-more-btn').text()).toBe('common.retry')
    expect(wrapper.get('.sentinel-error').text()).toBe('journal.browse.moreRetryHint')
    expect(wrapper.find('.login-hint').exists()).toBe(true)

    await wrapper.find('.back-btn').trigger('click')
    expect(mocks.state.goBack).toHaveBeenCalledTimes(1)

    await wrapper.get('.load-more-btn').trigger('click')
    expect(mocks.state.loadMoreManually).toHaveBeenCalledTimes(1)

    await wrapper.find('.login-hint-btn').trigger('click')
    expect(mocks.state.goToLogin).toHaveBeenCalledTimes(1)

    await wrapper.find('.post-card-stub').trigger('click')
    expect(mocks.state.goToPost).toHaveBeenCalledWith('post-1', null)
  })

  it('refreshes post card content and media when the same result is replaced', async () => {
    mocks.state = createSearchState({
      query: ref('artists'),
      results: ref([{ id: 'post-1', title: 'Old title', media_type: 'image' }]),
    })
    const wrapper = mountSearchPage()
    expect(wrapper.get('.post-card-stub').attributes('data-title')).toBe('Old title')

    mocks.state.isLoading.value = true
    await flushPromises()
    mocks.state.results.value = [{ id: 'post-1', title: 'New title', media_type: 'video' }]
    mocks.state.isLoading.value = false
    await flushPromises()

    expect(wrapper.get('.post-card-stub').attributes('data-title')).toBe('New title')
    expect(wrapper.get('.post-card-stub').attributes('data-media-type')).toBe('video')
    wrapper.unmount()
  })

  it('refreshes author verification when the same result is replaced without timestamps', async () => {
    mocks.state = createSearchState({
      query: ref('artists'),
      activeTab: ref<'posts' | 'authors'>('authors'),
      authors: ref([{ id: 'author-1', is_verified: false }]),
    })
    const wrapper = mountSearchPage()
    expect(wrapper.get('.author-card-stub').attributes('data-verified')).toBe('false')

    mocks.state.isLoadingAuthors.value = true
    await flushPromises()
    mocks.state.authors.value = [{ id: 'author-1', is_verified: true }]
    mocks.state.isLoadingAuthors.value = false
    await flushPromises()

    expect(wrapper.get('.author-card-stub').attributes('data-verified')).toBe('true')
    wrapper.unmount()
  })

  it('renders author branch error and list interactions', async () => {
    mocks.state = createSearchState({
      query: ref('artists'),
      activeTab: ref<'posts' | 'authors'>('authors'),
      authorError: ref('search.failed'),
    })

    const wrapper = mountSearchPage()
    await flushPromises()

    expect(wrapper.find('.state-indicator-stub').text()).toContain('error:search.failed')
    await wrapper.find('.state-indicator-stub').trigger('click')
    expect(mocks.state.searchAuthors).toHaveBeenCalledTimes(1)

    mocks.state.authorError.value = null
    mocks.state.authors.value = [{ id: 'author-1' }]
    mocks.state.authorTotal.value = 1
    await flushPromises()

    expect(wrapper.findAll('.author-card-stub')).toHaveLength(1)
    await wrapper.find('.author-card-stub').trigger('click')
    expect(mocks.state.goToAuthor).toHaveBeenCalledWith('author-1')

    mocks.state.hasMoreAuthors.value = true
    mocks.state.authorsPaginationFailed.value = true
    await flushPromises()
    const retry = wrapper.get('.load-more-btn')
    expect(wrapper.get('.sentinel-error').text()).toBe('journal.browse.moreRetryHint')
    await retry.trigger('click')
    expect(mocks.state.loadMoreAuthorsManually).toHaveBeenCalledOnce()
    expect(mocks.state.loadMore).not.toHaveBeenCalled()
  })

  it.each(['posts', 'authors'] as const)(
    'keeps retry focus and moves to the first appended %s card on success',
    async (tab) => {
      const state = createSearchState({ query: ref('cats') })
      mocks.state = state
      state.activeTab.value = tab
      const posts = tab === 'posts'
      const items = posts ? state.results : state.authors
      const more = posts ? state.hasMore : state.hasMoreAuthors
      const busy = posts ? state.isLoadingMore : state.isLoadingMoreAuthors
      const error = posts ? state.paginationFailed : state.authorsPaginationFailed
      const load = posts ? state.loadMoreManually : state.loadMoreAuthorsManually
      load.mockImplementation(() => {
        busy.value = true
        error.value = false
      })
      items.value = [{ id: 'first' }]
      more.value = true
      const wrapper = mountSearchPage(document.body)
      try {
        const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
        button.element.focus()
        await button.trigger('click')
        expect(button.element.disabled).toBe(false)
        expect(button.attributes('aria-busy')).toBe('true')
        await button.trigger('click')
        expect(load).toHaveBeenCalledOnce()
        busy.value = false
        error.value = true
        await flushPromises()
        expect(document.activeElement).toBe(button.element)
        expect(button.text()).toBe('common.retry')

        await button.trigger('click')
        items.value = [...items.value, { id: 'second' }, { id: 'third' }]
        more.value = false
        busy.value = false
        await flushPromises()
        expect(wrapper.find('.load-more-btn').exists()).toBe(false)
        expect(document.activeElement).toBe(
          wrapper.findAll(posts ? '.post-card-stub' : '.author-card-stub')[1]?.element
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    ['posts', 0],
    ['posts', 1],
    ['authors', 0],
    ['authors', 1],
  ] as const)(
    'focuses the final message when a page adds no %s (count: %i)',
    async (tab, count) => {
      const state = createSearchState({ query: ref('cats') })
      mocks.state = state
      state.activeTab.value = tab
      const items = tab === 'posts' ? state.results : state.authors
      const more = tab === 'posts' ? state.hasMore : state.hasMoreAuthors
      more.value = true
      if (count) items.value = [{ id: 'first' }]
      const wrapper = mountSearchPage(document.body)
      try {
        const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
        button.element.focus()
        await button.trigger('click')
        more.value = false
        await flushPromises()
        expect(document.activeElement).toBe(
          wrapper.get(count ? '.load-more-section' : '.state-indicator-stub').element
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('focuses a new result even when another page is available', async () => {
    const state = createSearchState({ query: ref('cats'), hasMore: ref(true) })
    mocks.state = state
    const wrapper = mountSearchPage(document.body)
    try {
      const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      state.results.value = [{ id: 'post' }]
      await flushPromises()
      expect(button.element.isConnected).toBe(true)
      expect(document.activeElement).toBe(wrapper.get('.post-card-stub').element)
    } finally {
      wrapper.unmount()
    }
  })

  it('does not take focus back from a user who moved away during pagination', async () => {
    const state = createSearchState({ query: ref('cats'), hasMore: ref(true) })
    mocks.state = state
    const wrapper = mountSearchPage(document.body)
    try {
      const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      const tab = wrapper.get<HTMLButtonElement>('.filter-tab').element
      tab.focus()
      state.results.value = [{ id: 'post' }]
      await flushPromises()
      expect(document.activeElement).toBe(tab)
    } finally {
      wrapper.unmount()
    }
  })

  it('renders search loading, empty, and author loading states across tab switches', async () => {
    mocks.state = createSearchState({
      query: ref('artists'),
      isLoading: ref(true),
      results: ref([]),
      activeTab: ref<'posts' | 'authors'>('posts'),
      authors: ref([]),
      isLoadingAuthors: ref(true),
    })

    const wrapper = mountSearchPage()
    await flushPromises()

    expect(wrapper.findAll('.post-card-skeleton-stub')).toHaveLength(6)

    mocks.state.isLoading.value = false
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').text()).toContain('empty:search.noResults')

    const tabButtons = wrapper.findAll('.filter-tab')
    await tabButtons[1]?.trigger('click')
    await flushPromises()

    expect(mocks.state.activeTab.value).toBe('authors')
    expect(wrapper.findAll('.author-skeleton')).toHaveLength(4)

    mocks.state.isLoadingAuthors.value = false
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').text()).toContain('empty:search.noAuthors')
  })

  it.each([
    { status: 'loading', skeletons: 4, authors: [], indicators: [] },
    { status: 'empty', skeletons: 0, authors: [], indicators: ['empty:search.noAuthors'] },
    { status: 'error', skeletons: 0, authors: [], indicators: ['error:search.failed'] },
    { status: 'results', skeletons: 0, authors: ['author-1'], indicators: [] },
  ])(
    'shows author $status while the post search is still loading',
    async ({ status, skeletons, authors, indicators }) => {
      mocks.state = createSearchState({
        query: ref('artists'),
        activeTab: ref<'posts' | 'authors'>('authors'),
        isLoading: ref(true),
        isLoadingAuthors: ref(status === 'loading'),
        authorError: ref(status === 'error' ? 'search.failed' : null),
        authors: ref(status === 'results' ? [{ id: 'author-1' }] : []),
      })
      const wrapper = mountSearchPage()
      try {
        await flushPromises()

        expect(wrapper.find('.post-card-skeleton-stub').exists()).toBe(false)
        expect(wrapper.findAll('.author-skeleton')).toHaveLength(skeletons)
        expect(wrapper.findAll('.author-card-stub').map((card) => card.text())).toEqual(authors)
        expect(wrapper.findAll('.state-indicator-stub').map((state) => state.text())).toEqual(
          indicators
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('renders empty authenticated history/discover states and discovery error recovery actions', async () => {
    mocks.state = createSearchState({
      isAuthenticated: ref(true),
      searchHistory: ref([]),
      topSearchQueries: ref([]),
      searchStats: ref({ search_history_count: 0, browsing_history_count: 0 }),
      discoverPosts: ref([]),
      discoverError: ref('search.discoverFailed'),
      isDiscoverLoading: ref(false),
      isHistoryLoading: ref(false),
      isHistoryMutating: ref(true),
    })

    const wrapper = mountSearchPage()
    await flushPromises()

    expect(
      wrapper.find('.search-history-actions .control-button-stub').attributes('disabled')
    ).toBe('')
    expect(wrapper.text()).toContain('search.topSearchesEmpty')
    const discoverIndicator = wrapper
      .findAll('.state-indicator-stub')
      .find((node) => node.text().includes('search.discoverFailed'))
    expect(discoverIndicator?.exists()).toBe(true)

    await discoverIndicator?.trigger('click')
    expect(mocks.state.fetchDiscoverPosts).toHaveBeenCalledTimes(1)

    mocks.state.discoverError.value = null
    await flushPromises()
    const discoverEmptyIndicator = wrapper
      .findAll('.state-indicator-stub')
      .find((node) => node.text().startsWith('empty:'))
    expect(discoverEmptyIndicator?.exists()).toBe(true)
  })

  it('keeps search history usable without showing missing statistics as zero', async () => {
    mocks.state = createSearchState({
      isAuthenticated: ref(true),
      isStatsLoading: ref(true),
      searchHistory: ref([{ id: 'history-1', query: 'cats', created_at: '2026-04-15' }]),
      topSearchQueries: ref([{ query: 'cats', count: 0 }]),
    })
    const wrapper = mountSearchPage()
    expect(wrapper.find('.search-history-stats').exists()).toBe(false)
    expect(wrapper.find('.search-history-stat__value').exists()).toBe(false)

    mocks.state.isStatsLoading.value = false
    mocks.state.statsError.value = 'common.loadingFailed'
    await flushPromises()
    expect(wrapper.text()).toContain('common.loadingFailed')
    expect(wrapper.find('.search-history-stat__value').exists()).toBe(false)
    expect(wrapper.find('.search-history-tag').exists()).toBe(false)
    await wrapper.get('.search-history-item__main').trigger('click')
    expect(mocks.state.runSearch).toHaveBeenCalledWith('cats', undefined)

    await wrapper.get('.search-history-action').trigger('click')
    expect(mocks.state.fetchSearchInsights).toHaveBeenCalledOnce()
    mocks.state.searchStats.value = { search_history_count: 1, browsing_history_count: 0 }
    await flushPromises()
    expect(wrapper.findAll('.search-history-stat__value').map((node) => node.text())).toEqual([
      '1',
      '0',
    ])
    wrapper.unmount()
  })

  it('renders history loading and history error recovery while hiding destructive actions for empty history', async () => {
    mocks.state = createSearchState({
      isAuthenticated: ref(true),
      isHistoryLoading: ref(true),
      searchHistory: ref([]),
      historyError: ref(null),
      discoverPosts: ref([{ id: 'discover-1', thumbnail_url: null }]),
    })

    const wrapper = mountSearchPage()
    await flushPromises()

    expect(wrapper.findAll('.search-history-item--skeleton')).toHaveLength(4)
    expect(wrapper.findAll('.search-history-actions .control-button-stub')).toHaveLength(1)

    mocks.state.isHistoryLoading.value = false
    mocks.state.historyError.value = 'search.historyFailed'
    await flushPromises()

    const historyIndicator = wrapper
      .findAll('.state-indicator-stub')
      .find((node) => node.text().includes('search.historyFailed'))

    expect(historyIndicator?.exists()).toBe(true)
    await historyIndicator?.trigger('click')
    expect(mocks.state.fetchSearchHistory).toHaveBeenCalledTimes(1)
  })

  it('keeps loaded searches usable during refresh and after a refresh error', async () => {
    mocks.state = createSearchState({
      isAuthenticated: ref(true),
      isHistoryLoading: ref(true),
      searchHistory: ref([{ id: 'history-2', query: 'dogs', created_at: '2026-04-15' }]),
    })
    const wrapper = mountSearchPage()
    expect(wrapper.get('.search-history-item__main').text()).toContain('dogs')

    mocks.state.isHistoryLoading.value = false
    mocks.state.historyError.value = 'search.historyLoadFailed'
    await flushPromises()

    await wrapper.get('.search-history-item__main').trigger('click')
    expect(mocks.state.runSearch).toHaveBeenCalledExactlyOnceWith('dogs', undefined)
    const error = wrapper
      .findAll('.state-indicator-stub')
      .find((node) => node.text().includes('search.historyLoadFailed'))
    expect(error).toBeDefined()
    await error?.trigger('click')
    expect(mocks.state.fetchSearchHistory).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('shows no invented zeros while stats are unavailable and keeps recent history actionable', async () => {
    mocks.state = createSearchState({
      isAuthenticated: ref(true),
      isStatsLoading: ref(true),
      searchHistory: ref([{ id: 'h1', query: 'cats', created_at: '2026-04-15T00:00:00Z' }]),
    })
    const wrapper = mountSearchPage()
    await flushPromises()
    expect(wrapper.find('.search-history-stat__value').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('search.topSearchesEmpty')
    await wrapper.get('.search-history-item__main').trigger('click')
    expect(mocks.state.runSearch).toHaveBeenCalledWith('cats', undefined)

    mocks.state.isStatsLoading.value = false
    mocks.state.statsError.value = 'common.loadingFailed'
    await flushPromises()
    expect(wrapper.find('.search-history-stat__value').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('search.topSearchesEmpty')
    await wrapper.get('.search-history-item__delete').trigger('click')
    expect(mocks.state.deleteSearchHistoryItem).toHaveBeenCalledWith('h1')
    await wrapper.get('.search-history-section .state-indicator-stub').trigger('click')
    expect(mocks.state.fetchSearchStats).toHaveBeenCalledTimes(1)
    expect(mocks.state.fetchSearchHistory).not.toHaveBeenCalled()
    expect(mocks.state.fetchSearchInsights).not.toHaveBeenCalled()
  })
})
